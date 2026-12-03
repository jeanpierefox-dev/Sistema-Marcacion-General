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
  const [status, setStatus] = useState<'idle' | 'connecting' | 'streaming' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [resolvedCodeBadge, setResolvedCodeBadge] = useState<string | null>(null);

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
  const wsRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const relayTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const peerRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const relayConnectedRef = useRef<boolean>(false);
  const cloudRelayConnectedRef = useRef<boolean>(false);
  const p2pConnectedRef = useRef<boolean>(false);
  const activeSessionRef = useRef<{ matchId: string; label: string; section: string; code: string } | null>(null);
  const stoppedRef = useRef<boolean>(false);

  const resolveCodeFromServer = async (rawCode: string): Promise<ResolvedCodeInfo> => {
    const candidates = expandVarCodeCandidates(rawCode);
    if (candidates.length === 0) return { found: false };
    const clean = candidates[0];
    const origins = getVarRelayOrigins(false);

    for (const candidate of candidates) {
      for (const origin of origins) {
        try {
          const resp = await fetch(`${origin}/api/var/code/${encodeURIComponent(candidate)}`, { cache: 'no-store' });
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
        } catch {}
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
        const cleanCode = normalizeVarConnectCode(urlCamCode);
        if (cleanCode) setConnectCode(cleanCode);

        const urlMatchId = getParam('var') || getParam('var_code') || getParam('matchId') || getParam('id');
        let currentMatchId = '';
        if (urlMatchId) {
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
          frameRate: { ideal: 30 },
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
          videoRef.current.play().catch(() => {});
        }
        return stream;
      } catch (err: any) {
        lastErrName = err?.name || '';
      }
    }

    if (lastErrName === 'NotReadableError' || lastErrName === 'TrackStartError') {
      setErrorMessage(
        'La cámara de este dispositivo ya está en uso por otra pestaña o app. Abre este enlace en otro celular para conectar más cámaras.'
      );
    } else if (lastErrName === 'NotAllowedError' || lastErrName === 'PermissionDeniedError') {
      setErrorMessage('Permiso de cámara denegado. Autoriza el acceso a la cámara en tu navegador e intenta de nuevo.');
    } else {
      setErrorMessage('Presiona "Conectar y Transmitir" y autoriza el permiso de cámara en tu celular.');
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
    const captureCtx = captureCanvas.getContext('2d');
    const cloudCanvas = document.createElement('canvas');
    const cloudCtx = cloudCanvas.getContext('2d');
    const connectStartedAt = Date.now();
    let relayFailures = 0;
    let postInFlight = false;
    let lastResolveCheck = 0;
    let lastPeerRedialAt = 0;
    let lastCloudRelayAt = 0;
    const pendingDialTargets = new Set<string>();
    const dialedTargetsAt = new Map<string, number>();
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

    const captureFrame = (): string => {
      const videoEl = videoRef.current;
      if (captureCtx && videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        try {
          const vw = videoEl.videoWidth;
          const vh = videoEl.videoHeight;
          const maxEdge = 960;
          const scale = Math.min(1, maxEdge / Math.max(vw, vh));
          const cw = Math.max(2, Math.round(vw * scale));
          const ch = Math.max(2, Math.round(vh * scale));
          if (captureCanvas.width !== cw || captureCanvas.height !== ch) {
            captureCanvas.width = cw;
            captureCanvas.height = ch;
          }
          captureCtx.drawImage(videoEl, 0, 0, cw, ch);
          return captureCanvas.toDataURL('image/jpeg', 0.78);
        } catch {}
      }
      return '';
    };

    const captureRelayThumbFrame = (): string => {
      const videoEl = videoRef.current;
      if (cloudCtx && videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        try {
          const vw = videoEl.videoWidth;
          const vh = videoEl.videoHeight;
          const maxEdge = 560;
          const scale = Math.min(1, maxEdge / Math.max(vw, vh));
          const cw = Math.max(2, Math.round(vw * scale));
          const ch = Math.max(2, Math.round(vh * scale));
          if (cloudCanvas.width !== cw || cloudCanvas.height !== ch) {
            cloudCanvas.width = cw;
            cloudCanvas.height = ch;
          }
          cloudCtx.drawImage(videoEl, 0, 0, cw, ch);
          return cloudCanvas.toDataURL('image/jpeg', 0.58);
        } catch {}
      }
      return '';
    };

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

    // Canal WebSocket /ws en tiempo real con auto-reconexión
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
          try {
            ws.send(
              JSON.stringify({
                type: 'VAR_FRAME',
                matchId: matchKey,
                camCode: cleanCode || undefined,
                camId,
                sectionId: resolvedSection || 'attack',
                label: resolvedLabel || 'Cámara Celular VAR',
                frameDataUrl: captureFrame(),
                updatedAt: Date.now(),
              })
            );
            relayConnectedRef.current = true;
            if (statusRef.current !== 'streaming') {
              setStatusSafe('streaming');
              setErrorMessage('');
            }
          } catch {}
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
            }
          } catch {}
        };
        ws.onclose = () => {
          if (!stoppedRef.current) {
            if (wsRetryTimerRef.current) clearTimeout(wsRetryTimerRef.current);
            wsRetryTimerRef.current = setTimeout(openWebSocket, 2500);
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

    // CANAL 1 y 2: WebSocket /ws + PeerJS DataChannel + HTTP Relay + BroadcastChannel
    const sendRelayFrame = async () => {
      if (stoppedRef.current || postInFlight) return;
      postInFlight = true;
      try {
        // Si aún no resolvemos o no tenemos canal P2P activo, reconsultar periódicamente código y hostPeerIds
        const now = Date.now();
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

        const frameDataUrl = captureFrame();
        const bodyPayload = {
          camId,
          camCode: cleanCode || undefined,
          sectionId: resolvedSection || 'attack',
          label: resolvedLabel || 'Cámara Celular VAR',
          frameDataUrl,
          updatedAt: now,
        };

        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          try {
            wsRef.current.send(JSON.stringify({ type: 'VAR_FRAME', matchId: matchKey, ...bodyPayload }));
            relayConnectedRef.current = true;
            if (statusRef.current !== 'streaming') {
              setStatusSafe('streaming');
              setErrorMessage('');
            }
          } catch {}
        }

        const openConns = dataConnsRef.current.filter((conn) => conn && conn.open);
        const hasActiveMediaCall = mediaCallsRef.current.some((mc) => {
          const ice = mc?.peerConnection?.iceConnectionState;
          return ice === 'connected' || ice === 'completed';
        });
        p2pConnectedRef.current = openConns.length > 0 || hasActiveMediaCall;
        openConns.forEach((conn) => {
          try {
            conn.send({ type: 'VAR_FRAME', ...bodyPayload });
          } catch {}
        });
        if (p2pConnectedRef.current && statusRef.current !== 'streaming') {
          setStatusSafe('streaming');
          setErrorMessage('');
        }

        try {
          if (typeof BroadcastChannel !== 'undefined') {
            const ch = new BroadcastChannel(`jsport_var_${matchKey}`);
            ch.postMessage({ type: 'VAR_FRAME', ...bodyPayload });
            ch.close();
            if (cleanCode) {
              const chCodes = new BroadcastChannel('jsport_var_codes');
              chCodes.postMessage({ type: 'VAR_FRAME', ...bodyPayload });
              chCodes.close();
            }
          }
        } catch {}

        const results = await Promise.all(
          relayOrigins.map((origin) => {
            const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = controller ? setTimeout(() => controller.abort(), 2400) : null;
            return fetch(`${origin}/api/var/cameras/${encodeURIComponent(matchKey)}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(bodyPayload),
              signal: controller?.signal,
            })
              .then(async (r) => {
                const ct = r.headers.get('content-type') || '';
                if (!r.ok || !ct.includes('application/json')) return false;
                return true;
              })
              .catch(() => false)
              .finally(() => {
                if (timer) clearTimeout(timer);
              });
          })
        );

        if (results.some(Boolean)) {
          relayFailures = 0;
          relayConnectedRef.current = true;
          if (statusRef.current !== 'streaming') {
            setStatusSafe('streaming');
            setErrorMessage('');
          }
        } else {
          relayFailures++;

          // Reintentar marcación P2P cada ~4s si aún no conecta directo
          if (!p2pConnectedRef.current && now - lastPeerRedialAt > 4000) {
            lastPeerRedialAt = now;
            const retryTargets = [...resolvedHostPeerIdsRef.current, ...getCandidateFallbackPeerIds()];
            if (retryTargets.length > 0) {
              ensureTargetsDialed(retryTargets);
            }
          }

          // CANAL 4 (Respaldo Universal en Nube Firestore): Si HTTP, WS y P2P directo están bloqueados entre redes/celulares
          if (
            !p2pConnectedRef.current &&
            !relayConnectedRef.current &&
            now - connectStartedAt > 4000 &&
            (codeConfirmed || Boolean(cleanId)) &&
            now - lastCloudRelayAt >= 1350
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
            if (cloudOk) {
              cloudRelayConnectedRef.current = true;
              relayFailures = 0;
              if (statusRef.current !== 'streaming') {
                setStatusSafe('streaming');
                setErrorMessage('');
              }
            }
          }

          // Dar ~21 segundos antes de mostrar aviso solo si ningún canal pudo enlazar
          const wsStillConnecting = wsRef.current && wsRef.current.readyState === WebSocket.CONNECTING;
          if (
            relayFailures >= 75 &&
            !p2pConnectedRef.current &&
            !relayConnectedRef.current &&
            !cloudRelayConnectedRef.current &&
            !wsStillConnecting
          ) {
            setStatusSafe('error');
            setErrorMessage(
              codeConfirmed
                ? 'Consola VAR encontrada, conectando señal de video... Verifica usar la misma app o red e intenta nuevamente.'
                : 'No se encontró la consola VAR activa. Verifica el código ingresado y que la consola esté abierta.'
            );
          }
        }
      } finally {
        postInFlight = false;
      }
    };

    sendRelayFrame();
    relayTimerRef.current = setInterval(sendRelayFrame, 280);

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

        const dialHost = (targetHostId: string, force = false) => {
          const targetId = (targetHostId || '').trim();
          if (!targetId || stoppedRef.current || peer.destroyed || !peer.open) return;

          const alreadyOpen = dataConnsRef.current.some((c) => c.open && c.peer === targetId);
          if (alreadyOpen) return;

          const lastDial = dialedTargetsAt.get(targetId) || 0;
          if (!force && Date.now() - lastDial < 5500) return;
          dialedTargetsAt.set(targetId, Date.now());

          const currentStream = streamRef.current || activeStream;

          // 3A. DataChannel fiable
          try {
            const conn = peer.connect(targetId, { reliable: true });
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
              if (msg?.type === 'VAR_HOST_HANDOFF' && msg.hostPeerId) {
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
            conn.on('close', () => {
              dataConnsRef.current = dataConnsRef.current.filter((c) => c !== conn);
              p2pConnectedRef.current = dataConnsRef.current.some((c) => c.open);
            });
            conn.on('error', () => {
              dataConnsRef.current = dataConnsRef.current.filter((c) => c !== conn);
              p2pConnectedRef.current = dataConnsRef.current.some((c) => c.open);
            });
          } catch {}

          // 3B. MediaCall 30fps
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
              mediaCallsRef.current.push(call);
              call.on('close', () => {
                mediaCallsRef.current = mediaCallsRef.current.filter((m) => m !== call);
                if (!stoppedRef.current && !relayConnectedRef.current && dataConnsRef.current.every((c) => !c.open)) {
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
        };

        dialTargetRef = dialHost;

        peer.on('open', () => {
          if (stoppedRef.current) return;
          const allInitial = Array.from(
            new Set([
              ...targetIds,
              ...resolvedHostPeerIdsRef.current,
              ...Array.from(pendingDialTargets),
            ])
          );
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
              const fallbackSlots = [
                ...resolvedHostPeerIdsRef.current,
                ...getCandidateFallbackPeerIds(),
              ];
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

    let targetMatch = matchId.trim() || cleanCode;
    let targetSection = assignedSection;
    let targetLabel = cameraLabel;
    let codeConfirmed = false;

    if (cleanCode) {
      resolvedHostPeerIdRef.current = hostPeerIdFromUrlRef.current || '';
      resolvedHostPeerIdsRef.current = hostPeerIdFromUrlRef.current ? [hostPeerIdFromUrlRef.current] : [];
      const info = await resolveCodeFromServer(cleanCode);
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
    }

    const stream = await startLocalCamera(facingMode);
    if (stream) {
      connectToMaster(stream, targetMatch, targetLabel, targetSection, cleanCode, codeConfirmed);
    }
  };

  return (
    <div className="fixed inset-0 w-full h-full bg-black text-white overflow-hidden select-none touch-none">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className="absolute inset-0 w-full h-full object-contain bg-black z-0"
      />

      <div className="absolute top-4 inset-x-4 z-30 flex items-center justify-between pointer-events-none">
        <div className="flex items-center gap-2 bg-black/75 backdrop-blur-md px-3.5 py-1.5 rounded-full border border-white/20 shadow-xl pointer-events-auto">
          {status === 'streaming' ? (
            <>
              <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse"></span>
              <span className="text-[11px] font-black uppercase tracking-wider text-white">
                🔴 EN VIVO • {cameraLabel}
              </span>
            </>
          ) : status === 'connecting' ? (
            <>
              <span className="w-2.5 h-2.5 rounded-full bg-yellow-400 animate-spin"></span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-yellow-300">
                CONECTANDO AL VAR...
              </span>
            </>
          ) : status === 'error' ? (
            <>
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500"></span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-rose-300">
                ERROR DE CONEXIÓN
              </span>
            </>
          ) : (
            <>
              <span className="w-2.5 h-2.5 rounded-full bg-slate-400"></span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                LISTO PARA CONECTAR
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 pointer-events-auto">
          <button
            type="button"
            onClick={toggleFacingMode}
            className="w-10 h-10 rounded-full bg-black/70 backdrop-blur-md border border-white/20 text-white flex items-center justify-center text-base shadow-xl active:scale-95 transition"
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
            className="w-10 h-10 rounded-full bg-black/70 backdrop-blur-md border border-white/20 text-white flex items-center justify-center text-sm font-bold shadow-xl active:scale-95 transition"
            title="Cerrar Transmisión"
          >
            ✕
          </button>
        </div>
      </div>

      <div className="absolute inset-0 pointer-events-none z-10 flex items-center justify-center">
        <div className="w-[85%] h-[75%] border border-white/15 rounded-3xl relative">
          <div className="absolute top-2 left-3 text-[9px] font-mono text-white/40 uppercase tracking-widest">
            VAR CHALLENGE • EN VIVO
          </div>
          <div className="absolute -top-1 -left-1 w-3 h-3 border-t-2 border-l-2 border-cyan-400"></div>
          <div className="absolute -top-1 -right-1 w-3 h-3 border-t-2 border-r-2 border-cyan-400"></div>
          <div className="absolute -bottom-1 -left-1 w-3 h-3 border-b-2 border-l-2 border-cyan-400"></div>
          <div className="absolute -bottom-1 -right-1 w-3 h-3 border-b-2 border-r-2 border-cyan-400"></div>
        </div>
      </div>

      {status !== 'streaming' && status !== 'connecting' && (
        <div className="absolute inset-0 bg-black/85 backdrop-blur-md z-40 flex flex-col items-center justify-center p-5 text-center overflow-y-auto">
          <div className="max-w-sm w-full bg-slate-900/95 border border-cyan-500/35 p-6 rounded-3xl shadow-2xl flex flex-col gap-3.5">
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
              className="w-full bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white font-black text-sm py-3.5 rounded-2xl uppercase tracking-wider shadow-lg shadow-red-600/30 active:scale-95 transition mt-1"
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
              className="text-xs text-slate-400 hover:text-white uppercase tracking-wider py-1"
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
