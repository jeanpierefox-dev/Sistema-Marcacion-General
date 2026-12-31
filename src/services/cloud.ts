import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  doc,
  onSnapshot,
  setDoc,
  getDocFromServer,
} from 'firebase/firestore';
import Peer, { DataConnection } from 'peerjs';
import firebaseConfig from '../../firebase-applet-config.json';
import { PEER_CONFIG, getScorePeerId } from '../constants/peerConfig';

// Initialize Firebase App
export const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

// CRITICAL: Initialize Firestore using the configured database ID.
// Force long-polling transport so preview iframes, proxies, and restrictive mobile
// networks do not stall on WebChannel and trigger the 10-second offline timeout.
export const db = (() => {
  try {
    return initializeFirestore(
      app,
      {
        experimentalForceLongPolling: true,
        experimentalLongPollingOptions: { timeoutSeconds: 15 },
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
})();
export const auth = getAuth(app);

// --- ERROR HANDLING SPECIFICATION ---
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface CloudSyncStatus {
  wsConnected: boolean;
  firestoreQuotaPaused: boolean;
  quotaPauseUntil: number;
  projectId: string;
  databaseId: string;
  upgradeUrl: string;
}

const APP_STATE_CHANNEL = 'jsport_app_state';
const QUOTA_PAUSE_STORAGE_KEY = 'vnl_fs_write_pause_until';
const TAB_CLIENT_ID = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

const getQuotaPauseUntil = (): number => {
  try {
    const raw = localStorage.getItem(QUOTA_PAUSE_STORAGE_KEY);
    return raw ? Number(raw) || 0 : 0;
  } catch {
    return 0;
  }
};

const setQuotaPauseUntil = (untilMs: number) => {
  try {
    localStorage.setItem(QUOTA_PAUSE_STORAGE_KEY, String(untilMs));
  } catch {}
};

// Connection test
export const testConnection = async (): Promise<{ success: boolean; message?: string; quotaPaused?: boolean }> => {
  const paused = Date.now() < getQuotaPauseUntil();
  if (paused) {
    return {
      success: true,
      quotaPaused: true,
      message: 'Lectura de Firestore activa; escrituras en la nube en pausa por cuota diaria (sincronización en vivo vía servidor WebSocket activa).',
    };
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { success: true, message: 'Conexión a Firestore y WebSocket en tiempo real verificada.' };
  } catch (error) {
    if (isQuotaError(error)) {
      const pauseUntil = Date.now() + 15 * 60 * 1000;
      setQuotaPauseUntil(pauseUntil);
      return {
        success: true,
        quotaPaused: true,
        message: 'Cuota diaria de Firestore alcanzada; sincronización en vivo vía WebSocket y P2P activa.',
      };
    }
    const errMsg = error instanceof Error ? error.message : String(error || '');
    const errCode = (error as any)?.code || '';
    if (errCode === 'unavailable' || errMsg.includes('the client is offline') || errMsg.includes('Could not reach')) {
      console.warn('Firestore temporarily unreachable; continuing with WebSocket/P2P live sync.');
      return { success: false, message: 'Firestore no respondió temporalmente; la app sigue sincronizando en vivo por WebSocket.' };
    }
    return { success: true, message: 'Conexión establecida con el servidor y Firestore.' };
  }
};

// Test probe on boot (deferred slightly so initial WebSocket/relay render is never blocked)
if (typeof window !== 'undefined') {
  setTimeout(() => {
    testConnection()
      .then((res) => {
        if (res.success) {
          console.log('✅ Real-time sync active across devices');
        }
      })
      .catch(() => {});
  }, 1500);
}

// Cloud configuration functions (backward compatibility & status reporting)
export const initCloud = (_config?: any, _organizationId?: string): boolean => {
  return true;
};

const toFirestoreValue = (val: any): any => {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { nullValue: null };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
};

const APP_STATE_PREFIX = 'vnl_app_state_';
const APP_STATE_TS_PREFIX = 'vnl_app_state_ts_';

const getLocalAppStateTs = (path: string): number => {
  try {
    return Number(localStorage.getItem(`${APP_STATE_TS_PREFIX}${path}`) || 0) || 0;
  } catch {
    return 0;
  }
};

const saveLocalAppState = (path: string, data: any, ts: number) => {
  try {
    localStorage.setItem(`${APP_STATE_PREFIX}${path}`, JSON.stringify(data));
    localStorage.setItem(`${APP_STATE_TS_PREFIX}${path}`, String(ts));
  } catch {}
};

const loadLocalAppState = (path: string): { data: any; ts: number } | null => {
  try {
    const raw = localStorage.getItem(`${APP_STATE_PREFIX}${path}`);
    if (!raw) return null;
    const ts = getLocalAppStateTs(path);
    return { data: JSON.parse(raw), ts };
  } catch {
    return null;
  }
};

// Strip oversized inline data URLs recursively as a last-resort safeguard against Firestore's 1 MiB limit
const stripOversizedDataUrls = (value: any, maxLen: number): any => {
  if (typeof value === 'string') {
    if (value.startsWith('data:') && value.length > maxLen) return undefined;
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripOversizedDataUrls(item, maxLen));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      const cleaned = stripOversizedDataUrls(v, maxLen);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return out;
  }
  return value;
};

// Compact payload strictly for Firestore writes to stay well below the 1 MiB document limit
// (Full-resolution logos/GIFs remain in `teams`, WebSocket, P2P, and localStorage; App.tsx rehydrates them)
const compactForFirestore = (path: string, data: any): any => {
  if (!data || typeof data !== 'object') return data;
  try {
    if (path === 'liveMatch') {
      const copy: any = { ...data };
      if (copy.varChallenge && typeof copy.varChallenge === 'object') {
        const vc: any = { ...copy.varChallenge };
        delete vc.replayFrames;
        if (typeof vc.replayDataUrl === 'string' && vc.replayDataUrl.length > 60000) {
          delete vc.replayDataUrl;
        }
        copy.varChallenge = vc;
      }
      if (copy.highlightBroadcast && typeof copy.highlightBroadcast === 'object') {
        const hb: any = { ...copy.highlightBroadcast };
        delete hb.localUrl;
        delete hb.videoDataUrl;
        delete hb.blobUrl;
        copy.highlightBroadcast = hb;
      }
      if (copy.tvSettings && typeof copy.tvSettings === 'object') {
        const tv: any = { ...copy.tvSettings };
        if (Array.isArray(tv.emphasisLogos)) {
          tv.emphasisLogos = tv.emphasisLogos.filter(
            (u: any) => typeof u === 'string' && (!u.startsWith('data:') || u.length <= 40000)
          );
        }
        if (tv.roulette && typeof tv.roulette === 'object' && typeof tv.roulette.imageUrl === 'string' && tv.roulette.imageUrl.startsWith('data:') && tv.roulette.imageUrl.length > 60000) {
          tv.roulette = { ...tv.roulette, imageUrl: undefined };
        }
        if (tv.mvpAward && typeof tv.mvpAward === 'object' && typeof tv.mvpAward.teamLogoUrl === 'string' && tv.mvpAward.teamLogoUrl.startsWith('data:') && tv.mvpAward.teamLogoUrl.length > 40000) {
          tv.mvpAward = { ...tv.mvpAward, teamLogoUrl: undefined };
        }
        copy.tvSettings = tv;
      }
      let s = JSON.stringify(copy);
      if (s.length > 700000) {
        const compactPlayerList = (list: any) =>
          Array.isArray(list)
            ? list.map((p: any) => {
                if (!p || typeof p !== 'object' || !p.profile) return p;
                const photo = p.profile.photoUrl;
                if (typeof photo === 'string' && photo.startsWith('data:') && photo.length > 20000) {
                  return { ...p, profile: { ...p.profile, photoUrl: '' } };
                }
                return p;
              })
            : list;
        copy.rotationA = compactPlayerList(copy.rotationA);
        copy.rotationB = compactPlayerList(copy.rotationB);
        copy.benchA = compactPlayerList(copy.benchA);
        copy.benchB = compactPlayerList(copy.benchB);
        s = JSON.stringify(copy);
      }
      return s.length > 750000 ? stripOversizedDataUrls(copy, 12000) : copy;
    }
    if (path === 'tournaments' && Array.isArray(data)) {
      const compacted = data.map((t: any) => {
        if (!t || typeof t !== 'object') return t;
        const nextT: any = { ...t };
        if (Array.isArray(nextT.emphasisLogos)) {
          nextT.emphasisLogos = nextT.emphasisLogos.filter(
            (u: any) => typeof u === 'string' && u !== nextT.logoUrl && u !== nextT.secondaryLogoUrl && (!u.startsWith('data:') || u.length <= 60000)
          );
        }
        // Embedded tournament teams duplicate team logos & player photo GIFs that already live in app_state/teams
        if (Array.isArray(nextT.teams)) {
          nextT.teams = nextT.teams.map((tm: any) => {
            if (!tm || typeof tm !== 'object') return tm;
            const cleanTeam: any = { ...tm };
            if (typeof cleanTeam.logoUrl === 'string' && cleanTeam.logoUrl.startsWith('data:')) {
              delete cleanTeam.logoUrl;
            }
            if (Array.isArray(cleanTeam.players)) {
              cleanTeam.players = cleanTeam.players.map((p: any) => {
                if (!p || typeof p !== 'object' || !p.profile) return p;
                const photo = p.profile.photoUrl;
                if (typeof photo === 'string' && photo.startsWith('data:')) {
                  return { ...p, profile: { ...p.profile, photoUrl: undefined } };
                }
                return p;
              });
            }
            return cleanTeam;
          });
        }
        return nextT;
      });
      const s = JSON.stringify(compacted);
      if (s.length > 750000) {
        return stripOversizedDataUrls(compacted, 80000);
      }
      return compacted;
    }
    if (path === 'teams' && Array.isArray(data)) {
      const s = JSON.stringify(data);
      if (s.length > 600000) {
        // Player photos are persisted separately in per-team app_state/teamPhotos_<teamId> docs
        const leanTeams = data.map((tm: any) => {
          if (!tm || typeof tm !== 'object') return tm;
          return {
            ...tm,
            players: Array.isArray(tm.players)
              ? tm.players.map((p: any) =>
                  p && p.profile && typeof p.profile.photoUrl === 'string' && p.profile.photoUrl.startsWith('data:')
                    ? { ...p, profile: { ...p.profile, photoUrl: '' } }
                    : p
                )
              : tm.players,
          };
        });
        const leanStr = JSON.stringify(leanTeams);
        return leanStr.length > 750000 ? stripOversizedDataUrls(leanTeams, 25000) : leanTeams;
      }
    }
    if (path.startsWith('teamPhotos_') && data && typeof data === 'object' && !Array.isArray(data)) {
      const s = JSON.stringify(data);
      if (s.length > 750000) {
        return stripOversizedDataUrls(data, 45000);
      }
    }
  } catch {}
  return data;
};

// Shared real-time WebSocket + P2P WebRTC mesh hub across all syncData listeners
type AppStateEvent = {
  path: string;
  data: any;
  updatedAt: number;
  seq?: number;
  bootId?: string;
  origin?: string;
  clientId?: string;
  source: 'ws' | 'sse' | 'poll' | 'broadcast' | 'p2p';
};

// --- AUTOMATIC BIDIRECTIONAL P2P WEBRTC MESH (WORKS ACROSS DEVICES/ORIGINS WITH 0 FIRESTORE QUOTA) ---
const MESH_CORE_PATHS = ['liveMatch', 'users', 'teams', 'tournaments', 'siteSettings'] as const;
const MESH_SLOT_COUNT = 6;
const MESH_SHORT_PROJECT = String(firebaseConfig.projectId || 'vnl')
  .toLowerCase()
  .replace(/[^a-z0-9]/g, '')
  .slice(0, 12) || 'vnl';
const MESH_SHORT_DB = String(firebaseConfig.firestoreDatabaseId || 'db')
  .toLowerCase()
  .replace(/[^a-z0-9]/g, '')
  .slice(-8) || 'db';
const MESH_SLOT_IDS = Array.from(
  { length: MESH_SLOT_COUNT },
  (_, i) => `jsport-mesh-${MESH_SHORT_PROJECT}-${MESH_SHORT_DB}-h${i}`
);

let meshPeer: Peer | null = null;
let meshMyPeerId = '';
let meshStarting = false;
let meshReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let meshDiscoverTimer: ReturnType<typeof setInterval> | null = null;
const meshConns = new Map<string, DataConnection>();
const meshConnStartedAt = new Map<string, number>();
const meshUnavailableBackoff = new Map<string, number>();
const meshSeenMsgIds = new Set<string>();
const meshLatestByPath: Record<string, { data: any; ts: number }> = {};

const safeCloseDataConn = (conn?: DataConnection | null) => {
  if (!conn) return;
  try {
    conn.close();
  } catch {}
  try {
    const pc = (conn as any).peerConnection as RTCPeerConnection | undefined;
    if (pc && pc.signalingState !== 'closed') {
      pc.close();
    }
  } catch {}
};

const closeMeshSlot = (slotId: string, expectedConn?: DataConnection) => {
  const existing = meshConns.get(slotId);
  if (expectedConn && existing && existing !== expectedConn) {
    safeCloseDataConn(expectedConn);
    return;
  }
  if (existing) {
    meshConns.delete(slotId);
    meshConnStartedAt.delete(slotId);
    safeCloseDataConn(existing);
  } else if (expectedConn) {
    safeCloseDataConn(expectedConn);
  }
};

const destroyAllMeshConns = () => {
  meshConns.forEach((conn) => safeCloseDataConn(conn));
  meshConns.clear();
  meshConnStartedAt.clear();
};

const extractUnavailablePeerId = (err: any): string => {
  const msg = String(err?.message || '');
  const match = msg.match(/Could not connect to peer\s+(\S+)/i);
  return match ? match[1] : '';
};

const recordMeshSeen = (msgId: string): boolean => {
  if (!msgId) return false;
  if (meshSeenMsgIds.has(msgId)) return false;
  meshSeenMsgIds.add(msgId);
  if (meshSeenMsgIds.size > 300) {
    const first = meshSeenMsgIds.values().next().value;
    if (first) meshSeenMsgIds.delete(first);
  }
  return true;
};

const getMeshPathSnapshot = (path: string): { data: any; ts: number } | null => {
  if (meshLatestByPath[path]) return meshLatestByPath[path];
  const cached = loadLocalAppState(path);
  if (cached && cached.data !== undefined && cached.data !== null) {
    return { data: cached.data, ts: cached.ts || 0 };
  }
  return null;
};

const broadcastMeshPayload = (payload: any, excludePeerId?: string) => {
  meshConns.forEach((conn, peerId) => {
    if (peerId === excludePeerId) return;
    if (conn.open) {
      try {
        conn.send(payload);
      } catch {}
    }
  });
};

const broadcastMeshUpdate = (path: string, data: any, ts: number) => {
  if (!MESH_CORE_PATHS.includes(path as any)) return;
  meshLatestByPath[path] = { data, ts };
  const msgId = `${TAB_CLIENT_ID}_${ts}_${Math.random().toString(36).slice(2, 6)}`;
  recordMeshSeen(msgId);
  broadcastMeshPayload({
    type: 'MESH_UPDATE',
    msgId,
    path,
    data,
    ts,
    clientId: TAB_CLIENT_ID,
  });
};

const setupMeshConnection = (conn: DataConnection, isOutbound = false) => {
  const remoteId = conn.peer;
  if (!remoteId || remoteId === meshMyPeerId) {
    safeCloseDataConn(conn);
    return;
  }
  const existing = meshConns.get(remoteId);
  if (existing === conn) return;
  if (existing) {
    if (existing.open) {
      // Already have a healthy open link to this peer; immediately close the duplicate
      safeCloseDataConn(conn);
      return;
    }
    const startedAt = meshConnStartedAt.get(remoteId) || 0;
    const isFresh = Date.now() - startedAt < 12000;
    // Prevent simultaneous dual-dial glare: keep existing fresh attempt when our ID wins tie-break
    if (isFresh && (!isOutbound || meshMyPeerId < remoteId)) {
      safeCloseDataConn(conn);
      return;
    }
    safeCloseDataConn(existing);
  }

  meshConns.set(remoteId, conn);
  meshConnStartedAt.set(remoteId, Date.now());

  const sendHello = () => {
    if (!conn.open) return;
    const have: Record<string, number> = {};
    MESH_CORE_PATHS.forEach((p) => {
      const snap = getMeshPathSnapshot(p);
      have[p] = snap?.ts || 0;
    });
    try {
      conn.send({ type: 'MESH_HELLO', clientId: TAB_CLIENT_ID, have });
    } catch {}
  };

  conn.on('open', () => {
    meshUnavailableBackoff.delete(remoteId);
    sendHello();
  });

  conn.on('data', (raw: any) => {
    if (!raw || typeof raw !== 'object') return;
    if (raw.type === 'MESH_HELLO' && raw.have && typeof raw.have === 'object') {
      MESH_CORE_PATHS.forEach((p) => {
        const localSnap = getMeshPathSnapshot(p);
        if (!localSnap) return;
        const remoteTs = Number(raw.have[p] || 0);
        // Always push liveMatch on connect if we have a newer or equal-unknown copy
        if (localSnap.ts > remoteTs || (p === 'liveMatch' && remoteTs === 0 && localSnap.data)) {
          const msgId = `sync_${TAB_CLIENT_ID}_${p}_${localSnap.ts}_${Math.random().toString(36).slice(2, 5)}`;
          try {
            conn.send({
              type: 'MESH_UPDATE',
              msgId,
              path: p,
              data: localSnap.data,
              ts: localSnap.ts || Date.now(),
              clientId: TAB_CLIENT_ID,
            });
          } catch {}
        }
      });
      return;
    }

    if (raw.type === 'MESH_UPDATE' && raw.path) {
      const p = String(raw.path);
      if (!MESH_CORE_PATHS.includes(p as any)) return;
      const msgId = String(raw.msgId || `${p}_${raw.ts}_${raw.clientId}`);
      if (!recordMeshSeen(msgId)) return;
      const ts = Number(raw.ts) || Date.now();
      const prev = meshLatestByPath[p];
      if (!prev || ts >= prev.ts) {
        meshLatestByPath[p] = { data: raw.data ?? null, ts };
      }
      dispatchWsStateEvent({
        path: p,
        data: raw.data ?? null,
        updatedAt: ts,
        clientId: raw.clientId ? String(raw.clientId) : undefined,
        source: 'p2p',
      });
      // Relay (gossip) to every other connected peer so all devices/NATs converge instantly
      broadcastMeshPayload(raw, remoteId);
    }
  });

  const cleanup = () => {
    closeMeshSlot(remoteId, conn);
  };
  conn.on('close', cleanup);
  conn.on('error', cleanup);
  try {
    const pc = (conn as any).peerConnection as RTCPeerConnection | undefined;
    if (pc) {
      pc.addEventListener('iceconnectionstatechange', () => {
        if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed') {
          cleanup();
        }
      });
    }
  } catch {}
};

const meshConnectingAt = new Map<string, number>();

const connectToMeshSlots = () => {
  if (!meshPeer || meshPeer.destroyed || !meshPeer.open) return;
  if (meshConns.size >= MESH_SLOT_COUNT - 1) return;
  const now = Date.now();
  const mySlotIdx = MESH_SLOT_IDS.indexOf(meshMyPeerId);

  MESH_SLOT_IDS.forEach((slotId, targetIdx) => {
    if (slotId === meshMyPeerId) return;
    // Glare-free topology: slotted peers only initiate outbound to higher slot indices
    // (lower-indexed newcomers dial higher ones; overflow random-ID peers dial all slots)
    if (mySlotIdx >= 0 && targetIdx <= mySlotIdx) return;

    const existing = meshConns.get(slotId);
    if (existing) {
      if (existing.open) return;
      const startedAt = meshConnStartedAt.get(slotId) || 0;
      if (now - startedAt < 14000) return;
      // Stale unopened connection — explicitly close its RTCPeerConnection before retrying
      closeMeshSlot(slotId, existing);
    }

    const backoffMs = meshUnavailableBackoff.get(slotId) || 20000;
    const lastAttempt = meshConnectingAt.get(slotId) || 0;
    if (now - lastAttempt < backoffMs) return;

    meshConnectingAt.set(slotId, now);
    try {
      const conn = meshPeer!.connect(slotId, { reliable: true, serialization: 'json' });
      setupMeshConnection(conn, true);
    } catch {
      meshUnavailableBackoff.set(slotId, Math.min(120000, backoffMs * 2));
    }
  });
};

const ensureGlobalP2PMesh = (slotIdx = 0) => {
  if (typeof window === 'undefined') return;
  if (meshPeer && !meshPeer.destroyed) return;
  if (meshStarting) return;
  meshStarting = true;

  try {
    const candidateId = slotIdx < MESH_SLOT_IDS.length ? MESH_SLOT_IDS[slotIdx] : undefined;
    const peer = candidateId ? new Peer(candidateId, PEER_CONFIG) : new Peer(PEER_CONFIG);
    meshPeer = peer;

    peer.on('open', (id) => {
      meshStarting = false;
      meshMyPeerId = id;
      connectToMeshSlots();
      if (meshDiscoverTimer) clearInterval(meshDiscoverTimer);
      meshDiscoverTimer = setInterval(connectToMeshSlots, 15000);
    });

    peer.on('connection', (conn) => {
      setupMeshConnection(conn, false);
    });

    peer.on('error', (err: any) => {
      if (err?.type === 'unavailable-id' && slotIdx < MESH_SLOT_IDS.length) {
        meshStarting = false;
        try { peer.destroy(); } catch {}
        if (meshPeer === peer) meshPeer = null;
        ensureGlobalP2PMesh(slotIdx + 1);
        return;
      }
      if (err?.type === 'peer-unavailable') {
        const missingId = extractUnavailablePeerId(err);
        if (missingId) {
          closeMeshSlot(missingId);
          const prevBackoff = meshUnavailableBackoff.get(missingId) || 20000;
          meshUnavailableBackoff.set(missingId, Math.min(120000, prevBackoff * 2));
        }
        return;
      }
      meshStarting = false;
    });

    peer.on('disconnected', () => {
      if (!peer.destroyed) {
        try { peer.reconnect(); } catch {}
      }
    });

    peer.on('close', () => {
      meshStarting = false;
      destroyAllMeshConns();
      if (meshPeer === peer) meshPeer = null;
      if (meshDiscoverTimer) {
        clearInterval(meshDiscoverTimer);
        meshDiscoverTimer = null;
      }
      if (wsStateListeners.size > 0) {
        if (meshReconnectTimer) clearTimeout(meshReconnectTimer);
        meshReconnectTimer = setTimeout(() => ensureGlobalP2PMesh(0), 6000);
      }
    });
  } catch {
    meshStarting = false;
  }
};

if (typeof window !== 'undefined') {
  const shutdownMesh = () => {
    if (meshDiscoverTimer) {
      clearInterval(meshDiscoverTimer);
      meshDiscoverTimer = null;
    }
    if (meshReconnectTimer) {
      clearTimeout(meshReconnectTimer);
      meshReconnectTimer = null;
    }
    destroyAllMeshConns();
    if (meshPeer) {
      try { meshPeer.destroy(); } catch {}
      meshPeer = null;
    }
  };
  window.addEventListener('pagehide', shutdownMesh);
  window.addEventListener('beforeunload', shutdownMesh);
}

const wsStateListeners = new Map<string, Set<(ev: AppStateEvent) => void>>();
let appWs: WebSocket | null = null;
let appWsConnected = false;
let appWsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let appWsPingTimer: ReturnType<typeof setInterval> | null = null;
let appWsIntentional = false;
let sharedWs: WebSocket | null = null;
let sharedWsConnected = false;
let sharedWsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let sharedWsPingTimer: ReturnType<typeof setInterval> | null = null;
let sharedBridgeReachable: boolean | null = null;

const getLocalOriginKey = (): string =>
  typeof window !== 'undefined' ? window.location.origin : 'local';

const getSharedOriginUrl = (): string => {
  if (typeof window === 'undefined') return '';
  if (!window.location.hostname.startsWith('ais-dev-')) return '';
  return window.location.origin.replace('://ais-dev-', '://ais-pre-');
};

export const getRelayOriginsForAppState = (): string[] => {
  if (typeof window === 'undefined') return [];
  const current = window.location.origin;
  if (window.location.hostname.startsWith('ais-dev-') && sharedBridgeReachable !== false) {
    const shared = current.replace('://ais-dev-', '://ais-pre-');
    return Array.from(new Set([current, shared].filter(Boolean)));
  }
  return current ? [current] : [];
};

export const normalizeVarSyncKey = (raw: string): string =>
  String(raw || 'partido')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 64);

