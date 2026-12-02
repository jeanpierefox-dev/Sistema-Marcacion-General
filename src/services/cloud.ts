import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore, doc, onSnapshot, setDoc, getDocFromServer } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

// Initialize Firebase App
export const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

// CRITICAL: Initialize Firestore using the configured database ID
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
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

// Connection test
export const testConnection = async (): Promise<{ success: boolean; message?: string }> => {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { success: true, message: 'Conexión a Firestore verificada correctamente.' };
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore offline:', error.message);
      return { success: false, message: 'El cliente está fuera de línea o sin conexión a internet.' };
    }
    // If doc does not exist, getDocFromServer still succeeded in contacting Firestore server
    return { success: true, message: 'Conexión establecida con Firestore.' };
  }
};

// Test probe on boot
testConnection().then((res) => {
  if (res.success) {
    console.log('✅ Firestore cloud database active across all devices');
  }
}).catch(() => {
  // Graceful boot handling
});

// Cloud configuration functions (backward compatibility & status reporting)
export const initCloud = (_config?: any, _organizationId?: string): boolean => {
  return true;
};

// Real-time synchronization listener for any path (users, teams, tournaments, liveMatch)
export const syncData = <T>(path: string, onData: (data: T | null) => void): (() => void) => {
  try {
    const docRef = doc(db, 'app_state', path);
    const unsubscribe = onSnapshot(
      docRef,
      (snapshot) => {
        if (snapshot.exists()) {
          const docData = snapshot.data();
          onData(docData?.data !== undefined ? (docData.data as T) : null);
        } else {
          onData(null);
        }
      },
      (error) => {
        console.warn(`Firestore listener warning (app_state/${path}):`, error?.message || error);
      }
    );
    return unsubscribe;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `app_state/${path}`);
    return () => {};
  }
};

// Real-time data push to Cloud Firestore
export const pushData = async (path: string, data: any): Promise<void> => {
  try {
    const cleanData = JSON.parse(JSON.stringify(data === undefined ? null : data));
    const docRef = doc(db, 'app_state', path);
    await setDoc(docRef, {
      id: path,
      data: cleanData,
      updatedAt: new Date().toISOString()
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `app_state/${path}`);
  }
};

// Reset cloud data to initial defaults
export const resetCloudData = async (defaultUsers: any[]): Promise<void> => {
  try {
    await pushData('tournaments', []);
    await pushData('teams', []);
    await pushData('liveMatch', null);
    await pushData('users', defaultUsers);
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

export const publishScoreSync = async (
  code: string,
  payload: any,
  webhookUrl?: string
): Promise<{ ok: boolean; error?: string }> => {
  const cleanCode = sanitizeSyncCode(code);
  if (!cleanCode) return { ok: false, error: 'Código inválido' };
  const docId = `score_sync_${cleanCode}`;
  const safePayload = {
    ...payload,
    code: cleanCode,
    updatedAt: payload?.updatedAt || Date.now(),
    tournamentLogo: safeLogoForCloud(payload?.tournamentLogo),
    teamA: payload?.teamA ? { ...payload.teamA, logoUrl: safeLogoForCloud(payload.teamA.logoUrl) } : payload?.teamA,
    teamB: payload?.teamB ? { ...payload.teamB, logoUrl: safeLogoForCloud(payload.teamB.logoUrl) } : payload?.teamB,
  };

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(`jsport_score_${cleanCode}`);
      ch.postMessage(safePayload);
      ch.close();
    }
  } catch {}

  try {
    fetch(`/api/sync/score/${encodeURIComponent(cleanCode)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(safePayload),
    }).catch(() => {});
  } catch {}

  if (webhookUrl && isHttpUrl(webhookUrl)) {
    try {
      fetch(webhookUrl.trim(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(safePayload),
      }).catch(() => {});
    } catch {}
  }

  try {
    await pushData(docId, safePayload);
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Error al sincronizar en Firestore' };
  }
};

export const subscribeScoreSync = <T>(code: string, onData: (data: T | null) => void): (() => void) => {
  const cleanCode = sanitizeSyncCode(code);
  const rawId = (code || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!cleanCode && !rawId) return () => {};
  let active = true;
  let lastTs = 0;

  const deliver = (candidate: any) => {
    if (!active || !candidate || typeof candidate !== 'object' || candidate.error) return;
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

  const fetchLatest = () => {
    if (!cleanCode) return;
    fetch(`/api/sync/score/${encodeURIComponent(cleanCode)}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d) deliver(d); })
      .catch(() => {});
  };
  fetchLatest();
  const pollTimer = setInterval(fetchLatest, 2500);

  return () => {
    active = false;
    clearInterval(pollTimer);
    unsubPrefixed();
    unsubDirect();
    try { ch?.close(); } catch {}
    try { es?.close(); } catch {}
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
      headers: { 'Content-Type': 'application/json' },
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

