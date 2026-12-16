import React, { useEffect, useRef, useState } from 'react';
import { Peer, DataConnection } from 'peerjs';
import {
  PEER_CONFIG,
  expandVarCodeCandidates,
  getVarCodeFallbackPeerIds,
  getVarCodePeerId,
  getVarPeerId,
  getVarRelayOrigins,
  normalizeVarConnectCode,
  normalizeVarMatchKey,
  readVarCodeFromFirestore,
  writeVarCameraSlotToFirestore,
} from '../constants/peerConfig';

interface VARTransmitterProps {
  onExit: () => void;
}

const SECTION_OPTIONS = [
  { id: 'attack', label: '🏐 Red / Ataque' },
  { id: 'serve', label: '🚀 Línea de Saque' },
  { id: 'halcon', label: '🦅 Ojo de Halcón' },
  { id: 'crowd', label: '👥 Vista General' },
  { id: 'timeout', label: '⏱️ Tiempo Técnico' },
] as const;

interface ResolvedCodeInfo {
  found: boolean;
  code?: string;
  matchId?: string;
  sectionId?: string;
  label?: string;
  hostPeerId?: string;
  hostPeerIds?: string[];
}

export const VARTransmitter: React.FC<VARTransmitterProps> = ({ onExit }) => {
  const [connectCode, setConnectCode] = useState('');
  const [matchId, setMatchId] = useState('');
  const [cameraLabel, setCameraLabel] = useState('Cámara Celular VAR');
  const [assignedSection, setAssignedSection] = useState<string>('attack');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [rotationDeg, setRotationDeg] = useState<0 | 90 | 270>(() => {
    try {
      const saved = Number(localStorage.getItem('jsport_var_tx_rotation_deg') || '0');
      return saved === 90 || saved === 270 ? saved : 0;
    } catch {
      return 0;
    }
  });
  const [status, setStatus] = useState<'idle' | 'connecting' | 'streaming' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [resolvedCodeBadge, setResolvedCodeBadge] = useState<string | null>(null);
  const [isLandscapeLocked, setIsLandscapeLocked] = useState<boolean>(() => {
    try {
      return localStorage.getItem('jsport_var_tx_landscape_locked') === '1';
    } catch {
      return false;
    }
  });
  const [isViewportPortrait, setIsViewportPortrait] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false
  );

  const rotationDegRef = useRef<0 | 90 | 270>(rotationDeg);
  rotationDegRef.current = rotationDeg;
  const isLandscapeLockedRef = useRef<boolean>(isLandscapeLocked);
  isLandscapeLockedRef.current = isLandscapeLocked;

  const statusRef = useRef<'idle' | 'connecting' | 'streaming' | 'error'>('idle');
  const setStatusSafe = (next: 'idle' | 'connecting' | 'streaming' | 'error') => {
    statusRef.current = next;
    setStatus(next);
  };

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const peerRef = useRef<Peer | null>(null);
  const dataConnsRef = useRef<DataConnection[]>([]);
  const mediaCallsRef = useRef<any[]>([]);
  const hostPeerIdFromUrlRef = useRef<string>('');
  const resolvedHostPeerIdRef = useRef<string>('');
  const resolvedHostPeerIdsRef = useRef<string[]>([]);
  const transmitterIdRef = useRef<string>(
    `cam_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  );
  const wsRef = useRef<WebSocket | null>(null);
  const matchBcRef = useRef<BroadcastChannel | null>(null);
  const codesBcRef = useRef<BroadcastChannel | null>(null);
  const wsRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const relayTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const peerRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const relayConnectedRef = useRef<boolean>(false);
  const cloudRelayConnectedRef = useRef<boolean>(false);
  const p2pConnectedRef = useRef<boolean>(false);
  const consoleVideoDecodedAtRef = useRef<number>(0);
  const activeSessionRef = useRef<{ matchId: string; label: string; section: string; code: string } | null>(null);
  const stoppedRef = useRef<boolean>(false);

  const resolveCodeFromServer = async (rawCode: string): Promise<ResolvedCodeInfo> => {
    const candidates = expandVarCodeCandidates(rawCode);
    if (candidates.length === 0) return { found: false };
    const clean = candidates[0];
    const origins = getVarRelayOrigins(false);

    for (const candidate of candidates) {
      for (const origin of origins) {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 2500) : null;
        try {
          const resp = await fetch(`${origin}/api/var/code/${encodeURIComponent(candidate)}`, {
            cache: 'no-store',
            signal: controller?.signal,
          });
          const ct = resp.headers.get('content-type') || '';
          if (resp.ok && ct.includes('application/json')) {
            const json = await resp.json();
            if (json?.found) {
              return {
                found: true,
                code: json.code || candidate,
                matchId: json.matchId,
                sectionId: json.sectionId,
                label: json.label,
                hostPeerId: json.hostPeerId,
                hostPeerIds: Array.isArray(json.hostPeerIds) ? json.hostPeerIds : undefined,
              };
            }
          }
        } catch {} finally {
          if (timer) clearTimeout(timer);
        }
      }
    }

    // Fallback por WebSocket /ws si está disponible
    if (typeof window !== 'undefined' && typeof WebSocket !== 'undefined') {
      try {
        const wsResult = await new Promise<ResolvedCodeInfo>((resolve) => {
          const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
          const tempWs = new WebSocket(`${proto}//${window.location.host}/ws`);
          let settled = false;
          const finish = (res: ResolvedCodeInfo) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try { tempWs.close(); } catch {}
            resolve(res);
          };
          const timer = setTimeout(() => finish({ found: false, code: clean }), 1100);
          tempWs.onopen = () => {
            candidates.forEach((candidate) => {
              try { tempWs.send(JSON.stringify({ type: 'VAR_JOIN_CODE', code: candidate })); } catch {}
            });
          };
          tempWs.onmessage = (ev) => {
            try {
              const msg = JSON.parse(String(ev.data));
              if (msg?.type === 'VAR_CODE_INFO' && msg.found) {
                finish({
                  found: true,
                  code: msg.code || clean,
                  matchId: msg.matchId,
                  sectionId: msg.sectionId,
                  label: msg.label,
                  hostPeerId: msg.hostPeerId,
                  hostPeerIds: Array.isArray(msg.hostPeerIds) ? msg.hostPeerIds : undefined,
                });
              }
            } catch {}
          };
          tempWs.onerror = () => finish({ found: false, code: clean });
        });
        if (wsResult.found) return wsResult;
      } catch {}
    }

    // Fallback directo vía Firestore REST (útil entre orígenes distintos o sin backend activo)
    const fsInfo = await readVarCodeFromFirestore(rawCode);
    if (fsInfo.found) return fsInfo;

    return { found: false, code: clean };
  };

  // Verificar código mientras el usuario escribe para pre-rellenar sección y nombre automáticamente
  useEffect(() => {
    const clean = normalizeVarConnectCode(connectCode);
    if (clean.length < 4) {
      setResolvedCodeBadge(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const info = await resolveCodeFromServer(clean);
      if (cancelled) return;
      if (info.found) {
        const effectiveCode = info.code || clean;
        const isMasterVarCode = effectiveCode.startsWith('VAR-');
        if (info.matchId) setMatchId(info.matchId);
        if (info.sectionId && !isMasterVarCode) setAssignedSection(info.sectionId);
        if (info.label && !isMasterVarCode) setCameraLabel(info.label);
        const ids = Array.from(
          new Set([info.hostPeerId, ...(info.hostPeerIds || [])].map((x) => (x || '').trim()).filter(Boolean))
        );
        if (ids.length > 0) {
          resolvedHostPeerIdRef.current = ids[0];
          resolvedHostPeerIdsRef.current = ids;
        }
        const secName = isMasterVarCode
          ? 'Consola Multi-Cámara VAR'
          : SECTION_OPTIONS.find((s) => s.id === info.sectionId)?.label || info.sectionId || 'VAR';
        setResolvedCodeBadge(`✓ Código vinculado: ${secName}${!isMasterVarCode && info.label ? ` · ${info.label}` : ''}`);
      } else {
        setResolvedCodeBadge(null);
      }
    }, 260);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [connectCode]);

  // 1. Leer parámetros opcionales de la URL (si se abrió en pestaña directa desde consola)
  useEffect(() => {
    stoppedRef.current = false;
    try {
      if (typeof window !== 'undefined') {
        const searchParams = new URLSearchParams(window.location.search);
        const hashRaw = (window.location.hash || '').replace(/^#/, '');
        const hashQuery = hashRaw.includes('?') ? hashRaw.slice(hashRaw.indexOf('?') + 1) : hashRaw;
        const hashParams = new URLSearchParams(hashQuery);
        const getParam = (key: string) => searchParams.get(key) || hashParams.get(key);

        const urlCamCode = getParam('camCode') || getParam('code') || '';
        const urlMatchId = getParam('var') || getParam('var_code') || getParam('matchId') || getParam('id');
        const normalizedMatchAsCode = normalizeVarConnectCode(urlMatchId || '');
        const matchParamLooksLikeVarCode =
          !urlCamCode && /^(CAM|VAR)-[A-Z0-9_-]{3,}$/.test(normalizedMatchAsCode);

        const cleanCode = normalizeVarConnectCode(urlCamCode || (matchParamLooksLikeVarCode ? urlMatchId || '' : ''));
        if (cleanCode) setConnectCode(cleanCode);

        let currentMatchId = '';
        if (urlMatchId && !matchParamLooksLikeVarCode) {
          currentMatchId = urlMatchId.trim();
          setMatchId(currentMatchId);
        }

        const hostParam = (getParam('host') || getParam('hostPeer') || '').trim();
        if (hostParam) {
          hostPeerIdFromUrlRef.current = hostParam;
          resolvedHostPeerIdRef.current = hostParam;
        }

        const sec = getParam('section') || getParam('sec') || 'attack';
        let secLabel = 'Cámara Celular VAR';
        setAssignedSection(sec);
        if (sec === 'attack') secLabel = 'Cámara de Red / Ataque';
        else if (sec === 'serve') secLabel = 'Cámara de Saque / Fondo';
        else if (sec === 'halcon') secLabel = 'Cámara de Línea In/Out';
        else if (sec === 'crowd') secLabel = 'Cámara Vista General';
        else if (sec === 'timeout') secLabel = 'Cámara de Tiempo Técnico';

        const lbl = getParam('label');
        if (lbl) {
          try {
            secLabel = decodeURIComponent(lbl);
          } catch {
            secLabel = lbl;
          }
        }
        setCameraLabel(secLabel);

        // Auto-iniciar transmisión si se abrió con enlace directo de pestaña
        if (currentMatchId || cleanCode) {
          initAndAutoConnect(currentMatchId || cleanCode, secLabel, sec, cleanCode);
        }
      }
    } catch (e) {
      console.warn('Error leyendo parámetros de cámara VAR:', e);
    }

    const handleUnload = () => {
      cleanupRemoteRegistration();
    };
    window.addEventListener('beforeunload', handleUnload);

    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      stoppedRef.current = true;
      stopTransmission();
    };
  }, []);

  // Mantener la orientación elegida fija hasta que el usuario decida cambiarla o salir
  useEffect(() => {
    const syncViewportAndLock = () => {
      setIsViewportPortrait(window.innerHeight > window.innerWidth);
      if (isLandscapeLockedRef.current) {
        try {
          (screen.orientation as any)?.lock?.('landscape')?.catch?.(() => {});
        } catch {}
      }
    };
    syncViewportAndLock();
    window.addEventListener('resize', syncViewportAndLock);
    window.addEventListener('orientationchange', syncViewportAndLock);
    document.addEventListener('visibilitychange', syncViewportAndLock);
    document.addEventListener('fullscreenchange', syncViewportAndLock);
    return () => {
      window.removeEventListener('resize', syncViewportAndLock);
      window.removeEventListener('orientationchange', syncViewportAndLock);
      document.removeEventListener('visibilitychange', syncViewportAndLock);
      document.removeEventListener('fullscreenchange', syncViewportAndLock);
    };
  }, []);

  const cleanupRemoteRegistration = () => {
    const sess = activeSessionRef.current;
    if (!sess) return;
    const matchKey = normalizeVarMatchKey(sess.matchId);
    const camId = transmitterIdRef.current;
    getVarRelayOrigins(false).forEach((origin) => {
      try {
        fetch(`${origin}/api/var/cameras/${encodeURIComponent(matchKey)}/${encodeURIComponent(camId)}`, {
          method: 'DELETE',
          keepalive: true,
        }).catch(() => {});
      } catch {}
    });
  };

  const startLocalCamera = async (preferredFacing: 'environment' | 'user' = facingMode) => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMessage('Tu navegador no permite acceso a la cámara. Usa Chrome o Safari con HTTPS.');
      setStatusSafe('error');
      return null;
    }

    const attempts: MediaStreamConstraints[] = [
      {
        video: {
          facingMode: preferredFacing,
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30, max: 30 },
        },
        audio: false,
      },
      {
        video: { facingMode: preferredFacing },
        audio: false,
      },
      {
        video: true,
        audio: false,
      },
    ];

    let lastErrName = '';
    for (const constraints of attempts) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.muted = true;
          videoRef.current.playsInline = true;
          videoRef.current.setAttribute('webkit-playsinline', 'true');
          videoRef.current.srcObject = stream;
          try {
            await videoRef.current.play();
          } catch {}
        }
        return stream;
      } catch (err: any) {
        lastErrName = err?.name || '';
        if (lastErrName === 'NotAllowedError' || lastErrName === 'PermissionDeniedError') {
          break;
        }
      }
    }

    if (lastErrName === 'NotReadableError' || lastErrName === 'TrackStartError') {
      setErrorMessage(
        'La cámara de este dispositivo ya está en uso por otra pestaña o app. Abre este enlace en otro celular para conectar más cámaras.'
      );
    } else if (lastErrName === 'NotAllowedError' || lastErrName === 'PermissionDeniedError') {
      setErrorMessage('Permiso de cámara denegado. Autoriza el acceso a la cámara en tu navegador e intenta de nuevo.');
    } else if (lastErrName === 'NotFoundError' || lastErrName === 'DevicesNotFoundError') {
      setErrorMessage('No se encontró ninguna cámara disponible en este dispositivo.');
    } else if (lastErrName === 'SecurityError') {
      setErrorMessage('Por seguridad del navegador, la cámara solo funciona usando HTTPS.');
    } else if (lastErrName === 'OverconstrainedError') {
      setErrorMessage('La resolución solicitada no es compatible con tu cámara. Intenta de nuevo.');
    } else {
      setErrorMessage('No se pudo activar la cámara. Presiona "Conectar y Transmitir" y autoriza el permiso de cámara.');
    }
    setStatusSafe('error');
    return null;
  };

  const clearConnectionLoops = () => {
    if (relayTimerRef.current) {
      clearInterval(relayTimerRef.current);
      relayTimerRef.current = null;
    }
    if (peerRetryTimerRef.current) {
      clearTimeout(peerRetryTimerRef.current);
      peerRetryTimerRef.current = null;
    }
    if (wsRetryTimerRef.current) {
      clearTimeout(wsRetryTimerRef.current);
      wsRetryTimerRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {}
      wsRef.current = null;
    }
    if (matchBcRef.current) {
      try { matchBcRef.current.close(); } catch {}
      matchBcRef.current = null;
    }
    if (codesBcRef.current) {
      try { codesBcRef.current.close(); } catch {}
      codesBcRef.current = null;
    }
    dataConnsRef.current.forEach((conn) => {
      try {
        conn.close();
      } catch {}
    });
    dataConnsRef.current = [];
    mediaCallsRef.current.forEach((mc) => {
      try {
        mc.close();
      } catch {}
    });
    mediaCallsRef.current = [];
    if (peerRef.current) {
      try {
        peerRef.current.destroy();
      } catch {}
      peerRef.current = null;
    }
  };

  const connectToMaster = (
    activeStream: MediaStream,
    targetMatchId = matchId,
    label = cameraLabel,
    section = assignedSection,
    codeToUse = connectCode,
    codeAlreadyConfirmed = false
  ) => {
    let cleanCode = normalizeVarConnectCode(codeToUse);
    const cleanId = (targetMatchId || cleanCode || '').trim();
    if (!cleanId && !cleanCode) {
      setErrorMessage('Ingresa el código de conexión mostrado en la consola VAR.');
      setStatusSafe('error');
      return;
    }

    clearConnectionLoops();
    relayConnectedRef.current = false;
    cloudRelayConnectedRef.current = false;
    p2pConnectedRef.current = false;
    consoleVideoDecodedAtRef.current = 0;
    activeSessionRef.current = { matchId: cleanId, label, section, code: cleanCode };

    setStatusSafe('connecting');
    setErrorMessage('');

    let matchKey = normalizeVarMatchKey(cleanId);
    let resolvedLabel = label;
    let resolvedSection = section;
    let codeConfirmed = codeAlreadyConfirmed || Boolean(hostPeerIdFromUrlRef.current);
    const camId = transmitterIdRef.current;
    const relayOrigins = getVarRelayOrigins(false);

    const captureCanvas = document.createElement('canvas');
    const captureCtx = captureCanvas.getContext('2d', { alpha: false });
    const cloudCanvas = document.createElement('canvas');
    const cloudCtx = cloudCanvas.getContext('2d', { alpha: false });
    let matchBcKey = '';
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        matchBcKey = matchKey;
        matchBcRef.current = new BroadcastChannel(`jsport_var_${matchKey}`);
        codesBcRef.current = new BroadcastChannel('jsport_var_codes');
      }
    } catch {}
    const connectStartedAt = Date.now();
    let relayFailures = 0;
    let postInFlight = false;
    let lastResolveCheck = 0;
    let lastPeerRedialAt = 0;
    let lastCloudRelayAt = 0;
    let lastFrameSentAt = 0;
    let lastFrameEncodeMs = 0;
    const pendingDialTargets = new Set<string>();
    const dialedTargetsAt = new Map<string, number>();
    const mediaCallStartedAt = new Map<any, number>();
    let dialTargetRef: ((targetHostId: string, force?: boolean) => void) | null = null;
    let triggerPeerRef: (() => void) | null = null;

    const ensureTargetsDialed = (ids: string[], force = false) => {
      const cleaned = ids.map((x) => (x || '').trim()).filter(Boolean);
      if (cleaned.length === 0) return;
      if (peerRef.current && !peerRef.current.destroyed && peerRef.current.open) {
        cleaned.forEach((id) => dialTargetRef?.(id, force));
      } else {
        cleaned.forEach((id) => pendingDialTargets.add(id));
        if (!peerRef.current || peerRef.current.destroyed) {
          triggerPeerRef?.();
        }
      }
    };

    const captureNativeFrame = (
      canvas: HTMLCanvasElement,
      ctx: CanvasRenderingContext2D | null,
      maxEdge: number,
      quality: number
    ): string => {
      const videoEl = videoRef.current;
      if (!ctx || !videoEl || videoEl.readyState < 2 || videoEl.videoWidth <= 0 || videoEl.videoHeight <= 0) {
        return '';
      }
      try {
        const vw = videoEl.videoWidth;
        const vh = videoEl.videoHeight;
        const rot = rotationDegRef.current;

        if (rot === 90 || rot === 270) {
          const rw = vh;
          const rh = vw;
          const scale = Math.min(1, maxEdge / Math.max(rw, rh));
          const cw = Math.max(2, Math.round(rw * scale));
          const ch = Math.max(2, Math.round(rh * scale));
          const dw = Math.max(2, Math.round(vw * scale));
          const dh = Math.max(2, Math.round(vh * scale));
          if (canvas.width !== cw || canvas.height !== ch) {
            canvas.width = cw;
            canvas.height = ch;
          }
          ctx.clearRect(0, 0, cw, ch);
          ctx.save();
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'low';
          ctx.translate(cw / 2, ch / 2);
          ctx.rotate((rot * Math.PI) / 180);
          ctx.drawImage(videoEl, -dw / 2, -dh / 2, dw, dh);
          ctx.restore();
          return canvas.toDataURL('image/jpeg', quality);
        }

        // Capturar el encuadre completo en el tamaño normal/nativo de la cámara sin recortar
        const scale = Math.min(1, maxEdge / Math.max(vw, vh));
        const cw = Math.max(2, Math.round(vw * scale));
        const ch = Math.max(2, Math.round(vh * scale));
        if (canvas.width !== cw || canvas.height !== ch) {
          canvas.width = cw;
          canvas.height = ch;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'low';
        ctx.drawImage(videoEl, 0, 0, vw, vh, 0, 0, cw, ch);
        return canvas.toDataURL('image/jpeg', quality);
      } catch {
        return '';
      }
    };

    // Frames ligeros y rápidos para tiempo real (sin lag ni acumulación en móviles)
    const captureFrame = (): string => captureNativeFrame(captureCanvas, captureCtx, 640, 0.55);

    const captureRelayThumbFrame = (): string => captureNativeFrame(cloudCanvas, cloudCtx, 480, 0.5);

    const applyResolvedInfo = (info: ResolvedCodeInfo) => {
      if (!info.found) return;
      codeConfirmed = true;
      if (info.code) {
        cleanCode = normalizeVarConnectCode(info.code);
        if (activeSessionRef.current) activeSessionRef.current.code = cleanCode;
      }
      const isMasterVarCode = cleanCode.startsWith('VAR-');
      if (info.matchId) {
        const nextKey = normalizeVarMatchKey(info.matchId);
        if (nextKey && nextKey !== matchKey) {
          matchKey = nextKey;
          setMatchId(info.matchId);
          if (activeSessionRef.current) activeSessionRef.current.matchId = info.matchId;
        }
      }
      if (info.sectionId && !isMasterVarCode) {
        resolvedSection = info.sectionId;
        setAssignedSection(info.sectionId);
      }
      if (info.label && !isMasterVarCode && (resolvedLabel === 'Cámara Celular VAR' || !resolvedLabel.trim())) {
        resolvedLabel = info.label;
        setCameraLabel(info.label);
      }
      const discoveredIds = Array.from(
        new Set([info.hostPeerId, ...(info.hostPeerIds || [])].map((x) => (x || '').trim()).filter(Boolean))
      );
      if (discoveredIds.length > 0) {
        const merged = Array.from(new Set([...discoveredIds, ...resolvedHostPeerIdsRef.current]));
        resolvedHostPeerIdsRef.current = merged;
        resolvedHostPeerIdRef.current = discoveredIds[0];
        if (!p2pConnectedRef.current) {
          ensureTargetsDialed(discoveredIds);
        }
      }
    };

    // Canal WebSocket /ws en tiempo real con auto-reconexión y confirmación real de consola
    let wsConsoleActive = false;
    const openWebSocket = () => {
      if (stoppedRef.current || typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
      try {
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
        wsRef.current = ws;
        ws.onopen = () => {
          if (stoppedRef.current) return;
          if (cleanCode) {
            expandVarCodeCandidates(cleanCode).forEach((candidate) => {
              try { ws.send(JSON.stringify({ type: 'VAR_JOIN_CODE', code: candidate })); } catch {}
            });
          }
          const firstFrame = captureFrame();
          if (firstFrame) {
            try {
              ws.send(
                JSON.stringify({
                  type: 'VAR_FRAME',
                  matchId: matchKey,
                  camCode: cleanCode || undefined,
                  camId,
                  sectionId: resolvedSection || 'attack',
                  label: resolvedLabel || 'Cámara Celular VAR',
                  frameDataUrl: firstFrame,
                  updatedAt: Date.now(),
                })
              );
            } catch {}
          }
        };
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data));
            if (msg?.type === 'VAR_CODE_INFO' && msg.found) {
              applyResolvedInfo({
                found: true,
                code: msg.code || cleanCode,
                matchId: msg.matchId,
                sectionId: msg.sectionId,
                label: msg.label,
                hostPeerId: msg.hostPeerId,
                hostPeerIds: Array.isArray(msg.hostPeerIds) ? msg.hostPeerIds : undefined,
              });
            } else if (msg?.type === 'VAR_FRAME_ACK' && msg.camId === camId) {
              wsConsoleActive = Boolean(msg.consoleActive);
              if (msg.videoDecoded) {
                consoleVideoDecodedAtRef.current = Date.now();
              }
              if (wsConsoleActive) {
                relayFailures = 0;
                relayConnectedRef.current = true;
                if (statusRef.current !== 'streaming' && msg.hasFrame !== false) {
                  setStatusSafe('streaming');
                  setErrorMessage('');
                }
              } else {
                relayConnectedRef.current = false;
              }
            } else if (msg?.type === 'VAR_VIDEO_DECODED' && msg.camId === camId) {
              if (msg.videoDecoded) {
                consoleVideoDecodedAtRef.current = Date.now();
              } else {
                consoleVideoDecodedAtRef.current = 0;
              }
            }
          } catch {}
        };
        ws.onerror = () => {
          wsConsoleActive = false;
          try { ws.close(); } catch {}
        };
        ws.onclose = () => {
          wsConsoleActive = false;
          if (wsRef.current === ws) wsRef.current = null;
          if (!stoppedRef.current) {
            if (wsRetryTimerRef.current) clearTimeout(wsRetryTimerRef.current);
            wsRetryTimerRef.current = setTimeout(openWebSocket, 1100);
          }
        };
      } catch {}
    };
    openWebSocket();

    const getCandidateFallbackPeerIds = (): string[] => {
      if (!cleanCode) return [];
      const all = new Set<string>();
      expandVarCodeCandidates(cleanCode).forEach((candidate) => {
        getVarCodeFallbackPeerIds(candidate).forEach((pid) => all.add(pid));
      });
      return Array.from(all);
    };

    const resolveTargetPeerIds = async (): Promise<string[]> => {
      const targets = new Set<string>();
      if (hostPeerIdFromUrlRef.current) targets.add(hostPeerIdFromUrlRef.current);
      if (resolvedHostPeerIdRef.current) targets.add(resolvedHostPeerIdRef.current);
      resolvedHostPeerIdsRef.current.forEach((id) => targets.add(id));
      pendingDialTargets.forEach((id) => targets.add(id));

      if (cleanCode) {
        const info = await resolveCodeFromServer(cleanCode);
        if (info.found) {
          applyResolvedInfo(info);
          if (info.hostPeerId) targets.add(info.hostPeerId);
          (info.hostPeerIds || []).forEach((id) => targets.add(id));
        }
        const primaryFallbacks = getVarCodeFallbackPeerIds(info.code || cleanCode).slice(0, 2);
        primaryFallbacks.forEach((id) => targets.add(id));
        const codePeerId = getVarCodePeerId(cleanCode);
        if (codePeerId) targets.add(codePeerId);
      }

      if (targets.size === 0 && cleanId) {
        for (const origin of relayOrigins) {
          try {
            const resp = await fetch(`${origin}/api/var/host/${encodeURIComponent(matchKey)}`, { cache: 'no-store' });
            const ct = resp.headers.get('content-type') || '';
            if (resp.ok && ct.includes('application/json')) {
              const json = await resp.json();
              if (json?.hostPeerId) {
                resolvedHostPeerIdRef.current = String(json.hostPeerId);
                targets.add(resolvedHostPeerIdRef.current);
                break;
              }
            }
          } catch {}
        }
        if (targets.size === 0) targets.add(getVarPeerId(cleanId));
      }

      return Array.from(targets);
    };

    // CANAL 1 y 2: WebRTC MediaCall (30fps) > WebSocket /ws & DataChannel (~11fps sin bloqueo) > HTTP Relay respaldo
    let lastHttpKeepAliveAt = 0;
    const sendRelayFrame = async () => {
      if (stoppedRef.current) return;
      const now = Date.now();
      const wsOpen = Boolean(wsRef.current && wsRef.current.readyState === WebSocket.OPEN);
      const openConns = dataConnsRef.current.filter((conn) => conn && conn.open);
      const activeStreamNow = streamRef.current || activeStream;
      const streamIsLive =
        Boolean(activeStreamNow?.active) &&
        activeStreamNow.getVideoTracks().some((t) => t.readyState === 'live');
      const hasActiveMediaCall =
        streamIsLive &&
        mediaCallsRef.current.some((mc) => {
          const ice = mc?.peerConnection?.iceConnectionState;
          return ice === 'connected' || ice === 'completed';
        });
      p2pConnectedRef.current = openConns.length > 0 || hasActiveMediaCall;

      const hasConfirmedDecodedVideo =
        hasActiveMediaCall &&
        consoleVideoDecodedAtRef.current > 0 &&
        now - consoleVideoDecodedAtRef.current < 4500;

      // Solo reducir el envío JPEG cuando la consola YA confirmó que está decodificando píxeles WebRTC reales
      if (hasConfirmedDecodedVideo && now - lastHttpKeepAliveAt < 2000) {
        return;
      }

      // Ritmo adaptativo para que el video nunca se acumule ni se vuelva lento en el celular
      const minFrameGapMs = Math.max(66, Math.min(180, Math.round(lastFrameEncodeMs * 2.2)));
      if (now - lastFrameSentAt < minFrameGapMs) {
        return;
      }

      // Evitar acumulación de frames viejos si el WebSocket está temporalmente congestionado
      if (wsOpen && wsRef.current && wsRef.current.bufferedAmount > 64 * 1024) {
        return;
      }

      if (
        cleanCode &&
        (!codeConfirmed || resolvedHostPeerIdsRef.current.length === 0 || !p2pConnectedRef.current) &&
        now - lastResolveCheck > 2800
      ) {
        lastResolveCheck = now;
        resolveCodeFromServer(cleanCode)
          .then((info) => {
            if (!stoppedRef.current && info.found) {
              applyResolvedInfo(info);
            }
          })
          .catch(() => {});
      }

      const encodeStart = performance.now();
      const frameDataUrl = hasConfirmedDecodedVideo ? captureRelayThumbFrame() : captureFrame();
      lastFrameEncodeMs = performance.now() - encodeStart;
      if (!frameDataUrl) return;
      lastFrameSentAt = now;

      const bodyPayload = {
        camId,
        camCode: cleanCode || undefined,
        sectionId: resolvedSection || 'attack',
        label: resolvedLabel || 'Cámara Celular VAR',
        frameDataUrl,
        updatedAt: now,
      };

      if (wsOpen && wsRef.current) {
        try {
          wsRef.current.send(JSON.stringify({ type: 'VAR_FRAME', matchId: matchKey, ...bodyPayload }));
        } catch {}
      }

      openConns.forEach((conn) => {
        try {
          const dc = (conn as any).dataChannel as RTCDataChannel | undefined;
          if (dc && dc.bufferedAmount > 64 * 1024) return;
          conn.send({ type: 'VAR_FRAME', ...bodyPayload });
        } catch {}
      });
      if (p2pConnectedRef.current && statusRef.current !== 'streaming') {
        setStatusSafe('streaming');
        setErrorMessage('');
      }

      try {
        if (typeof BroadcastChannel !== 'undefined') {
          if (matchBcKey !== matchKey) {
            try { matchBcRef.current?.close(); } catch {}
            matchBcKey = matchKey;
            matchBcRef.current = new BroadcastChannel(`jsport_var_${matchKey}`);
          }
          matchBcRef.current?.postMessage({ type: 'VAR_FRAME', ...bodyPayload });
          if (cleanCode) {
            codesBcRef.current?.postMessage({ type: 'VAR_FRAME', ...bodyPayload });
          }
        }
      } catch {}

      // Cuando WS ya confirmó consola activa o hay video decodificado, no saturar HTTP POST; enviar respaldo cada 1.2s/1.8s
      const hasFastConfirmedChannel = (wsOpen && wsConsoleActive) || openConns.length > 0 || hasConfirmedDecodedVideo;
      if (hasFastConfirmedChannel && now - lastHttpKeepAliveAt < (hasConfirmedDecodedVideo ? 2000 : 1200)) {
        return;
      }
      if (postInFlight) return;
      postInFlight = true;
      lastHttpKeepAliveAt = now;

      try {
        const results = await Promise.all(
          relayOrigins.map((origin) => {
            const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = controller ? setTimeout(() => controller.abort(), 1600) : null;
            return fetch(`${origin}/api/var/cameras/${encodeURIComponent(matchKey)}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(bodyPayload),
              signal: controller?.signal,
            })
              .then(async (r) => {
                const ct = r.headers.get('content-type') || '';
                if (!r.ok || !ct.includes('application/json')) return { ok: false, consoleActive: false };
                const json = await r.json().catch(() => null);
                return { ok: true, consoleActive: Boolean(json?.consoleActive) };
              })
              .catch(() => ({ ok: false, consoleActive: false }))
              .finally(() => {
                if (timer) clearTimeout(timer);
              });
          })
        );

        const anyConsoleActive = results.some((r) => r.ok && r.consoleActive);
        if (anyConsoleActive) {
          relayFailures = 0;
          relayConnectedRef.current = true;
          if (statusRef.current !== 'streaming') {
            setStatusSafe('streaming');
            setErrorMessage('');
          }
        } else {
          relayConnectedRef.current = wsConsoleActive;
          if (!wsConsoleActive) relayFailures++;

          if (!p2pConnectedRef.current && now - lastPeerRedialAt > 5000) {
            lastPeerRedialAt = now;
            const retryTargets = Array.from(
              new Set([...resolvedHostPeerIdsRef.current, ...getCandidateFallbackPeerIds()])
            ).slice(0, 2);
            if (retryTargets.length > 0) {
              ensureTargetsDialed(retryTargets);
            }
          }

          // Fallback automático por Firestore REST cuando no hay consola en el mismo servidor (ej. ais-dev ↔ ais-pre o red móvil sin TURN)
          if (
            !hasConfirmedDecodedVideo &&
            !relayConnectedRef.current &&
            now - connectStartedAt > 1200 &&
            (codeConfirmed || Boolean(cleanId)) &&
            now - lastCloudRelayAt >= 850
          ) {
            lastCloudRelayAt = now;
            const cloudFrame = captureRelayThumbFrame() || frameDataUrl;
            const cloudOk = await writeVarCameraSlotToFirestore(matchKey, {
              camId,
              camCode: cleanCode || undefined,
              sectionId: resolvedSection || 'attack',
              label: resolvedLabel || 'Cámara Celular VAR',
              frameDataUrl: cloudFrame,
              updatedAt: now,
            });
            if (cloudOk && codeConfirmed) {
              cloudRelayConnectedRef.current = true;
              relayFailures = 0;
              if (statusRef.current !== 'streaming') {
                setStatusSafe('streaming');
                setErrorMessage('');
              }
            }
          }

          const elapsedMs = now - connectStartedAt;
          if (
            elapsedMs > 18000 &&
            relayFailures >= 10 &&
            !p2pConnectedRef.current &&
            !relayConnectedRef.current &&
            !cloudRelayConnectedRef.current
          ) {
            setStatusSafe('error');
            setErrorMessage(
              codeConfirmed
                ? 'Consola VAR encontrada, pero la señal de video no pudo pasar. Verifica tu conexión a internet e intenta de nuevo.'
                : 'No se encontró una consola VAR activa con ese código. Verifica que el código sea correcto y que el panel VAR esté abierto.'
            );
          }
        }
      } finally {
        postInFlight = false;
      }
    };

    sendRelayFrame();
    relayTimerRef.current = setInterval(sendRelayFrame, 66);

    // CANAL 3: PeerJS WebRTC (MediaCall 30fps + DataChannel directo al código / hostPeerIds sin tumbar llamadas vivas)
    let peerRetries = 0;
    const startPeerConnection = async () => {
      if (stoppedRef.current) return;
      dataConnsRef.current.forEach((c) => {
        try {
          c.close();
        } catch {}
      });
      dataConnsRef.current = [];
      mediaCallsRef.current.forEach((mc) => {
        try {
          mc.close();
        } catch {}
      });
      mediaCallsRef.current = [];
      dialedTargetsAt.clear();
      if (peerRef.current) {
        try {
          peerRef.current.destroy();
        } catch {}
        peerRef.current = null;
      }

      const targetIds = await resolveTargetPeerIds();
      if (stoppedRef.current || targetIds.length === 0) return;

      try {
        const peer = new Peer(PEER_CONFIG);
        peerRef.current = peer;

        const isMediaCallHealthy = (mc: any): boolean => {
          const pc = mc?.peerConnection as RTCPeerConnection | undefined;
          if (!pc) return false;
          const ice = pc.iceConnectionState;
          if (ice === 'connected' || ice === 'completed') return true;
          if (pc.signalingState === 'closed' || ice === 'failed' || ice === 'closed') return false;
          const startedAt = mediaCallStartedAt.get(mc) || 0;
          return (ice === 'new' || ice === 'checking') && Date.now() - startedAt < 12000;
        };

        const dialHost = (targetHostId: string, force = false) => {
          const targetId = (targetHostId || '').trim();
          if (!targetId || stoppedRef.current || peer.destroyed || !peer.open) return;

          const alreadyDataOpen = dataConnsRef.current.some((c) => c.open && c.peer === targetId);
          const alreadyMediaHealthy = mediaCallsRef.current.some(
            (m) => m.peer === targetId && isMediaCallHealthy(m)
          );
          if (alreadyDataOpen && alreadyMediaHealthy) return;

          const lastDial = dialedTargetsAt.get(targetId) || 0;
          if (!force && alreadyMediaHealthy && Date.now() - lastDial < 8000) return;
          if (!force && Date.now() - lastDial < 5500) return;
          dialedTargetsAt.set(targetId, Date.now());

          // Close stale unopened DataConnections to the same host before re-dialing
          dataConnsRef.current = dataConnsRef.current.filter((c) => {
            if (c.peer === targetId && !c.open) {
              try { c.close(); } catch {}
              try {
                const pc = (c as any).peerConnection as RTCPeerConnection | undefined;
                if (pc && pc.signalingState !== 'closed') pc.close();
              } catch {}
              return false;
            }
            return true;
          });
          // IMPORTANT: Never kill a one-way MediaCall just because m.open is false!
          // PeerJS keeps m.open === false when the receiver uses call.answer() with no return stream.
          mediaCallsRef.current = mediaCallsRef.current.filter((m) => {
            if (m.peer === targetId && !isMediaCallHealthy(m)) {
              mediaCallStartedAt.delete(m);
              try { m.close(); } catch {}
              try {
                const pc = (m as any).peerConnection as RTCPeerConnection | undefined;
                if (pc && pc.signalingState !== 'closed') pc.close();
              } catch {}
              return false;
            }
            return true;
          });

          const currentStream = streamRef.current || activeStream;

          // 3A. DataChannel no bloqueante (evita retrasos si se pierde un paquete en WiFi/4G)
          if (!alreadyDataOpen) {
            try {
              const conn = peer.connect(targetId, { reliable: false });
              dataConnsRef.current.push(conn);
              conn.on('open', () => {
                p2pConnectedRef.current = true;
                setStatusSafe('streaming');
                setErrorMessage('');
                try {
                  conn.send({
                    type: 'VAR_FRAME',
                    camId,
                    camCode: cleanCode || undefined,
                    sectionId: resolvedSection || 'attack',
                    label: resolvedLabel || 'Cámara Celular VAR',
                    frameDataUrl: captureFrame(),
                    updatedAt: Date.now(),
                  });
                } catch {}
              });
              conn.on('data', (msg: any) => {
                if (msg?.type === 'VAR_VIDEO_DECODED' && msg.camId === camId) {
                  if (msg.videoDecoded) {
                    consoleVideoDecodedAtRef.current = Date.now();
                  } else {
                    consoleVideoDecodedAtRef.current = 0;
                  }
                } else if (msg?.type === 'VAR_HOST_HANDOFF' && msg.hostPeerId) {
                  const handoffId = String(msg.hostPeerId).trim();
                  resolvedHostPeerIdRef.current = handoffId;
                  if (handoffId && !resolvedHostPeerIdsRef.current.includes(handoffId)) {
                    resolvedHostPeerIdsRef.current = [handoffId, ...resolvedHostPeerIdsRef.current];
                  }
                  if (msg.matchId) {
                    matchKey = normalizeVarMatchKey(String(msg.matchId));
                    setMatchId(String(msg.matchId));
                  }
                }
              });
              const cleanupConn = () => {
                try {
                  const pc = (conn as any).peerConnection as RTCPeerConnection | undefined;
                  if (pc && pc.signalingState !== 'closed') pc.close();
                } catch {}
                dataConnsRef.current = dataConnsRef.current.filter((c) => c !== conn);
                p2pConnectedRef.current =
                  dataConnsRef.current.some((c) => c.open) ||
                  mediaCallsRef.current.some((m) => isMediaCallHealthy(m));
              };
              conn.on('close', cleanupConn);
              conn.on('error', cleanupConn);
            } catch {}
          }

          // 3B. MediaCall 30fps (solo si no existe ya una llamada sana/conectando hacia este host)
          if (!alreadyMediaHealthy) {
            try {
              const call = peer.call(targetId, currentStream, {
                metadata: {
                  label: resolvedLabel || 'Cámara Celular',
                  section: resolvedSection || 'attack',
                  transmitterId: camId,
                  camCode: cleanCode || undefined,
                },
              });
              if (call) {
                mediaCallStartedAt.set(call, Date.now());
                mediaCallsRef.current.push(call);
                const pc = (call as any).peerConnection as RTCPeerConnection | undefined;
                let onIceState: (() => void) | null = null;
                const cleanupCall = () => {
                  mediaCallStartedAt.delete(call);
                  try {
                    const cPc = (call as any).peerConnection as RTCPeerConnection | undefined;
                    if (cPc && onIceState) {
                      cPc.removeEventListener?.('iceconnectionstatechange', onIceState);
                    }
                    if (cPc && cPc.signalingState !== 'closed') cPc.close();
                  } catch {}
                  mediaCallsRef.current = mediaCallsRef.current.filter((m) => m !== call);
                };
                if (pc) {
                  onIceState = () => {
                    const state = pc.iceConnectionState;
                    if (state === 'connected' || state === 'completed') {
                      p2pConnectedRef.current = true;
                      if (statusRef.current !== 'streaming') {
                        setStatusSafe('streaming');
                        setErrorMessage('');
                      }
                    } else if (state === 'failed' || state === 'closed') {
                      cleanupCall();
                    }
                  };
                  pc.addEventListener?.('iceconnectionstatechange', onIceState);
                }
                call.on('error', cleanupCall);
                call.on('close', () => {
                  cleanupCall();
                  if (!stoppedRef.current && !relayConnectedRef.current && !cloudRelayConnectedRef.current && dataConnsRef.current.every((c) => !c.open)) {
                    p2pConnectedRef.current = false;
                    if (peerRetries < 15) {
                      peerRetries++;
                      if (peerRetryTimerRef.current) clearTimeout(peerRetryTimerRef.current);
                      peerRetryTimerRef.current = setTimeout(startPeerConnection, 3000);
                    }
                  }
                });
              }
            } catch {}
          }
        };

        dialTargetRef = dialHost;

        peer.on('open', () => {
          if (stoppedRef.current) return;
          // Priorizar máximo 2 IDs simultáneos para evitar saturar RTCPeerConnection en móviles
          const allInitial = Array.from(
            new Set([
              ...resolvedHostPeerIdsRef.current,
              ...targetIds,
              ...Array.from(pendingDialTargets),
            ])
          ).slice(0, 2);
          pendingDialTargets.clear();
          allInitial.forEach((id) => dialHost(id));
        });

        peer.on('error', (err: any) => {
          if (stoppedRef.current) return;
          const errType = err?.type || '';
          const stillOpen = dataConnsRef.current.some((c) => c.open);
          p2pConnectedRef.current = stillOpen;

          // Un peer objetivo faltante (ej. ranura base tomada por pestaña vieja) NO debe destruir el Peer ni matar las conexiones activas
          if (errType === 'peer-unavailable') {
            if (!stillOpen && peer.open && !peer.destroyed) {
              const fallbackSlots = Array.from(
                new Set([
                  ...resolvedHostPeerIdsRef.current,
                  ...getCandidateFallbackPeerIds(),
                ])
              ).slice(0, 2);
              fallbackSlots.forEach((id) => dialHost(id));
              if (cleanCode) {
                setTimeout(() => {
                  if (stoppedRef.current || p2pConnectedRef.current) return;
                  resolveCodeFromServer(cleanCode)
                    .then((info) => {
                      if (!stoppedRef.current && info.found) {
                        applyResolvedInfo(info);
                      }
                    })
                    .catch(() => {});
                }, 1800);
              }
            }
            return;
          }

          if (!stillOpen && peerRetries < 15) {
            peerRetries++;
            if (peerRetryTimerRef.current) clearTimeout(peerRetryTimerRef.current);
            peerRetryTimerRef.current = setTimeout(startPeerConnection, 3200);
          }
        });
      } catch {}
    };

    triggerPeerRef = startPeerConnection;
    startPeerConnection();
  };

  const initAndAutoConnect = async (
    cleanMatchId: string,
    label: string,
    section: string,
    cleanCode = ''
  ) => {
    const stream = await startLocalCamera('environment');
    if (stream) {
      connectToMaster(stream, cleanMatchId, label, section, cleanCode);
    }
  };

  const toggleFacingMode = async () => {
    const newFacing = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(newFacing);
    const newStream = await startLocalCamera(newFacing);
    if (newStream && (statusRef.current === 'streaming' || statusRef.current === 'connecting')) {
      connectToMaster(newStream, matchId, cameraLabel, assignedSection, connectCode);
    }
  };

  const stopTransmission = () => {
    cleanupRemoteRegistration();
    clearConnectionLoops();
    if (streamRef.current) {
      try {
        streamRef.current.getTracks().forEach((t) => t.stop());
      } catch {}
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    relayConnectedRef.current = false;
    p2pConnectedRef.current = false;
    setStatusSafe('idle');
  };

  const handleManualStart = async () => {
    const cleanCode = normalizeVarConnectCode(connectCode);
    if (!cleanCode && !matchId.trim()) {
      setErrorMessage('Por favor ingresa el Código de Conexión (ej: CAM-4K9M).');
      return;
    }
    stoppedRef.current = false;
    setErrorMessage('');
    setStatusSafe('connecting');

    // Iniciar la cámara de inmediato dentro del toque del usuario para no perder permisos en Safari/Chrome móvil
    const cameraPromise = startLocalCamera(facingMode);

    let targetMatch = matchId.trim() || cleanCode;
    let targetSection = assignedSection;
    let targetLabel = cameraLabel;
    let codeConfirmed = false;

    const resolvePromise = cleanCode
      ? (async () => {
          resolvedHostPeerIdRef.current = hostPeerIdFromUrlRef.current || '';
          resolvedHostPeerIdsRef.current = hostPeerIdFromUrlRef.current ? [hostPeerIdFromUrlRef.current] : [];
          return resolveCodeFromServer(cleanCode);
        })()
      : Promise.resolve<ResolvedCodeInfo>({ found: false });

    const [stream, info] = await Promise.all([cameraPromise, resolvePromise]);
    if (!stream || stoppedRef.current) return;

    if (info.found) {
      codeConfirmed = true;
      const effectiveCode = normalizeVarConnectCode(info.code || cleanCode);
      const isMasterVarCode = effectiveCode.startsWith('VAR-');
      if (info.matchId) {
        targetMatch = info.matchId;
        setMatchId(info.matchId);
      }
      if (info.sectionId && !isMasterVarCode) {
        targetSection = info.sectionId;
        setAssignedSection(info.sectionId);
      }
      if (info.label && !isMasterVarCode && (cameraLabel === 'Cámara Celular VAR' || !cameraLabel.trim())) {
        targetLabel = info.label;
        setCameraLabel(info.label);
      }
      const ids = Array.from(
        new Set([info.hostPeerId, ...(info.hostPeerIds || [])].map((x) => (x || '').trim()).filter(Boolean))
      );
      if (ids.length > 0) {
        resolvedHostPeerIdRef.current = ids[0];
        resolvedHostPeerIdsRef.current = ids;
      }
    }

    connectToMaster(stream, targetMatch, targetLabel, targetSection, cleanCode, codeConfirmed);
  };

  const cycleHorizontalRotation = () => {
    setRotationDeg((prev) => {
      const next: 0 | 90 | 270 = prev === 0 ? 90 : prev === 90 ? 270 : 0;
      try {
        localStorage.setItem('jsport_var_tx_rotation_deg', String(next));
      } catch {}
      return next;
    });
  };

  const toggleScreenLandscape = async () => {
    const next = !isLandscapeLocked;
    setIsLandscapeLocked(next);
    isLandscapeLockedRef.current = next;
    try {
      localStorage.setItem('jsport_var_tx_landscape_locked', next ? '1' : '0');
    } catch {}
    if (next) {
      try {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen().catch(() => {});
        }
      } catch {}
      try {
        await (screen.orientation as any)?.lock?.('landscape');
      } catch {}
    } else {
      try { (screen.orientation as any)?.unlock?.(); } catch {}
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          await document.exitFullscreen().catch(() => {});
        }
      } catch {}
    }
  };

  const effectiveShellStyle =
    isLandscapeLocked && isViewportPortrait
      ? {
          width: '100dvh',
          height: '100dvw',
          top: '50%',
          left: '50%',
          right: 'auto',
          bottom: 'auto',
          transform: 'translate(-50%, -50%) rotate(90deg)',
          transformOrigin: 'center center',
        }
      : undefined;

  return (
    <div
      style={effectiveShellStyle}
      className="fixed inset-0 w-full h-full bg-black text-white overflow-hidden select-none touch-none flex items-center justify-center"
    >
      {/* Cámara en tamaño normal/original sin recortes ni zoom forzado */}
      <div className="relative w-full h-full bg-black overflow-hidden flex items-center justify-center z-0">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          style={
            rotationDeg !== 0
              ? {
                  width: isLandscapeLocked && isViewportPortrait ? '100dvw' : '100dvh',
                  height: isLandscapeLocked && isViewportPortrait ? '100dvh' : '100dvw',
                  maxWidth: 'none',
                  maxHeight: 'none',
                  transform: `rotate(${rotationDeg}deg)`,
                }
              : undefined
          }
          className="w-full h-full object-contain bg-black z-0"
        />
      </div>

      <div className="absolute top-3 inset-x-3 sm:top-4 sm:inset-x-4 z-30 flex items-center justify-between gap-2 pointer-events-none">
        <div className="flex items-center gap-2 bg-black/75 backdrop-blur-md px-3 py-2 min-h-[44px] rounded-full border border-white/20 shadow-xl pointer-events-auto max-w-[60%] truncate">
          {status === 'streaming' ? (
            <>
              <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0"></span>
              <span className="text-[11px] font-black uppercase tracking-wider text-white truncate">
                🔴 EN VIVO • {cameraLabel}
              </span>
            </>
          ) : status === 'connecting' ? (
            <>
              <span className="w-2.5 h-2.5 rounded-full bg-yellow-400 animate-spin shrink-0"></span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-yellow-300 truncate">
                CONECTANDO AL VAR...
              </span>
            </>
          ) : status === 'error' ? (
            <>
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0"></span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-rose-300 truncate">
                ERROR DE CONEXIÓN
              </span>
            </>
          ) : (
            <>
              <span className="w-2.5 h-2.5 rounded-full bg-slate-400 shrink-0"></span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300 truncate">
                LISTO PARA CONECTAR
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 pointer-events-auto shrink-0">
          <button
            type="button"
            onClick={toggleScreenLandscape}
            className={`px-2.5 h-11 rounded-full backdrop-blur-md border text-xs font-black flex items-center justify-center shadow-xl active:scale-95 transition whitespace-nowrap ${
              isLandscapeLocked
                ? 'bg-emerald-500 text-slate-950 border-emerald-300'
                : 'bg-black/70 text-white border-white/20'
            }`}
            title="Cambiar pantalla a Horizontal / Vertical"
          >
            {isLandscapeLocked ? '↔️ Horizontal' : '📱 Horiz.'}
          </button>

          <button
            type="button"
            onClick={cycleHorizontalRotation}
            className={`px-2.5 h-11 rounded-full backdrop-blur-md border text-xs font-black flex items-center justify-center shadow-xl active:scale-95 transition ${
              rotationDeg !== 0
                ? 'bg-cyan-500 text-slate-950 border-cyan-300'
                : 'bg-black/70 text-white border-white/20'
            }`}
            title="Rotar imagen 90°"
          >
            📐 {rotationDeg === 0 ? '90°' : `${rotationDeg}°`}
          </button>

          <button
            type="button"
            onClick={toggleFacingMode}
            className="w-11 h-11 rounded-full bg-black/70 backdrop-blur-md border border-white/20 text-white flex items-center justify-center text-base shadow-xl active:scale-95 transition"
            title="Cambiar Cámara Delantera / Trasera"
          >
            🔄
          </button>

          <button
            type="button"
            onClick={() => {
              stoppedRef.current = true;
              stopTransmission();
              onExit();
            }}
            className="w-11 h-11 rounded-full bg-black/70 backdrop-blur-md border border-white/20 text-white flex items-center justify-center text-sm font-bold shadow-xl active:scale-95 transition"
            title="Cerrar Transmisión"
          >
            ✕
          </button>
        </div>
      </div>

      <div className="absolute inset-0 pointer-events-none z-10 p-3 sm:p-5">
        <div className="w-full h-full border border-cyan-400/20 rounded-2xl relative">
          <div className="absolute bottom-2 left-3 text-[9px] font-mono text-cyan-300/75 uppercase tracking-widest">
            CÁMARA VAR • TAMAÑO NORMAL
          </div>
          <div className="absolute -top-0.5 -left-0.5 w-3 h-3 border-t-2 border-l-2 border-cyan-400"></div>
          <div className="absolute -top-0.5 -right-0.5 w-3 h-3 border-t-2 border-r-2 border-cyan-400"></div>
          <div className="absolute -bottom-0.5 -left-0.5 w-3 h-3 border-b-2 border-l-2 border-cyan-400"></div>
          <div className="absolute -bottom-0.5 -right-0.5 w-3 h-3 border-b-2 border-r-2 border-cyan-400"></div>
        </div>
      </div>

      {status !== 'streaming' && status !== 'connecting' && (
        <div className="absolute inset-0 bg-black/85 backdrop-blur-md z-40 flex flex-col items-center justify-center p-3 sm:p-5 text-center overflow-y-auto touch-pan-y">
          <div className="max-w-sm w-full bg-slate-900/95 border border-cyan-500/35 p-4 sm:p-6 rounded-3xl shadow-2xl flex flex-col gap-3 my-auto">
            <span className="text-4xl">📹</span>
            <div>
              <h2 className="text-lg font-black uppercase text-white tracking-wide">
                Conectar Cámara VAR
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Ingresa el código de conexión de tu consola para sincronizar en tiempo real.
              </p>
            </div>

            {errorMessage && (
              <div className="bg-red-500/20 border border-red-500/40 text-red-200 p-2.5 rounded-xl text-xs text-left">
                {errorMessage}
              </div>
            )}

            <div className="space-y-1 text-left">
              <label className="text-[10px] font-bold uppercase tracking-wider text-cyan-300 block">
                🔑 Código de Conexión de Cámara
              </label>
              <input
                type="text"
                placeholder="EJ: CAM-4K9M"
                value={connectCode}
                onChange={(e) => setConnectCode(e.target.value.toUpperCase())}
                className="w-full bg-black/70 border border-cyan-500/40 rounded-xl px-4 py-3 text-center text-lg font-mono font-black uppercase tracking-[0.2em] text-cyan-200 outline-none focus:border-cyan-400"
              />
              {resolvedCodeBadge && (
                <p className="text-[11px] font-bold text-emerald-300 pt-0.5 text-center">
                  {resolvedCodeBadge}
                </p>
              )}
            </div>

            <div className="space-y-1 text-left">
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Sección del Desafío
              </label>
              <select
                value={assignedSection}
                onChange={(e) => setAssignedSection(e.target.value)}
                className="w-full bg-black/70 border border-white/15 rounded-xl px-3 py-2.5 text-xs font-bold text-white outline-none focus:border-cyan-400"
              >
                {SECTION_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1 text-left">
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Nombre de Cámara (Opcional)
              </label>
              <input
                type="text"
                placeholder="Ej: Red / Ataque - Cám 2"
                value={cameraLabel}
                onChange={(e) => setCameraLabel(e.target.value)}
                className="w-full bg-black/70 border border-white/15 rounded-xl px-3 py-2 text-center text-xs font-bold text-white outline-none focus:border-cyan-400"
              />
            </div>

            <button
              type="button"
              onClick={handleManualStart}
              className="w-full min-h-[48px] bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white font-black text-sm py-3.5 rounded-2xl uppercase tracking-wider shadow-lg shadow-red-600/30 active:scale-95 transition mt-1"
            >
              🔴 Conectar y Transmitir
            </button>

            <button
              type="button"
              onClick={() => {
                stoppedRef.current = true;
                stopTransmission();
                onExit();
              }}
              className="min-h-[44px] text-xs text-slate-400 hover:text-white uppercase tracking-wider py-2"
            >
              Cancelar y Salir
            </button>
          </div>
        </div>
      )}

      <div className="absolute bottom-4 inset-x-4 z-20 flex justify-center pointer-events-none">
        <div className="bg-black/60 backdrop-blur-sm text-slate-300 text-[10px] px-3.5 py-1 rounded-full border border-white/10 uppercase tracking-widest font-mono">
          {activeSessionRef.current?.code ? `Código: ${activeSessionRef.current.code} · ` : ''}Controlado desde el Panel Arbitral
        </div>
      </div>
    </div>
  );
};
