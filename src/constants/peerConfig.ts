// Configuración compartida de WebRTC y PeerJS para conexión de cámara VAR y marcador
import type { PeerOptions } from 'peerjs';
import firebaseConfig from '../../firebase-applet-config.json';

export const PEER_CONFIG: PeerOptions = {
  debug: 0,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun3.l.google.com:19302' },
      { urls: 'stun:stun4.l.google.com:19302' },
      { urls: 'stun:global.stun.twilio.com:3478' }
    ]
  }
};

export function normalizeVarMatchKey(matchId: string): string {
  return (matchId || 'partido')
    .toString()
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 64);
}

/**
 * Normaliza un código corto de conexión de cámara (ej: CAM-4K9M)
 */
export function normalizeVarConnectCode(raw: string): string {
  const trimmed = (raw || '').toString().trim().toUpperCase();
  if (!trimmed) return '';
  const cleaned = trimmed
    .replace(/^(CAM|VAR)\s+([A-Z0-9_-]{3,})$/, '$1-$2')
    .replace(/^(CAM|VAR)([A-Z0-9]{3,8})$/, '$1-$2')
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
  return cleaned;
}

/**
 * Genera un código corto único para conectar cámaras celulares en tiempo real
 */
export function generateVarConnectCode(prefix = 'CAM'): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${prefix}-${suffix}`;
}

/**
 * Expande un código ingresado (con o sin prefijo CAM-/VAR-) en candidatos válidos
 */
export function expandVarCodeCandidates(rawCode: string): string[] {
  const clean = normalizeVarConnectCode(rawCode);
  if (!clean) return [];
  if (clean.startsWith('CAM-') || clean.startsWith('VAR-')) {
    return [clean];
  }
  return [clean, `CAM-${clean}`, `VAR-${clean}`];
}

/**
 * ID P2P derivado del código de conexión de cámara (para sincronización directa entre redes/dispositivos)
 */
export function getVarCodePeerId(code: string): string {
  const clean = normalizeVarConnectCode(code).toLowerCase().replace(/[^a-z0-9_-]/g, '-');
  return clean ? `jsport-varcode-${clean}` : '';
}

/**
 * Lista de IDs P2P (principal + respaldos s1..s3) para evitar bloqueos por "ID is taken" en PeerJS
 */
export function getVarCodeFallbackPeerIds(code: string): string[] {
  const base = getVarCodePeerId(code);
  if (!base) return [];
  return [base, `${base}-s1`, `${base}-s2`, `${base}-s3`];
}

const decodeFsVal = (v: any): any => {
  if (!v || typeof v !== 'object') return undefined;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('arrayValue' in v) {
    return (v.arrayValue?.values || []).map(decodeFsVal).filter((x: any) => x !== undefined);
  }
  if ('mapValue' in v) {
    const out: Record<string, any> = {};
    for (const [k, fv] of Object.entries(v.mapValue?.fields || {})) {
      const dec = decodeFsVal(fv);
      if (dec !== undefined) out[k] = dec;
    }
    return out;
  }
  return undefined;
};

const encodeFsVal = (v: any): any => {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) {
    return { arrayValue: { values: v.map((item) => encodeFsVal(item)) } };
  }
  if (typeof v === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, fv] of Object.entries(v)) {
      if (fv !== undefined) fields[k] = encodeFsVal(fv);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
};

/**
 * Consulta directa de respaldo vía Firestore REST (funciona entre orígenes distintos sin cookies)
 */
export async function readVarCodeFromFirestore(rawCode: string): Promise<{
  found: boolean;
  code?: string;
  matchId?: string;
  sectionId?: string;
  label?: string;
  hostPeerId?: string;
  hostPeerIds?: string[];
}> {
  const candidates = expandVarCodeCandidates(rawCode);
  if (candidates.length === 0 || !firebaseConfig?.projectId) return { found: false };
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';

  for (const clean of candidates) {
    const docId = `var_code_${clean}`;
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/app_state/${encodeURIComponent(docId)}`;
    try {
      const resp = await fetch(url, { cache: 'no-store' });
      if (!resp.ok) continue;
      const json = await resp.json();
      const data = decodeFsVal(json?.fields?.data);
      if (!data || !data.matchId) continue;
      if (data.updatedAt && Date.now() - Number(data.updatedAt) > 6 * 3600 * 1000) {
        continue;
      }
      const hostPeerIds = Array.isArray(data.hostPeerIds)
        ? data.hostPeerIds.map(String).filter(Boolean)
        : undefined;
      return {
        found: true,
        code: clean,
        matchId: String(data.matchId),
        sectionId: data.sectionId ? String(data.sectionId) : undefined,
        label: data.label ? String(data.label) : undefined,
        hostPeerId: data.hostPeerId ? String(data.hostPeerId) : hostPeerIds?.[0],
        hostPeerIds,
      };
    } catch {}
  }
  return { found: false };
}

