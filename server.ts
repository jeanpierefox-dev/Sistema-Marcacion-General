import express from "express";
import { createServer as createViteServer } from "vite";
import { WebSocketServer, WebSocket } from "ws";
import http from "http";
import path from "path";
import fs from "fs";

function loadFirebaseConfig(): { projectId?: string; firestoreDatabaseId?: string } {
  try {
    const raw = fs.readFileSync(path.resolve("firebase-applet-config.json"), "utf8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

const fbConfig = loadFirebaseConfig();
const FB_PROJECT_ID = fbConfig.projectId || "";
const FB_DATABASE_ID = fbConfig.firestoreDatabaseId || "(default)";
const FB_BASE_URL = FB_PROJECT_ID
  ? `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FB_PROJECT_ID)}/databases/${encodeURIComponent(FB_DATABASE_ID)}/documents/app_state`
  : "";

function fromFirestoreValue(val: any): any {
  if (!val || typeof val !== "object") return undefined;
  if ("nullValue" in val) return null;
  if ("booleanValue" in val) return Boolean(val.booleanValue);
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return Number(val.doubleValue);
  if ("stringValue" in val) return String(val.stringValue);
  if ("timestampValue" in val) return String(val.timestampValue);
  if ("arrayValue" in val) {
    const values = val.arrayValue?.values || [];
    return values.map(fromFirestoreValue);
  }
  if ("mapValue" in val) {
    const fields = val.mapValue?.fields || {};
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(fields)) {
      const decoded = fromFirestoreValue(v);
      if (decoded !== undefined) out[k] = decoded;
    }
    return out;
  }
  return undefined;
}

function toFirestoreValue(val: any): any {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === "string") return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === "object") {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

let serverReadPausedUntil = 0;

async function readFirestoreAppStateWithMeta(docId: string): Promise<{ data: any; updatedAtMs: number } | null> {
  if (!FB_BASE_URL || !docId || Date.now() < serverReadPausedUntil) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const resp = await fetch(`${FB_BASE_URL}/${encodeURIComponent(docId)}`, { signal: controller.signal });
    if (resp.status === 429) {
      serverReadPausedUntil = Date.now() + 20 * 60 * 1000;
      console.warn("Firestore daily read quota reached; pausing server Firestore reads for 20m (WebSocket/P2P live sync remains active).");
      return null;
    }
    if (!resp.ok) return null;
    const json: any = await resp.json();
    const dataField = json?.fields?.data;
    if (!dataField) return null;
    const rawUpdated = json?.fields?.updatedAt?.stringValue || json?.fields?.updatedAt?.timestampValue || json?.updateTime || "";
    const parsedMs = rawUpdated ? Date.parse(String(rawUpdated)) : 0;
    return {
      data: fromFirestoreValue(dataField),
      updatedAtMs: Number.isFinite(parsedMs) && parsedMs > 0 ? parsedMs : Date.now(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function readFirestoreAppState(docId: string): Promise<any | null> {
  const res = await readFirestoreAppStateWithMeta(docId);
  return res ? res.data : null;
}

let serverWritePausedUntil = 0;

async function writeFirestoreAppState(docId: string, data: any): Promise<boolean> {
  if (!FB_BASE_URL || !docId || Date.now() < serverWritePausedUntil) return false;
  try {
    const cleanData = JSON.parse(JSON.stringify(data === undefined ? null : data));
    const body = {
      fields: {
        id: { stringValue: docId.slice(0, 64) },
        updatedAt: { stringValue: new Date().toISOString() },
        data: toFirestoreValue(cleanData),
      },
    };
    const resp = await fetch(`${FB_BASE_URL}/${encodeURIComponent(docId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (resp.status === 429) {
      serverWritePausedUntil = Date.now() + 30 * 60 * 1000;
      return false;
    }
    return resp.ok;
  } catch {
    return false;
  }
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Create HTTP server
  const server = http.createServer(app);

  // WebSocket Server on dedicated /ws path (noServer avoids aborting other upgrade requests)
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    try {
      const pathname = new URL(req.url || '/', 'http://localhost').pathname;
      if (pathname === '/ws') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      }
    } catch {
      try { socket.destroy(); } catch {}
    }
  });

  // Persistent disk backup for server restarts + in-memory appStateRooms
  const SERVER_BOOT_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const STATE_CACHE_FILE = path.join("/tmp", "jsport_app_state_cache.json");
  const appStateRooms: Record<string, { data: any; updatedAt: number; seq: number; bootId?: string; clientId?: string }> = {};
  const appStateSeq: Record<string, number> = {};
  const lastLocalRoomWriteAt: Record<string, number> = {};
  const appStateSse: Record<string, Set<express.Response>> = {};
  const lastHydrateCheck: Record<string, number> = {};
  const hydratingRooms = new Map<string, Promise<{ data: any; updatedAt: number; seq: number; bootId?: string; clientId?: string } | null>>();
  const varChallengeClips: Record<string, { challenge: any; updatedAt: number }> = {};
  const varChallengeLiveFrames: Record<string, { frameDataUrl: string; updatedAt: number }> = {};
  const varHighlightVideos: Record<
    string,
    { buffer: Buffer; contentType: string; fileName: string; highlightId: string; updatedAt: number }
  > = {};

  let state: any = {
    users: [],
    teams: [],
    tournaments: [],
    liveMatch: null,
  };

  try {
    if (fs.existsSync(STATE_CACHE_FILE)) {
      const rawCache = fs.readFileSync(STATE_CACHE_FILE, "utf8");
      const parsedCache = JSON.parse(rawCache);
      if (parsedCache && typeof parsedCache === "object") {
        for (const [k, v] of Object.entries<any>(parsedCache)) {
          if (v && typeof v === "object" && "data" in v) {
            const loadedSeq = Number(v.seq) || 1;
            appStateSeq[k] = loadedSeq;
            appStateRooms[k] = {
              data: v.data,
              updatedAt: Number(v.updatedAt) || Date.now(),
              seq: loadedSeq,
              bootId: SERVER_BOOT_ID,
              clientId: v.clientId,
            };
            state[k] = v.data;
          }
        }
      }
    }
  } catch {}

  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  const schedulePersistCache = () => {
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      try {
        fs.writeFile(STATE_CACHE_FILE, JSON.stringify(appStateRooms), () => {});
      } catch {}
    }, 450);
  };

  const hydrateAppStateRoom = async (
    key: string,
    allowRefresh = false
  ): Promise<{ data: any; updatedAt: number; seq: number; clientId?: string } | null> => {
    if (!key) return null;
    const existing = appStateRooms[key];
    const now = Date.now();
    const lastCheck = lastHydrateCheck[key] || 0;
    const lastWrite = lastLocalRoomWriteAt[key] || 0;
    const refreshIntervalMs = key === "liveMatch" ? 8000 : 25000;
    // Never overwrite a very recent live button press with an in-flight/older Firestore read
    if (existing && (now - lastWrite < 2500 || now < serverReadPausedUntil)) {
      return existing;
    }
    if (existing && (!allowRefresh || now - lastCheck < refreshIntervalMs)) {
      return existing;
    }
    const existingPromise = hydratingRooms.get(key);
    if (existingPromise) return existingPromise;

    lastHydrateCheck[key] = now;
    const p = (async () => {
      try {
        const remote = await readFirestoreAppStateWithMeta(key);
        if (remote && remote.data !== undefined) {
          const current = appStateRooms[key];
          if (Date.now() - (lastLocalRoomWriteAt[key] || 0) < 2500 && current) {
            return current;
          }
          if (!current || remote.updatedAtMs > current.updatedAt) {
            const seq = (appStateSeq[key] || 0) + 1;
            appStateSeq[key] = seq;
            const entry = { data: remote.data, updatedAt: remote.updatedAtMs, seq, bootId: SERVER_BOOT_ID };
            appStateRooms[key] = entry;
            state[key] = entry.data;
            schedulePersistCache();

            const clients = appStateSse[key];
            if (clients && clients.size > 0) {
              const sseMsg = `data: ${JSON.stringify(entry)}\n\n`;
              clients.forEach((clientRes) => {
                try {
                  clientRes.write(sseMsg);
                } catch {
                  clients.delete(clientRes);
                }
              });
            }

            const wsPayload = JSON.stringify({
              type: "STATE_SYNC",
              path: key,
              data: entry.data,
              updatedAt: entry.updatedAt,
              seq,
              bootId: SERVER_BOOT_ID,
            });
            wss.clients.forEach((client) => {
              if (client.readyState === WebSocket.OPEN) {
                try {
                  client.send(wsPayload);
                } catch {}
              }
            });
            return entry;
          }
        }
        return appStateRooms[key] || null;
      } finally {
        hydratingRooms.delete(key);
      }
    })();

    hydratingRooms.set(key, p);
    return p;
  };

  const updateAppStateRoom = (
    rawKey: string,
    data: any,
    clientId?: string,
    excludeWs?: WebSocket
  ) => {
    const key = String(rawKey || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
    if (!key) return null;
    const prevTs = appStateRooms[key]?.updatedAt || 0;
    const nowWall = Date.now();
    const updatedAt = Math.max(nowWall, prevTs + 1);
    const seq = (appStateSeq[key] || 0) + 1;
    appStateSeq[key] = seq;
    const entry = {
      data: data ?? null,
      updatedAt,
      seq,
      bootId: SERVER_BOOT_ID,
      ...(clientId ? { clientId: String(clientId).slice(0, 48) } : {}),
    };
    appStateRooms[key] = entry;
    state[key] = entry.data;
    lastHydrateCheck[key] = nowWall;
    lastLocalRoomWriteAt[key] = nowWall;
    schedulePersistCache();

    const clients = appStateSse[key];
    if (clients && clients.size > 0) {
      const sseMsg = `data: ${JSON.stringify(entry)}\n\n`;
      clients.forEach((clientRes) => {
        try {
          clientRes.write(sseMsg);
        } catch {
          clients.delete(clientRes);
        }
      });
    }

    const wsPayload = JSON.stringify({
      type: "STATE_SYNC",
      path: key,
      data: entry.data,
      updatedAt,
      seq,
      bootId: SERVER_BOOT_ID,
      clientId: entry.clientId,
    });
    wss.clients.forEach((client) => {
      if (client !== excludeWs && client.readyState === WebSocket.OPEN) {
        try {
          client.send(wsPayload);
        } catch {}
      }
    });

    return entry;
  };

  wss.on('connection', (ws) => {
    const sendSnapshot = () => {
      if (ws.readyState !== WebSocket.OPEN) return;
      try {
        ws.send(JSON.stringify({ type: 'INIT', bootId: SERVER_BOOT_ID, data: state, rooms: appStateRooms }));
      } catch {}
    };

    const syncAllCoreRooms = () => {
      const coreKeys = ['users', 'teams', 'tournaments', 'liveMatch'];
      const now = Date.now();
      const staleOrMissing = coreKeys.filter(
        (k) => !appStateRooms[k] || now - (lastHydrateCheck[k] || 0) >= (k === 'liveMatch' ? 8000 : 25000)
      );
      if (staleOrMissing.length > 0) {
        if (coreKeys.every((k) => Boolean(appStateRooms[k]))) {
          sendSnapshot();
        }
        Promise.all(staleOrMissing.map((k) => hydrateAppStateRoom(k, true)))
          .then(() => {
            sendSnapshot();
          })
          .catch(() => {
            sendSnapshot();
          });
      } else {
        sendSnapshot();
      }
    };

    syncAllCoreRooms();

    ws.on('message', (message) => {
      try {
        const parsed = JSON.parse(message.toString());

        if (parsed.type === 'PING') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'PONG', serverTime: Date.now(), bootId: SERVER_BOOT_ID }));
          }
        } else if (parsed.type === 'SYNC_REQUEST') {
          syncAllCoreRooms();
        } else if ((parsed.type === 'UPDATE' || parsed.type === 'STATE_SYNC') && parsed.path) {
          const updated = updateAppStateRoom(parsed.path, parsed.data, parsed.clientId, ws);
          if (updated && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'STATE_ACK', path: parsed.path, updatedAt: updated.updatedAt, seq: updated.seq, bootId: SERVER_BOOT_ID }));
          }
        } else if (parsed.type === 'SYNC_SCORE' && parsed.code && parsed.data) {
          const cleanCode = normalizeRoomCode(parsed.code);
          if (cleanCode) {
            syncRooms.score[cleanCode] = parsed.data;
            broadcastSse('score', cleanCode, parsed.data);
            wss.clients.forEach((client) => {
              if (client !== ws && client.readyState === WebSocket.OPEN) {
                client.send(JSON.stringify({ type: 'SYNC_SCORE', code: cleanCode, data: parsed.data }));
              }
            });
          }
        } else if (parsed.type === 'SUBSCRIBE_SCORE' && parsed.code) {
          const cleanCode = normalizeRoomCode(parsed.code);
          if (cleanCode && syncRooms.score[cleanCode]) {
            ws.send(JSON.stringify({ type: 'SYNC_SCORE', code: cleanCode, data: syncRooms.score[cleanCode] }));
          }
        } else if (parsed.type === 'VAR_REGISTER_CODE' && parsed.code) {
          const cleanCode = normalizeRoomCode(parsed.code);
          if (cleanCode) {
            const matchKey = normalizeVarMatchKey(parsed.matchId || 'partido');
            markVarConsoleActive(matchKey);
            const prev = varCodeRegistry[cleanCode];
            const incomingIds = Array.isArray(parsed.hostPeerIds)
              ? parsed.hostPeerIds.map((x: any) => String(x || '').trim().slice(0, 96)).filter(Boolean)
              : [];
            const hostPeerId = String(parsed.hostPeerId || varHostPeers[matchKey]?.hostPeerId || prev?.hostPeerId || incomingIds[0] || '').trim().slice(0, 96);
            const mergedIds = Array.from(new Set([hostPeerId, ...incomingIds, ...(prev?.hostPeerIds || [])].filter(Boolean))).slice(0, 8);
            const entry = {
              code: cleanCode,
              matchId: matchKey,
              sectionId: String(parsed.sectionId || prev?.sectionId || 'attack'),
              label: String(parsed.label || prev?.label || 'Cámara Celular VAR').slice(0, 80),
              hostPeerId,
              hostPeerIds: mergedIds,
              updatedAt: Date.now(),
            };
            varCodeRegistry[cleanCode] = entry;
            if (
              !prev ||
              prev.hostPeerId !== entry.hostPeerId ||
              JSON.stringify(prev.hostPeerIds || []) !== JSON.stringify(entry.hostPeerIds || []) ||
              prev.sectionId !== entry.sectionId ||
              prev.matchId !== entry.matchId
            ) {
              writeFirestoreAppState(`var_code_${cleanCode}`, entry).catch(() => {});
            }
          }
        } else if (parsed.type === 'VAR_CONSOLE_PING' && parsed.matchId) {
          markVarConsoleActive(normalizeVarMatchKey(parsed.matchId));
        } else if (parsed.type === 'VAR_JOIN_CODE' && parsed.code) {
          const cleanCode = normalizeRoomCode(parsed.code);
          if (cleanCode) {
            resolveVarCodeEntry(cleanCode).then((entry) => {
              if (ws.readyState !== WebSocket.OPEN) return;
              if (entry) {
                ws.send(JSON.stringify({ type: 'VAR_CODE_INFO', found: true, ...entry }));
              } else {
                ws.send(JSON.stringify({ type: 'VAR_CODE_INFO', found: false, code: cleanCode }));
              }
            }).catch(() => {});
          }
        } else if (parsed.type === 'VAR_CHALLENGE_CLIP' && parsed.matchId && parsed.challenge) {
          const matchKey = normalizeVarMatchKey(parsed.matchId);
          const updatedAt = Number(parsed.updatedAt || parsed.challenge?.updatedAt || Date.now());
          varChallengeClips[matchKey] = { challenge: parsed.challenge, updatedAt };
          const payload = JSON.stringify({
            type: 'VAR_CHALLENGE_CLIP',
            matchId: matchKey,
            challenge: parsed.challenge,
            updatedAt,
          });
          wss.clients.forEach((client) => {
            if (client !== ws && client.readyState === WebSocket.OPEN) {
              try { client.send(payload); } catch {}
            }
          });
        } else if (parsed.type === 'VAR_CHALLENGE_LIVE_FRAME' && parsed.matchId && parsed.frameDataUrl) {
          const matchKey = normalizeVarMatchKey(parsed.matchId);
          const updatedAt = Number(parsed.updatedAt || Date.now());
          varChallengeLiveFrames[matchKey] = {
            frameDataUrl: String(parsed.frameDataUrl),
            updatedAt,
          };
          wss.clients.forEach((client) => {
            if (client !== ws && client.readyState === WebSocket.OPEN && client.bufferedAmount < 160 * 1024) {
              try {
                client.send(
                  JSON.stringify({
                    type: 'VAR_CHALLENGE_LIVE_FRAME',
                    matchId: matchKey,
                    frameDataUrl: parsed.frameDataUrl,
                    updatedAt,
                  })
                );
              } catch {}
            }
          });
        } else if (parsed.type === 'VAR_HIGHLIGHT_UPDATE' && parsed.matchId) {
          const matchKey = normalizeVarMatchKey(parsed.matchId);
          const payload = JSON.stringify({
            type: 'VAR_HIGHLIGHT_UPDATE',
            matchId: matchKey,
            highlightId: parsed.highlightId,
            updatedAt: Number(parsed.updatedAt || Date.now()),
          });
          wss.clients.forEach((client) => {
            if (client !== ws && client.readyState === WebSocket.OPEN) {
              try { client.send(payload); } catch {}
            }
          });
        } else if (parsed.type === 'VAR_HIGHLIGHT_CLEARED' && parsed.matchId) {
          const matchKey = normalizeVarMatchKey(parsed.matchId);
          delete varHighlightVideos[matchKey];
          const payload = JSON.stringify({
            type: 'VAR_HIGHLIGHT_CLEARED',
            matchId: matchKey,
            updatedAt: Date.now(),
          });
          wss.clients.forEach((client) => {
            if (client !== ws && client.readyState === WebSocket.OPEN) {
              try { client.send(payload); } catch {}
            }
          });
        } else if (parsed.type === 'VAR_FRAME' && (parsed.matchId || parsed.camCode) && parsed.camId) {
          const cleanCode = parsed.camCode ? normalizeRoomCode(String(parsed.camCode)) : '';
          const codeEntry = cleanCode ? varCodeRegistry[cleanCode] : undefined;
          const matchKey = codeEntry?.matchId || normalizeVarMatchKey(parsed.matchId || cleanCode || 'partido');
          if (!varCameraRooms[matchKey]) varCameraRooms[matchKey] = {};
          const prev = varCameraRooms[matchKey][parsed.camId];
          const camEntry = {
            camId: String(parsed.camId).slice(0, 64),
            sectionId: String(parsed.sectionId || prev?.sectionId || codeEntry?.sectionId || 'attack'),
            label: String(parsed.label || prev?.label || codeEntry?.label || 'Cámara Celular VAR').slice(0, 80),
            camCode: cleanCode || undefined,
            frameDataUrl: typeof parsed.frameDataUrl === 'string' && parsed.frameDataUrl.startsWith('data:image/')
              ? parsed.frameDataUrl
              : (prev?.frameDataUrl || ''),
            updatedAt: Date.now(),
          };
          varCameraRooms[matchKey][parsed.camId] = camEntry;
          let otherClientsCount = 0;
          wss.clients.forEach((client) => {
            if (client !== ws && client.readyState === WebSocket.OPEN) {
              otherClientsCount++;
              if (client.bufferedAmount < 160 * 1024) {
                try {
                  client.send(JSON.stringify({ type: 'VAR_FRAME', matchId: matchKey, ...camEntry, camera: camEntry }));
                } catch {}
              }
            }
          });
          if (ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({
                type: 'VAR_FRAME_ACK',
                matchId: matchKey,
                camId: camEntry.camId,
                consoleActive: isVarConsoleActive(matchKey) || (otherClientsCount > 0 && Boolean(varCodeRegistry[cleanCode])),
                hasFrame: Boolean(camEntry.frameDataUrl),
              }));
            } catch {}
          }
        } else if (parsed.type === 'VAR_VIDEO_DECODED' && parsed.camId) {
          const payload = JSON.stringify({
            type: 'VAR_VIDEO_DECODED',
            matchId: normalizeVarMatchKey(parsed.matchId || 'partido'),
            camId: String(parsed.camId).slice(0, 64),
            videoDecoded: Boolean(parsed.videoDecoded),
          });
          wss.clients.forEach((client) => {
            if (client !== ws && client.readyState === WebSocket.OPEN) {
              try { client.send(payload); } catch {}
            }
          });
        } else if (parsed.type === 'SYNC_REQUEST') {
          const coreKeys = ['users', 'teams', 'tournaments', 'liveMatch'];
          const now = Date.now();
          const staleOrMissing = coreKeys.filter(
            (k) => !appStateRooms[k] || now - (lastHydrateCheck[k] || 0) >= 15000
          );
          if (staleOrMissing.length > 0) {
            Promise.all(staleOrMissing.map((k) => hydrateAppStateRoom(k, true))).then(() => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'INIT', data: state, rooms: appStateRooms }));
              }
            }).catch(() => {});
          } else {
            ws.send(JSON.stringify({ type: 'INIT', data: state, rooms: appStateRooms }));
          }
        }
      } catch (e) {
        console.error('Error processing message', e);
      }
    });
  });

  // API routes FIRST
  app.use(express.json({ limit: "10mb" }));

  // CORS for cross-page / external sync consumers
  app.use("/api/sync", (_req, res, next) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type, X-Skip-Firestore");
    res.header("Cache-Control", "no-store, no-cache, must-revalidate");
    if (_req.method === "OPTIONS") {
      return res.sendStatus(204);
    }
    next();
  });

  const syncRooms: { score: Record<string, any>; roulette: Record<string, any> } = {
    score: {},
    roulette: {},
  };
  const sseClients: { score: Record<string, Set<express.Response>>; roulette: Record<string, Set<express.Response>> } = {
    score: {},
    roulette: {},
  };

  const normalizeRoomCode = (raw: string) => {
    let clean = String(raw || "").trim().replace(/[^a-zA-Z0-9_-]/g, "").toUpperCase();
    clean = clean.replace(/^(SCORE_SYNC_|ROULETTE_SYNC_)/, "");
    if (/^MRC[A-Z0-9]{3,}$/.test(clean)) clean = `MRC-${clean.slice(3)}`;
    if (/^RUL[A-Z0-9]{3,}$/.test(clean)) clean = `RUL-${clean.slice(3)}`;
    if (/^CAM[A-Z0-9]{3,}$/.test(clean)) clean = `CAM-${clean.slice(3)}`;
    if (/^VAR[A-Z0-9]{3,}$/.test(clean)) clean = `VAR-${clean.slice(3)}`;
    return clean;
  };

  const getTimestampMs = (obj: any): number => {
    if (!obj || obj.updatedAt === undefined || obj.updatedAt === null) return 0;
    if (typeof obj.updatedAt === "number") return obj.updatedAt;
    const parsed = Date.parse(String(obj.updatedAt));
    return Number.isNaN(parsed) ? 0 : parsed;
  };

  const lastRemoteCheck: Record<string, number> = {};

  const resolveScoreRoom = async (code: string) => {
    const local = syncRooms.score[code];
    const now = Date.now();
    const cacheKey = `score_${code}`;
    if (local && lastRemoteCheck[cacheKey] && now - lastRemoteCheck[cacheKey] < 5000) {
      return local;
    }
    lastRemoteCheck[cacheKey] = now;
    const remote = await readFirestoreAppState(`score_sync_${code}`);
    if (remote && (!local || getTimestampMs(remote) >= getTimestampMs(local))) {
      syncRooms.score[code] = remote;
      return remote;
    }
    if (local) return local;
    // Fallback: if liveMatch in memory or Firestore is currently publishing this code, build minimal live scoreboard payload
    const liveMatch = appStateRooms["liveMatch"]?.data || state.liveMatch || (await readFirestoreAppState("liveMatch"));
    if (liveMatch && liveMatch?.tvSettings?.scoreSyncCode && normalizeRoomCode(liveMatch.tvSettings.scoreSyncCode) === code) {
      const sets: any[] = Array.isArray(liveMatch.sets) ? liveMatch.sets : [];
      const curSet = Number(liveMatch.currentSet || 1);
      let setsWonA = 0;
      let setsWonB = 0;
      sets.forEach((s: any, idx: number) => {
        if (idx + 1 < curSet || liveMatch.status === "finished") {
          if (Number(s.scoreA) > Number(s.scoreB)) setsWonA++;
          else if (Number(s.scoreB) > Number(s.scoreA)) setsWonB++;
        }
      });
      const fallbackPayload = {
        code,
        matchId: liveMatch.matchId || "",
        tournamentName: "Marcador Oficial en Vivo",
        currentSet: curSet,
        status: liveMatch.status || "playing",
        scoreA: Number(liveMatch.scoreA || 0),
        scoreB: Number(liveMatch.scoreB || 0),
        setsWonA,
        setsWonB,
        sets: sets.map((s: any) => ({ scoreA: Number(s.scoreA || 0), scoreB: Number(s.scoreB || 0) })),
        servingTeamId: liveMatch.servingTeamId || "",
        timeoutsA: Number(liveMatch.timeoutsA || 0),
        timeoutsB: Number(liveMatch.timeoutsB || 0),
        substitutionsA: Number(liveMatch.substitutionsA || 0),
        substitutionsB: Number(liveMatch.substitutionsB || 0),
        teamA: { id: "A", name: "Equipo A", color: "#06b6d4" },
        teamB: { id: "B", name: "Equipo B", color: "#f43f5e" },
        updatedAt: Date.now(),
      };
      syncRooms.score[code] = fallbackPayload;
      return fallbackPayload;
    }
    return null;
  };

  const resolveRouletteRoom = async (code: string) => {
    const local = syncRooms.roulette[code];
    const now = Date.now();
    const cacheKey = `roulette_${code}`;
    if (local && lastRemoteCheck[cacheKey] && now - lastRemoteCheck[cacheKey] < 5000) {
      return local;
    }
    lastRemoteCheck[cacheKey] = now;
    const remote = await readFirestoreAppState(`roulette_sync_${code}`);
    if (remote && (!local || getTimestampMs(remote) >= getTimestampMs(local))) {
      syncRooms.roulette[code] = remote;
      return remote;
    }
    return local || null;
  };

  const broadcastSse = (kind: 'score' | 'roulette', code: string, payload: any) => {
    const clients = sseClients[kind][code];
    if (!clients) return;
    const msg = `data: ${JSON.stringify(payload)}\n\n`;
    clients.forEach((res) => {
      try {
        res.write(msg);
      } catch {
        clients.delete(res);
      }
    });
  };

  app.use("/api/state", (_req, res, next) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type");
    res.header("Cache-Control", "no-store, no-cache, must-revalidate");
    if (_req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });

  app.get("/api/state/:path", async (req, res) => {
    const key = String(req.params.path || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
    if (!key) return res.status(400).json({ error: "Invalid path" });
    const entry = await hydrateAppStateRoom(key, true);
    if (!entry) return res.status(404).json({ error: "Not found" });
    res.json(entry);
  });

  app.get("/api/state/:path/stream", async (req, res) => {
    const key = String(req.params.path || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
    if (!key) return res.status(400).end();
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    if (!appStateSse[key]) appStateSse[key] = new Set();
    appStateSse[key].add(res);
    const entry = appStateRooms[key] || (await hydrateAppStateRoom(key));
    if (entry) {
      res.write(`data: ${JSON.stringify(entry)}\n\n`);
    }
    const keepAlive = setInterval(() => {
      try { res.write(": ping\n\n"); } catch {}
    }, 15000);
    req.on("close", () => {
      clearInterval(keepAlive);
      appStateSse[key]?.delete(res);
    });
  });

  app.post("/api/state/:path", (req, res) => {
    const key = String(req.params.path || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
    if (!key) return res.status(400).json({ error: "Invalid path" });
    const entry = updateAppStateRoom(key, req.body?.data ?? null, req.body?.clientId);
    res.json({ ok: true, updatedAt: entry?.updatedAt || Date.now(), seq: entry?.seq || 0 });
  });

  app.get("/api/sync/score", async (req, res) => {
    const code = normalizeRoomCode(String(req.query.code || req.query.syncScore || ""));
    if (!code) return res.status(400).json({ error: "Missing code" });
    const data = await resolveScoreRoom(code);
    if (!data) return res.status(404).json({ error: "Sync code not found" });
    res.json(data);
  });

  app.get("/api/sync/score/:code", async (req, res) => {
    const code = normalizeRoomCode(req.params.code);
    if (!code) return res.status(400).json({ error: "Invalid code" });
    const data = await resolveScoreRoom(code);
    if (!data) {
      return res.status(404).json({ error: "Sync code not found" });
    }
    res.json(data);
  });

  app.get("/api/sync/score/:code/stream", async (req, res) => {
    const code = normalizeRoomCode(req.params.code);
    if (!code) return res.status(400).end();
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    if (!sseClients.score[code]) sseClients.score[code] = new Set();
    sseClients.score[code].add(res);
    let lastSentTs = 0;
    const initial = await resolveScoreRoom(code);
    if (initial) {
      lastSentTs = getTimestampMs(initial);
      res.write(`data: ${JSON.stringify(initial)}\n\n`);
    }
    const syncWatcher = setInterval(async () => {
      const latest = await readFirestoreAppState(`score_sync_${code}`);
      if (latest) {
        const latestTs = getTimestampMs(latest);
        if (latestTs > lastSentTs) {
          lastSentTs = latestTs;
          syncRooms.score[code] = latest;
          try { res.write(`data: ${JSON.stringify(latest)}\n\n`); } catch {}
        }
      }
    }, 2500);
    const keepAlive = setInterval(() => {
      try { res.write(": ping\n\n"); } catch {}
    }, 20000);
    req.on("close", () => {
      clearInterval(syncWatcher);
      clearInterval(keepAlive);
      sseClients.score[code]?.delete(res);
    });
  });

  app.post("/api/sync/score/:code", (req, res) => {
    const code = normalizeRoomCode(req.params.code);
    if (!code) return res.status(400).json({ error: "Invalid code" });
    const payload = { ...req.body, code, updatedAt: req.body?.updatedAt || Date.now() };
    syncRooms.score[code] = payload;
    lastRemoteCheck[`score_${code}`] = Date.now();
    broadcastSse('score', code, payload);
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify({ type: 'SYNC_SCORE', code, data: payload }));
      }
    });
    if (req.get("X-Skip-Firestore") !== "1") {
      writeFirestoreAppState(`score_sync_${code}`, payload).catch(() => {});
    }
    res.json({ ok: true, code });
  });

  app.get("/api/sync/roulette/:code", async (req, res) => {
    const code = normalizeRoomCode(req.params.code);
    if (!code) return res.status(400).json({ error: "Invalid code" });
    const data = await resolveRouletteRoom(code);
    if (!data) {
      return res.status(404).json({ error: "Roulette code not found" });
    }
    res.json(data);
  });

  app.get("/api/sync/roulette/:code/stream", async (req, res) => {
    const code = normalizeRoomCode(req.params.code);
    if (!code) return res.status(400).end();
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    if (!sseClients.roulette[code]) sseClients.roulette[code] = new Set();
    sseClients.roulette[code].add(res);
    let lastSentTs = 0;
    const initial = await resolveRouletteRoom(code);
    if (initial) {
      lastSentTs = getTimestampMs(initial);
      res.write(`data: ${JSON.stringify(initial)}\n\n`);
    }
    const syncWatcher = setInterval(async () => {
      const latest = await readFirestoreAppState(`roulette_sync_${code}`);
      if (latest) {
        const latestTs = getTimestampMs(latest);
        if (latestTs > lastSentTs) {
          lastSentTs = latestTs;
          syncRooms.roulette[code] = latest;
          try { res.write(`data: ${JSON.stringify(latest)}\n\n`); } catch {}
        }
      }
    }, 2500);
    const keepAlive = setInterval(() => {
      try { res.write(": ping\n\n"); } catch {}
    }, 20000);
    req.on("close", () => {
      clearInterval(syncWatcher);
      clearInterval(keepAlive);
      sseClients.roulette[code]?.delete(res);
    });
  });

  app.post("/api/sync/roulette/:code", (req, res) => {
    const code = normalizeRoomCode(req.params.code);
    if (!code) return res.status(400).json({ error: "Invalid code" });
    const payload = { ...req.body, syncCode: code, updatedAt: req.body?.updatedAt || Date.now() };
    syncRooms.roulette[code] = payload;
    lastRemoteCheck[`roulette_${code}`] = Date.now();
    broadcastSse('roulette', code, payload);
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify({ type: 'SYNC_ROULETTE', code, data: payload }));
      }
    });
    if (req.get("X-Skip-Firestore") !== "1") {
      writeFirestoreAppState(`roulette_sync_${code}`, payload).catch(() => {});
    }
    res.json({ ok: true, code });
  });

  app.get("/api/sync/fetch-external", async (req, res) => {
    const target = String(req.query.url || "").trim();
    if (!/^https?:\/\//i.test(target)) {
      return res.status(400).json({ error: "Invalid URL" });
    }
    try {
      const parsed = new URL(target);
      if (["localhost", "127.0.0.1", "0.0.0.0"].includes(parsed.hostname)) {
        return res.status(400).json({ error: "Disallowed host" });
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6000);
      const resp = await fetch(target, {
        signal: controller.signal,
        headers: {
          "Accept": "application/json, text/html, image/*, */*",
          "User-Agent": "Mozilla/5.0 (compatible; JSportSync/1.0)"
        }
      });
      clearTimeout(timeout);

      const contentType = (resp.headers.get("content-type") || "").toLowerCase();
      const xfo = (resp.headers.get("x-frame-options") || "").toLowerCase();
      const csp = (resp.headers.get("content-security-policy") || "").toLowerCase();
      const frameBlockedByXfo = xfo.includes("deny") || xfo.includes("sameorigin");
      const frameAncestorsMatch = csp.match(/frame-ancestors\s+([^;]+)/i);
      const frameBlockedByCsp = Boolean(
        frameAncestorsMatch &&
        (frameAncestorsMatch[1].includes("'none'") || frameAncestorsMatch[1].includes("'self'")) &&
        !frameAncestorsMatch[1].includes("*")
      );
      const frameAllowed = !(frameBlockedByXfo || frameBlockedByCsp);

      const resolveUrl = (rawUrl?: string | null) => {
        if (!rawUrl) return undefined;
        try {
          return new URL(rawUrl, target).toString();
        } catch {
          return undefined;
        }
      };

      const extractItemsList = (obj: any): string[] => {
        const arr = Array.isArray(obj)
          ? obj
          : Array.isArray(obj?.items) ? obj.items
          : Array.isArray(obj?.options) ? obj.options
          : Array.isArray(obj?.opciones) ? obj.opciones
          : Array.isArray(obj?.entries) ? obj.entries
          : Array.isArray(obj?.segments) ? obj.segments
          : Array.isArray(obj?.values) ? obj.values
          : [];
        return arr
          .map((x: any) => (typeof x === "string" ? x : x?.label || x?.name || x?.text || x?.title || String(x)))
          .map((s: string) => s.trim())
          .filter(Boolean);
      };

      if (contentType.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(parsed.pathname)) {
        return res.json({
          ok: resp.ok,
          kind: "image",
          frameAllowed: true,
          imageUrl: target,
          items: [],
        });
      }

      const text = await resp.text();
      try {
        const jsonData = JSON.parse(text);
        const extractedImage = resolveUrl(
          jsonData?.imageUrl || jsonData?.image || jsonData?.wheelImage || jsonData?.imagen || jsonData?.logo || jsonData?.photo
        );
        const rawWinner = jsonData?.winner ?? jsonData?.ganador ?? null;
        const rawSelected = jsonData?.selected ?? jsonData?.elegido ?? jsonData?.current ?? jsonData?.picked ?? jsonData?.result ?? jsonData?.resultado ?? rawWinner ?? null;
        const rawEliminated = jsonData?.eliminated ?? jsonData?.eliminados ?? jsonData?.discarded ?? jsonData?.removed;
        const eliminatedList = Array.isArray(rawEliminated)
          ? rawEliminated.map((x: any) => (typeof x === "string" ? x : x?.name || x?.label || String(x))).map((s: string) => s.trim()).filter(Boolean)
          : undefined;
        const statusStr = String(jsonData?.status || jsonData?.tipo || jsonData?.resultType || "").toLowerCase();
        const selectedStatus =
          (jsonData?.isEliminated || jsonData?.eliminatedNow || statusStr.includes("elimin"))
            ? "eliminado"
            : (rawWinner || jsonData?.isWinner || statusStr.includes("win") || statusStr.includes("ganador"))
              ? "ganador"
              : null;
        return res.json({
          ok: resp.ok,
          kind: "json",
          frameAllowed,
          data: jsonData,
          title: jsonData?.title || jsonData?.name || jsonData?.titulo,
          imageUrl: extractedImage,
          winner: rawWinner !== null && rawWinner !== undefined ? String(rawWinner) : null,
          selectedPerson: rawSelected !== null && rawSelected !== undefined ? String(rawSelected) : null,
          selectedStatus,
          eliminated: eliminatedList,
          isSpinning: Boolean(jsonData?.isSpinning || jsonData?.spinning || jsonData?.girando),
          items: extractItemsList(jsonData),
        });
      } catch {
        // Parse lightweight HTML metadata (title, og:image, twitter:image, first image)
        const titleMatch = text.match(/<title[^>]*>([^<]+)<\/title>/i);
        const ogImageMatch =
          text.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
          text.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) ||
          text.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i) ||
          text.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image["']/i);
        const imgTagMatch = text.match(/<img[^>]+src=["']([^"']+)["']/i);
        const rawImage = ogImageMatch?.[1] || imgTagMatch?.[1];
        const imageUrl = resolveUrl(rawImage);

        const winnerMatch = text.match(/"(?:winner|ganador|result|selected|elegido)"\s*:\s*"([^"]+)"/i);
        return res.json({
          ok: resp.ok,
          kind: "html",
          frameAllowed,
          title: titleMatch?.[1]?.trim(),
          imageUrl,
          winner: winnerMatch?.[1]?.trim() || null,
          selectedPerson: winnerMatch?.[1]?.trim() || null,
          items: [],
          status: resp.status,
        });
      }
    } catch (e: any) {
      return res.status(502).json({ ok: false, kind: "error", error: e?.message || "Fetch error" });
    }
  });

  // Proxy server-side POST for external scoreboard receivers (avoids browser CORS blocks)
  app.post("/api/sync/push-external", async (req, res) => {
    const targetUrl = String(req.body?.targetUrl || "").trim();
    const payload = req.body?.payload;
    if (!/^https?:\/\//i.test(targetUrl)) {
      return res.status(400).json({ ok: false, error: "Invalid target URL" });
    }
    try {
      const parsed = new URL(targetUrl);
      if (["localhost", "127.0.0.1", "0.0.0.0"].includes(parsed.hostname)) {
        return res.status(400).json({ ok: false, error: "Disallowed host" });
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const resp = await fetch(targetUrl, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json", "User-Agent": "JSportSync/1.0" },
        body: JSON.stringify(payload || {}),
      });
      clearTimeout(timeout);
      res.json({ ok: resp.ok, status: resp.status });
    } catch (e: any) {
      res.status(502).json({ ok: false, error: e?.message || "External push error" });
    }
  });

  // Real-time VAR wireless camera signaling + frame relay
  const varCameraRooms: Record<
    string,
    Record<string, { camId: string; sectionId: string; label: string; camCode?: string; frameDataUrl: string; updatedAt: number }>
  > = {};
  const varHostPeers: Record<string, { hostPeerId: string; updatedAt: number }> = {};
  const varConsoleLastSeen: Record<string, number> = {};
  const varCodeRegistry: Record<
    string,
    { code: string; matchId: string; sectionId: string; label: string; hostPeerId: string; hostPeerIds?: string[]; updatedAt: number }
  > = {};

  const markVarConsoleActive = (matchKey: string) => {
    if (matchKey) varConsoleLastSeen[matchKey] = Date.now();
  };

  const isVarConsoleActive = (matchKey: string) => {
    const ts = varConsoleLastSeen[matchKey] || 0;
    return ts > 0 && Date.now() - ts < 20000;
  };

  const normalizeVarMatchKey = (raw: string) =>
    String(raw || "partido")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "_")
      .slice(0, 64);

  const expandVarCandidates = (cleanCode: string) => {
    if (!cleanCode) return [];
    if (cleanCode.startsWith("CAM-") || cleanCode.startsWith("VAR-")) return [cleanCode];
    return [cleanCode, `CAM-${cleanCode}`, `VAR-${cleanCode}`];
  };

  const resolveVarCodeEntry = async (cleanCode: string) => {
    const candidates = expandVarCandidates(cleanCode);
    for (const candidate of candidates) {
      const local = varCodeRegistry[candidate];
      if (local && Date.now() - local.updatedAt < 6 * 3600 * 1000) {
        return local;
      }
    }
    for (const candidate of candidates) {
      const remote = await readFirestoreAppState(`var_code_${candidate}`);
      if (remote && remote.matchId && (!remote.updatedAt || Date.now() - Number(remote.updatedAt) < 6 * 3600 * 1000)) {
        const hostPeerIds = Array.isArray(remote.hostPeerIds) ? remote.hostPeerIds.map(String).filter(Boolean) : [];
        const hostPeerId = String(remote.hostPeerId || hostPeerIds[0] || "").trim().slice(0, 96);
        const hydrated = {
          code: candidate,
          matchId: normalizeVarMatchKey(remote.matchId),
          sectionId: String(remote.sectionId || "attack"),
          label: String(remote.label || "Cámara Celular VAR").slice(0, 80),
          hostPeerId,
          hostPeerIds: Array.from(new Set([hostPeerId, ...hostPeerIds].filter(Boolean))).slice(0, 8),
          updatedAt: Number(remote.updatedAt || Date.now()),
        };
        varCodeRegistry[candidate] = hydrated;
        return hydrated;
      }
    }
    return null;
  };

  const pruneVarRoom = (matchKey: string) => {
    const room = varCameraRooms[matchKey];
    if (!room) return [];
    const cutoff = Date.now() - 25000;
    for (const [camId, cam] of Object.entries(room)) {
      if (!cam || cam.updatedAt < cutoff) {
        delete room[camId];
      }
    }
    return Object.values(room);
  };

  app.use("/api/var", (_req, res, next) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "GET, HEAD, POST, DELETE, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type, Range, X-File-Name, X-Highlight-Id, X-Upload-Id, X-Chunk-Index, X-Total-Chunks");
    res.header("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length");
    res.header("Cache-Control", "no-store, no-cache, must-revalidate");
    if (_req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });

  app.get("/api/var/code/:code", async (req, res) => {
    const cleanCode = normalizeRoomCode(req.params.code);
    if (!cleanCode) return res.status(400).json({ ok: false, found: false });
    const entry = await resolveVarCodeEntry(cleanCode);
    if (!entry) {
      return res.json({ ok: true, found: false, code: cleanCode });
    }
    res.json({ ok: true, found: true, ...entry });
  });

  app.post("/api/var/code/:code", (req, res) => {
    const cleanCode = normalizeRoomCode(req.params.code);
    if (!cleanCode) return res.status(400).json({ ok: false, error: "Invalid code" });
    const matchId = normalizeVarMatchKey(req.body?.matchId || "partido");
    markVarConsoleActive(matchId);
    const prev = varCodeRegistry[cleanCode];
    const incomingIds = Array.isArray(req.body?.hostPeerIds)
      ? req.body.hostPeerIds.map((x: any) => String(x || "").trim().slice(0, 96)).filter(Boolean)
      : [];
    const hostPeerId = String(req.body?.hostPeerId || varHostPeers[matchId]?.hostPeerId || prev?.hostPeerId || incomingIds[0] || "").trim().slice(0, 96);
    const mergedIds = Array.from(new Set([hostPeerId, ...incomingIds, ...(prev?.hostPeerIds || [])].filter(Boolean))).slice(0, 8);
    const entry = {
      code: cleanCode,
      matchId,
      sectionId: String(req.body?.sectionId || prev?.sectionId || "attack"),
      label: String(req.body?.label || prev?.label || "Cámara Celular VAR").slice(0, 80),
      hostPeerId,
      hostPeerIds: mergedIds,
      updatedAt: Date.now(),
    };
    varCodeRegistry[cleanCode] = entry;
    if (
      !prev ||
      prev.hostPeerId !== entry.hostPeerId ||
      JSON.stringify(prev.hostPeerIds || []) !== JSON.stringify(entry.hostPeerIds || []) ||
      prev.sectionId !== entry.sectionId ||
      prev.matchId !== entry.matchId
    ) {
      writeFirestoreAppState(`var_code_${cleanCode}`, entry).catch(() => {});
    }
    res.json({ ok: true, ...entry });
  });

  app.get("/api/var/host/:matchId", (req, res) => {
    const matchKey = normalizeVarMatchKey(req.params.matchId);
    const entry = varHostPeers[matchKey];
    if (!entry || Date.now() - entry.updatedAt > 90000) {
      return res.json({ ok: true, hostPeerId: null });
    }
    res.json({ ok: true, hostPeerId: entry.hostPeerId, updatedAt: entry.updatedAt });
  });

  app.post("/api/var/host/:matchId", (req, res) => {
    const matchKey = normalizeVarMatchKey(req.params.matchId);
    const hostPeerId = String(req.body?.hostPeerId || "").trim().slice(0, 96);
    if (!hostPeerId) return res.status(400).json({ ok: false, error: "Missing hostPeerId" });
    varHostPeers[matchKey] = { hostPeerId, updatedAt: Date.now() };
    markVarConsoleActive(matchKey);
    res.json({ ok: true, hostPeerId });
  });

  app.get("/api/var/cameras/:matchId", (req, res) => {
    const matchKey = normalizeVarMatchKey(req.params.matchId);
    if (req.query.role === "console") {
      markVarConsoleActive(matchKey);
    }
    const cameras = pruneVarRoom(matchKey);
    res.json({ ok: true, matchId: matchKey, cameras });
  });

  app.post("/api/var/cameras/:matchId", async (req, res) => {
    const cleanCode = req.body?.camCode ? normalizeRoomCode(String(req.body.camCode)) : "";
    const codeEntry = cleanCode ? await resolveVarCodeEntry(cleanCode) : null;
    const matchKey = codeEntry?.matchId || normalizeVarMatchKey(req.params.matchId);
    const camId = String(req.body?.camId || "")
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .slice(0, 64);
    if (!camId) return res.status(400).json({ ok: false, error: "Missing camId" });
    if (!varCameraRooms[matchKey]) varCameraRooms[matchKey] = {};
    const prev = varCameraRooms[matchKey][camId];
    const camEntry = {
      camId,
      sectionId: String(req.body?.sectionId || prev?.sectionId || codeEntry?.sectionId || "attack"),
      label: String(req.body?.label || prev?.label || codeEntry?.label || "Cámara Celular VAR").slice(0, 80),
      camCode: cleanCode || prev?.camCode,
      frameDataUrl: typeof req.body?.frameDataUrl === "string" && req.body.frameDataUrl.startsWith("data:image/")
        ? req.body.frameDataUrl
        : (prev?.frameDataUrl || ""),
      updatedAt: Date.now(),
    };
    varCameraRooms[matchKey][camId] = camEntry;
    if (camEntry.frameDataUrl) {
      const wsMsg = JSON.stringify({ type: 'VAR_FRAME', matchId: matchKey, ...camEntry, camera: camEntry });
      wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 160 * 1024) {
          try { client.send(wsMsg); } catch {}
        }
      });
    }
    const cameras = pruneVarRoom(matchKey);
    res.json({ ok: true, matchId: matchKey, count: cameras.length, consoleActive: isVarConsoleActive(matchKey) });
  });

  app.delete("/api/var/cameras/:matchId/:camId", (req, res) => {
    const matchKey = normalizeVarMatchKey(req.params.matchId);
    const camId = String(req.params.camId || "")
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .slice(0, 64);
    if (varCameraRooms[matchKey] && camId) {
      delete varCameraRooms[matchKey][camId];
    }
    res.json({ ok: true });
  });

  app.get("/api/var/challenge/:matchId", (req, res) => {
    const matchKey = normalizeVarMatchKey(req.params.matchId);
    const entry = varChallengeClips[matchKey];
    if (!entry || Date.now() - entry.updatedAt > 2 * 3600 * 1000) {
      return res.json({ ok: true, found: false, challenge: null, updatedAt: 0 });
    }
    res.json({ ok: true, found: true, challenge: entry.challenge, updatedAt: entry.updatedAt });
  });

  app.post("/api/var/challenge/:matchId", (req, res) => {
    const matchKey = normalizeVarMatchKey(req.params.matchId);
    const challenge = req.body?.challenge;
    if (!challenge || typeof challenge !== "object") {
      return res.status(400).json({ ok: false, error: "Missing challenge" });
    }
    const updatedAt = Number(req.body?.updatedAt || challenge.updatedAt || Date.now());
    varChallengeClips[matchKey] = { challenge, updatedAt };
    const wsPayload = JSON.stringify({
      type: "VAR_CHALLENGE_CLIP",
      matchId: matchKey,
      challenge,
      updatedAt,
    });
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        try { client.send(wsPayload); } catch {}
      }
    });
    res.json({ ok: true, matchId: matchKey, updatedAt });
  });

  app.get("/api/var/challenge-frame/:matchId", (req, res) => {
    const matchKey = normalizeVarMatchKey(req.params.matchId);
    const entry = varChallengeLiveFrames[matchKey];
    if (!entry || Date.now() - entry.updatedAt > 15000) {
      return res.json({ ok: true, found: false, frameDataUrl: null, updatedAt: 0 });
    }
    res.json({ ok: true, found: true, frameDataUrl: entry.frameDataUrl, updatedAt: entry.updatedAt });
  });

  app.post("/api/var/challenge-frame/:matchId", (req, res) => {
    const matchKey = normalizeVarMatchKey(req.params.matchId);
    const frameDataUrl = typeof req.body?.frameDataUrl === "string" ? req.body.frameDataUrl : "";
    if (!frameDataUrl.startsWith("data:image/")) {
      return res.status(400).json({ ok: false, error: "Invalid frameDataUrl" });
    }
    const updatedAt = Number(req.body?.updatedAt || Date.now());
    varChallengeLiveFrames[matchKey] = { frameDataUrl, updatedAt };
    const wsPayload = JSON.stringify({
      type: "VAR_CHALLENGE_LIVE_FRAME",
      matchId: matchKey,
      frameDataUrl,
      updatedAt,
    });
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        try { client.send(wsPayload); } catch {}
      }
    });
    res.json({ ok: true, matchId: matchKey, updatedAt });
  });

  // Ephemeral in-memory relay for PC-selected highlight clips (Jugadas Buenas / Monster Block).
  // Supports both single POST and chunked uploads to avoid Cloud Run 32MB request body limits.
  const varHighlightUploadChunks: Record<
    string,
    {
      chunks: (Buffer | null)[];
      totalChunks: number;
      totalBytes: number;
      contentType: string;
      fileName: string;
      highlightId: string;
      matchKey: string;
      updatedAt: number;
    }
  > = {};

  app.post(
    "/api/var/highlight-video/:matchId",
    express.raw({ type: "*/*", limit: "25mb" }),
    (req, res) => {
      const matchKey = normalizeVarMatchKey(req.params.matchId);
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buf.length === 0) {
        return res.status(400).json({ ok: false, error: "Empty video body" });
      }
      const rawType = String(req.get("Content-Type") || "video/webm").split(";")[0].trim().toLowerCase();
      const contentType = rawType.startsWith("video/") ? rawType : "video/webm";
      const fileName = String(req.get("X-File-Name") || "highlight.webm").slice(0, 120);
      const highlightId = String(req.get("X-Highlight-Id") || `hl_${Date.now()}`).slice(0, 64);

      const totalChunksRaw = Number(req.get("X-Total-Chunks") || req.query.totalChunks || 1);
      const chunkIndexRaw = Number(req.get("X-Chunk-Index") || req.query.chunkIndex || 0);
      const totalChunks = Number.isFinite(totalChunksRaw) && totalChunksRaw > 1 ? Math.min(200, Math.floor(totalChunksRaw)) : 1;
      const chunkIndex = Number.isFinite(chunkIndexRaw) && chunkIndexRaw >= 0 ? Math.floor(chunkIndexRaw) : 0;
      const uploadId = String(req.get("X-Upload-Id") || req.query.uploadId || highlightId).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);

      const now = Date.now();
      for (const [k, v] of Object.entries(varHighlightUploadChunks)) {
        if (now - v.updatedAt > 3 * 60 * 1000) delete varHighlightUploadChunks[k];
      }

      let finalBuf = buf;
      if (totalChunks > 1) {
        if (chunkIndex >= totalChunks) {
          return res.status(400).json({ ok: false, error: "Invalid chunk index" });
        }
        const entryKey = `${matchKey}_${uploadId}`;
        if (!varHighlightUploadChunks[entryKey] || varHighlightUploadChunks[entryKey].totalChunks !== totalChunks) {
          varHighlightUploadChunks[entryKey] = {
            chunks: new Array(totalChunks).fill(null),
            totalChunks,
            totalBytes: 0,
            contentType,
            fileName,
            highlightId,
            matchKey,
            updatedAt: now,
          };
        }
        const entry = varHighlightUploadChunks[entryKey];
        const prevSize = entry.chunks[chunkIndex]?.length || 0;
        const nextTotal = entry.totalBytes - prevSize + buf.length;
        if (nextTotal > 95 * 1024 * 1024) {
          delete varHighlightUploadChunks[entryKey];
          return res.status(413).json({ ok: false, error: "El video supera el máximo de 95 MB." });
        }
        entry.chunks[chunkIndex] = buf;
        entry.totalBytes = nextTotal;
        entry.updatedAt = now;

        const missing = entry.chunks.some((c) => !c);
        if (missing) {
          return res.json({ ok: true, completed: false, receivedChunk: chunkIndex, totalChunks });
        }
        finalBuf = Buffer.concat(entry.chunks as Buffer[]);
        delete varHighlightUploadChunks[entryKey];
      }

      const updatedAt = Date.now();
      varHighlightVideos[matchKey] = {
        buffer: finalBuf,
        contentType,
        fileName,
        highlightId,
        updatedAt,
      };
      const wsPayload = JSON.stringify({
        type: "VAR_HIGHLIGHT_UPDATE",
        matchId: matchKey,
        highlightId,
        updatedAt,
      });
      wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          try { client.send(wsPayload); } catch {}
        }
      });
      res.json({ ok: true, completed: true, matchId: matchKey, highlightId, sizeBytes: finalBuf.length, updatedAt });
    }
  );

  app.get("/api/var/highlight-video/:matchId", (req, res) => {
    const matchKey = normalizeVarMatchKey(req.params.matchId);
    const entry = varHighlightVideos[matchKey];
    if (!entry) {
      return res.status(404).json({ ok: false, error: "No active highlight video" });
    }
    const total = entry.buffer.length;
    const range = req.headers.range;
    res.setHeader("Content-Type", entry.contentType);
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "no-store");

    if (range) {
      const match = range.match(/bytes=(\d*)-(\d*)/);
      if (!match) return res.status(416).end();
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
        res.setHeader("Content-Range", `bytes */${total}`);
        return res.status(416).end();
      }
      res.status(206);
      res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
      res.setHeader("Content-Length", String(end - start + 1));
      return res.end(entry.buffer.subarray(start, end + 1));
    }

    res.setHeader("Content-Length", String(total));
    res.end(entry.buffer);
  });

  app.delete("/api/var/highlight-video/:matchId", (req, res) => {
    const matchKey = normalizeVarMatchKey(req.params.matchId);
    delete varHighlightVideos[matchKey];
    const wsPayload = JSON.stringify({
      type: "VAR_HIGHLIGHT_CLEARED",
      matchId: matchKey,
      updatedAt: Date.now(),
    });
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        try { client.send(wsPayload); } catch {}
      }
    });
    res.json({ ok: true, matchId: matchKey });
  });

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: "spa",
      plugins: [
        {
          name: "disable-vite-client-ws",
          enforce: "post",
          transform(code: string, id: string) {
            if (id.replace(/\\/g, "/").endsWith("/vite/dist/client/client.mjs")) {
              const patched = code.replace(
                /let wsTransport = createWebSocketModuleRunnerTransport\([\s\S]*?(?=\n\s*return \{)/,
                "let wsTransport = { async connect() {}, async disconnect() {}, send() {} };"
              );
              return { code: patched, map: null };
            }
          },
        },
      ],
    });
    app.use(vite.middlewares);
  } else {
    // Serve static files in production
    app.use(express.static('dist'));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve('dist', 'index.html'));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