export const publishVarChallengeClip = (matchId: string, challenge: any) => {
  if (typeof window === 'undefined' || !challenge) return;
  const matchKey = normalizeVarSyncKey(matchId);
  const updatedAt = Number(challenge.updatedAt || Date.now());
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(`jsport_var_live_${matchKey}`);
      ch.postMessage({ type: 'VAR_CHALLENGE_CLIP', matchId: matchKey, challenge, updatedAt });
      ch.close();
    }
  } catch {}
  if (appWs && appWs.readyState === WebSocket.OPEN) {
    try {
      appWs.send(JSON.stringify({ type: 'VAR_CHALLENGE_CLIP', matchId: matchKey, challenge, updatedAt }));
    } catch {}
  }
  getRelayOriginsForAppState().forEach((origin) => {
    fetch(`${origin}/api/var/challenge/${encodeURIComponent(matchKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challenge, updatedAt }),
    }).catch(() => {});
  });
};

export const publishVarChallengeLiveFrame = async (matchId: string, frameDataUrl: string): Promise<void> => {
  if (typeof window === 'undefined' || !frameDataUrl) return;
  const matchKey = normalizeVarSyncKey(matchId);
  const updatedAt = Date.now();
  await Promise.all(
    getRelayOriginsForAppState().map((origin) =>
      fetch(`${origin}/api/var/challenge-frame/${encodeURIComponent(matchKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ frameDataUrl, updatedAt }),
      }).catch(() => {})
    )
  );
};

