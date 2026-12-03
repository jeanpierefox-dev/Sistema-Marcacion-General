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
 * ID P2P derivado del código de conexión de cámara (para sincronización directa entre redes/dispositivos)
 */
export function getVarCodePeerId(code: string): string {
  const clean = normalizeVarConnectCode(code).toLowerCase().replace(/[^a-z0-9_-]/g, '-');
  return clean ? `jsport-varcode-${clean}` : '';
}

const decodeFsVal = (v: any): any => {
  if (!v || typeof v !== 'object') return undefined;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue);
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
}> {
  const clean = normalizeVarConnectCode(rawCode);
  if (!clean || !firebaseConfig?.projectId) return { found: false };
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const docId = `var_code_${clean}`;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/app_state/${encodeURIComponent(docId)}`;
  try {
    const resp = await fetch(url, { cache: 'no-store' });
    if (!resp.ok) return { found: false };
    const json = await resp.json();
    const data = decodeFsVal(json?.fields?.data);
    if (!data || !data.matchId) return { found: false };
    if (data.updatedAt && Date.now() - Number(data.updatedAt) > 6 * 3600 * 1000) {
      return { found: false };
    }
    return {
      found: true,
      code: clean,
      matchId: String(data.matchId),
      sectionId: data.sectionId ? String(data.sectionId) : undefined,
      label: data.label ? String(data.label) : undefined,
      hostPeerId: data.hostPeerId ? String(data.hostPeerId) : undefined,
    };
  } catch {
    return { found: false };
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