/**
 * Registra el código de cámara/consola directamente en Firestore REST (1 escritura por cambio, con protección 429)
 */
export async function writeVarCodeToFirestore(entry: {
  code: string;
  matchId: string;
  sectionId: string;
  label: string;
  hostPeerId?: string;
  hostPeerIds?: string[];
}): Promise<boolean> {
  const clean = normalizeVarConnectCode(entry.code);
  if (!clean || !firebaseConfig?.projectId || !firebaseConfig?.apiKey) return false;
  try {
    const pausedUntil = Number(localStorage.getItem('vnl_fs_write_pause_until') || 0) || 0;
    if (Date.now() < pausedUntil) return false;
  } catch {}

  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const docId = `var_code_${clean}`.slice(0, 64);
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/app_state/${encodeURIComponent(docId)}?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
  const payloadData = {
    code: clean,
    matchId: normalizeVarMatchKey(entry.matchId),
    sectionId: String(entry.sectionId || 'attack'),
    label: String(entry.label || 'Cámara Celular VAR').slice(0, 80),
    hostPeerId: String(entry.hostPeerId || '').trim().slice(0, 96),
    hostPeerIds: (entry.hostPeerIds || []).map((x) => String(x).trim().slice(0, 96)).filter(Boolean).slice(0, 8),
    updatedAt: Date.now(),
  };
  try {
    const resp = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          id: { stringValue: docId },
          updatedAt: { stringValue: new Date().toISOString() },
          data: encodeFsVal(payloadData),
        },
      }),
    });
    if (resp.status === 429) {
      try {
        localStorage.setItem('vnl_fs_write_pause_until', String(Date.now() + 30 * 60 * 1000));
      } catch {}
      return false;
    }
    return resp.ok;
  } catch {
    return false;
  }
}

/**
 * Normaliza el ID de partido para generar un prefijo de PeerJS válido
 */
export function getVarPeerId(matchId: string): string {
  return `jsport-${normalizeVarMatchKey(matchId)}-var`;
}

let cachedSharedProbe: { at: number; ok: boolean } | null = null;

/**
 * Verifica si la URL compartida (ais-pre-...) está publicada y responde 200 OK
 */
export async function probeSharedOriginAvailable(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const current = window.location.origin;
  if (!current.includes('://ais-dev-')) return true;
  if (cachedSharedProbe && Date.now() - cachedSharedProbe.at < 30000) {
    return cachedSharedProbe.ok;
  }
  const shared = current.replace('://ais-dev-', '://ais-pre-');
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 2200) : null;
    const resp = await fetch(`${shared}/api/var/host/_probe`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller?.signal,
    });
    if (timer) clearTimeout(timer);
    const ok = Boolean(resp.ok);
    cachedSharedProbe = { at: Date.now(), ok };
    return ok;
  } catch {
    cachedSharedProbe = { at: Date.now(), ok: false };
    return false;
  }
}

/**
 * Orígenes disponibles para el relay HTTP de cámaras VAR
 */
export function getVarRelayOrigins(includeShared = false): string[] {
  if (typeof window === 'undefined') return [];
  const current = window.location.origin;
  if (!includeShared || !current.includes('://ais-dev-')) {
    return current ? [current] : [];
  }
  const shared = current.replace('://ais-dev-', '://ais-pre-');
  return Array.from(new Set([current, shared].filter(Boolean)));
}

/**
 * Genera el enlace directo para abrir la cámara VAR en otra pestaña con código o partido
 */
export function getVarDirectUrl(
  matchId: string,
  section?: string,
  label?: string,
  hostPeerId?: string,
  preferCurrentOrigin = true,
  connectCode?: string
): string {
  if (typeof window === 'undefined') return '';
  const origin =
    !preferCurrentOrigin && window.location.origin.includes('://ais-dev-')
      ? window.location.origin.replace('://ais-dev-', '://ais-pre-')
      : window.location.origin;
  const path = window.location.pathname;
  let url = `${origin}${path}?var=${encodeURIComponent(matchId.trim())}`;
  if (section) url += `&section=${encodeURIComponent(section)}`;
  if (label) url += `&label=${encodeURIComponent(label)}`;
  if (hostPeerId) url += `&host=${encodeURIComponent(hostPeerId)}`;
  if (connectCode) url += `&camCode=${encodeURIComponent(connectCode)}`;
  return url;
}

/**
 * Genera un ID determinista de PeerJS para sincronizar el marcador
 */
export function getScorePeerId(code: string): string {
  const clean = (code || '')
    .toString()
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-');
  return `jsport-score-${clean}`;
}