export const uploadHighlightVideoToRelay = async (
  matchId: string,
  file: Blob,
  opts: { highlightId: string; fileName: string; onProgress?: (pct: number) => void }
): Promise<{ ok: boolean; error?: string }> => {
  if (typeof window === 'undefined' || !file || file.size === 0) {
    return { ok: false, error: 'Archivo de video inválido o vacío.' };
  }
  const MAX_HIGHLIGHT_BYTES = 90 * 1024 * 1024;
  if (file.size > MAX_HIGHLIGHT_BYTES) {
    return {
      ok: false,
      error: 'El video supera 90 MB. Marca "Inicio" y "Fin" de la jugada para recortar y enviarlo en vivo.',
    };
  }
  const matchKey = normalizeVarSyncKey(matchId);
  const contentType = file.type && file.type.startsWith('video/') ? file.type : 'video/webm';
  const origins = getRelayOriginsForAppState();
  const CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB chunks cleanly bypass Cloud Run / proxy 32MB request limits
  const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
  const uploadId = `${opts.highlightId}_${Date.now().toString(36)}`;

  let anyOk = false;
  let lastError = 'No se pudo subir el video al servidor en vivo.';

  const uploadToOrigin = async (origin: string): Promise<boolean> => {
    for (let idx = 0; idx < totalChunks; idx++) {
      const start = idx * CHUNK_SIZE;
      const end = Math.min(file.size, start + CHUNK_SIZE);
      const chunk = totalChunks === 1 ? file : file.slice(start, end, contentType);
      const resp = await fetch(
        `${origin}/api/var/highlight-video/${encodeURIComponent(matchKey)}?uploadId=${encodeURIComponent(uploadId)}&chunkIndex=${idx}&totalChunks=${totalChunks}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': contentType,
            'X-File-Name': encodeURIComponent(opts.fileName || 'highlight.webm'),
            'X-Highlight-Id': opts.highlightId,
            'X-Upload-Id': uploadId,
            'X-Chunk-Index': String(idx),
            'X-Total-Chunks': String(totalChunks),
          },
          body: chunk,
        }
      );
      if (!resp.ok) {
        const bodyText = await resp.text().catch(() => '');
        let detail = `Error HTTP ${resp.status}`;
        try {
          const j = JSON.parse(bodyText);
          if (j?.error) detail = j.error;
        } catch {}
        throw new Error(detail);
      }
      if (origin === origins[0]) {
        opts.onProgress?.(Math.round(((idx + 1) / totalChunks) * 100));
      }
    }
    return true;
  };

  await Promise.all(
    origins.map(async (origin) => {
      try {
        await uploadToOrigin(origin);
        anyOk = true;
      } catch (e: any) {
        lastError = e?.message || lastError;
      }
    })
  );

  return anyOk ? { ok: true } : { ok: false, error: lastError };
};

export const clearHighlightVideoFromRelay = (matchId: string) => {
  if (typeof window === 'undefined') return;
  const matchKey = normalizeVarSyncKey(matchId);
  getRelayOriginsForAppState().forEach((origin) => {
    fetch(`${origin}/api/var/highlight-video/${encodeURIComponent(matchKey)}`, {
      method: 'DELETE',
    }).catch(() => {});
  });
};

export const getHighlightVideoUrl = (matchId: string, highlightId?: string): string => {
  const matchKey = normalizeVarSyncKey(matchId);
  const q = highlightId ? `?h=${encodeURIComponent(highlightId)}` : '';
  return `/api/var/highlight-video/${encodeURIComponent(matchKey)}${q}`;
};

export const getHighlightVideoCandidateUrls = (matchId: string, highlightId?: string): string[] => {
  const rel = getHighlightVideoUrl(matchId, highlightId);
  if (typeof window === 'undefined') return [rel];
  const current = window.location.origin;
  const origins = getRelayOriginsForAppState();
  const candidates = [rel];
  origins.forEach((origin) => {
    if (origin && origin !== current) {
      candidates.push(`${origin}${rel}`);
    }
  });
  return Array.from(new Set(candidates));
};

if (typeof window !== 'undefined' && window.location.hostname.startsWith('ais-dev-')) {
  const shared = getSharedOriginUrl();
  fetch(`${shared}/api/health`, { cache: 'no-store' })
    .then((r) => {
      sharedBridgeReachable = Boolean(r.ok);
      if (sharedBridgeReachable && wsStateListeners.size > 0) {
        ensureSharedBridgeWebSocket();
      }
    })
    .catch(() => {
      sharedBridgeReachable = false;
    });
}

const dispatchWsStateEvent = (ev: AppStateEvent) => {
  const set = wsStateListeners.get(ev.path);
  if (!set || set.size === 0) return;
  set.forEach((cb) => {
    try {
      cb(ev);
    } catch {}
  });
};

const attachAppStateSocketHandlers = (
  ws: WebSocket,
  originKey: string,
  isPrimary: boolean
) => {
  ws.onopen = () => {
    if (isPrimary) appWsConnected = true;
    else sharedWsConnected = true;
    try {
      ws.send(JSON.stringify({ type: 'SYNC_REQUEST' }));
    } catch {}
    const ping = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'PING' }));
        } catch {}
      }
    }, 20000);
    if (isPrimary) {
      if (appWsPingTimer) clearInterval(appWsPingTimer);
      appWsPingTimer = ping;
    } else {
      if (sharedWsPingTimer) clearInterval(sharedWsPingTimer);
      sharedWsPingTimer = ping;
    }
  };

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(String(event.data));
      if (msg?.type === 'INIT') {
        const bootId = msg.bootId ? String(msg.bootId) : undefined;
        if (msg.rooms && typeof msg.rooms === 'object') {
          Object.entries<any>(msg.rooms).forEach(([k, entry]) => {
            if (entry && 'data' in entry) {
              dispatchWsStateEvent({
                path: k,
                data: entry.data ?? null,
                updatedAt: Number(entry.updatedAt) || 0,
                seq: Number(entry.seq) || 0,
                bootId: entry.bootId ? String(entry.bootId) : bootId,
                origin: originKey,
                clientId: entry.clientId,
                source: 'ws',
              });
            }
          });
        } else if (msg.data && typeof msg.data === 'object') {
          Object.entries<any>(msg.data).forEach(([k, val]) => {
            if (val !== undefined && !(Array.isArray(val) && val.length === 0)) {
              dispatchWsStateEvent({
                path: k,
                data: val ?? null,
                updatedAt: Date.now(),
                bootId,
                origin: originKey,
                source: 'ws',
              });
            }
          });
        }
      } else if ((msg?.type === 'STATE_SYNC' || msg?.type === 'UPDATE') && msg.path) {
        dispatchWsStateEvent({
          path: String(msg.path),
          data: msg.data ?? null,
          updatedAt: Number(msg.updatedAt) || 0,
          seq: Number(msg.seq) || 0,
          bootId: msg.bootId ? String(msg.bootId) : undefined,
          origin: originKey,
          clientId: msg.clientId,
          source: 'ws',
        });
      }
    } catch {}
  };

  ws.onclose = () => {
    if (isPrimary) {
      appWsConnected = false;
      if (appWs === ws) appWs = null;
      if (appWsPingTimer) {
        clearInterval(appWsPingTimer);
        appWsPingTimer = null;
      }
      if (!appWsIntentional && wsStateListeners.size > 0) {
        if (appWsReconnectTimer) clearTimeout(appWsReconnectTimer);
        appWsReconnectTimer = setTimeout(ensureAppStateWebSocket, 1400);
      }
    } else {
      sharedWsConnected = false;
      if (sharedWs === ws) sharedWs = null;
      if (sharedWsPingTimer) {
        clearInterval(sharedWsPingTimer);
        sharedWsPingTimer = null;
      }
      if (!appWsIntentional && wsStateListeners.size > 0 && sharedBridgeReachable === true) {
        if (sharedWsReconnectTimer) clearTimeout(sharedWsReconnectTimer);
        sharedWsReconnectTimer = setTimeout(ensureSharedBridgeWebSocket, 2200);
      }
    }
  };

  ws.onerror = () => {
    if (isPrimary) appWsConnected = false;
    else sharedWsConnected = false;
  };
};

const ensureSharedBridgeWebSocket = () => {
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
  const sharedOrigin = getSharedOriginUrl();
  if (!sharedOrigin || sharedBridgeReachable !== true) return;
  if (sharedWs && (sharedWs.readyState === WebSocket.OPEN || sharedWs.readyState === WebSocket.CONNECTING)) return;
  try {
    const wsUrl = sharedOrigin.replace(/^http/, 'ws') + '/ws';
    const ws = new WebSocket(wsUrl);
    sharedWs = ws;
    attachAppStateSocketHandlers(ws, sharedOrigin, false);
  } catch {}
};

const ensureAppStateWebSocket = () => {
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
  if (!appWs || (appWs.readyState !== WebSocket.OPEN && appWs.readyState !== WebSocket.CONNECTING)) {
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      appWs = ws;
      attachAppStateSocketHandlers(ws, getLocalOriginKey(), true);
    } catch {}
  }
  if (sharedBridgeReachable === true) {
    ensureSharedBridgeWebSocket();
  }
};

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && wsStateListeners.size > 0) {
      ensureAppStateWebSocket();
      [appWs, sharedWs].forEach((ws) => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: 'SYNC_REQUEST' }));
          } catch {}
        }
      });
    }
  });
}

const lastLocalPushWallTs: Record<string, number> = {};

// Real-time synchronization listener for any path (users, teams, tournaments, liveMatch)
export const syncData = <T>(path: string, onData: (data: T | null) => void): (() => void) => {
  let active = true;
  let lastAcceptedTs = 0;
  let lastFirestoreTs = 0;
  let lastLiveWsWallTs = 0;
  const lastSeqByOrigin: Record<string, number> = {};
  const lastTsByOrigin: Record<string, number> = {};
  const lastBootByOrigin: Record<string, string> = {};
  let lastDeliveredSerialized = '';
  const safePath = path.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const localOriginKey = getLocalOriginKey();

  const deliverValue = (
    data: any,
    opts: {
      source: 'cache' | 'ws' | 'sse' | 'poll' | 'broadcast' | 'firestore' | 'p2p';
      serverTs?: number;
      serverSeq?: number;
      bootId?: string;
      origin?: string;
      firestoreMs?: number;
      clientId?: string;
    }
  ) => {
    if (!active) return;
    if (opts.clientId && opts.clientId === TAB_CLIENT_ID) return;

    const normalized = data !== undefined ? data : null;
    const serialized = JSON.stringify(normalized);
    // Ignore echoes of the exact state this tab already pushed locally
    if (lastPushedSerialized[path] && serialized === lastPushedSerialized[path]) {
      return;
    }

    if (opts.source === 'ws' || opts.source === 'sse' || opts.source === 'poll') {
      const originKey = opts.origin || localOriginKey;
      const isCrossOrigin = originKey !== localOriginKey;
      const incomingSeq = Number(opts.serverSeq || 0);
      const incomingTs = Number(opts.serverTs || 0);
      const sinceLocalPush = Date.now() - (lastLocalPushWallTs[path] || 0);

      // If the server restarted with a new bootId, reset its seq/ts trackers so updates are never dropped
      if (opts.bootId && lastBootByOrigin[originKey] && lastBootByOrigin[originKey] !== opts.bootId) {
        lastSeqByOrigin[originKey] = 0;
        lastTsByOrigin[originKey] = 0;
      }
      if (opts.bootId) lastBootByOrigin[originKey] = opts.bootId;

      const prevOriginSeq = lastSeqByOrigin[originKey] || 0;
      const prevOriginTs = lastTsByOrigin[originKey] || 0;

      // Within the same server origin & bootId, rely on monotonic seq (immune to device clock skew)
      if (incomingSeq > 0 && prevOriginSeq > 0 && incomingSeq < prevOriginSeq) return;
      if (incomingSeq === 0 && incomingTs > 0 && prevOriginTs > 0 && incomingTs < prevOriginTs) return;

      // Guard against delayed polls, cross-origin echoes, or older server timestamps reverting a recent local click
      if (isCrossOrigin && sinceLocalPush < 2500) {
        return;
      }
      if (opts.source === 'poll' && sinceLocalPush < 2000) {
        return;
      }
      if (
        incomingTs > 0 &&
        lastLocalPushWallTs[path] &&
        sinceLocalPush < 2500 &&
        incomingTs < lastLocalPushWallTs[path] - 1000
      ) {
        return;
      }

      if (incomingSeq > prevOriginSeq) lastSeqByOrigin[originKey] = incomingSeq;
      if (incomingTs > prevOriginTs) lastTsByOrigin[originKey] = incomingTs;
      if (incomingTs > lastAcceptedTs) lastAcceptedTs = incomingTs;
      if (opts.source === 'ws' || opts.source === 'sse') {
        lastLiveWsWallTs = Date.now();
      }

      if (serialized === lastDeliveredSerialized) return;
      lastDeliveredSerialized = serialized;
      if (lastPushedSerialized[path] && serialized !== lastPushedSerialized[path]) {
        delete lastPushedSerialized[path];
      }
      if (MESH_CORE_PATHS.includes(path as any)) {
        meshLatestByPath[path] = { data: normalized, ts: incomingTs || Date.now() };
      }
      saveLocalAppState(path, normalized, incomingTs || Date.now());
      onData(normalized as T | null);
      return;
    }

    if (opts.source === 'broadcast') {
      if (serialized === lastDeliveredSerialized) return;
      lastDeliveredSerialized = serialized;
      if (lastPushedSerialized[path] && serialized !== lastPushedSerialized[path]) {
        delete lastPushedSerialized[path];
      }
      if (MESH_CORE_PATHS.includes(path as any)) {
        meshLatestByPath[path] = { data: normalized, ts: Date.now() };
      }
      saveLocalAppState(path, normalized, Date.now());
      onData(normalized as T | null);
      return;
    }

    if (opts.source === 'p2p') {
      const p2pTs = Number(opts.serverTs || 0);
      if (
        Date.now() - (lastLocalPushWallTs[path] || 0) < 2000 &&
        p2pTs > 0 &&
        p2pTs < (lastLocalPushWallTs[path] || 0)
      ) {
        return;
      }
      if (p2pTs > lastAcceptedTs) lastAcceptedTs = p2pTs;
      if (serialized === lastDeliveredSerialized) return;
      lastDeliveredSerialized = serialized;
      if (lastPushedSerialized[path] && serialized !== lastPushedSerialized[path]) {
        delete lastPushedSerialized[path];
      }
      meshLatestByPath[path] = { data: normalized, ts: p2pTs || Date.now() };
      saveLocalAppState(path, normalized, p2pTs || Date.now());
      onData(normalized as T | null);
      return;
    }

    if (opts.source === 'firestore') {
      const docMs = Number(opts.firestoreMs || 0);
      const nowWall = Date.now();
      // Never accept Firestore snapshots while a local write is debounced, queued, in flight, or quota-paused
      if (
        firestoreWriteTimers[path] ||
        pendingFirestorePayloads[path] !== undefined ||
        inFlightFirestoreWrites[path]
      ) {
        return;
      }
      if (nowWall < Math.max(firestoreQuotaCooldownUntil, getQuotaPauseUntil())) {
        return;
      }
      // Extended local echo guard so debounced + networked Firestore writes don't flash back old state
      if (nowWall - (lastLocalPushWallTs[path] || 0) < 3500) return;
      if (lastFirestoreWriteDoneTs[path] && nowWall - lastFirestoreWriteDoneTs[path] < 2000) return;
      // Only compare Firestore timestamps against previous Firestore timestamps (same server clock!)
      if (docMs > 0 && lastFirestoreTs > 0 && docMs < lastFirestoreTs) return;
      if (docMs > lastFirestoreTs) lastFirestoreTs = docMs;
      if (docMs > lastAcceptedTs) lastAcceptedTs = docMs;
      if (serialized === lastDeliveredSerialized) return;
      lastDeliveredSerialized = serialized;
      if (lastPushedSerialized[path] && serialized !== lastPushedSerialized[path]) {
        delete lastPushedSerialized[path];
      }
      saveLocalAppState(path, normalized, docMs || Date.now());
      onData(normalized as T | null);
    }
  };

  // Deliver cached local state immediately if available for instant paint
  const cached = loadLocalAppState(path);
  if (cached) {
    lastDeliveredSerialized = JSON.stringify(cached.data === undefined ? null : cached.data);
    onData(cached.data !== undefined ? (cached.data as T) : null);
  }

  // 1. BroadcastChannel (same-browser instant sync)
  let ch: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      ch = new BroadcastChannel(APP_STATE_CHANNEL);
      ch.onmessage = (ev) => {
        if (ev.data?.path === path) {
          deliverValue(ev.data.data ?? null, {
            source: 'broadcast',
            clientId: ev.data.clientId,
          });
        }
      };
    }
  } catch {}

  // 2. Shared WebSocket (/ws) real-time listener across all devices
  const wsHandler = (ev: AppStateEvent) => {
    deliverValue(ev.data, {
      source: ev.source,
      serverTs: ev.updatedAt,
      serverSeq: ev.seq,
      bootId: ev.bootId,
      origin: ev.origin,
      clientId: ev.clientId,
    });
  };
  if (safePath) {
    if (!wsStateListeners.has(safePath)) wsStateListeners.set(safePath, new Set());
    wsStateListeners.get(safePath)!.add(wsHandler);
    appWsIntentional = false;
    ensureAppStateWebSocket();
    if (MESH_CORE_PATHS.includes(safePath as any)) {
      ensureGlobalP2PMesh();
    }
  }

  // 3. SSE (/api/state/:path/stream) real-time backup
  let es: EventSource | null = null;
  try {
    if (typeof EventSource !== 'undefined' && safePath) {
      es = new EventSource(`/api/state/${encodeURIComponent(safePath)}/stream`);
      es.onmessage = (ev) => {
        if (!active || !ev.data) return;
        try {
          const parsed = JSON.parse(ev.data);
          deliverValue(parsed?.data ?? null, {
            source: 'sse',
            serverTs: Number(parsed?.updatedAt) || 0,
            serverSeq: Number(parsed?.seq) || 0,
            bootId: parsed?.bootId ? String(parsed.bootId) : undefined,
            origin: localOriginKey,
            clientId: parsed?.clientId,
          });
        } catch {}
      };
    }
  } catch {}

  // 4. Initial HTTP pull + smart backup poll if WebSocket is closed or cross-origin bridge WS isn't open
  const fetchRelayState = () => {
    if (!active || !safePath || typeof fetch === 'undefined') return;
    getRelayOriginsForAppState().forEach((origin) => {
      fetch(`${origin}/api/state/${encodeURIComponent(safePath)}`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((entry) => {
          if (entry && 'data' in entry) {
            deliverValue(entry.data ?? null, {
              source: 'poll',
              serverTs: Number(entry.updatedAt) || 0,
              serverSeq: Number(entry.seq) || 0,
              bootId: entry.bootId ? String(entry.bootId) : undefined,
              origin,
              clientId: entry.clientId,
            });
          }
        })
        .catch(() => {});
    });
  };
  fetchRelayState();
  const backupPollTimer = setInterval(() => {
    const isDevPreview = typeof window !== 'undefined' && window.location.hostname.startsWith('ais-dev-');
    if (!appWsConnected || (isDevPreview && sharedBridgeReachable === true && !sharedWsConnected)) {
      fetchRelayState();
    }
  }, 1500);

  // 5. Always attach Cloud Firestore live snapshot listener (cross-device source of truth)
  try {
    const docRef = doc(db, 'app_state', path);
    const unsubscribe = onSnapshot(
      docRef,
      (snapshot) => {
        if (snapshot.exists()) {
          const docData = snapshot.data();
          const docUpdatedMs = docData?.updatedAt ? (Date.parse(String(docData.updatedAt)) || 0) : 0;
          deliverValue(docData?.data ?? null, {
            source: 'firestore',
            firestoreMs: docUpdatedMs,
          });
        } else if (!lastDeliveredSerialized && lastAcceptedTs === 0) {
          onData(null);
        }
      },
      (error) => {
        if (isQuotaError(error)) {
          const pauseUntil = Date.now() + 15 * 60 * 1000;
          firestoreQuotaCooldownUntil = pauseUntil;
          setQuotaPauseUntil(pauseUntil);
          if (!quotaWarningLogged) {
            quotaWarningLogged = true;
            console.warn('Firestore daily quota reached; real-time sync continues via WebSocket & P2P WebRTC.');
          }
          return;
        }
        console.warn(`Firestore listener warning (app_state/${path}):`, error?.message || error);
      }
    );
    return () => {
      active = false;
      clearInterval(backupPollTimer);
      unsubscribe();
      if (safePath) wsStateListeners.get(safePath)?.delete(wsHandler);
      try { ch?.close(); } catch {}
      try { es?.close(); } catch {}
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `app_state/${path}`);
    return () => {
      active = false;
      clearInterval(backupPollTimer);
      if (safePath) wsStateListeners.get(safePath)?.delete(wsHandler);
      try { ch?.close(); } catch {}
      try { es?.close(); } catch {}
    };
  }
};

// Track last pushed serialized payloads and Firestore write-quota backoff window
const lastPushedSerialized: Record<string, string> = {};
const lastFirestoreSerialized: Record<string, string> = {};
const firestoreWriteTimers: Record<string, ReturnType<typeof setTimeout>> = {};
const pendingFirestorePayloads: Record<string, any> = {};
const inFlightFirestoreWrites: Record<string, boolean> = {};
const lastFirestoreWriteDoneTs: Record<string, number> = {};
let firestoreQuotaCooldownUntil = getQuotaPauseUntil();
let quotaWarningLogged = false;

const isQuotaError = (error: unknown): boolean => {
  const msg = error instanceof Error ? error.message : String(error || '');
  const code = (error as any)?.code || '';
  return (
    code === 'resource-exhausted' ||
    msg.includes('resource-exhausted') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('Quota limit exceeded') ||
    msg.includes('Quota exceeded')
  );
};

const flushFirestoreWrite = async (path: string, keepalive = false) => {
  const cleanData = pendingFirestorePayloads[path];
  if (cleanData === undefined) return;
  delete pendingFirestorePayloads[path];

  const now = Date.now();
  if (now < firestoreQuotaCooldownUntil || now < getQuotaPauseUntil()) {
    return;
  }

  const compactData = compactForFirestore(path, cleanData);
  const compactSerialized = JSON.stringify(compactData === undefined ? null : compactData);
  if (lastFirestoreSerialized[path] === compactSerialized) {
    return;
  }

  inFlightFirestoreWrites[path] = true;
  try {
    const projectId = firebaseConfig.projectId;
    const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
    const apiKey = firebaseConfig.apiKey;

    if (projectId && apiKey) {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/app_state/${encodeURIComponent(path)}?key=${encodeURIComponent(apiKey)}`;
      const body = {
        fields: {
          id: { stringValue: path.slice(0, 64) },
          updatedAt: { stringValue: new Date().toISOString() },
          data: toFirestoreValue(compactData),
        },
      };
      const resp = await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        ...(keepalive ? { keepalive: true } : {}),
      });

      if (resp.status === 429) {
        const pauseUntil = Date.now() + 2 * 60 * 1000;
        firestoreQuotaCooldownUntil = pauseUntil;
        setQuotaPauseUntil(pauseUntil);
        if (!quotaWarningLogged) {
          quotaWarningLogged = true;
          console.warn('Firestore write quota temporarily reached; continuing real-time sync via WebSocket/server relay.');
        }
        return;
      }

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        if (errText.includes('RESOURCE_EXHAUSTED') || errText.includes('Quota')) {
          const pauseUntil = Date.now() + 15 * 60 * 1000;
          firestoreQuotaCooldownUntil = pauseUntil;
          setQuotaPauseUntil(pauseUntil);
          if (!quotaWarningLogged) {
            quotaWarningLogged = true;
            console.warn('Firestore daily write quota exceeded; continuing real-time sync via WebSocket/server relay.');
          }
          return;
        }
        throw new Error(`Firestore HTTP ${resp.status}: ${errText}`);
      }
      lastFirestoreSerialized[path] = compactSerialized;
      lastFirestoreWriteDoneTs[path] = Date.now();
      return;
    }

    const docRef = doc(db, 'app_state', path);
    await setDoc(docRef, {
      id: path,
      data: compactData,
      updatedAt: new Date().toISOString()
    });
    lastFirestoreSerialized[path] = compactSerialized;
    lastFirestoreWriteDoneTs[path] = Date.now();
  } catch (error) {
    if (isQuotaError(error)) {
      const pauseUntil = Date.now() + 15 * 60 * 1000;
      firestoreQuotaCooldownUntil = pauseUntil;
      setQuotaPauseUntil(pauseUntil);
      if (!quotaWarningLogged) {
        quotaWarningLogged = true;
        console.warn('Firestore quota reached; continuing real-time sync via WebSocket/server relay.');
      }
      return;
    }
    console.warn(`Cloud sync warning (app_state/${path}):`, error instanceof Error ? error.message : error);
  } finally {
    delete inFlightFirestoreWrites[path];
  }
};

// Real-time data push: instant via BroadcastChannel + WebSocket + HTTP relay, debounced & compact for Firestore
export const pushData = async (path: string, data: any): Promise<void> => {
  const serialized = JSON.stringify(data === undefined ? null : data);
  if (lastPushedSerialized[path] === serialized) {
    return;
  }
  lastPushedSerialized[path] = serialized;

  const cleanData = JSON.parse(serialized);
  const nowTs = Date.now();
  lastLocalPushWallTs[path] = nowTs;
  saveLocalAppState(path, cleanData, nowTs);

  // 1. Instant same-browser sync
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(APP_STATE_CHANNEL);
      ch.postMessage({ path, data: cleanData, ts: nowTs, clientId: TAB_CLIENT_ID });
      ch.close();
    }
  } catch {}

  const safePath = path.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

  // 2. Instant WebSocket push (<50ms) across connected devices (local + shared ais-pre bridge)
  if (safePath) {
    ensureAppStateWebSocket();
    const wsMsg = JSON.stringify({
      type: 'UPDATE',
      path: safePath,
      data: cleanData,
      clientId: TAB_CLIENT_ID,
    });
    [appWs, sharedWs].forEach((ws) => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(wsMsg);
        } catch {}
      }
    });
    // 2b. Instant P2P WebRTC Mesh broadcast across devices/origins (0 Firestore quota!)
    if (MESH_CORE_PATHS.includes(safePath as any)) {
      ensureGlobalP2PMesh();
      broadcastMeshUpdate(safePath, cleanData, nowTs);
    }
  }

  // 3. HTTP server relay push (ensures persistence on server + SSE + cross-origin ais-pre bridge)
  if (safePath && typeof window !== 'undefined' && typeof fetch !== 'undefined') {
    getRelayOriginsForAppState().forEach((origin) => {
      fetch(`${origin}/api/state/${encodeURIComponent(safePath)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: cleanData, clientId: TAB_CLIENT_ID }),
      }).catch(() => {});
    });
  }

  // 4. Debounced & compact Firestore cloud write (conserves free-tier daily write quota; WS/P2P stay instant)
  pendingFirestorePayloads[path] = cleanData;
  if (firestoreWriteTimers[path]) clearTimeout(firestoreWriteTimers[path]);
  const debounceMs = path === 'liveMatch' ? 800 : 1200;
  firestoreWriteTimers[path] = setTimeout(() => {
    delete firestoreWriteTimers[path];
    flushFirestoreWrite(path).catch(() => {});
  }, debounceMs);
};

const flushAllPendingFirestoreWrites = (keepalive = false) => {
  Object.keys(firestoreWriteTimers).forEach((k) => {
    clearTimeout(firestoreWriteTimers[k]);
    delete firestoreWriteTimers[k];
  });
  Object.keys(pendingFirestorePayloads).forEach((k) => {
    flushFirestoreWrite(k, keepalive).catch(() => {});
  });
};

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    flushAllPendingFirestoreWrites(true);
  });
}

export const getCloudSyncStatus = (): CloudSyncStatus => {
  const projectId = firebaseConfig.projectId || '';
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const pauseUntil = Math.max(firestoreQuotaCooldownUntil, getQuotaPauseUntil());
  return {
    wsConnected: appWsConnected,
    firestoreQuotaPaused: Date.now() < pauseUntil,
    quotaPauseUntil: pauseUntil,
    projectId,
    databaseId,
    upgradeUrl: `https://console.firebase.google.com/project/${encodeURIComponent(projectId)}/firestore/databases/${encodeURIComponent(databaseId)}/data?openUpgradeDialog=true`,
  };
};

// Reset cloud data to initial defaults
export const resetCloudData = async (defaultUsers: any[]): Promise<void> => {
  try {
    await pushData('tournaments', []);
    await pushData('teams', []);
    await pushData('liveMatch', null);
    await pushData('users', defaultUsers);
    flushAllPendingFirestoreWrites(false);
    console.log('Cloud data reset successfully');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'app_state/reset');
  }
};

// Config helpers
export const loadConfig = () => {
  return {
    config: firebaseConfig,
    organizationId: firebaseConfig.projectId
  };
};

export const saveConfig = (_config: any, _organizationId: string) => {
  // Auto-configured by Firestore setup
};

export const generateSyncLink = (_config?: any, _organizationId?: string) => {
  return window.location.origin;
};

export const checkForSyncLink = () => {
  return null;
};

// --- CROSS-PAGE CODE SYNC (SCOREBOARD & ROULETTE) ---
export const isHttpUrl = (raw: string): boolean => {
  return /^https?:\/\//i.test((raw || '').trim());
};

export const extractSyncCodeFromUrl = (raw: string): string | null => {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  if (trimmed.includes('http') || trimmed.includes('?') || trimmed.includes('#')) {
    try {
      const urlObj = new URL(trimmed.startsWith('http') ? trimmed : `${window.location.origin}/${trimmed.replace(/^\//, '')}`);
      const paramCode =
        urlObj.searchParams.get('syncScore') ||
        urlObj.searchParams.get('scoreCode') ||
        urlObj.searchParams.get('marcador') ||
        urlObj.searchParams.get('ruleta') ||
        urlObj.searchParams.get('roulette') ||
        urlObj.searchParams.get('code') ||
        urlObj.searchParams.get('sync') ||
        urlObj.searchParams.get('id') ||
        urlObj.searchParams.get('room') ||
        urlObj.searchParams.get('sala') ||
        urlObj.searchParams.get('wheel') ||
        urlObj.searchParams.get('session');
      if (paramCode) {
        return paramCode.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40).toUpperCase() || null;
      }
      if (urlObj.hash && urlObj.hash.length > 1) {
        const hashVal = urlObj.hash.replace(/^#/, '');
        const hashMatch = hashVal.match(/(?:syncScore|ruleta|roulette|code|sync)=([^&]+)/i);
        const rawHash = hashMatch ? hashMatch[1] : hashVal;
        const cleanHash = rawHash.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40).toUpperCase();
        if (cleanHash && cleanHash.length >= 3) return cleanHash;
      }
      // If it's a pure external webpage URL with no sync param, do not fabricate a code from domain name
      if (isHttpUrl(trimmed)) {
        const segments = urlObj.pathname.split('/').filter(Boolean);
        const lastSeg = segments[segments.length - 1] || '';
        if (/^(MRC|RUL)-[A-Z0-9_-]{3,}$/i.test(lastSeg)) {
          return lastSeg.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40).toUpperCase();
        }
        return null;
      }
    } catch {
      if (isHttpUrl(trimmed)) return null;
    }
  }
  const normalized = trimmed
    .replace(/^(SCORE_SYNC_|ROULETTE_SYNC_)/i, '')
    .replace(/^(MRC|RUL)\s+([A-Z0-9_-]{3,})$/i, '$1-$2')
    .replace(/^(MRC|RUL)([A-Z0-9]{4,})$/i, '$1-$2');
  const clean = normalized.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40).toUpperCase();
  return clean || null;
};

export const sanitizeSyncCode = (raw: string): string => {
  return extractSyncCodeFromUrl(raw) || '';
};

export const getShareableOrigins = (): { currentOrigin: string; sharedOrigin: string; isDevPreview: boolean } => {
  if (typeof window === 'undefined') {
    return { currentOrigin: '', sharedOrigin: '', isDevPreview: false };
  }
  const currentOrigin = window.location.origin;
  const isDevPreview = window.location.hostname.startsWith('ais-dev-');
  const sharedOrigin = isDevPreview
    ? currentOrigin.replace('://ais-dev-', '://ais-pre-')
    : currentOrigin;
  return { currentOrigin, sharedOrigin, isDevPreview };
};

export const generateShortSyncCode = (prefix: string = 'MRC'): string => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${prefix}-${suffix}`;
};

const safeLogoForCloud = (logo?: string): string | undefined => {
  if (!logo) return undefined;
  // Avoid exceeding Firestore 1MB doc limit if someone uploaded an uncompressed raw image
  if (logo.startsWith('data:') && logo.length > 220000) return undefined;
  return logo;
};

const lastScoreSyncSignature: Record<string, string> = {};

interface ScorePeerPublisher {
  peer: Peer;
  hostPeerId: string;
  connections: Set<DataConnection>;
  latestPayload: any;
}
const scorePeerPublishers: Record<string, ScorePeerPublisher> = {};
const scoreHostListeners: Record<string, Set<(hostId: string) => void>> = {};

export const onScoreHostPeerId = (code: string, cb: (hostId: string) => void): (() => void) => {
  const cleanCode = sanitizeSyncCode(code);
  if (!cleanCode) return () => {};
  if (!scoreHostListeners[cleanCode]) scoreHostListeners[cleanCode] = new Set();
  scoreHostListeners[cleanCode].add(cb);
  const existing = scorePeerPublishers[cleanCode];
  if (existing?.hostPeerId) cb(existing.hostPeerId);
  return () => {
    scoreHostListeners[cleanCode]?.delete(cb);
  };
};

export const getActiveScoreHostPeerId = (code: string): string => {
  const cleanCode = sanitizeSyncCode(code);
  return (cleanCode && scorePeerPublishers[cleanCode]?.hostPeerId) || '';
};

const notifyScoreHostListeners = (cleanCode: string, hostId: string) => {
  scoreHostListeners[cleanCode]?.forEach((cb) => {
    try { cb(hostId); } catch {}
  });
};

// Shared lightweight WebSocket publisher for /ws
let sharedSyncWs: WebSocket | null = null;
let sharedSyncWsConnecting = false;
const getPublisherWs = (): WebSocket | null => {
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return null;
  if (sharedSyncWs && sharedSyncWs.readyState === WebSocket.OPEN) return sharedSyncWs;
  if (sharedSyncWsConnecting) return null;
  try {
    sharedSyncWsConnecting = true;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    sharedSyncWs = ws;
    ws.onopen = () => { sharedSyncWsConnecting = false; };
    ws.onclose = () => {
      sharedSyncWsConnecting = false;
      if (sharedSyncWs === ws) sharedSyncWs = null;
    };
    ws.onerror = () => { sharedSyncWsConnecting = false; };
  } catch {
    sharedSyncWsConnecting = false;
  }
  return sharedSyncWs;
};

const broadcastToScorePeer = (cleanCode: string, payload: any): string => {
  if (typeof window === 'undefined' || !cleanCode) return '';
  const existing = scorePeerPublishers[cleanCode];
  if (existing && !existing.peer.destroyed) {
    existing.latestPayload = payload;
    existing.connections.forEach((conn) => {
      try {
        if (conn.open) conn.send({ type: 'SCORE_SYNC', data: payload });
      } catch {}
    });
    return existing.hostPeerId;
  }

  try {
    const peer = new Peer(PEER_CONFIG);
    const entry: ScorePeerPublisher = {
      peer,
      hostPeerId: '',
      connections: new Set(),
      latestPayload: payload,
    };
    scorePeerPublishers[cleanCode] = entry;

    peer.on('open', (id) => {
      entry.hostPeerId = id;
      if (entry.latestPayload) {
        entry.latestPayload = { ...entry.latestPayload, hostPeerId: id };
      }
      notifyScoreHostListeners(cleanCode, id);
      // Push updated hostPeerId to server room so subscribers can discover it by code
      const { currentOrigin, sharedOrigin } = getShareableOrigins();
      Array.from(new Set([currentOrigin, sharedOrigin].filter(Boolean))).forEach((origin) => {
        if (!entry.latestPayload) return;
        fetch(`${origin}/api/sync/score/${encodeURIComponent(cleanCode)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Skip-Firestore': '1' },
          body: JSON.stringify(entry.latestPayload),
        }).catch(() => {});
      });
    });

    peer.on('connection', (conn) => {
      entry.connections.add(conn);
      const sendLatest = () => {
        try {
          if (conn.open && entry.latestPayload) {
            conn.send({ type: 'SCORE_SYNC', data: entry.latestPayload });
          }
        } catch {}
      };
      conn.on('open', sendLatest);
      conn.on('data', (msg: any) => {
        if (msg?.type === 'REQUEST_SCORE') {
          sendLatest();
        }
      });
      conn.on('close', () => entry.connections.delete(conn));
      conn.on('error', () => entry.connections.delete(conn));
    });

    peer.on('disconnected', () => {
      if (!peer.destroyed) {
        try { peer.reconnect(); } catch {}
      }
    });

    peer.on('error', () => {
      if (peer.destroyed) {
        delete scorePeerPublishers[cleanCode];
      }
    });
  } catch {}
  return '';
};

export const publishScoreSync = async (
  code: string,
  payload: any,
  webhookUrl?: string
): Promise<{ ok: boolean; error?: string; hostPeerId?: string }> => {
  const cleanCode = sanitizeSyncCode(code);
  if (!cleanCode) return { ok: false, error: 'Código inválido' };
  const docId = `score_sync_${cleanCode}`;
  const contentWithoutTs = {
    ...payload,
    code: cleanCode,
    tournamentLogo: safeLogoForCloud(payload?.tournamentLogo),
    teamA: payload?.teamA ? { ...payload.teamA, logoUrl: safeLogoForCloud(payload.teamA.logoUrl) } : payload?.teamA,
    teamB: payload?.teamB ? { ...payload.teamB, logoUrl: safeLogoForCloud(payload.teamB.logoUrl) } : payload?.teamB,
  };
  delete contentWithoutTs.updatedAt;
  const sig = JSON.stringify(contentWithoutTs);

  const hostPeerId = broadcastToScorePeer(cleanCode, {
    ...contentWithoutTs,
    updatedAt: payload?.updatedAt || Date.now(),
  });

  const safePayload = {
    ...contentWithoutTs,
    ...(hostPeerId ? { hostPeerId } : {}),
    updatedAt: payload?.updatedAt || Date.now(),
  };

  if (lastScoreSyncSignature[cleanCode] === sig) {
    return { ok: true, hostPeerId };
  }
  lastScoreSyncSignature[cleanCode] = sig;

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(`jsport_score_${cleanCode}`);
      ch.postMessage(safePayload);
      ch.close();
    }
  } catch {}

  const ws = getPublisherWs();
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify({ type: 'SYNC_SCORE', code: cleanCode, data: safePayload }));
    } catch {}
  }

  const { currentOrigin, sharedOrigin } = getShareableOrigins();
  const postOrigins = Array.from(new Set([currentOrigin, sharedOrigin].filter(Boolean)));
  postOrigins.forEach((origin) => {
    try {
      fetch(`${origin}/api/sync/score/${encodeURIComponent(cleanCode)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Skip-Firestore': '1' },
        body: JSON.stringify(safePayload),
      }).catch(() => {});
    } catch {}
  });

  if (webhookUrl && isHttpUrl(webhookUrl)) {
    const trimmedHook = webhookUrl.trim();
    // Server-side proxy avoids CORS blocks on external websites
    if (currentOrigin) {
      fetch(`${currentOrigin}/api/sync/push-external`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUrl: trimmedHook, payload: safePayload }),
      }).catch(() => {});
    }
  }

  // Push to Firestore silently in background when quota is available; do not block live sync status
  pushData(docId, safePayload).catch(() => {});
  return { ok: true, hostPeerId };
};

export const subscribeScoreSync = <T>(
  code: string,
  onData: (data: T | null) => void,
  hostPeerIdHint?: string
): (() => void) => {
  const cleanCode = sanitizeSyncCode(code);
  const rawId = (code || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!cleanCode && !rawId) return () => {};
  let active = true;
  let lastTs = 0;
  let discoveredHostPeerId = (hostPeerIdHint || '').trim();
  let connectToHostFn: ((targetId: string) => void) | null = null;

  const deliver = (candidate: any) => {
    if (!active || !candidate || typeof candidate !== 'object' || candidate.error) return;
    if (candidate.hostPeerId && typeof candidate.hostPeerId === 'string' && candidate.hostPeerId !== discoveredHostPeerId) {
      discoveredHostPeerId = candidate.hostPeerId;
      connectToHostFn?.(discoveredHostPeerId);
    }
    const rawTs = candidate.updatedAt;
    const ts = typeof rawTs === 'number' ? rawTs : (rawTs ? Date.parse(String(rawTs)) || 0 : 0);
    if (ts && ts < lastTs) return;
    if (ts) lastTs = ts;
    onData(candidate as T);
  };

  const unsubPrefixed = cleanCode
    ? syncData<T>(`score_sync_${cleanCode}`, (data) => {
        if (data) deliver(data);
      })
    : () => {};

  const unsubDirect = rawId && rawId !== `score_sync_${cleanCode}`
    ? syncData<T>(rawId, (data) => {
        if (data) deliver(data);
      })
    : () => {};

  let ch: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== 'undefined' && cleanCode) {
      ch = new BroadcastChannel(`jsport_score_${cleanCode}`);
      ch.onmessage = (ev) => {
        if (ev.data) deliver(ev.data);
      };
    }
  } catch {}

  let ws: WebSocket | null = null;
  try {
    if (typeof window !== 'undefined' && typeof WebSocket !== 'undefined' && cleanCode) {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      ws.onopen = () => {
        try {
          ws?.send(JSON.stringify({ type: 'SUBSCRIBE_SCORE', code: cleanCode }));
        } catch {}
      };
      ws.onmessage = (ev) => {
        if (!active || !ev.data) return;
        try {
          const parsed = JSON.parse(String(ev.data));
          if (parsed?.type === 'SYNC_SCORE' && sanitizeSyncCode(parsed.code || '') === cleanCode && parsed.data) {
            deliver(parsed.data);
          }
        } catch {}
      };
    }
  } catch {}

  let es: EventSource | null = null;
  try {
    if (typeof EventSource !== 'undefined' && cleanCode) {
      es = new EventSource(`/api/sync/score/${encodeURIComponent(cleanCode)}/stream`);
      es.onmessage = (ev) => {
        if (!active || !ev.data) return;
        try {
          deliver(JSON.parse(ev.data));
        } catch {}
      };
    }
  } catch {}

  const { currentOrigin, sharedOrigin } = getShareableOrigins();
  const pollOrigins = Array.from(new Set([currentOrigin, sharedOrigin].filter(Boolean)));

  const fetchLatest = () => {
    if (!cleanCode) return;
    pollOrigins.forEach((origin) => {
      fetch(`${origin}/api/sync/score/${encodeURIComponent(cleanCode)}`, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(d => { if (d) deliver(d); })
        .catch(() => {});
    });
  };
  fetchLatest();
  const pollTimer = setInterval(fetchLatest, 2000);

  // Cross-origin P2P WebRTC DataChannel subscriber (atraviesa páginas externas / iframes / ais-pre <-> ais-dev)
  let subscriberPeer: Peer | null = null;
  let activeConn: DataConnection | null = null;
  let connectedTargetId = '';
  let lastScoreDialAt = 0;
  let scoreBackoffMs = 4000;
  let peerRetryTimer: ReturnType<typeof setTimeout> | null = null;

  if (typeof window !== 'undefined' && cleanCode) {
    const scheduleScoreRetry = () => {
      if (!active) return;
      if (peerRetryTimer) clearTimeout(peerRetryTimer);
      const wait = scoreBackoffMs;
      scoreBackoffMs = Math.min(45000, scoreBackoffMs * 2);
      peerRetryTimer = setTimeout(() => connectToPublisher(), wait);
    };

    const connectToPublisher = (explicitId?: string) => {
      if (!active || !subscriberPeer || subscriberPeer.destroyed || !subscriberPeer.open) return;
      const targetPeerId = explicitId || discoveredHostPeerId || getScorePeerId(cleanCode);
      if (!targetPeerId) return;
      if (activeConn && connectedTargetId === targetPeerId) {
        if (activeConn.open) return;
        if (Date.now() - lastScoreDialAt < 10000) return;
      }
      if (activeConn) {
        safeCloseDataConn(activeConn);
        activeConn = null;
      }
      connectedTargetId = targetPeerId;
      lastScoreDialAt = Date.now();
      try {
        const conn = subscriberPeer.connect(targetPeerId, { reliable: true });
        activeConn = conn;
        conn.on('open', () => {
          scoreBackoffMs = 4000;
          try { conn.send({ type: 'REQUEST_SCORE', code: cleanCode }); } catch {}
        });
        conn.on('data', (msg: any) => {
          if (msg && msg.type === 'SCORE_SYNC' && msg.data) {
            deliver(msg.data);
          } else if (msg && typeof msg === 'object' && 'scoreA' in msg) {
            deliver(msg);
          }
        });
        conn.on('close', () => {
          if (activeConn === conn) {
            safeCloseDataConn(conn);
            activeConn = null;
          }
          scheduleScoreRetry();
        });
        conn.on('error', () => {
          if (activeConn === conn) {
            safeCloseDataConn(conn);
            activeConn = null;
          }
        });
      } catch {
        scheduleScoreRetry();
      }
    };
    connectToHostFn = connectToPublisher;

    try {
      subscriberPeer = new Peer(PEER_CONFIG);
      subscriberPeer.on('open', () => {
        connectToPublisher();
      });
      subscriberPeer.on('error', (err: any) => {
        if (err?.type === 'peer-unavailable' && activeConn) {
          safeCloseDataConn(activeConn);
          activeConn = null;
        }
        scheduleScoreRetry();
      });
    } catch {}
  }

  return () => {
    active = false;
    clearInterval(pollTimer);
    if (peerRetryTimer) clearTimeout(peerRetryTimer);
    unsubPrefixed();
    unsubDirect();
    try { ch?.close(); } catch {}
    try { ws?.close(); } catch {}
    try { es?.close(); } catch {}
    safeCloseDataConn(activeConn);
    try { subscriberPeer?.destroy(); } catch {}
  };
};

export const publishRouletteSync = async (code: string, payload: any): Promise<{ ok: boolean; error?: string }> => {
  const cleanCode = sanitizeSyncCode(code);
  if (!cleanCode) return { ok: false, error: 'Código inválido' };
  const docId = `roulette_sync_${cleanCode}`;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(`jsport_roulette_${cleanCode}`);
      ch.postMessage(payload);
      ch.close();
    }
  } catch {}
  try {
    fetch(`/api/sync/roulette/${encodeURIComponent(cleanCode)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Skip-Firestore': '1' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  } catch {}
  try {
    await pushData(docId, payload);
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Error al sincronizar ruleta' };
  }
};

export const subscribeRouletteSync = <T>(code: string, onData: (data: T | null) => void): (() => void) => {
  const cleanCode = sanitizeSyncCode(code);
  const rawId = (code || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!cleanCode && !rawId) return () => {};
  let active = true;

  const unsubPrefixed = cleanCode
    ? syncData<T>(`roulette_sync_${cleanCode}`, (data) => {
        if (active && data) onData(data);
      })
    : () => {};

  const unsubDirect = rawId && rawId !== `roulette_sync_${cleanCode}`
    ? syncData<T>(rawId, (data) => {
        if (active && data) onData(data);
      })
    : () => {};

  let ch: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== 'undefined' && cleanCode) {
      ch = new BroadcastChannel(`jsport_roulette_${cleanCode}`);
      ch.onmessage = (ev) => {
        if (active && ev.data) onData(ev.data as T);
      };
    }
  } catch {}

  let es: EventSource | null = null;
  try {
    if (typeof EventSource !== 'undefined' && cleanCode) {
      es = new EventSource(`/api/sync/roulette/${encodeURIComponent(cleanCode)}/stream`);
      es.onmessage = (ev) => {
        if (!active || !ev.data) return;
        try {
          onData(JSON.parse(ev.data) as T);
        } catch {}
      };
    }
  } catch {}

  const fetchLatest = () => {
    if (!active || !cleanCode) return;
    fetch(`/api/sync/roulette/${encodeURIComponent(cleanCode)}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (active && d) onData(d as T); })
      .catch(() => {});
  };
  fetchLatest();
  const pollTimer = setInterval(fetchLatest, 2500);

  return () => {
    active = false;
    unsubPrefixed();
    unsubDirect();
    clearInterval(pollTimer);
    try { ch?.close(); } catch {}
    try { es?.close(); } catch {}
  };
};

export interface ExternalRouletteResponse {
  kind: 'json' | 'html' | 'image' | 'error';
  frameAllowed?: boolean;
  title?: string;
  imageUrl?: string;
  winner?: string | null;
  selectedPerson?: string | null;
  selectedStatus?: 'eliminado' | 'ganador' | null;
  eliminated?: string[];
  isSpinning?: boolean;
  items?: string[];
  data?: any;
}

export const fetchExternalRouletteData = async (url: string): Promise<ExternalRouletteResponse> => {
  if (!isHttpUrl(url)) return { kind: 'error' };
  if (/\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(url.trim())) {
    return { kind: 'image', frameAllowed: true, imageUrl: url.trim() };
  }
  try {
    const proxy = await fetch(`/api/sync/fetch-external?url=${encodeURIComponent(url)}`);
    if (proxy.ok) {
      const res = await proxy.json();
      return {
        kind: res.kind || 'html',
        frameAllowed: typeof res.frameAllowed === 'boolean' ? res.frameAllowed : true,
        title: res.title,
        imageUrl: res.imageUrl,
        winner: res.winner ?? null,
        selectedPerson: res.selectedPerson ?? res.winner ?? null,
        selectedStatus: res.selectedStatus ?? null,
        eliminated: Array.isArray(res.eliminated) ? res.eliminated : undefined,
        isSpinning: Boolean(res.isSpinning),
        items: Array.isArray(res.items) ? res.items : undefined,
        data: res.data,
      };
    }
  } catch {}
  try {
    const direct = await fetch(url, { headers: { Accept: 'application/json' } });
    const ct = direct.headers.get('content-type') || '';
    if (direct.ok && ct.includes('application/json')) {
      const jsonData = await direct.json();
      const rawElim = jsonData?.eliminated ?? jsonData?.eliminados ?? jsonData?.discarded;
      return {
        kind: 'json',
        frameAllowed: true,
        data: jsonData,
        title: jsonData?.title || jsonData?.name,
        imageUrl: jsonData?.imageUrl || jsonData?.image || jsonData?.wheelImage,
        winner: jsonData?.winner || jsonData?.ganador || null,
        selectedPerson: jsonData?.selected || jsonData?.elegido || jsonData?.result || jsonData?.winner || null,
        selectedStatus: (jsonData?.isEliminated || jsonData?.eliminatedNow) ? 'eliminado' : (jsonData?.winner || jsonData?.ganador ? 'ganador' : null),
        eliminated: Array.isArray(rawElim) ? rawElim.map(String) : undefined,
        isSpinning: Boolean(jsonData?.isSpinning || jsonData?.spinning),
      };
    }
  } catch {}
  return { kind: 'html', frameAllowed: true };
};

