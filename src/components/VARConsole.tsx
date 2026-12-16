import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Peer } from 'peerjs';
import { LiveMatchState, Team, Tournament, VarChallengeState } from '../types';
import {
  PEER_CONFIG,
  generateVarConnectCode,
  getVarCodeFallbackPeerIds,
  getVarCodePeerId,
  getVarDirectUrl,
  getVarRelayOrigins,
  normalizeVarConnectCode,
  normalizeVarMatchKey,
  readVarCameraSlotsFromFirestore,
  writeVarCodeToFirestore,
} from '../constants/peerConfig';
import { publishVarChallengeClip, publishVarChallengeLiveFrame } from '../services/cloud';
import { HighlightPickerModal } from './HighlightPickerModal';

interface VARConsoleProps {
  match: LiveMatchState;
  teamA: Team;
  teamB: Team;
  tournament?: Tournament | null;
  onUpdateMatch?: (updates: Partial<LiveMatchState>) => void;
  onClose?: () => void;
}

type ChallengeSectionId = 'attack' | 'serve' | 'halcon' | 'crowd' | 'timeout';

interface SectionDefinition {
  id: ChallengeSectionId;
  label: string;
  shortDesc: string;
  recommendedCount: number;
  challengeType: VarChallengeState['challengeType'];
  challengeLabel: string;
  icon: string;
}

interface AddedCamera {
  id: string;
  sectionId: ChallengeSectionId;
  label: string;
  kind: 'wireless' | 'usb' | 'screen' | 'virtual';
  stream?: MediaStream;
  peerId?: string;
  deviceId?: string;
  transmitterId?: string;
  relayLastSeen?: number;
}

interface RecordedFrame {
  timestamp: number;
  dataUrl: string;
}

interface SelectionRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

const CHALLENGE_SECTIONS: SectionDefinition[] = [
  {
    id: 'attack',
    label: 'Red / Ataque',
    shortDesc: 'Toque de red, bloqueo e invasión',
    recommendedCount: 4,
    challengeType: 'net_touch',
    challengeLabel: 'TOQUE DE RED',
    icon: '🏐',
  },
  {
    id: 'serve',
    label: 'Línea de Saque',
    shortDesc: 'Falta de pie en zona de saque',
    recommendedCount: 2,
    challengeType: 'serve_foot',
    challengeLabel: 'FALTA DE PIE EN SAQUE',
    icon: '🚀',
  },
  {
    id: 'halcon',
    label: 'Ojo de Halcón',
    shortDesc: 'Balón dentro o fuera (In & Out)',
    recommendedCount: 2,
    challengeType: 'in_out',
    challengeLabel: 'BALÓN DENTRO / FUERA',
    icon: '🦅',
  },
  {
    id: 'crowd',
    label: 'Vista General',
    shortDesc: 'Plano abierto de cancha y jugada',
    recommendedCount: 2,
    challengeType: 'general',
    challengeLabel: 'REVISIÓN GENERAL',
    icon: '👥',
  },
  {
    id: 'timeout',
    label: 'Tiempo Técnico',
    shortDesc: 'Seguimiento en banca y pausa técnica',
    recommendedCount: 1,
    challengeType: 'general',
    challengeLabel: 'TIEMPO TÉCNICO',
    icon: '⏱️',
  },
];

const normalizeSectionId = (raw?: string): ChallengeSectionId => {
  if (raw === 'attack' || raw === 'serve' || raw === 'halcon' || raw === 'crowd' || raw === 'timeout') {
    return raw;
  }
  return 'attack';
};

const getDeterministicVarConsoleCode = (matchId: string): string => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const clean = normalizeVarMatchKey(matchId);
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  let suffix = '';
  let v = hash >>> 0;
  for (let i = 0; i < 4; i++) {
    suffix += chars[v % chars.length];
    v = Math.floor(v / chars.length) + ((hash >>> (i * 5)) & 31);
  }
  return `VAR-${suffix}`;
};

export const VARConsole: React.FC<VARConsoleProps> = ({
  match,
  teamA,
  teamB,
  tournament,
  onUpdateMatch,
  onClose,
}) => {
  const initialSection = normalizeSectionId(match.varChallenge?.sectionId || match.varChallenge?.cameraAngle);

  // Vista actual: 'sections' (elegir sección y cámaras) -> 'general' (pantalla general de revisión)
  const [viewStage, setViewStage] = useState<'sections' | 'general'>('sections');
  const [activeSectionId, setActiveSectionId] = useState<ChallengeSectionId>(initialSection);

  // Estado del Desafío Activo
  const [requestingTeamId, setRequestingTeamId] = useState<string>(match.varChallenge?.requestingTeamId || teamA.id);
  const [challengeType, setChallengeType] = useState<VarChallengeState['challengeType']>(match.varChallenge?.challengeType || 'net_touch');
  const [challengeLabel, setChallengeLabel] = useState<string>(match.varChallenge?.challengeLabel || 'TOQUE DE RED');
  const [selectedCamId, setSelectedCamId] = useState<string>(match.varChallenge?.cameraAngle || 'attack');
  const [verdict, setVerdict] = useState<VarChallengeState['verdict']>(match.varChallenge?.verdict || 'IN_PROGRESS');
  const [isLiveBroadcast, setIsLiveBroadcast] = useState<boolean>(match.varChallenge?.isActive || false);
  const [liveStreamMode, setLiveStreamMode] = useState<'replay' | 'live'>(match.varChallenge?.liveStreamMode || 'replay');

  // Controles de Reproducción, Corte y Búfer (Pantalla General)
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [isFollowingLive, setIsFollowingLive] = useState<boolean>(true);
  const isFollowingLiveRef = useRef<boolean>(true);
  isFollowingLiveRef.current = isFollowingLive;
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [videoRotationDeg, setVideoRotationDeg] = useState<0 | 90 | 180 | 270>(() => {
    try {
      const saved = Number(localStorage.getItem('jsport_var_console_rotation_deg') || '0');
      return saved === 90 || saved === 180 || saved === 270 ? saved : 0;
    } catch {
      return 0;
    }
  });
  const [isVarHorizontal, setIsVarHorizontal] = useState<boolean>(() => {
    try {
      return localStorage.getItem('jsport_var_console_horizontal') === '1';
    } catch {
      return false;
    }
  });
  const isVarHorizontalRef = useRef<boolean>(isVarHorizontal);
  isVarHorizontalRef.current = isVarHorizontal;
  const [isViewportPortrait, setIsViewportPortrait] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false
  );
  const lastLiveHttpFrameTsRef = useRef<number>(0);

  // Guardado directo en PC (cortes y grabaciones de 5 min por set, sin ocupar espacio en el sistema)
  const [showHighlightModal, setShowHighlightModal] = useState<boolean>(false);
  const [isExportingClip, setIsExportingClip] = useState<boolean>(false);
  const [isRecordingSet, setIsRecordingSet] = useState<boolean>(false);
  const [recordElapsedSec, setRecordElapsedSec] = useState<number>(0);
  const [recordSegmentNum, setRecordSegmentNum] = useState<number>(1);
  const [pcFolderName, setPcFolderName] = useState<string | null>(null);
  const [pcSaveNotice, setPcSaveNotice] = useState<string | null>(null);
  const pcDirHandleRef = useRef<any>(null);
  const setRecorderRef = useRef<MediaRecorder | null>(null);
  const setRecordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const setRecordDrawTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const setRecordStreamRef = useRef<MediaStream | null>(null);
  const setRecordVideoRef = useRef<HTMLVideoElement | null>(null);
  const setRecordActiveRef = useRef<boolean>(false);
  const setRecordSegmentRef = useRef<number>(1);
  const setRecordChunksRef = useRef<BlobPart[]>([]);
  const setRecordMimeRef = useRef<string>('video/webm');
  const setRecordImgRef = useRef<HTMLImageElement | null>(null);
  const setRecordLastImgSrcRef = useRef<string>('');
  const selectedCamIdRef = useRef<string>(selectedCamId);
  selectedCamIdRef.current = selectedCamId;
  const videoRotationDegRef = useRef<0 | 90 | 180 | 270>(videoRotationDeg);
  videoRotationDegRef.current = videoRotationDeg;

  const [playheadIndex, setPlayheadIndex] = useState<number>(0);
  const [clipStartIndex, setClipStartIndex] = useState<number | null>(null);
  const [clipEndIndex, setClipEndIndex] = useState<number | null>(null);
  const [previewClipOnly, setPreviewClipOnly] = useState<boolean>(false);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Herramientas de detección y selección de la parte del error
  const [interactionMode, setInteractionMode] = useState<'pan' | 'select' | 'circle'>('pan');
  const [showInspectionCircle, setShowInspectionCircle] = useState<boolean>(false);
  const [circlePos, setCirclePos] = useState<{ x: number; y: number }>({ x: 320, y: 180 });
  const [circleRadius, setCircleRadius] = useState<number>(45);
  const [selectedRegion, setSelectedRegion] = useState<SelectionRegion | null>(null);
  const [selectionConfirmed, setSelectionConfirmed] = useState<boolean>(false);
  const [selectedPreviewUrl, setSelectedPreviewUrl] = useState<string | null>(null);
  const [hawkEyeIn, setHawkEyeIn] = useState<boolean>(true);

  // Modal de agregar cámara DENTRO de una sección específica
  const [modalSectionId, setModalSectionId] = useState<ChallengeSectionId | null>(null);
  const modalSectionIdRef = useRef<ChallengeSectionId | null>(null);
  modalSectionIdRef.current = modalSectionId;
  const [newCameraName, setNewCameraName] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [usbDevices, setUsbDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedUsbDeviceId, setSelectedUsbDeviceId] = useState<string>('');
  const [cameraModalError, setCameraModalError] = useState<string | null>(null);
  const [cameraModalSuccess, setCameraModalSuccess] = useState<string | null>(null);
  const [varHostPeerId, setVarHostPeerId] = useState<string>('');
  const varHostPeerIdRef = useRef<string>('');
  const consoleVarCode = useMemo(() => getDeterministicVarConsoleCode(match.matchId), [match.matchId]);
  const [varConnectCode, setVarConnectCode] = useState<string>('');

  // Cámaras agregadas por sección
  const [addedCameras, setAddedCameras] = useState<AddedCamera[]>([]);
  const addedCamerasRef = useRef<AddedCamera[]>([]);
  addedCamerasRef.current = addedCameras;
  const relayLastSeenRef = useRef<Record<string, number>>({});
  const lastWsDecodedAckRef = useRef<Record<string, { at: number; val: boolean }>>({});
  const liveImgElsRef = useRef<Map<string, Set<HTMLImageElement>>>(new Map());
  const latestFrameByCamRef = useRef<Record<string, string>>({});
  const bindLiveImgEl = useCallback((camId: string, el: HTMLImageElement | null) => {
    if (!el) return;
    const map = liveImgElsRef.current;
    let set = map.get(camId);
    if (!set) {
      set = new Set();
      map.set(camId, set);
    }
    set.add(el);
    set.forEach((node) => {
      if (!node.isConnected && node !== el) set!.delete(node);
    });
    const latest = latestFrameByCamRef.current[camId];
    if (latest && el.src !== latest) {
      el.src = latest;
    }
  }, []);
  const paintLiveImgDom = useCallback((camId: string, frameDataUrl: string) => {
    latestFrameByCamRef.current[camId] = frameDataUrl;
    const set = liveImgElsRef.current.get(camId);
    if (!set) return;
    set.forEach((el) => {
      if (!el.isConnected) {
        set.delete(el);
        return;
      }
      if (el.src !== frameDataUrl) {
        el.src = frameDataUrl;
      }
    });
  }, []);

  const captureWorkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureOutCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastLiveSentDataRef = useRef<string>('');
  const lastLiveSentAtRef = useRef<number>(0);
  const liveHttpInFlightRef = useRef<boolean>(false);
  const [challengeStatusMsg, setChallengeStatusMsg] = useState<string | null>(null);
  const [challengeErrorMsg, setChallengeErrorMsg] = useState<string | null>(null);

  const [decodedStreamMap, setDecodedStreamMap] = useState<Record<string, boolean>>({});
  const decodedStreamMapRef = useRef<Record<string, boolean>>({});
  decodedStreamMapRef.current = decodedStreamMap;
  const viewStageRef = useRef<'sections' | 'general'>(viewStage);
  viewStageRef.current = viewStage;
  const markCameraStreamDecoded = useCallback((camId: string, ready: boolean) => {
    setDecodedStreamMap((prev) => {
      if (Boolean(prev[camId]) === ready) return prev;
      return { ...prev, [camId]: ready };
    });
  }, []);

  const peerRef = useRef<Peer | null>(null);
  const codePeersRef = useRef<Map<string, Peer>>(new Map());
  const boundCodePeerIdsRef = useRef<Map<string, string>>(new Map());
  const lastFsSyncSigRef = useRef<Record<string, string>>({});
  const registeredCodesRef = useRef<
    Map<string, { code: string; sectionId: ChallengeSectionId; label: string }>
  >(new Map());
  const attachPeerListenersRef = useRef<((p: Peer) => void) | null>(null);
  const wsSendRef = useRef<((msg: any) => void) | null>(null);
  const selectionStartRef = useRef<{ x: number; y: number } | null>(null);
  const pinchRef = useRef<{ active: boolean; startDist: number; startZoom: number }>({
    active: false,
    startDist: 0,
    startZoom: 1,
  });
  const lastTapRef = useRef<number>(0);

  // Búfer Continuo de hasta 5 Minutos por cada cámara/ángulo con timestamps reales
  const MAX_BUFFER_FRAMES = 2200;
  const MAX_BUFFER_AGE_MS = 5 * 60 * 1000;
  const pruneFrameBuffer = (list: RecordedFrame[], now: number) => {
    const cutoff = now - MAX_BUFFER_AGE_MS;
    while (list.length > 0 && list[0].timestamp < cutoff) {
      list.shift();
    }
    while (list.length > MAX_BUFFER_FRAMES) {
      list.shift();
    }
  };
  const computeClipFpsFromFrames = (slice: RecordedFrame[], fallbackFps = 10): number => {
    if (!slice || slice.length < 2) return fallbackFps;
    const spanMs = slice[slice.length - 1].timestamp - slice[0].timestamp;
    if (spanMs <= 0) return fallbackFps;
    const fps = ((slice.length - 1) * 1000) / spanMs;
    return Math.max(2, Math.min(30, Number(fps.toFixed(2))));
  };
  const buffersRef = useRef<Record<string, RecordedFrame[]>>({
    attack: [],
    serve: [],
    halcon: [],
    crowd: [],
    timeout: [],
  });
  const [bufferLengths, setBufferLengths] = useState<Record<string, number>>({
    attack: 0,
    serve: 0,
    halcon: 0,
    crowd: 0,
    timeout: 0,
  });

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // 1. Iniciar Receptor Híbrido sin colisiones (PeerJS ID efímero + Códigos de Conexión + DataChannel + WebSocket /ws + Relay HTTP)
  useEffect(() => {
    const matchKey = normalizeVarMatchKey(match.matchId);
    const relayOrigins = getVarRelayOrigins(false);
    let mounted = true;
    let peer: Peer | null = null;
    let peerRetryTimer: ReturnType<typeof setTimeout> | null = null;
    let hostHeartbeatTimer: ReturnType<typeof setInterval> | null = null;

    let lastInstantPaintAt = 0;
    let lastWsFrameAt = 0;
    const pushFrameToBuffer = (camId: string, frameDataUrl: string) => {
      if (!frameDataUrl || !frameDataUrl.startsWith('data:image/')) return;
      if (!buffersRef.current[camId]) buffersRef.current[camId] = [];
      const list = buffersRef.current[camId];
      const last = list[list.length - 1];
      if (last && last.dataUrl === frameDataUrl) return;
      const now = Date.now();
      list.push({ timestamp: now, dataUrl: frameDataUrl });
      pruneFrameBuffer(list, now);

      // Actualiza <img> en vivo directo en el DOM a velocidad nativa sin re-renderizar toda la consola React
      paintLiveImgDom(camId, frameDataUrl);

      const isFirstFrame = list.length === 1;
      if (mounted && (isFirstFrame || now - lastInstantPaintAt >= 850)) {
        lastInstantPaintAt = now;
        if (isFollowingLiveRef.current && selectedCamIdRef.current === camId) {
          const lastIdx = list.length - 1;
          setPlayheadIndex((prev) => (prev === lastIdx ? prev : lastIdx));
        }
        const nextLen = list.length;
        setBufferLengths((prev) => (prev[camId] === nextLen ? prev : { ...prev, [camId]: nextLen }));
      }
    };

    const upsertWirelessRelayCam = (
      txId: string,
      sectionRaw: string | undefined,
      labelRaw: string | undefined,
      frameDataUrl?: string
    ) => {
      const metaSection = normalizeSectionId(sectionRaw);
      const camId = `cam_tx_${txId}`;
      const existing = addedCamerasRef.current.find((c) => c.id === camId);
      const hasLiveWebRtc = (() => {
        if (
          !existing?.stream ||
          !existing.stream.active ||
          !existing.stream.getVideoTracks().some((t) => t.readyState === 'live')
        ) {
          return false;
        }
        if (decodedStreamMapRef.current[camId]) return true;
        const el = document.getElementById(`var-cam-stream-${camId}`) as HTMLVideoElement | null;
        return Boolean(el && el.readyState >= 2 && el.videoWidth > 0 && el.videoHeight > 0);
      })();

      if (frameDataUrl && !hasLiveWebRtc) {
        pushFrameToBuffer(camId, frameDataUrl);
      }

      const cleanRawLabel = (labelRaw || '').trim();
      const now = Date.now();
      relayLastSeenRef.current[camId] = now;

      let newlyConnectedLabel: string | null = null;
      setAddedCameras((prev) => {
        const idx = prev.findIndex((c) => c.id === camId);
        if (idx >= 0) {
          const cur = prev[idx];
          const nextLabel =
            cleanRawLabel && cleanRawLabel !== 'Cámara Celular VAR' ? cleanRawLabel : cur.label;
          if (cur.sectionId === metaSection && cur.label === nextLabel) {
            return prev;
          }
          const updated = [...prev];
          updated[idx] = {
            ...cur,
            sectionId: metaSection,
            label: nextLabel,
            relayLastSeen: now,
          };
          return updated;
        }

        const sectionCount = prev.filter((c) => c.sectionId === metaSection).length;
        const secDef = CHALLENGE_SECTIONS.find((s) => s.id === metaSection);
        const camLabel =
          cleanRawLabel && cleanRawLabel !== 'Cámara Celular VAR'
            ? cleanRawLabel
            : `${secDef?.label || 'Cámara'} #${sectionCount + 1}`;

        if (!buffersRef.current[camId]) buffersRef.current[camId] = [];
        newlyConnectedLabel = camLabel;

        return [
          ...prev,
          {
            id: camId,
            sectionId: metaSection,
            label: camLabel,
            kind: 'wireless',
            transmitterId: txId,
            relayLastSeen: now,
          },
        ];
      });

      if (newlyConnectedLabel && mounted) {
        setCameraModalError(null);
        setCameraModalSuccess(`✅ Conectada: ${newlyConnectedLabel}`);
      }
    };

    // Registrar inmediatamente el código maestro antes de esperar a PeerJS
    registeredCodesRef.current.set(consoleVarCode, {
      code: consoleVarCode,
      sectionId: activeSectionId,
      label: 'Cámara Celular VAR',
    });

    const buildHostPeerIdsForCode = (code: string, primaryHostId: string): string[] => {
      const boundForCode = boundCodePeerIdsRef.current.get(code) || '';
      const boundForMaster = boundCodePeerIdsRef.current.get(consoleVarCode) || '';
      return Array.from(new Set([primaryHostId, boundForCode, boundForMaster].filter(Boolean)));
    };

    const syncCodeToFirestoreIfChanged = (entry: {
      code: string;
      matchId: string;
      sectionId: string;
      label: string;
      hostPeerId: string;
      hostPeerIds: string[];
    }) => {
      const sig = JSON.stringify({
        m: entry.matchId,
        s: entry.sectionId,
        h: entry.hostPeerId,
        hs: entry.hostPeerIds,
      });
      if (lastFsSyncSigRef.current[entry.code] === sig) return;
      writeVarCodeToFirestore(entry)
        .then((ok) => {
          if (ok) lastFsSyncSigRef.current[entry.code] = sig;
        })
        .catch(() => {});
    };

    const registerHostPeerId = (hostId: string) => {
      if (hostId) {
        relayOrigins.forEach((origin) => {
          fetch(`${origin}/api/var/host/${encodeURIComponent(matchKey)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hostPeerId: hostId }),
          }).catch(() => {});
        });
      }
      // Re-sincronizar todos los códigos registrados con los hostPeerIds activos en servidor, WS y Firestore
      registeredCodesRef.current.forEach((reg) => {
        const hostPeerIds = buildHostPeerIdsForCode(reg.code, hostId);
        const body = {
          code: reg.code,
          matchId: matchKey,
          sectionId: reg.sectionId,
          label: reg.label,
          hostPeerId: hostId || hostPeerIds[0] || '',
          hostPeerIds,
        };
        relayOrigins.forEach((origin) => {
          fetch(`${origin}/api/var/code/${encodeURIComponent(reg.code)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }).catch(() => {});
        });
        wsSendRef.current?.({ type: 'VAR_REGISTER_CODE', ...body });
        syncCodeToFirestoreIfChanged(body);
      });
      wsSendRef.current?.({ type: 'VAR_CONSOLE_PING', matchId: matchKey });
    };

    registerHostPeerId('');
    hostHeartbeatTimer = setInterval(() => registerHostPeerId(varHostPeerIdRef.current || ''), 5000);

    const attachInboundPeerHandlers = (targetPeer: Peer) => {
      // Recibir transmisión de frames por DataChannel PeerJS
      const lastDecodedAckSentRef: Record<string, { at: number; val: boolean }> = {};
      targetPeer.on('connection', (conn) => {
        conn.on('open', () => {
          try {
            conn.send({
              type: 'VAR_HOST_HANDOFF',
              hostPeerId: varHostPeerIdRef.current || '',
              matchId: matchKey,
            });
          } catch {}
        });
        conn.on('data', (raw: any) => {
          if (!mounted || !raw) return;
          if (raw.type === 'VAR_FRAME' && raw.camId) {
            const normCamCode = raw.camCode ? normalizeVarConnectCode(raw.camCode) : '';
            const isMasterCode = normCamCode.startsWith('VAR-');
            const reg = normCamCode ? registeredCodesRef.current.get(normCamCode) : undefined;
            const resolvedSec = raw.sectionId || (!isMasterCode ? reg?.sectionId : undefined);
            const resolvedLabel =
              raw.label && raw.label !== 'Cámara Celular VAR' ? raw.label : (!isMasterCode ? reg?.label : undefined) || raw.label;
            upsertWirelessRelayCam(raw.camId, resolvedSec, resolvedLabel, raw.frameDataUrl);
            const checkCamId = `cam_tx_${raw.camId}`;
            const el = document.getElementById(`var-cam-stream-${checkCamId}`) as HTMLVideoElement | null;
            const videoDecoded = Boolean(
              decodedStreamMapRef.current[checkCamId] ||
                (el && el.readyState >= 2 && el.videoWidth > 0 && el.videoHeight > 0)
            );
            const prevAck = lastDecodedAckSentRef[raw.camId];
            const nowAck = Date.now();
            if (!prevAck || prevAck.val !== videoDecoded || nowAck - prevAck.at >= 1500) {
              lastDecodedAckSentRef[raw.camId] = { at: nowAck, val: videoDecoded };
              try {
                conn.send({ type: 'VAR_VIDEO_DECODED', camId: raw.camId, videoDecoded });
              } catch {}
            }
          }
        });
      });

      // Recibir video 30fps por MediaCall WebRTC
      targetPeer.on('call', (call) => {
        try {
          call.answer();
        } catch {
          try {
            call.answer(new MediaStream());
          } catch {}
        }

        const txId =
          typeof call.metadata?.transmitterId === 'string' && call.metadata.transmitterId.trim()
            ? call.metadata.transmitterId.trim()
            : call.peer;
        const camId = `cam_tx_${txId}`;
        let attachedStreamId: string | null = null;

        call.on('stream', (remoteStream) => {
          if (!mounted) return;
          attachedStreamId = remoteStream.id;
          const metaSection = normalizeSectionId(
            typeof call.metadata?.section === 'string' ? call.metadata.section : undefined
          );
          const nowTs = Date.now();
          relayLastSeenRef.current[camId] = nowTs;
          const rawLabel = typeof call.metadata?.label === 'string' ? call.metadata.label.trim() : '';
          const secDef = CHALLENGE_SECTIONS.find((s) => s.id === metaSection);
          let connectedLabel: string | null = null;

          setAddedCameras((prev) => {
            const existingIdx = prev.findIndex((c) => c.id === camId || c.peerId === call.peer);

            if (!buffersRef.current[camId]) {
              buffersRef.current[camId] = [];
            }

            if (existingIdx >= 0) {
              const cur = prev[existingIdx];
              const nextLabel =
                rawLabel && rawLabel !== 'Cámara Celular VAR' ? rawLabel : cur.label;
              if (
                cur.stream === remoteStream &&
                cur.peerId === call.peer &&
                cur.sectionId === metaSection &&
                cur.label === nextLabel
              ) {
                return prev;
              }
              connectedLabel = nextLabel;
              const updated = [...prev];
              updated[existingIdx] = {
                ...cur,
                id: camId,
                sectionId: metaSection,
                label: nextLabel,
                kind: 'wireless',
                stream: remoteStream,
                peerId: call.peer,
                transmitterId: txId,
                relayLastSeen: nowTs,
              };
              return updated;
            }

            const sectionCount = prev.filter((c) => c.sectionId === metaSection).length;
            const camLabel =
              rawLabel && rawLabel !== 'Cámara Celular VAR'
                ? rawLabel
                : `${secDef?.label || 'Cámara'} #${sectionCount + 1}`;
            connectedLabel = camLabel;
            return [
              ...prev,
              {
                id: camId,
                sectionId: metaSection,
                label: camLabel,
                kind: 'wireless',
                stream: remoteStream,
                peerId: call.peer,
                transmitterId: txId,
                relayLastSeen: nowTs,
              },
            ];
          });

          if (connectedLabel && mounted) {
            setCameraModalError(null);
            setCameraModalSuccess(`✅ Conectada: ${connectedLabel}`);
          }
        });

        const handleCallDrop = () => {
          try {
            const pc = (call as any).peerConnection as RTCPeerConnection | undefined;
            if (pc && pc.signalingState !== 'closed') pc.close();
          } catch {}
          const droppedIds: string[] = [];
          setAddedCameras((prev) =>
            prev
              .map((c) => {
                if (c.id !== camId && c.peerId !== call.peer) return c;
                // Si hay un stream activo de otra llamada paralela, no limpiarlo al cerrarse la llamada de respaldo
                if (c.stream && (!attachedStreamId || c.stream.id !== attachedStreamId)) {
                  return c;
                }
                const lastSeen = Math.max(c.relayLastSeen || 0, relayLastSeenRef.current[c.id] || 0);
                const hasRecentRelay = lastSeen > 0 && Date.now() - lastSeen < 8000;
                droppedIds.push(c.id);
                if (hasRecentRelay) {
                  return { ...c, stream: undefined };
                }
                return null;
              })
              .filter(Boolean) as AddedCamera[]
          );
          if (droppedIds.length > 0 && mounted) {
            setDecodedStreamMap((prev) => {
              let changed = false;
              const next = { ...prev };
              for (const id of droppedIds) {
                if (next[id]) {
                  next[id] = false;
                  changed = true;
                }
              }
              return changed ? next : prev;
            });
          }
        };

        call.on('close', handleCallDrop);
        call.on('error', handleCallDrop);
      });
    };

    attachPeerListenersRef.current = attachInboundPeerHandlers;

    const initPeer = () => {
      if (!mounted) return;
      if (peer) {
        try {
          peer.destroy();
        } catch {}
        peer = null;
      }

      try {
        peer = new Peer(PEER_CONFIG);
        peerRef.current = peer;

        peer.on('open', (assignedId) => {
          if (!mounted) return;
          varHostPeerIdRef.current = assignedId;
          setVarHostPeerId(assignedId);
          registerHostPeerId(assignedId);
        });

        attachInboundPeerHandlers(peer);

        peer.on('disconnected', () => {
          if (mounted && peer && !peer.destroyed) {
            try {
              peer.reconnect();
            } catch {}
          }
        });

        peer.on('error', (err: any) => {
          if (err?.type === 'peer-unavailable') return;
          if (mounted) {
            if (peerRetryTimer) clearTimeout(peerRetryTimer);
            peerRetryTimer = setTimeout(initPeer, 5000);
          }
        });
      } catch {}
    };

    initPeer();

    // Asegurar que el Código Maestro de Consola (VAR-XXXX) esté escuchando en PeerJS siempre (con slots de respaldo si el ID sigue ocupado)
    const consolePeerCandidates = getVarCodeFallbackPeerIds(consoleVarCode);
    let consolePeerRetryTimer: ReturnType<typeof setTimeout> | null = null;
    const initConsoleCodePeer = (slotIdx = 0) => {
      const targetPeerId = consolePeerCandidates[slotIdx];
      if (!mounted || !targetPeerId) return;
      const prevCp = codePeersRef.current.get(consoleVarCode);
      if (prevCp && !prevCp.destroyed) {
        try { prevCp.disconnect(); } catch {}
        try { prevCp.destroy(); } catch {}
      }
      try {
        const cp = new Peer(targetPeerId, PEER_CONFIG);
        codePeersRef.current.set(consoleVarCode, cp);
        attachInboundPeerHandlers(cp);
        cp.on('open', (assignedCodePeerId) => {
          if (!mounted) return;
          boundCodePeerIdsRef.current.set(consoleVarCode, assignedCodePeerId);
          registerHostPeerId(varHostPeerIdRef.current || '');
        });
        cp.on('disconnected', () => {
          if (mounted && !cp.destroyed) {
            try { cp.reconnect(); } catch {}
          }
        });
        cp.on('error', (err: any) => {
          if (!mounted) return;
          if (err?.type === 'peer-unavailable') return;
          if (consolePeerRetryTimer) clearTimeout(consolePeerRetryTimer);
          const nextSlot = err?.type === 'unavailable-id' && slotIdx + 1 < consolePeerCandidates.length ? slotIdx + 1 : 0;
          const delay = err?.type === 'unavailable-id' ? 200 : 6000;
          consolePeerRetryTimer = setTimeout(() => initConsoleCodePeer(nextSlot), delay);
        });
      } catch {}
    };
    initConsoleCodePeer(0);

    // Canal local rápido entre pestañas (BroadcastChannel)
    let bc: BroadcastChannel | null = null;
    let bcCodes: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel(`jsport_var_${matchKey}`);
        bc.onmessage = (ev) => {
          const d = ev.data;
          if (d?.type === 'VAR_FRAME' && d?.camId) {
            upsertWirelessRelayCam(d.camId, d.sectionId, d.label, d.frameDataUrl);
          }
        };
        bcCodes = new BroadcastChannel('jsport_var_codes');
        bcCodes.onmessage = (ev) => {
          const d = ev.data;
          if (d?.type === 'VAR_FRAME' && d?.camId && d?.camCode) {
            const normCode = normalizeVarConnectCode(d.camCode);
            const reg = registeredCodesRef.current.get(normCode);
            if (reg) {
              upsertWirelessRelayCam(
                d.camId,
                d.sectionId || reg.sectionId,
                d.label && d.label !== 'Cámara Celular VAR' ? d.label : reg.label,
                d.frameDataUrl
              );
            }
          }
        };
      }
    } catch {}

    // Canal WebSocket /ws de baja latencia con auto-reconexión
    let ws: WebSocket | null = null;
    let wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
    const connectWs = () => {
      if (!mounted || typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
      try {
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const socket = new WebSocket(`${proto}//${window.location.host}/ws`);
        ws = socket;
        wsSendRef.current = (msg: any) => {
          try {
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify(msg));
            }
          } catch {}
        };
        socket.onopen = () => {
          if (!mounted) return;
          try {
            socket.send(JSON.stringify({ type: 'VAR_CONSOLE_PING', matchId: matchKey }));
          } catch {}
          registeredCodesRef.current.forEach((reg) => {
            try {
              const hostIds = buildHostPeerIdsForCode(reg.code, varHostPeerIdRef.current || '');
              socket.send(
                JSON.stringify({
                  type: 'VAR_REGISTER_CODE',
                  code: reg.code,
                  matchId: matchKey,
                  sectionId: reg.sectionId,
                  label: reg.label,
                  hostPeerId: varHostPeerIdRef.current || hostIds[0] || '',
                  hostPeerIds: hostIds,
                })
              );
            } catch {}
          });
        };
        socket.onmessage = (ev) => {
          if (!mounted || !ev.data) return;
          try {
            const msg = JSON.parse(String(ev.data));
            const payload = msg?.camera || msg;
            if (msg?.type === 'VAR_FRAME' && payload?.camId) {
              const msgCode = normalizeVarConnectCode(msg.camCode || payload.camCode || '');
              const msgMatchAsCode = normalizeVarConnectCode(msg.matchId || '');
              const isForThisMatch =
                !msg.matchId ||
                normalizeVarMatchKey(msg.matchId) === matchKey ||
                (msgCode && registeredCodesRef.current.has(msgCode)) ||
                (msgMatchAsCode && registeredCodesRef.current.has(msgMatchAsCode));
              if (isForThisMatch) {
                const reg =
                  (msgCode ? registeredCodesRef.current.get(msgCode) : undefined) ||
                  (msgMatchAsCode ? registeredCodesRef.current.get(msgMatchAsCode) : undefined);
                lastWsFrameAt = Date.now();
                upsertWirelessRelayCam(
                  payload.camId,
                  payload.sectionId || reg?.sectionId,
                  payload.label && payload.label !== 'Cámara Celular VAR' ? payload.label : reg?.label || payload.label,
                  payload.frameDataUrl
                );
                const checkCamId = `cam_tx_${payload.camId}`;
                const el = document.getElementById(`var-cam-stream-${checkCamId}`) as HTMLVideoElement | null;
                const videoDecoded = Boolean(
                  decodedStreamMapRef.current[checkCamId] ||
                    (el && el.readyState >= 2 && el.videoWidth > 0 && el.videoHeight > 0)
                );
                const nowAck = Date.now();
                const prevAck = lastWsDecodedAckRef.current[payload.camId];
                if (!prevAck || prevAck.val !== videoDecoded || nowAck - prevAck.at >= 1500) {
                  lastWsDecodedAckRef.current[payload.camId] = { at: nowAck, val: videoDecoded };
                  wsSendRef.current?.({
                    type: 'VAR_VIDEO_DECODED',
                    matchId: matchKey,
                    camId: payload.camId,
                    videoDecoded,
                  });
                }
              }
            }
          } catch {}
        };
        socket.onclose = () => {
          if (mounted) {
            if (wsReconnectTimer) clearTimeout(wsReconnectTimer);
            wsReconnectTimer = setTimeout(connectWs, 900);
          }
        };
      } catch {}
    };
    connectWs();

    // Canal Relay HTTP cross-origin (rápido si WS no entrega cuadros; ligero como respaldo cuando WS ya está en vivo)
    let pollInFlight = false;
    let lastHttpPollAt = 0;
    const pollRelay = async () => {
      if (!mounted || pollInFlight) return;
      const nowPoll = Date.now();
      const wsHealthy = nowPoll - lastWsFrameAt < 1200;
      if (wsHealthy && nowPoll - lastHttpPollAt < 1200) return;
      lastHttpPollAt = nowPoll;
      pollInFlight = true;
      try {
        const responses = await Promise.all(
          relayOrigins.map((origin) =>
            fetch(`${origin}/api/var/cameras/${encodeURIComponent(matchKey)}?role=console`, { cache: 'no-store' })
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null)
          )
        );
        if (!mounted) return;
        const mergedByTx = new Map<string, any>();
        let anyOriginSucceeded = false;
        responses.forEach((resp) => {
          if (resp && resp.ok && Array.isArray(resp.cameras)) {
            anyOriginSucceeded = true;
            resp.cameras.forEach((cam: any) => {
              if (!cam?.camId) return;
              const prev = mergedByTx.get(cam.camId);
              if (!prev || (cam.updatedAt || 0) >= (prev.updatedAt || 0)) {
                mergedByTx.set(cam.camId, cam);
              }
            });
          }
        });

        mergedByTx.forEach((cam) => {
          upsertWirelessRelayCam(cam.camId, cam.sectionId, cam.label, cam.frameDataUrl);
        });

        if (anyOriginSucceeded) {
          const now = Date.now();
          setAddedCameras((prev) => {
            const next = prev.filter((c) => {
              if (c.kind !== 'wireless') return true;
              if (c.stream && c.stream.active) return true;
              const txKey = c.transmitterId || c.id.replace(/^cam_tx_/, '');
              if (mergedByTx.has(txKey)) return true;
              const lastSeen = Math.max(c.relayLastSeen || 0, relayLastSeenRef.current[c.id] || 0);
              return Boolean(lastSeen > 0 && now - lastSeen < 22000);
            });
            return next.length === prev.length ? prev : next;
          });
        }
      } finally {
        pollInFlight = false;
      }
    };

    pollRelay();
    const relayPollTimer = setInterval(pollRelay, 220);

    // Canal 4: Lectura de respaldo en Firestore REST para celulares en redes externas o distinto origen
    let cloudPollInFlight = false;
    let lastCloudPollAt = 0;
    const pollCloudSlots = async () => {
      if (!mounted || cloudPollInFlight) return;
      const nowPoll = Date.now();
      const anyDecoded = addedCamerasRef.current.some((c) => decodedStreamMapRef.current[c.id]);
      const minInterval = modalSectionIdRef.current || !anyDecoded ? 1400 : 3500;
      if (nowPoll - lastCloudPollAt < minInterval) return;
      lastCloudPollAt = nowPoll;
      cloudPollInFlight = true;
      try {
        const cloudCams = await readVarCameraSlotsFromFirestore(matchKey);
        if (!mounted || cloudCams.length === 0) return;
        cloudCams.forEach((cam) => {
          const camIdKey = `cam_tx_${cam.camId}`;
          const existing = addedCamerasRef.current.find((c) => c.id === camIdKey);
          const hiddenEl = document.getElementById(`var-cam-stream-${camIdKey}`) as HTMLVideoElement | null;
          const hasLiveWebRtc = Boolean(
            existing?.stream &&
              existing.stream.active &&
              (decodedStreamMapRef.current[camIdKey] ||
                (hiddenEl && hiddenEl.readyState >= 2 && hiddenEl.videoWidth > 0 && hiddenEl.videoHeight > 0))
          );
          const lastSeen = existing ? Math.max(existing.relayLastSeen || 0, relayLastSeenRef.current[existing.id] || 0) : 0;
          const hasFreshDirectFeed = hasLiveWebRtc || (lastSeen > 0 && Date.now() - lastSeen < 2200);
          if (!hasFreshDirectFeed) {
            const normCode = cam.camCode ? normalizeVarConnectCode(cam.camCode) : '';
            const isMasterCode = normCode.startsWith('VAR-');
            const reg = normCode ? registeredCodesRef.current.get(normCode) : undefined;
            const sec = cam.sectionId || (!isMasterCode ? reg?.sectionId : undefined);
            const lbl =
              cam.label && cam.label !== 'Cámara Celular VAR'
                ? cam.label
                : (!isMasterCode ? reg?.label : undefined) || cam.label;
            upsertWirelessRelayCam(cam.camId, sec, lbl, cam.frameDataUrl);
          }
        });
      } finally {
        cloudPollInFlight = false;
      }
    };
    pollCloudSlots();
    const cloudPollTimer = setInterval(pollCloudSlots, 1200);

    const handleBeforeUnload = () => {
      if (peer) {
        try { peer.disconnect(); } catch {}
        try { peer.destroy(); } catch {}
      }
      codePeersRef.current.forEach((cp) => {
        try { cp.disconnect(); } catch {}
        try { cp.destroy(); } catch {}
      });
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      mounted = false;
      window.removeEventListener('beforeunload', handleBeforeUnload);
      clearInterval(relayPollTimer);
      clearInterval(cloudPollTimer);
      if (hostHeartbeatTimer) clearInterval(hostHeartbeatTimer);
      if (peerRetryTimer) clearTimeout(peerRetryTimer);
      if (consolePeerRetryTimer) clearTimeout(consolePeerRetryTimer);
      if (wsReconnectTimer) clearTimeout(wsReconnectTimer);
      try {
        bc?.close();
      } catch {}
      try {
        bcCodes?.close();
      } catch {}
      try {
        ws?.close();
      } catch {}
      wsSendRef.current = null;
      attachPeerListenersRef.current = null;
      if (peer) {
        try { peer.disconnect(); } catch {}
        try { peer.destroy(); } catch {}
      }
      codePeersRef.current.forEach((cp) => {
        try { cp.disconnect(); } catch {}
        try { cp.destroy(); } catch {}
      });
      codePeersRef.current.clear();
      boundCodePeerIdsRef.current.clear();
      addedCamerasRef.current.forEach((c) => {
        if (c.stream && (c.kind === 'usb' || c.kind === 'screen')) {
          try {
            c.stream.getTracks().forEach((t) => t.stop());
          } catch {}
        }
      });
    };
  }, [match.matchId, consoleVarCode]);

  const hasConnectedCameras = addedCameras.length > 0;

  // Auto-seleccionar la cámara agregada y quitar la selección de simulación cuando el usuario se conecta
  useEffect(() => {
    if (addedCameras.length > 0) {
      const stillExists = addedCameras.some((c) => c.id === selectedCamId);
      if (!stillExists) {
        const preferred = addedCameras[addedCameras.length - 1];
        setSelectedCamId(preferred.id);
        setActiveSectionId(preferred.sectionId);
      }
    } else {
      const isBuiltin = CHALLENGE_SECTIONS.some((s) => s.id === selectedCamId);
      if (!isBuiltin) {
        setSelectedCamId(activeSectionId);
      }
    }
  }, [addedCameras, selectedCamId, activeSectionId]);

  const getCamerasForSection = useCallback(
    (sectionId: ChallengeSectionId) => {
      const extras = addedCameras.filter((c) => c.sectionId === sectionId);
      // En cuanto haya cámaras agregadas/conectadas, se quitan todos los videos de simulación
      if (addedCameras.length > 0) {
        return extras;
      }
      const secDef = CHALLENGE_SECTIONS.find((s) => s.id === sectionId)!;
      const baseCam = {
        id: secDef.id,
        sectionId: secDef.id,
        label: `${secDef.label} · Simulación`,
        kind: 'builtin' as const,
      };
      return [baseCam];
    },
    [addedCameras]
  );

  const registerCameraConnectCode = useCallback(
    (code: string, sectionId: ChallengeSectionId, label: string, ensurePeer = true) => {
      const cleanCode = normalizeVarConnectCode(code);
      if (!cleanCode) return;
      registeredCodesRef.current.set(cleanCode, { code: cleanCode, sectionId, label });

      const matchKey = normalizeVarMatchKey(match.matchId);
      const syncCodePayload = () => {
        const primaryHost = varHostPeerIdRef.current || varHostPeerId || '';
        const boundCode = boundCodePeerIdsRef.current.get(cleanCode) || '';
        const boundMaster = boundCodePeerIdsRef.current.get(consoleVarCode) || '';
        const hostPeerIds = Array.from(new Set([primaryHost, boundCode, boundMaster].filter(Boolean)));
        const body = {
          code: cleanCode,
          matchId: matchKey,
          sectionId,
          label,
          hostPeerId: primaryHost || hostPeerIds[0] || '',
          hostPeerIds,
        };

        getVarRelayOrigins(false).forEach((origin) => {
          fetch(`${origin}/api/var/code/${encodeURIComponent(cleanCode)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }).catch(() => {});
        });

        wsSendRef.current?.({ type: 'VAR_REGISTER_CODE', ...body });
        const sig = JSON.stringify({ m: matchKey, s: sectionId, h: body.hostPeerId, hs: hostPeerIds });
        if (lastFsSyncSigRef.current[cleanCode] !== sig) {
          writeVarCodeToFirestore(body)
            .then((ok) => {
              if (ok) lastFsSyncSigRef.current[cleanCode] = sig;
            })
            .catch(() => {});
        }
      };

      syncCodePayload();

      if (ensurePeer && !codePeersRef.current.has(cleanCode)) {
        const candidateIds = getVarCodeFallbackPeerIds(cleanCode);
        if (candidateIds.length > 0) {
          let retryCount = 0;
          const createCodePeer = (slotIdx = 0) => {
            const peerIdForCode = candidateIds[slotIdx];
            if (!peerIdForCode) return;
            try {
              // Mantener máximo 3 Peers de código activos (1 consola + 2 códigos recientes) para evitar saturar PeerJS/WebRTC
              while (codePeersRef.current.size >= 3) {
                let removed = false;
                for (const oldestKey of codePeersRef.current.keys()) {
                  if (oldestKey === consoleVarCode) continue;
                  const oldPeer = codePeersRef.current.get(oldestKey);
                  try { oldPeer?.disconnect(); } catch {}
                  try { oldPeer?.destroy(); } catch {}
                  codePeersRef.current.delete(oldestKey);
                  boundCodePeerIdsRef.current.delete(oldestKey);
                  removed = true;
                  break;
                }
                if (!removed) break;
              }
              const codePeer = new Peer(peerIdForCode, PEER_CONFIG);
              codePeersRef.current.set(cleanCode, codePeer);
              attachPeerListenersRef.current?.(codePeer);
              codePeer.on('open', (assignedId) => {
                boundCodePeerIdsRef.current.set(cleanCode, assignedId);
                syncCodePayload();
              });
              codePeer.on('disconnected', () => {
                if (!codePeer.destroyed) {
                  try { codePeer.reconnect(); } catch {}
                }
              });
              codePeer.on('error', (err: any) => {
                if (codePeersRef.current.get(cleanCode) !== codePeer) return;
                if (err?.type === 'peer-unavailable') return;
                if (err?.type === 'unavailable-id' && slotIdx + 1 < candidateIds.length) {
                  setTimeout(() => {
                    if (codePeersRef.current.get(cleanCode) === codePeer) {
                      try { codePeer.destroy(); } catch {}
                      codePeersRef.current.delete(cleanCode);
                      createCodePeer(slotIdx + 1);
                    }
                  }, 200);
                  return;
                }
                if (retryCount < 5) {
                  retryCount++;
                  setTimeout(() => {
                    if (codePeersRef.current.get(cleanCode) === codePeer) {
                      try { codePeer.destroy(); } catch {}
                      codePeersRef.current.delete(cleanCode);
                      createCodePeer(0);
                    }
                  }, 4500);
                }
              });
            } catch {}
          };
          createCodePeer(0);
        }
      }
    },
    [match.matchId, varHostPeerId, consoleVarCode]
  );

  // Abrir modal de cámara para UNA sección específica (con código de conexión en tiempo real)
  const openAddCameraForSection = async (sectionId: ChallengeSectionId, slotNumber?: number) => {
    const secDef = CHALLENGE_SECTIONS.find((s) => s.id === sectionId)!;
    const realCountInSection = addedCameras.filter((c) => c.sectionId === sectionId).length + 1;
    const targetNum = slotNumber || realCountInSection;
    const initialLabel = `${secDef.label} - Cám ${targetNum}`;
    const newCode = generateVarConnectCode('CAM');

    setModalSectionId(sectionId);
    setNewCameraName(initialLabel);
    setVarConnectCode(newCode);
    setCameraModalError(null);
    setCameraModalSuccess(null);
    setCopiedLink(false);

    registerCameraConnectCode(newCode, sectionId, initialLabel, true);

    try {
      if (navigator.mediaDevices?.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videos = devices.filter((d) => d.kind === 'videoinput');
        setUsbDevices(videos);
        if (videos.length > 0) {
          const usedIds = new Set(addedCamerasRef.current.map((c) => c.deviceId).filter(Boolean));
          const nextUnused = videos.find((v) => v.deviceId && !usedIds.has(v.deviceId)) || videos[0];
          if (nextUnused?.deviceId) {
            setSelectedUsbDeviceId(nextUnused.deviceId);
          }
        }
      }
    } catch {}
  };

  const registerCameraConnectCodeRef = useRef(registerCameraConnectCode);
  registerCameraConnectCodeRef.current = registerCameraConnectCode;

  useEffect(() => {
    if (!modalSectionId || !varConnectCode) return;
    const secDef = CHALLENGE_SECTIONS.find((s) => s.id === modalSectionId);
    const labelToSync = newCameraName.trim() || `${secDef?.label || 'Cámara'} - Cám`;
    const timer = setTimeout(() => {
      registerCameraConnectCodeRef.current(varConnectCode, modalSectionId, labelToSync, false);
    }, 220);
    return () => clearTimeout(timer);
  }, [modalSectionId, varConnectCode, newCameraName, varHostPeerId]);

  // Agregar cámara del propio celular (Trasera o Frontal) directamente al desafío
  const handleAddDeviceCamera = async (preferredFacing: 'environment' | 'user') => {
    if (!modalSectionId) return;
    setCameraModalError(null);
    setCameraModalSuccess(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraModalError('Tu navegador no permite acceso a la cámara. Verifica usar HTTPS.');
      return;
    }

    const attempts: MediaStreamConstraints[] = [
      { video: { facingMode: { exact: preferredFacing }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
      { video: { facingMode: preferredFacing, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
      { video: { facingMode: preferredFacing }, audio: false },
      { video: true, audio: false },
    ];

    let stream: MediaStream | null = null;
    let lastErrName = '';
    for (const constraints of attempts) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (stream) break;
      } catch (err: any) {
        lastErrName = err?.name || '';
      }
    }

    if (!stream) {
      if (lastErrName === 'NotReadableError' || lastErrName === 'TrackStartError') {
        setCameraModalError(
          'Esta cámara física ya está en uso en este dispositivo. Usa el Código de Conexión desde otro celular o "Captura Ventana" para sumar más cámaras.'
        );
      } else if (lastErrName === 'NotAllowedError' || lastErrName === 'PermissionDeniedError') {
        setCameraModalError('Permiso de cámara denegado. Autoriza el acceso a la cámara en tu navegador.');
      } else if (lastErrName === 'NotFoundError' || lastErrName === 'DevicesNotFoundError') {
        setCameraModalError('No se encontró ninguna cámara física disponible en este dispositivo.');
      } else if (lastErrName === 'SecurityError') {
        setCameraModalError('La cámara requiere una conexión segura (HTTPS).');
      } else {
        setCameraModalError('No se pudo activar la cámara del dispositivo. Autoriza los permisos en el navegador.');
      }
      return;
    }

    const trackDeviceId = stream.getVideoTracks()[0]?.getSettings()?.deviceId;
    const countInSection = addedCameras.filter((c) => c.sectionId === modalSectionId).length + 1;
    const facingTag = preferredFacing === 'environment' ? 'Trasera' : 'Frontal';
    const cleanLabel = newCameraName.trim() || `Celular ${facingTag} ${countInSection}`;
    const camId = `cam_mob_${modalSectionId}_${Date.now()}`;
    buffersRef.current[camId] = [];

    setAddedCameras((prev) => [
      ...prev,
      {
        id: camId,
        sectionId: modalSectionId,
        label: cleanLabel,
        kind: 'usb',
        stream,
        deviceId: trackDeviceId,
      },
    ]);
    setSelectedCamId(camId);
    setActiveSectionId(modalSectionId);
    setCameraModalSuccess(`✅ Conectada: ${cleanLabel}`);
    const secDef = CHALLENGE_SECTIONS.find((s) => s.id === modalSectionId);
    setNewCameraName(`${secDef?.label || 'Cámara'} - Cám ${countInSection + 1}`);

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videos = devices.filter((d) => d.kind === 'videoinput');
      setUsbDevices(videos);
    } catch {}
  };

  // Agregar cámara USB / Webcam a la sección seleccionada (con fallback de resolución compatible)
  const handleAddUsbCamera = async () => {
    if (!modalSectionId) return;
    setCameraModalError(null);
    setCameraModalSuccess(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraModalError('Tu navegador no permite acceso a cámaras USB locales.');
      return;
    }

    const attempts: MediaStreamConstraints[] = selectedUsbDeviceId
      ? [
          { video: { deviceId: { exact: selectedUsbDeviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
          { video: { deviceId: { ideal: selectedUsbDeviceId } }, audio: false },
          { video: true, audio: false },
        ]
      : [
          { video: { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
          { video: true, audio: false },
        ];

    let stream: MediaStream | null = null;
    let lastErrName = '';
    for (const constraints of attempts) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (stream) break;
      } catch (err: any) {
        lastErrName = err?.name || '';
      }
    }

    if (!stream) {
      if (lastErrName === 'NotReadableError' || lastErrName === 'TrackStartError') {
        setCameraModalError(
          'La cámara USB seleccionada ya está en uso. Elige otra cámara en el selector o conecta otro celular con el Código de Conexión.'
        );
      } else if (lastErrName === 'NotAllowedError' || lastErrName === 'PermissionDeniedError') {
        setCameraModalError('Permiso de cámara USB denegado. Autoriza el acceso en tu navegador.');
      } else if (lastErrName === 'NotFoundError' || lastErrName === 'DevicesNotFoundError') {
        setCameraModalError('No se detectó ninguna cámara USB conectada.');
      } else {
        setCameraModalError('No se pudo abrir la cámara USB seleccionada. Verifica permisos en el navegador.');
      }
      return;
    }

    const trackDeviceId = stream.getVideoTracks()[0]?.getSettings()?.deviceId || selectedUsbDeviceId || undefined;
    const countInSection = addedCameras.filter((c) => c.sectionId === modalSectionId).length + 1;
    const cleanLabel = newCameraName.trim() || `Cámara USB ${countInSection}`;
    const camId = `cam_usb_${modalSectionId}_${Date.now()}`;
    buffersRef.current[camId] = [];

    setAddedCameras((prev) => [
      ...prev,
      {
        id: camId,
        sectionId: modalSectionId,
        label: cleanLabel,
        kind: 'usb',
        stream,
        deviceId: trackDeviceId,
      },
    ]);
    setSelectedCamId(camId);
    setActiveSectionId(modalSectionId);
    setCameraModalSuccess(`✅ Conectada: ${cleanLabel}`);
    const secDef = CHALLENGE_SECTIONS.find((s) => s.id === modalSectionId);
    setNewCameraName(`${secDef?.label || 'Cámara'} - Cám ${countInSection + 1}`);

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videos = devices.filter((d) => d.kind === 'videoinput');
      setUsbDevices(videos);
      const usedIds = new Set(
        addedCamerasRef.current.map((c) => c.deviceId).filter(Boolean).concat(trackDeviceId ? [trackDeviceId] : [])
      );
      const nextUnused = videos.find((v) => v.deviceId && !usedIds.has(v.deviceId));
      if (nextUnused?.deviceId) {
        setSelectedUsbDeviceId(nextUnused.deviceId);
      }
    } catch {}
  };

  // Agregar captura de ventana/pantalla (ideal para tarjetas capturadoras HDMI / OBS / multicámara)
  const handleAddScreenCamera = async () => {
    if (!modalSectionId) return;
    setCameraModalError(null);
    setCameraModalSuccess(null);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setCameraModalError('Tu navegador no soporta captura de pantalla o ventana.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const countInSection = addedCameras.filter((c) => c.sectionId === modalSectionId).length + 1;
      const cleanLabel = newCameraName.trim() || `Captura ${countInSection}`;
      const camId = `cam_scr_${modalSectionId}_${Date.now()}`;
      buffersRef.current[camId] = [];

      setAddedCameras((prev) => [
        ...prev,
        {
          id: camId,
          sectionId: modalSectionId,
          label: cleanLabel,
          kind: 'screen',
          stream,
        },
      ]);
      setSelectedCamId(camId);
      setActiveSectionId(modalSectionId);
      setCameraModalSuccess(`✅ Conectada: ${cleanLabel}`);
      const secDef = CHALLENGE_SECTIONS.find((s) => s.id === modalSectionId);
      setNewCameraName(`${secDef?.label || 'Cámara'} - Cám ${countInSection + 1}`);
    } catch {
      setCameraModalError('Captura cancelada o sin permisos.');
    }
  };

  const handleRemoveCamera = (camId: string) => {
    const target = addedCameras.find((c) => c.id === camId);
    if (target?.stream) {
      try {
        target.stream.getTracks().forEach((t) => t.stop());
      } catch {}
    }
    if (target?.transmitterId) {
      const matchKey = normalizeVarMatchKey(match.matchId);
      getVarRelayOrigins().forEach((origin) => {
        fetch(`${origin}/api/var/cameras/${encodeURIComponent(matchKey)}/${encodeURIComponent(target.transmitterId!)}`, {
          method: 'DELETE',
        }).catch(() => {});
      });
    }
    delete buffersRef.current[camId];
    markCameraStreamDecoded(camId, false);
    setAddedCameras((prev) => prev.filter((c) => c.id !== camId));
    if (selectedCamId === camId) {
      setSelectedCamId(activeSectionId);
    }
  };

  // Al seleccionar una cámara en cualquier sección -> ir a Pantalla General para revisar el desafío
  const handleSelectCameraToGeneral = (camId: string, sectionId: ChallengeSectionId, camLabel?: string) => {
    const secDef = CHALLENGE_SECTIONS.find((s) => s.id === sectionId)!;
    setActiveSectionId(sectionId);
    setSelectedCamId(camId);
    setChallengeType(secDef.challengeType);
    setChallengeLabel(camLabel ? `${secDef.challengeLabel}` : secDef.challengeLabel);

    // Reiniciar encuadre, corte y selección para la cámara abierta en Pantalla General
    setZoomLevel(1);
    setPanOffset({ x: 0, y: 0 });
    setSelectedRegion(null);
    setShowInspectionCircle(false);
    setSelectionConfirmed(false);
    setSelectedPreviewUrl(null);
    setClipStartIndex(null);
    setClipEndIndex(null);
    setPreviewClipOnly(false);
    setInteractionMode('pan');

    const buf = buffersRef.current[camId] || [];
    if (buf.length > 0) {
      setPlayheadIndex(buf.length - 1);
    } else {
      setPlayheadIndex(0);
    }
    setIsPlaying(true);
    setIsFollowingLive(true);
    setPlaybackSpeed(1);
    setViewStage('general');
  };

  // 2. Captura continua del Búfer de 5 Minutos para TODAS las cámaras conectadas (siempre en horizontal 16:9)
  useEffect(() => {
    const renderCanvas = document.createElement('canvas');
    const rCtx = renderCanvas.getContext('2d', { alpha: false });
    if (!rCtx) return;

    let lastBufferUiSyncAt = 0;
    const interval = setInterval(() => {
      const now = Date.now();
      const nextLengths: Record<string, number> = {};
      const connectedCams = addedCamerasRef.current;
      let hasFirstFrame = false;

      connectedCams.forEach((cam) => {
        if (!buffersRef.current[cam.id]) buffersRef.current[cam.id] = [];
        const videoEl = document.getElementById(`var-cam-stream-${cam.id}`) as HTMLVideoElement | null;
        if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
          const vw = videoEl.videoWidth;
          const vh = videoEl.videoHeight;
          // Escala ágil (560px max) para guardar búfer de 5 min sin frenar el video en vivo
          const scale = Math.min(1, 560 / Math.max(vw, vh));
          const cw = Math.max(2, Math.round(vw * scale));
          const ch = Math.max(2, Math.round(vh * scale));
          if (renderCanvas.width !== cw || renderCanvas.height !== ch) {
            renderCanvas.width = cw;
            renderCanvas.height = ch;
          }
          rCtx.imageSmoothingEnabled = true;
          rCtx.imageSmoothingQuality = 'low';
          try {
            rCtx.drawImage(videoEl, 0, 0, vw, vh, 0, 0, cw, ch);
            const dataUrl = renderCanvas.toDataURL('image/jpeg', 0.55);
            const list = buffersRef.current[cam.id];
            list.push({ timestamp: now, dataUrl });
            pruneFrameBuffer(list, now);
            latestFrameByCamRef.current[cam.id] = dataUrl;
            if (list.length === 1) hasFirstFrame = true;
          } catch {}
        }
        nextLengths[cam.id] = buffersRef.current[cam.id].length;
      });

      // Solo generar frames de simulación cuando NO hay ninguna cámara agregada/conectada
      if (connectedCams.length === 0) {
        if (renderCanvas.width !== 640 || renderCanvas.height !== 360) {
          renderCanvas.width = 640;
          renderCanvas.height = 360;
        }
        CHALLENGE_SECTIONS.forEach((preset) => {
          if (!buffersRef.current[preset.id]) buffersRef.current[preset.id] = [];
          rCtx.clearRect(0, 0, 640, 360);
          drawBuiltinFrame(preset.id, rCtx, 640, 360, now);
          const dataUrl = renderCanvas.toDataURL('image/jpeg', 0.68);
          const list = buffersRef.current[preset.id];
          list.push({ timestamp: now, dataUrl });
          pruneFrameBuffer(list, now);
          if (list.length === 1) hasFirstFrame = true;
          nextLengths[preset.id] = list.length;
          paintLiveImgDom(preset.id, dataUrl);
        });
      } else {
        CHALLENGE_SECTIONS.forEach((preset) => {
          if (buffersRef.current[preset.id]?.length) {
            buffersRef.current[preset.id] = [];
          }
        });
      }

      if (hasFirstFrame || now - lastBufferUiSyncAt >= 850) {
        lastBufferUiSyncAt = now;
        const activeCam = selectedCamIdRef.current;
        const activeList = buffersRef.current[activeCam];
        if (isFollowingLiveRef.current && activeList && activeList.length > 0) {
          const lastIdx = activeList.length - 1;
          setPlayheadIndex((prev) => (prev === lastIdx ? prev : lastIdx));
        }
        setBufferLengths((prev) => {
          const prevKeys = Object.keys(prev);
          const nextKeys = Object.keys(nextLengths);
          if (prevKeys.length !== nextKeys.length) return nextLengths;
          for (let i = 0; i < nextKeys.length; i++) {
            const k = nextKeys[i];
            if (prev[k] !== nextLengths[k]) return nextLengths;
          }
          return prev;
        });
      }
    }, 160);

    return () => clearInterval(interval);
  }, [hawkEyeIn, paintLiveImgDom]);

  const drawBuiltinFrame = (
    angle: ChallengeSectionId,
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    timeMs: number,
    customHudTitle?: string
  ) => {
    if (angle === 'halcon') {
      ctx.fillStyle = '#0f2b5c';
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = '#ffffff';
      const lineY = h * 0.58;
      ctx.fillRect(0, lineY, w, 12);

      const cycle = (timeMs % 2800) / 2800;
      const targetY = hawkEyeIn ? lineY + 5 : lineY - 24;
      let bY = 0;
      let bSize = 22;
      let squash = 1;
      let impact = false;

      if (cycle < 0.55) {
        const p = cycle / 0.55;
        bY = p * targetY;
        bSize = 24 - p * 10;
      } else {
        bY = targetY;
        bSize = 13;
        squash = 0.55;
        impact = true;
      }

      if (impact) {
        ctx.strokeStyle = hawkEyeIn ? '#22c55e' : '#ef4444';
        ctx.lineWidth = 3;
        ctx.beginPath();
        const pulse = ((timeMs % 1200) / 1200) * 45;
        ctx.ellipse(w / 2, targetY + 6, pulse, pulse / 2.2, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.beginPath();
      ctx.ellipse(w / 2, targetY + 10, bSize, bSize / 3, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#eab308';
      ctx.beginPath();
      ctx.ellipse(w / 2, bY, bSize, bSize * squash, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = impact ? (hawkEyeIn ? '#15803d' : '#b91c1c') : '#1e293b';
      ctx.fillRect(w / 2 - 80, 20, 160, 32);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(w / 2 - 80, 20, 160, 32);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(impact ? (hawkEyeIn ? 'IN (DENTRO: +8mm)' : 'OUT (FUERA: -14mm)') : 'CALCULANDO...', w / 2, 40);
      ctx.textAlign = 'left';

      drawHudOverlay(ctx, w, h, customHudTitle || 'OJO DE HALCÓN HD (240 FPS)', timeMs);
    } else if (angle === 'attack') {
      ctx.fillStyle = '#1e1b4b';
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = 'rgba(255,255,255,0.4)';
      ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 15) {
        ctx.beginPath();
        ctx.moveTo(x, h * 0.4);
        ctx.lineTo(x, h * 0.85);
        ctx.stroke();
      }
      for (let y = h * 0.4; y < h * 0.85; y += 15) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, h * 0.38, w, 8);

      const osc = Math.sin(timeMs / 400) * 15;
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(w * 0.5 + osc, h * 0.36, 16, 0, Math.PI * 2);
      ctx.fill();

      drawHudOverlay(ctx, w, h, customHudTitle || 'RED / TOQUE DE BLOQUEO', timeMs);
    } else if (angle === 'serve') {
      ctx.fillStyle = '#172554';
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(w * 0.4, 0, 8, h);

      const footPos = Math.sin(timeMs / 800) * 10;
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(w * 0.4 - 30 + footPos, h * 0.6, 24, 12);

      drawHudOverlay(ctx, w, h, customHudTitle || 'LÍNEA DE SAQUE / FALTA DE PIE', timeMs);
    } else if (angle === 'timeout') {
      ctx.fillStyle = '#0a101d';
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, h * 0.45, w, h * 0.55);

      ctx.fillStyle = '#b45309';
      ctx.fillRect(0, h * 0.75, w, h * 0.25);

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(w * 0.42, h * 0.35, 75, 55);
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 2;
      ctx.strokeRect(w * 0.42, h * 0.35, 75, 55);

      const pulse = Math.sin(timeMs / 600) * 2;
      const playerColors = ['#06b6d4', '#3b82f6', '#6366f1', '#06b6d4', '#3b82f6', '#f59e0b'];
      playerColors.forEach((col, idx) => {
        const anglePos = (idx / 6) * Math.PI * 2;
        const px = w * 0.5 + Math.cos(anglePos) * 65 + pulse;
        const py = h * 0.62 + Math.sin(anglePos) * 25;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(px, py, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(px - 9, py + 11, 18, 22);
      });

      const secRemaining = 30 - (Math.floor(timeMs / 1000) % 30);
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(w * 0.32, 10, w * 0.36, 26);
      ctx.fillStyle = '#facc15';
      ctx.font = 'bold 12px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`TIEMPO TÉCNICO: 00:${secRemaining < 10 ? '0' : ''}${secRemaining}`, w / 2, 27);
      ctx.textAlign = 'left';

      drawHudOverlay(ctx, w, h, customHudTitle || 'TIEMPO TÉCNICO - BANCA', timeMs);
    } else {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = '#334155';
      ctx.fillRect(0, h * 0.7, w, h * 0.3);

      drawHudOverlay(ctx, w, h, customHudTitle || 'PLANO GENERAL DE CANCHA', timeMs);
    }
  };

  const drawHudOverlay = (ctx: CanvasRenderingContext2D, w: number, h: number, title: string, timeMs: number) => {
    ctx.fillStyle = 'rgba(0,0,0,0.72)';
    ctx.fillRect(0, 0, w, 24);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 9px monospace';
    ctx.fillText(title, 10, 16);

    const d = new Date(timeMs);
    const timeStr = d.toTimeString().split(' ')[0] + '.' + Math.floor(d.getMilliseconds() / 100);
    ctx.fillStyle = '#facc15';
    ctx.textAlign = 'right';
    ctx.fillText(timeStr, w - 10, 16);
    ctx.textAlign = 'left';
  };

  // Helper para dibujar el círculo de revisión VAR en un canvas dado
  const drawInspectionReticle = (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number
  ) => {
    ctx.save();
    ctx.shadowColor = 'rgba(239, 68, 68, 0.8)';
    ctx.shadowBlur = 15;

    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 4]);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.4, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx - r - 8, cy);
    ctx.lineTo(cx - r * 0.4, cy);
    ctx.moveTo(cx + r * 0.4, cy);
    ctx.lineTo(cx + r + 8, cy);
    ctx.moveTo(cx, cy - r - 8);
    ctx.lineTo(cx, cy - r * 0.4);
    ctx.moveTo(cx, cy + r * 0.4);
    ctx.lineTo(cx, cy + r + 8);
    ctx.stroke();

    ctx.shadowBlur = 0;
    const tagText = 'ZONA DE REVISIÓN VAR';
    ctx.font = 'bold 10px monospace';
    const metrics = ctx.measureText(tagText);
    const tagW = metrics.width + 14;
    const tagH = 18;
    const tagX = cx - tagW / 2;
    const tagY = Math.max(4, cy - r - 24);

    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(tagX, tagY, tagW, tagH, 4);
    } else {
      ctx.rect(tagX, tagY, tagW, tagH);
    }
    ctx.fill();
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.fillText(tagText, cx, tagY + 13);
    ctx.restore();
  };

  // Calcula dimensiones horizontales garantizando que cualquier recorte o frame se exporte en formato horizontal (>=16:9)
  const computeHorizontalOutputLayout = (sw: number, sh: number, maxOutEdge: number, maxScale = 2.5) => {
    const scale = Math.min(maxScale, maxOutEdge / Math.max(sw, sh));
    const drawW = Math.max(2, Math.round(sw * scale));
    const drawH = Math.max(2, Math.round(sh * scale));
    const minHorizW = Math.round(drawH * (16 / 9));
    if (drawW >= minHorizW - 2) {
      return { outW: drawW, outH: drawH, dx: 0, dy: 0, dw: drawW, dh: drawH };
    }
    const outW = Math.min(maxOutEdge, minHorizW);
    const outH = Math.max(2, Math.round(outW * (9 / 16)));
    const fitScale = Math.min(outW / sw, outH / sh);
    const dw = Math.max(2, Math.round(sw * fitScale));
    const dh = Math.max(2, Math.round(sh * fitScale));
    return {
      outW,
      outH,
      dx: Math.round((outW - dw) / 2),
      dy: Math.round((outH - dh) / 2),
      dw,
      dh,
    };
  };

  // Genera una imagen HD limpia SIEMPRE HORIZONTAL con la parte seleccionada (o frame en vivo directo) para preview y envío EN VIVO
  const buildSelectedPartDataUrl = useCallback(
    (camIdOverride?: string, liveFast = false): string | undefined => {
      const targetCamId = camIdOverride || selectedCamId;
      const isSameAsSelected = targetCamId === selectedCamId;
      const list = buffersRef.current[targetCamId] || [];
      const targetIdx = isSameAsSelected
        ? Math.min(Math.max(0, playheadIndex), Math.max(0, list.length - 1))
        : Math.max(0, list.length - 1);
      const targetFrameUrl =
        (isSameAsSelected && !isFollowingLive ? list[targetIdx]?.dataUrl : undefined) ||
        latestFrameByCamRef.current[targetCamId] ||
        list[targetIdx]?.dataUrl;

      const liveVideoEl =
        typeof document !== 'undefined'
          ? (document.getElementById(`var-cam-stream-${targetCamId}`) as HTMLVideoElement | null)
          : null;
      const hasDecodedLiveVideo = Boolean(
        liveVideoEl && liveVideoEl.readyState >= 2 && liveVideoEl.videoWidth > 0 && liveVideoEl.videoHeight > 0
      );

      const hasTransforms =
        isSameAsSelected &&
        (videoRotationDeg !== 0 || Boolean(selectedRegion) || zoomLevel !== 1 || showInspectionCircle);

      if (!hasTransforms) {
        if (hasDecodedLiveVideo && (isFollowingLive || !isSameAsSelected) && liveVideoEl) {
          try {
            const vw = liveVideoEl.videoWidth;
            const vh = liveVideoEl.videoHeight;
            const maxEdge = liveFast ? 640 : 1280;
            const layout = computeHorizontalOutputLayout(vw, vh, maxEdge, 1.0);
            const outCanvas =
              captureOutCanvasRef.current || (captureOutCanvasRef.current = document.createElement('canvas'));
            if (outCanvas.width !== layout.outW || outCanvas.height !== layout.outH) {
              outCanvas.width = layout.outW;
              outCanvas.height = layout.outH;
            }
            const oCtx = outCanvas.getContext('2d', { alpha: false });
            if (oCtx) {
              oCtx.fillStyle = '#000000';
              oCtx.fillRect(0, 0, layout.outW, layout.outH);
              oCtx.imageSmoothingEnabled = true;
              oCtx.imageSmoothingQuality = liveFast ? 'low' : 'high';
              oCtx.drawImage(liveVideoEl, 0, 0, vw, vh, layout.dx, layout.dy, layout.dw, layout.dh);
              return outCanvas.toDataURL('image/jpeg', liveFast ? 0.62 : 0.88);
            }
          } catch {}
        }
        if (targetFrameUrl) return targetFrameUrl;
      }

      // Capturar frame en vivo con rotación/zoom/pan/selección directo desde <video> cuando aplica
      if (hasDecodedLiveVideo && isSameAsSelected && isFollowingLive && !previewClipOnly && liveVideoEl) {
        try {
          const rawW = liveVideoEl.videoWidth;
          const rawH = liveVideoEl.videoHeight;
          const swapDims = videoRotationDeg === 90 || videoRotationDeg === 270;
          const cw = swapDims ? rawH : rawW;
          const ch = swapDims ? rawW : rawH;
          const workCanvas =
            captureWorkCanvasRef.current || (captureWorkCanvasRef.current = document.createElement('canvas'));
          if (workCanvas.width !== cw || workCanvas.height !== ch) {
            workCanvas.width = cw;
            workCanvas.height = ch;
          }
          const wCtx = workCanvas.getContext('2d');
          if (wCtx) {
            wCtx.fillStyle = '#000000';
            wCtx.fillRect(0, 0, cw, ch);
            wCtx.save();
            wCtx.imageSmoothingEnabled = true;
            wCtx.imageSmoothingQuality = liveFast ? 'low' : 'high';
            wCtx.translate(cw / 2 + panOffset.x, ch / 2 + panOffset.y);
            wCtx.scale(zoomLevel, zoomLevel);
            if (videoRotationDeg !== 0) {
              wCtx.rotate((videoRotationDeg * Math.PI) / 180);
            }
            wCtx.drawImage(liveVideoEl, -rawW / 2, -rawH / 2, rawW, rawH);
            wCtx.restore();

            const uiScale = Math.max(1, Math.min(2, cw / 640));
            if (showInspectionCircle) {
              const cx = Math.max(0, Math.min(cw, circlePos.x));
              const cy = Math.max(0, Math.min(ch, circlePos.y));
              drawInspectionReticle(wCtx, cx, cy, Math.round(circleRadius * uiScale));
            }

            const reg = selectedRegion;
            let sx = 0;
            let sy = 0;
            let sw = cw;
            let sh = ch;
            if (reg && reg.w >= 24 && reg.h >= 16) {
              const inset = reg.w > 30 && reg.h > 22 ? 3 : 0;
              sx = Math.max(0, reg.x + inset);
              sy = Math.max(0, reg.y + inset);
              sw = Math.max(2, Math.min(cw - sx, reg.w - inset * 2));
              sh = Math.max(2, Math.min(ch - sy, reg.h - inset * 2));
            }

            const outCanvas =
              captureOutCanvasRef.current || (captureOutCanvasRef.current = document.createElement('canvas'));
            const maxEdge = liveFast ? 720 : reg ? 1600 : 1280;
            const layout = computeHorizontalOutputLayout(sw, sh, maxEdge, reg ? 2.0 : 1.2);
            if (outCanvas.width !== layout.outW || outCanvas.height !== layout.outH) {
              outCanvas.width = layout.outW;
              outCanvas.height = layout.outH;
            }
            const oCtx = outCanvas.getContext('2d', { alpha: false });
            if (oCtx) {
              oCtx.fillStyle = '#000000';
              oCtx.fillRect(0, 0, layout.outW, layout.outH);
              oCtx.imageSmoothingEnabled = true;
              oCtx.imageSmoothingQuality = liveFast ? 'low' : 'high';
              oCtx.drawImage(workCanvas, sx, sy, sw, sh, layout.dx, layout.dy, layout.dw, layout.dh);
              return outCanvas.toDataURL('image/jpeg', liveFast ? 0.68 : 0.9);
            }
          }
        } catch {}
      }

      const srcCanvas = isSameAsSelected ? previewCanvasRef.current : null;
      if (srcCanvas && srcCanvas.width > 0 && srcCanvas.height > 0 && !(isSameAsSelected && isPlaying && isFollowingLive && !previewClipOnly && !selectedRegion && !showInspectionCircle)) {
        const reg = selectedRegion;
        const outCanvas =
          captureOutCanvasRef.current || (captureOutCanvasRef.current = document.createElement('canvas'));
        if (reg && reg.w >= 24 && reg.h >= 16) {
          const inset = reg.w > 30 && reg.h > 22 ? 3 : 0;
          const sx = Math.max(0, reg.x + inset);
          const sy = Math.max(0, reg.y + inset);
          const sw = Math.max(1, Math.min(srcCanvas.width - sx, reg.w - inset * 2));
          const sh = Math.max(1, Math.min(srcCanvas.height - sy, reg.h - inset * 2));

          const layout = computeHorizontalOutputLayout(sw, sh, liveFast ? 720 : 1600, 2.0);
          outCanvas.width = layout.outW;
          outCanvas.height = layout.outH;
          const oCtx = outCanvas.getContext('2d');
          if (oCtx) {
            oCtx.fillStyle = '#000000';
            oCtx.fillRect(0, 0, layout.outW, layout.outH);
            oCtx.imageSmoothingEnabled = true;
            oCtx.imageSmoothingQuality = liveFast ? 'low' : 'high';
            oCtx.drawImage(srcCanvas, sx, sy, sw, sh, layout.dx, layout.dy, layout.dw, layout.dh);
            return outCanvas.toDataURL('image/jpeg', liveFast ? 0.68 : 0.9);
          }
        }

        try {
          const layout = computeHorizontalOutputLayout(srcCanvas.width, srcCanvas.height, liveFast ? 720 : 1280, 1.4);
          outCanvas.width = layout.outW;
          outCanvas.height = layout.outH;
          const oCtx = outCanvas.getContext('2d');
          if (oCtx) {
            oCtx.fillStyle = '#000000';
            oCtx.fillRect(0, 0, layout.outW, layout.outH);
            oCtx.imageSmoothingEnabled = true;
            oCtx.imageSmoothingQuality = liveFast ? 'low' : 'high';
            oCtx.drawImage(srcCanvas, 0, 0, srcCanvas.width, srcCanvas.height, layout.dx, layout.dy, layout.dw, layout.dh);
            return outCanvas.toDataURL('image/jpeg', liveFast ? 0.68 : 0.9);
          }
        } catch {}
      }

      if (targetFrameUrl) return targetFrameUrl;

      // Último respaldo instantáneo (ej. antes del primer tick de simulación)
      try {
        const workCanvas =
          captureWorkCanvasRef.current || (captureWorkCanvasRef.current = document.createElement('canvas'));
        workCanvas.width = 640;
        workCanvas.height = 360;
        const wCtx = workCanvas.getContext('2d');
        if (wCtx) {
          drawBuiltinFrame(normalizeSectionId(targetCamId), wCtx, 640, 360, Date.now());
          return workCanvas.toDataURL('image/jpeg', 0.72);
        }
      } catch {}

      return undefined;
    },
    [
      selectedCamId,
      playheadIndex,
      isFollowingLive,
      previewClipOnly,
      selectedRegion,
      zoomLevel,
      panOffset,
      showInspectionCircle,
      circlePos,
      circleRadius,
      videoRotationDeg,
      hawkEyeIn,
    ]
  );

  // Genera la secuencia de frames HORIZONTALES de VIDEO con timestamps reales y FPS exacto (1.0x original)
  const buildChallengeClipData = useCallback(async (camIdOverride?: string): Promise<{
    frames: string[];
    timestamps: number[];
    replayFps: number;
  }> => {
    const targetCamId = camIdOverride || selectedCamId;
    const list = buffersRef.current[targetCamId] || [];
    if (list.length === 0) {
      const single = buildSelectedPartDataUrl(targetCamId, false);
      return {
        frames: single ? [single] : [],
        timestamps: single ? [Date.now()] : [],
        replayFps: 10,
      };
    }

    const total = list.length;
    const clampedHead = Math.min(Math.max(0, playheadIndex), total - 1);
    let startIdx: number;
    let endIdx: number;

    if (clipStartIndex !== null || clipEndIndex !== null) {
      const rawA = clipStartIndex !== null ? clipStartIndex : Math.max(0, (clipEndIndex ?? clampedHead) - 24);
      const rawB = clipEndIndex !== null ? clipEndIndex : Math.min(total - 1, rawA + 24);
      startIdx = Math.max(0, Math.min(rawA, rawB, total - 1));
      endIdx = Math.max(startIdx, Math.min(Math.max(rawA, rawB), total - 1));
    } else {
      const nearLive = clampedHead >= total - 4;
      startIdx = nearLive ? Math.max(0, total - 24) : Math.max(0, clampedHead - 14);
      endIdx = nearLive ? total - 1 : Math.min(total - 1, clampedHead + 8);
    }

    let rawSlice = list.slice(startIdx, endIdx + 1);
    if (rawSlice.length > 36) {
      // Muestreo uniforme para conservar siempre el inicio y el fin exactos de un corte largo
      const step = Math.ceil(rawSlice.length / 32);
      rawSlice = rawSlice.filter((_, idx) => idx % step === 0 || idx === rawSlice.length - 1);
    }
    if (rawSlice.length === 0) {
      const single = buildSelectedPartDataUrl();
      return {
        frames: single ? [single] : [],
        timestamps: single ? [Date.now()] : [],
        replayFps: 10,
      };
    }

    const srcCanvas = previewCanvasRef.current;
    const fallbackW = srcCanvas && srcCanvas.width > 0 ? srcCanvas.width : 960;
    const fallbackH = srcCanvas && srcCanvas.height > 0 ? srcCanvas.height : 540;

    const workCanvas = document.createElement('canvas');
    const wCtx = workCanvas.getContext('2d');
    if (!wCtx) {
      return {
        frames: rawSlice.map((f) => f.dataUrl),
        timestamps: rawSlice.map((f) => f.timestamp),
        replayFps: computeClipFpsFromFrames(rawSlice),
      };
    }

    const outCanvas = document.createElement('canvas');
    const oCtx = outCanvas.getContext('2d');
    if (!oCtx) {
      return {
        frames: rawSlice.map((f) => f.dataUrl),
        timestamps: rawSlice.map((f) => f.timestamp),
        replayFps: computeClipFpsFromFrames(rawSlice),
      };
    }

    const renderFrameUrl = (dataUrl: string, jpegQuality: number, maxOutEdge: number): Promise<string> =>
      new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const rawW = img.naturalWidth || fallbackW;
          const rawH = img.naturalHeight || fallbackH;
          const swapDims = videoRotationDeg === 90 || videoRotationDeg === 270;
          const cw = swapDims ? rawH : rawW;
          const ch = swapDims ? rawW : rawH;
          if (workCanvas.width !== cw || workCanvas.height !== ch) {
            workCanvas.width = cw;
            workCanvas.height = ch;
          }
          wCtx.clearRect(0, 0, cw, ch);
          wCtx.save();
          wCtx.imageSmoothingEnabled = true;
          wCtx.imageSmoothingQuality = 'high';
          wCtx.translate(cw / 2 + panOffset.x, ch / 2 + panOffset.y);
          wCtx.scale(zoomLevel, zoomLevel);
          if (videoRotationDeg !== 0) {
            wCtx.rotate((videoRotationDeg * Math.PI) / 180);
          }
          wCtx.drawImage(img, -rawW / 2, -rawH / 2, rawW, rawH);
          wCtx.restore();

          const uiScale = Math.max(1, Math.min(2, cw / 640));
          if (showInspectionCircle) {
            const cx = Math.max(0, Math.min(cw, circlePos.x));
            const cy = Math.max(0, Math.min(ch, circlePos.y));
            drawInspectionReticle(wCtx, cx, cy, Math.round(circleRadius * uiScale));
          }

          const reg = selectedRegion;
          let sx = 0;
          let sy = 0;
          let sw = cw;
          let sh = ch;
          if (reg && reg.w >= 24 && reg.h >= 16) {
            const inset = reg.w > 30 && reg.h > 22 ? 3 : 0;
            sx = Math.max(0, reg.x + inset);
            sy = Math.max(0, reg.y + inset);
            sw = Math.max(2, Math.min(cw - sx, reg.w - inset * 2));
            sh = Math.max(2, Math.min(ch - sy, reg.h - inset * 2));
          }
          // Garantizar siempre salida HORIZONTAL 16:9 en clips enviados a TV
          const layout = computeHorizontalOutputLayout(sw, sh, maxOutEdge, reg ? 1.5 : 1.0);
          if (outCanvas.width !== layout.outW || outCanvas.height !== layout.outH) {
            outCanvas.width = layout.outW;
            outCanvas.height = layout.outH;
          }
          oCtx.fillStyle = '#000000';
          oCtx.fillRect(0, 0, layout.outW, layout.outH);
          oCtx.imageSmoothingEnabled = true;
          oCtx.imageSmoothingQuality = 'high';
          oCtx.drawImage(workCanvas, sx, sy, sw, sh, layout.dx, layout.dy, layout.dw, layout.dh);
          try {
            resolve(outCanvas.toDataURL('image/jpeg', jpegQuality));
          } catch {
            resolve(dataUrl);
          }
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
      });

    // Mantener nitidez original de cámara (<780 KB total para sincronización estable en WS / HTTP / TV)
    let activeSlice = rawSlice;
    let frames = await Promise.all(activeSlice.map((f) => renderFrameUrl(f.dataUrl, 0.85, 1280)));
    let totalBytes = frames.reduce((acc, s) => acc + s.length, 0);
    if (totalBytes > 780000) {
      activeSlice = rawSlice.filter((_, idx) => idx % 2 === 0 || idx === rawSlice.length - 1);
      frames = await Promise.all(activeSlice.map((f) => renderFrameUrl(f.dataUrl, 0.78, 1080)));
      totalBytes = frames.reduce((acc, s) => acc + s.length, 0);
      if (totalBytes > 820000 && frames.length > 10) {
        const step = Math.ceil(frames.length / 10);
        const keepIndices = frames.map((_, idx) => idx).filter((idx) => idx % step === 0 || idx === frames.length - 1);
        activeSlice = keepIndices.map((idx) => activeSlice[idx]);
        frames = keepIndices.map((idx) => frames[idx]);
      }
    }
    const validFrames: string[] = [];
    const validTimestamps: number[] = [];
    frames.forEach((f, idx) => {
      if (f) {
        validFrames.push(f);
        validTimestamps.push(activeSlice[idx]?.timestamp || Date.now());
      }
    });
    return {
      frames: validFrames,
      timestamps: validTimestamps,
      replayFps: computeClipFpsFromFrames(activeSlice),
    };
  }, [
    selectedCamId,
    playheadIndex,
    clipStartIndex,
    clipEndIndex,
    selectedRegion,
    zoomLevel,
    panOffset,
    videoRotationDeg,
    showInspectionCircle,
    circlePos,
    circleRadius,
    buildSelectedPartDataUrl,
  ]);

  const activeBufferLen = bufferLengths[selectedCamId] || 0;

  // 3. Renderizar frame en la Pantalla General a tamaño/proporción real de cámara, zoom, pan, círculo y selección
  useEffect(() => {
    if (viewStage !== 'general') return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const list = buffersRef.current[selectedCamId] || [];
    if (list.length === 0) {
      if (canvas.width < 640 || canvas.height < 360) {
        canvas.width = 960;
        canvas.height = 540;
      }
      ctx.fillStyle = '#090d16';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 16px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('GRABANDO BÚFER CONTINUO DE 5 MINUTOS...', canvas.width / 2, canvas.height / 2);
      ctx.textAlign = 'left';
      return;
    }

    // Evitar decodificar y dibujar doblemente en canvas cuando el video/imagen en vivo ya se muestra encima
    const isShowingLiveOverlay =
      isPlaying && isFollowingLive && !previewClipOnly && !selectedRegion && !showInspectionCircle;
    if (isShowingLiveOverlay) {
      return;
    }

    const targetIdx = Math.min(Math.max(0, playheadIndex), list.length - 1);
    const targetFrame = list[targetIdx];
    if (!targetFrame) return;

    let cancelled = false;
    const img = new Image();
    img.decoding = 'async';
    img.src = targetFrame.dataUrl;
    img.onload = () => {
      if (cancelled) return;
      const rawW = img.naturalWidth || 1280;
      const rawH = img.naturalHeight || 720;
      const swapDims = videoRotationDeg === 90 || videoRotationDeg === 270;
      const targetW = swapDims ? rawH : rawW;
      const targetH = swapDims ? rawW : rawH;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = isPlaying ? 'low' : 'high';
      ctx.translate(canvas.width / 2 + panOffset.x, canvas.height / 2 + panOffset.y);
      ctx.scale(zoomLevel, zoomLevel);
      if (videoRotationDeg !== 0) {
        ctx.rotate((videoRotationDeg * Math.PI) / 180);
      }
      ctx.drawImage(img, -rawW / 2, -rawH / 2, rawW, rawH);
      ctx.restore();

      const uiScale = Math.max(1, Math.min(2, canvas.width / 640));

      if (showInspectionCircle) {
        const clampedX = Math.max(0, Math.min(canvas.width, circlePos.x));
        const clampedY = Math.max(0, Math.min(canvas.height, circlePos.y));
        drawInspectionReticle(ctx, clampedX, clampedY, Math.round(circleRadius * uiScale));
      }

      if (selectedRegion && selectedRegion.w > 4 && selectedRegion.h > 4) {
        ctx.save();
        // Sombra fuera del área seleccionada para resaltar la zona del error
        ctx.fillStyle = 'rgba(2, 6, 23, 0.55)';
        ctx.fillRect(0, 0, canvas.width, selectedRegion.y);
        ctx.fillRect(0, selectedRegion.y + selectedRegion.h, canvas.width, canvas.height - (selectedRegion.y + selectedRegion.h));
        ctx.fillRect(0, selectedRegion.y, selectedRegion.x, selectedRegion.h);
        ctx.fillRect(
          selectedRegion.x + selectedRegion.w,
          selectedRegion.y,
          canvas.width - (selectedRegion.x + selectedRegion.w),
          selectedRegion.h
        );

        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(selectedRegion.x, selectedRegion.y, selectedRegion.w, selectedRegion.h);

        if (selectedRegion.y >= 22) {
          ctx.fillStyle = '#22d3ee';
          ctx.fillRect(selectedRegion.x, selectedRegion.y - 22, 175, 20);
          ctx.fillStyle = '#082f49';
          ctx.font = 'bold 10px monospace';
          ctx.fillText('PARTE SELECCIONADA VAR', selectedRegion.x + 6, selectedRegion.y - 8);
        }
        ctx.restore();
      }
    };
    return () => {
      cancelled = true;
    };
  }, [
    viewStage,
    selectedCamId,
    playheadIndex,
    isPlaying,
    isFollowingLive,
    previewClipOnly,
    zoomLevel,
    panOffset,
    videoRotationDeg,
    showInspectionCircle,
    circlePos,
    circleRadius,
    selectedRegion,
    activeBufferLen,
  ]);

  // Actualizar mini-preview de la parte seleccionada cuando el usuario selecciona zona o confirma círculo
  const hasSelectedErrorPart =
    Boolean(selectedRegion && selectedRegion.w >= 24 && selectedRegion.h >= 16) ||
    showInspectionCircle ||
    selectionConfirmed;

  const buildSelectedPartDataUrlRef = useRef(buildSelectedPartDataUrl);
  buildSelectedPartDataUrlRef.current = buildSelectedPartDataUrl;

  useEffect(() => {
    if (viewStage !== 'general' || !hasSelectedErrorPart) {
      return;
    }
    const timer = setTimeout(() => {
      const url = buildSelectedPartDataUrlRef.current();
      if (url) setSelectedPreviewUrl(url);
    }, 80);
    return () => clearTimeout(timer);
  }, [
    viewStage,
    hasSelectedErrorPart,
    selectedRegion,
    showInspectionCircle,
    selectionConfirmed,
    playheadIndex,
    zoomLevel,
    panOffset,
    videoRotationDeg,
    circlePos,
    circleRadius,
  ]);

  // 4. Reproducción a velocidad ORIGINAL exacta (usando timestamps reales entre frames)
  useEffect(() => {
    if (!isPlaying) return;
    const list = buffersRef.current[selectedCamId] || [];
    const total = list.length;
    if (total === 0) return;

    const hasTrim = clipStartIndex !== null || clipEndIndex !== null;

    // En modo EN VIVO (sin ver corte), permanecer siempre pegado al último cuadro real sin retraso
    if (isFollowingLive && !(previewClipOnly && hasTrim)) {
      const targetLast = total - 1;
      if (playheadIndex !== targetLast) {
        setPlayheadIndex((prev) => (prev === targetLast ? prev : targetLast));
      }
      return;
    }

    const rawA = clipStartIndex !== null ? clipStartIndex : 0;
    const rawB = clipEndIndex !== null ? clipEndIndex : total - 1;
    const trimStart = Math.max(0, Math.min(rawA, rawB, total - 1));
    const trimEnd = Math.max(trimStart, Math.min(Math.max(rawA, rawB), total - 1));

    const effectiveSpeed = previewClipOnly && hasTrim ? Math.max(0.1, playbackSpeed) : 1;
    const curIdx = Math.min(Math.max(0, playheadIndex), total - 1);
    const nextIdx = previewClipOnly && hasTrim
      ? (curIdx < trimStart || curIdx >= trimEnd ? trimStart : curIdx + 1)
      : curIdx + 1;

    if (!(previewClipOnly && hasTrim) && nextIdx >= total) {
      setIsFollowingLive(true);
      setPlayheadIndex((prev) => (prev === total - 1 ? prev : total - 1));
      return;
    }

    const curTs = list[curIdx]?.timestamp || 0;
    const nextTs = list[nextIdx]?.timestamp || 0;
    const rawDeltaMs = nextIdx > curIdx && nextTs > curTs ? nextTs - curTs : 100;
    const delayMs = Math.max(16, Math.min(900, Math.round(rawDeltaMs / effectiveSpeed)));

    const timer = setTimeout(() => {
      setPlayheadIndex((prev) => (prev === nextIdx ? prev : nextIdx));
    }, delayMs);

    return () => clearTimeout(timer);
  }, [isPlaying, isFollowingLive, playbackSpeed, selectedCamId, playheadIndex, activeBufferLen, previewClipOnly, clipStartIndex, clipEndIndex]);

  // Mantener la pantalla girada/horizontal fija hasta el final (solo cambia cuando el usuario pulsa el botón)
  useEffect(() => {
    const syncOrientation = () => {
      setIsViewportPortrait(window.innerHeight > window.innerWidth);
      if (isVarHorizontalRef.current) {
        try {
          (screen.orientation as any)?.lock?.('landscape')?.catch?.(() => {});
        } catch {}
      }
    };
    syncOrientation();
    window.addEventListener('resize', syncOrientation);
    window.addEventListener('orientationchange', syncOrientation);
    document.addEventListener('visibilitychange', syncOrientation);
    document.addEventListener('fullscreenchange', syncOrientation);
    return () => {
      window.removeEventListener('resize', syncOrientation);
      window.removeEventListener('orientationchange', syncOrientation);
      document.removeEventListener('visibilitychange', syncOrientation);
      document.removeEventListener('fullscreenchange', syncOrientation);
    };
  }, []);

  const toggleVarHorizontal = async () => {
    const next = !isVarHorizontal;
    setIsVarHorizontal(next);
    isVarHorizontalRef.current = next;
    try {
      localStorage.setItem('jsport_var_console_horizontal', next ? '1' : '0');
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

  // Transmisión en vivo continua a ~20fps al TVOverlay cuando liveStreamMode === 'live' e isLiveBroadcast está activo
  useEffect(() => {
    if (!isLiveBroadcast || liveStreamMode !== 'live') return;
    const matchKey = normalizeVarMatchKey(match.matchId);
    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel(`jsport_var_live_${matchKey}`);
      }
    } catch {}

    const sendLiveChallengeFrame = () => {
      const frame = buildSelectedPartDataUrlRef.current(undefined, true);
      if (!frame) return;
      const now = Date.now();
      if (frame === lastLiveSentDataRef.current && now - lastLiveSentAtRef.current < 500) {
        return;
      }
      lastLiveSentDataRef.current = frame;
      lastLiveSentAtRef.current = now;
      try {
        bc?.postMessage({ type: 'VAR_CHALLENGE_LIVE_FRAME', matchId: matchKey, frameDataUrl: frame, updatedAt: now });
      } catch {}
      wsSendRef.current?.({
        type: 'VAR_CHALLENGE_LIVE_FRAME',
        matchId: matchKey,
        frameDataUrl: frame,
        updatedAt: now,
      });
      if (!liveHttpInFlightRef.current && now - lastLiveHttpFrameTsRef.current >= 240) {
        liveHttpInFlightRef.current = true;
        lastLiveHttpFrameTsRef.current = now;
        publishVarChallengeLiveFrame(match.matchId, frame).finally(() => {
          liveHttpInFlightRef.current = false;
        });
      }
    };

    sendLiveChallengeFrame();
    const timer = setInterval(sendLiveChallengeFrame, 50);
    return () => {
      clearInterval(timer);
      try { bc?.close(); } catch {}
    };
  }, [isLiveBroadcast, liveStreamMode, match.matchId]);

  const getSelectedCameraInfo = () => {
    const added = addedCameras.find((c) => c.id === selectedCamId);
    if (added) {
      return { label: added.label, peerId: added.peerId };
    }
    const preset = CHALLENGE_SECTIONS.find((p) => p.id === selectedCamId);
    return { label: preset ? `${preset.label} · Principal` : selectedCamId.toUpperCase(), peerId: undefined };
  };

  const sanitizeFilenamePart = (raw: string) =>
    String(raw || 'equipo')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .slice(0, 24);

  const pickRecorderMimeType = () => {
    const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    for (const mime of candidates) {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(mime)) {
        return mime;
      }
    }
    return '';
  };

  const saveBlobToPC = useCallback(async (blob: Blob, filename: string) => {
    const dirHandle = pcDirHandleRef.current;
    if (dirHandle && typeof dirHandle.getFileHandle === 'function') {
      try {
        const fh = await dirHandle.getFileHandle(filename, { create: true });
        const writable = await fh.createWritable();
        await writable.write(blob);
        await writable.close();
        setPcSaveNotice(`✅ Guardado en carpeta PC "${dirHandle.name}": ${filename}`);
        return;
      } catch {
        // Si el navegador revoca permiso o bloquea File System Access, usar descarga normal
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 6000);
    setPcSaveNotice(`✅ Descargado en tu PC: ${filename} (${(blob.size / (1024 * 1024)).toFixed(1)} MB)`);
  }, []);

  const handleChoosePCFolder = async () => {
    try {
      const picker = (window as any).showDirectoryPicker;
      if (typeof picker !== 'function') {
        setPcSaveNotice('ℹ️ Tu navegador guardará los videos directamente en la carpeta Descargas de tu PC.');
        return;
      }
      const handle = await picker({ mode: 'readwrite' });
      pcDirHandleRef.current = handle;
      setPcFolderName(handle?.name || 'Carpeta PC');
      setPcSaveNotice(`📁 Carpeta PC seleccionada: ${handle?.name || 'Carpeta PC'}`);
    } catch {
      // Usuario canceló o el entorno restringió el selector; seguirá usando descarga estándar
    }
  };

  const flushSetSegmentToPC = useCallback(async (chunks: BlobPart[], segmentNumber: number, mimeType: string) => {
    if (!chunks || chunks.length === 0) return;
    const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
    if (blob.size < 1024) return;
    const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
    const nameA = sanitizeFilenamePart(teamA.name);
    const nameB = sanitizeFilenamePart(teamB.name);
    const filename = `Set${match.currentSet}_Parte${segmentNumber}_${nameA}_vs_${nameB}_${stamp}.webm`;
    await saveBlobToPC(blob, filename);
  }, [match.currentSet, teamA.name, teamB.name, saveBlobToPC]);

  const stopSetRecordingInternal = useCallback((saveLast = true) => {
    setRecordActiveRef.current = false;
    setIsRecordingSet(false);
    if (setRecordTimerRef.current) {
      clearInterval(setRecordTimerRef.current);
      setRecordTimerRef.current = null;
    }
    if (setRecordDrawTimerRef.current) {
      clearInterval(setRecordDrawTimerRef.current);
      setRecordDrawTimerRef.current = null;
    }
    const rec = setRecorderRef.current;
    setRecorderRef.current = null;
    if (rec && rec.state !== 'inactive') {
      if (!saveLast) {
        rec.ondataavailable = null;
        rec.onstop = null;
      }
      try { rec.stop(); } catch {}
    }
    if (setRecordStreamRef.current) {
      setRecordStreamRef.current.getTracks().forEach((t) => t.stop());
      setRecordStreamRef.current = null;
    }
    if (setRecordVideoRef.current) {
      try { setRecordVideoRef.current.pause(); } catch {}
      setRecordVideoRef.current.srcObject = null;
      setRecordVideoRef.current = null;
    }
    setRecordElapsedSec(0);
  }, []);

  const startSetRecording = useCallback(() => {
    if (typeof MediaRecorder === 'undefined') {
      setPcSaveNotice('⚠️ Tu navegador no soporta grabación directa de video.');
      return;
    }
    stopSetRecordingInternal(false);

    const outW = 1280;
    const outH = 720;
    const recCanvas = document.createElement('canvas');
    recCanvas.width = outW;
    recCanvas.height = outH;
    const ctx = recCanvas.getContext('2d');
    if (!ctx) return;

    // Prepara fuente de video activa (stream directo de cámara o último frame inalámbrico)
    const activeCamObj = addedCamerasRef.current.find((c) => c.id === selectedCamIdRef.current);
    if (activeCamObj?.stream) {
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.autoplay = true;
      v.srcObject = activeCamObj.stream;
      v.play().catch(() => {});
      setRecordVideoRef.current = v;
    }

    const drawSourceToHorizontal = (src: HTMLVideoElement | HTMLImageElement, sw: number, sh: number) => {
      const rot = videoRotationDegRef.current;
      const swap = rot === 90 || rot === 270;
      const effW = swap ? sh : sw;
      const effH = swap ? sw : sh;
      const fit = Math.min(outW / Math.max(1, effW), outH / Math.max(1, effH));
      const drawW = sw * fit;
      const drawH = sh * fit;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, outW, outH);
      ctx.save();
      ctx.translate(outW / 2, outH / 2);
      if (rot !== 0) ctx.rotate((rot * Math.PI) / 180);
      ctx.drawImage(src, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();
    };

    const drawCurrentTick = () => {
      const liveCam = addedCamerasRef.current.find((c) => c.id === selectedCamIdRef.current);
      if (liveCam?.stream) {
        if (!setRecordVideoRef.current || setRecordVideoRef.current.srcObject !== liveCam.stream) {
          const v = setRecordVideoRef.current || document.createElement('video');
          v.muted = true;
          v.playsInline = true;
          v.autoplay = true;
          v.srcObject = liveCam.stream;
          v.play().catch(() => {});
          setRecordVideoRef.current = v;
        }
        const v = setRecordVideoRef.current;
        if (v && v.readyState >= 2 && v.videoWidth > 0) {
          drawSourceToHorizontal(v, v.videoWidth, v.videoHeight);
          return;
        }
      }
      const list = buffersRef.current[selectedCamIdRef.current] || [];
      const latest = list[list.length - 1];
      if (latest?.dataUrl) {
        if (latest.dataUrl !== setRecordLastImgSrcRef.current) {
          setRecordLastImgSrcRef.current = latest.dataUrl;
          const img = new Image();
          img.onload = () => {
            setRecordImgRef.current = img;
          };
          img.src = latest.dataUrl;
        }
        const img = setRecordImgRef.current;
        if (img && img.complete && img.naturalWidth > 0) {
          drawSourceToHorizontal(img, img.naturalWidth, img.naturalHeight);
        }
      }
    };

    drawCurrentTick();
    setRecordDrawTimerRef.current = setInterval(drawCurrentTick, 67); // ~15 fps horizontal HD

    const stream = recCanvas.captureStream(15);
    setRecordStreamRef.current = stream;
    const mimeType = pickRecorderMimeType();
    setRecordMimeRef.current = mimeType || 'video/webm';

    setRecordActiveRef.current = true;
    setRecordSegmentRef.current = 1;
    setRecordSegmentNum(1);
    setRecordElapsedSec(0);
    setIsRecordingSet(true);
    setPcSaveNotice(`⏺️ Grabando Set ${match.currentSet} en tu PC (se guarda automáticamente cada 5 min).`);

    const launchSegmentRecorder = (segNum: number) => {
      if (!setRecordActiveRef.current || !setRecordStreamRef.current) return;
      setRecordChunksRef.current = [];
      const rec = mimeType
        ? new MediaRecorder(setRecordStreamRef.current, { mimeType, videoBitsPerSecond: 1_800_000 })
        : new MediaRecorder(setRecordStreamRef.current);
      setRecorderRef.current = rec;
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          setRecordChunksRef.current.push(ev.data);
        }
      };
      rec.onstop = () => {
        const finishedChunks = setRecordChunksRef.current;
        setRecordChunksRef.current = [];
        flushSetSegmentToPC(finishedChunks, segNum, setRecordMimeRef.current).catch(() => {});
      };
      rec.start(1000);
    };

    launchSegmentRecorder(1);

    const SEGMENT_SECONDS = 300; // 5 minutos por archivo
    let elapsed = 0;
    setRecordTimerRef.current = setInterval(() => {
      if (!setRecordActiveRef.current) return;
      elapsed += 1;
      setRecordElapsedSec(elapsed);
      if (elapsed >= SEGMENT_SECONDS) {
        const oldRec = setRecorderRef.current;
        if (oldRec && oldRec.state !== 'inactive') {
          try { oldRec.stop(); } catch {}
        }
        elapsed = 0;
        setRecordElapsedSec(0);
        const nextSeg = setRecordSegmentRef.current + 1;
        setRecordSegmentRef.current = nextSeg;
        setRecordSegmentNum(nextSeg);
        launchSegmentRecorder(nextSeg);
      }
    }, 1000);
  }, [flushSetSegmentToPC, match.currentSet, stopSetRecordingInternal]);

  useEffect(() => {
    return () => {
      stopSetRecordingInternal(true);
    };
  }, [stopSetRecordingInternal]);

  const handleSaveCutClipToPC = async () => {
    if (isExportingClip) return;
    if (typeof MediaRecorder === 'undefined') {
      setPcSaveNotice('⚠️ Tu navegador no soporta exportar video .webm.');
      return;
    }
    setIsExportingClip(true);
    setPcSaveNotice('⏳ Exportando clip horizontal 16:9 a tu PC...');
    try {
      const clipData = await buildChallengeClipData();
      const frames = clipData.frames;
      if (!frames || frames.length === 0) {
        throw new Error('No hay frames disponibles para guardar.');
      }

      const imgs = await Promise.all(
        frames.map(
          (src) =>
            new Promise<HTMLImageElement | null>((resolve) => {
              const im = new Image();
              im.onload = () => resolve(im);
              im.onerror = () => resolve(null);
              im.src = src;
            })
        )
      );
      const validPairs = imgs
        .map((im, idx) => (im ? { im, ts: clipData.timestamps[idx] || 0 } : null))
        .filter(Boolean) as Array<{ im: HTMLImageElement; ts: number }>;
      if (validPairs.length === 0) throw new Error('No se pudieron procesar las imágenes del corte.');

      const outW = 1280;
      const outH = 720;
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Error al crear el lienzo de exportación.');

      const drawFrame = (im: HTMLImageElement) => {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, outW, outH);
        const scale = Math.min(outW / im.naturalWidth, outH / im.naturalHeight);
        const dw = im.naturalWidth * scale;
        const dh = im.naturalHeight * scale;
        ctx.drawImage(im, (outW - dw) / 2, (outH - dh) / 2, dw, dh);
      };

      const hasCut = clipStartIndex !== null || clipEndIndex !== null;
      const speed = hasCut ? Math.max(0.1, playbackSpeed) : 1;
      const fallbackFrameMs = Math.max(33, Math.round(1000 / Math.max(2, clipData.replayFps || 10)));

      drawFrame(validPairs[0].im);
      const stream = canvas.captureStream(30);
      const mimeType = pickRecorderMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_500_000 })
        : new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      const donePromise = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
      });

      recorder.start(100);
      for (let i = 0; i < validPairs.length; i++) {
        drawFrame(validPairs[i].im);
        const nextTs = validPairs[i + 1]?.ts || 0;
        const curTs = validPairs[i].ts || 0;
        const rawDelta = nextTs > curTs ? nextTs - curTs : fallbackFrameMs;
        const waitMs = Math.max(25, Math.min(1000, Math.round(rawDelta / speed)));
        await new Promise((r) => setTimeout(r, waitMs));
      }
      await new Promise((r) => setTimeout(r, 120));
      recorder.stop();
      stream.getTracks().forEach((t) => t.stop());

      const blob = await donePromise;
      const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
      const nameA = sanitizeFilenamePart(teamA.name);
      const nameB = sanitizeFilenamePart(teamB.name);
      const filename = `VAR_Corte_Set${match.currentSet}_${nameA}_vs_${nameB}_${stamp}.webm`;
      await saveBlobToPC(blob, filename);
    } catch (err: any) {
      setPcSaveNotice(`⚠️ ${err?.message || 'Error al guardar el corte en PC.'}`);
    } finally {
      setIsExportingClip(false);
    }
  };

  // Enviar VIDEO o señal EN VIVO directa del desafío a TV Overlay y Cloud
  const handleBroadcastChallenge = async (
    activate: boolean,
    modeOverride?: 'replay' | 'live',
    camOverride?: { id: string; sectionId: ChallengeSectionId; label?: string; peerId?: string }
  ) => {
    setChallengeErrorMsg(null);
    try {
      const effectiveMode = modeOverride || liveStreamMode;
      const targetSectionId = camOverride?.sectionId || activeSectionId;
      const targetCamId = camOverride?.id || selectedCamId;

      let effectiveChallengeType = challengeType;
      let effectiveChallengeLabel = challengeLabel;

      if (camOverride) {
        const secDef = CHALLENGE_SECTIONS.find((s) => s.id === camOverride.sectionId);
        setActiveSectionId(camOverride.sectionId);
        setSelectedCamId(camOverride.id);
        if (secDef) {
          effectiveChallengeType = secDef.challengeType;
          effectiveChallengeLabel = secDef.challengeLabel;
          setChallengeType(secDef.challengeType);
          setChallengeLabel(secDef.challengeLabel);
        }
      }

      if (activate && !hasSelectedErrorPart) {
        setSelectionConfirmed(true);
      }
      if (modeOverride) setLiveStreamMode(modeOverride);
      setIsLiveBroadcast(activate);

      const reqTeam = requestingTeamId === teamA.id ? teamA : teamB;
      const fallbackCamInfo = getSelectedCameraInfo();
      const targetCamLabel = camOverride?.label || fallbackCamInfo.label;
      const targetPeerId = camOverride?.peerId ?? fallbackCamInfo.peerId;
      const matchKey = normalizeVarMatchKey(match.matchId);
      const nowTs = Date.now();

      // En modo EN VIVO directo: enviar frame actual al instante SIN bloquear con re-codificación de 32 frames
      const currentFrame = activate ? buildSelectedPartDataUrl(targetCamId, effectiveMode === 'live') : undefined;
      const clipData =
        activate && effectiveMode !== 'live' ? await buildChallengeClipData(targetCamId) : undefined;
      const clipFrames = clipData?.frames || (currentFrame ? [currentFrame] : undefined);

      const hasCut = clipStartIndex !== null || clipEndIndex !== null;
      const effectiveSpeed = effectiveMode === 'live' ? 1 : hasCut ? playbackSpeed : 1;

      const challengePayload: VarChallengeState = {
        isActive: activate,
        requestingTeamId: reqTeam.id,
        requestingTeamName: reqTeam.name,
        challengeType: effectiveChallengeType,
        challengeLabel: effectiveChallengeLabel,
        sectionId: targetSectionId,
        cameraAngle: targetCamId,
        cameraLabel: targetCamLabel,
        assignedWirelessPeerId: targetPeerId,
        replayDataUrl: currentFrame || clipFrames?.[clipFrames.length - 1],
        replayFrames: clipFrames,
        replayFps: clipData?.replayFps || 15,
        liveStreamMode: effectiveMode,
        selectedRegion: camOverride ? null : selectedRegion || null,
        verdict: activate ? verdict : null,
        slowMoSpeed: effectiveSpeed,
        replayFrameIndex: playheadIndex,
        simulatedIn: hawkEyeIn,
        updatedAt: nowTs,
      };

      try {
        if (typeof BroadcastChannel !== 'undefined') {
          const bc = new BroadcastChannel(`jsport_var_live_${matchKey}`);
          if (activate && currentFrame) {
            bc.postMessage({
              type: 'VAR_CHALLENGE_LIVE_FRAME',
              matchId: matchKey,
              frameDataUrl: currentFrame,
              updatedAt: nowTs,
            });
          }
          bc.postMessage({
            type: 'VAR_CHALLENGE_CLIP',
            matchId: matchKey,
            challenge: activate ? challengePayload : { ...challengePayload, isActive: false, replayFrames: [] },
            updatedAt: nowTs,
          });
          bc.close();
        }
      } catch {}

      if (activate && currentFrame) {
        publishVarChallengeLiveFrame(match.matchId, currentFrame);
        wsSendRef.current?.({
          type: 'VAR_CHALLENGE_LIVE_FRAME',
          matchId: matchKey,
          frameDataUrl: currentFrame,
          updatedAt: nowTs,
        });
      }

      publishVarChallengeClip(
        match.matchId,
        activate ? challengePayload : { ...challengePayload, isActive: false, replayFrames: [] }
      );
      wsSendRef.current?.({
        type: 'VAR_CHALLENGE_CLIP',
        matchId: matchKey,
        challenge: activate ? challengePayload : { ...challengePayload, isActive: false, replayFrames: [] },
        updatedAt: nowTs,
      });

      if (onUpdateMatch) {
        onUpdateMatch({
          varChallenge: challengePayload,
        });
      }

      if (activate) {
        setChallengeStatusMsg(
          effectiveMode === 'live'
            ? `🔴 Enviado DIRECTO AL EN VIVO (${targetCamLabel})`
            : `🎬 Repetición enviada al En Vivo (${targetCamLabel})`
        );
      } else {
        setChallengeStatusMsg('⏹️ Desafío finalizado en TV.');
      }
    } catch (err: any) {
      setChallengeErrorMsg(err?.message || 'No se pudo enviar el desafío al en vivo.');
    }
  };

  const handleSetVerdict = async (newVerdict: VarChallengeState['verdict']) => {
    setVerdict(newVerdict);
    if (!isLiveBroadcast || !onUpdateMatch) return;
    const existingCh = match.varChallenge;
    const currentFrame = buildSelectedPartDataUrl() || existingCh?.replayDataUrl;
    const generatedClip =
      existingCh?.replayFrames && existingCh.replayFrames.length > 1
        ? null
        : await buildChallengeClipData();
    const clipFrames = generatedClip ? generatedClip.frames : existingCh?.replayFrames;
    const camInfo = getSelectedCameraInfo();
    const hasCut = clipStartIndex !== null || clipEndIndex !== null;
    const effectiveSpeed = hasCut ? playbackSpeed : (existingCh?.slowMoSpeed || 1);
    const nowTs = Date.now();

    const updatedChallenge: VarChallengeState = {
      isActive: true,
      requestingTeamId,
      requestingTeamName: requestingTeamId === teamA.id ? teamA.name : teamB.name,
      challengeType,
      challengeLabel,
      sectionId: activeSectionId,
      cameraAngle: selectedCamId,
      cameraLabel: camInfo.label,
      assignedWirelessPeerId: camInfo.peerId,
      replayDataUrl: currentFrame,
      replayFrames: clipFrames,
      replayFps: generatedClip?.replayFps || existingCh?.replayFps || 10,
      liveStreamMode,
      selectedRegion: selectedRegion || null,
      verdict: newVerdict,
      slowMoSpeed: effectiveSpeed,
      replayFrameIndex: playheadIndex,
      simulatedIn: hawkEyeIn,
      updatedAt: nowTs,
    };

    publishVarChallengeClip(match.matchId, updatedChallenge);
    wsSendRef.current?.({
      type: 'VAR_CHALLENGE_CLIP',
      matchId: normalizeVarMatchKey(match.matchId),
      challenge: updatedChallenge,
      updatedAt: nowTs,
    });

    onUpdateMatch({
      varChallenge: updatedChallenge,
    });
  };

  const getCanvasPoint = (clientX: number, clientY: number) => {
    const canvasEl = previewCanvasRef.current;
    const rect = canvasEl?.getBoundingClientRect();
    if (!canvasEl || !rect || !rect.width || !rect.height) return null;
    const cw = canvasEl.width || 960;
    const ch = canvasEl.height || 540;
    const canvasRatio = cw / ch;
    const rectRatio = rect.width / rect.height;
    let drawW = rect.width;
    let drawH = rect.height;
    let offsetX = 0;
    let offsetY = 0;
    if (rectRatio > canvasRatio) {
      drawW = rect.height * canvasRatio;
      offsetX = (rect.width - drawW) / 2;
    } else {
      drawH = rect.width / canvasRatio;
      offsetY = (rect.height - drawH) / 2;
    }
    const x = Math.max(0, Math.min(cw, Math.round(((clientX - rect.left - offsetX) * cw) / drawW)));
    const y = Math.max(0, Math.min(ch, Math.round(((clientY - rect.top - offsetY) * ch) / drawH)));
    return { x, y, rect };
  };

  const handleCanvasPointerDown = (clientX: number, clientY: number) => {
    const pt = getCanvasPoint(clientX, clientY);
    if (!pt) return;
    if (interactionMode === 'circle') {
      setCirclePos({ x: pt.x, y: pt.y });
      setShowInspectionCircle(true);
      setIsPlaying(false);
    } else if (interactionMode === 'select') {
      selectionStartRef.current = { x: pt.x, y: pt.y };
      setSelectedRegion({ x: pt.x, y: pt.y, w: 1, h: 1 });
      setIsDragging(true);
      setIsPlaying(false);
    } else {
      setIsDragging(true);
      setDragStart({ x: clientX, y: clientY });
    }
  };

  const clampCanvasPan = (nx: number, ny: number, z: number) => {
    if (z <= 1) return { x: 0, y: 0 };
    const canvasEl = previewCanvasRef.current;
    const cw = canvasEl?.width || 960;
    const ch = canvasEl?.height || 540;
    const maxX = (cw * (z - 1)) / 2;
    const maxY = (ch * (z - 1)) / 2;
    return {
      x: Math.max(-maxX, Math.min(maxX, nx)),
      y: Math.max(-maxY, Math.min(maxY, ny)),
    };
  };

  const applyConsoleZoom = (nextRaw: number) => {
    const nextZoom = Math.max(1, Math.min(6, Math.round(nextRaw * 100) / 100));
    setZoomLevel(nextZoom);
    setPanOffset((prev) => clampCanvasPan(prev.x, prev.y, nextZoom));
  };

  const handleCanvasPointerMove = (clientX: number, clientY: number) => {
    if (!isDragging) return;
    if (interactionMode === 'select' && selectionStartRef.current) {
      const pt = getCanvasPoint(clientX, clientY);
      if (!pt) return;
      const sx = selectionStartRef.current.x;
      const sy = selectionStartRef.current.y;
      setSelectedRegion({
        x: Math.min(sx, pt.x),
        y: Math.min(sy, pt.y),
        w: Math.abs(pt.x - sx),
        h: Math.abs(pt.y - sy),
      });
    } else if (interactionMode === 'pan' && zoomLevel > 1) {
      const canvasEl = previewCanvasRef.current;
      const rect = canvasEl?.getBoundingClientRect();
      const cw = canvasEl?.width || 960;
      const ch = canvasEl?.height || 540;
      let scale = 1;
      if (rect && rect.width > 0 && rect.height > 0) {
        const drawW = rect.width / rect.height > cw / ch ? rect.height * (cw / ch) : rect.width;
        scale = cw / Math.max(1, drawW);
      }
      const dx = (clientX - dragStart.x) * scale;
      const dy = (clientY - dragStart.y) * scale;
      setPanOffset((prev) => clampCanvasPan(prev.x + dx, prev.y + dy, zoomLevel));
      setDragStart({ x: clientX, y: clientY });
    }
  };

  const handleCanvasPointerUp = () => {
    setIsDragging(false);
    pinchRef.current.active = false;
    if (interactionMode === 'select') {
      selectionStartRef.current = null;
      setSelectedRegion((prev) => {
        if (!prev || prev.w < 24 || prev.h < 16) return null;
        return prev;
      });
    }
  };

  const activeBufferList = buffersRef.current[selectedCamId] || [];
  const totalFrames = activeBufferList.length;
  const clampedPlayheadIdx = Math.min(Math.max(0, playheadIndex), Math.max(0, totalFrames - 1));
  const bufferDurationSec =
    totalFrames > 1
      ? Math.max(0, Math.round((activeBufferList[totalFrames - 1].timestamp - activeBufferList[0].timestamp) / 1000))
      : 0;
  const currentSecondsFromLive =
    totalFrames > 0 && !isFollowingLive
      ? Math.max(
          0,
          Math.round((activeBufferList[totalFrames - 1].timestamp - activeBufferList[clampedPlayheadIdx].timestamp) / 1000)
        )
      : 0;
  const hasClipTrim = (clipStartIndex !== null || clipEndIndex !== null) && totalFrames > 0;
  const trimRange = (() => {
    if (!hasClipTrim) return null;
    const rawA = clipStartIndex !== null ? clipStartIndex : Math.max(0, (clipEndIndex ?? playheadIndex) - 24);
    const rawB = clipEndIndex !== null ? clipEndIndex : Math.min(totalFrames - 1, rawA + 24);
    const start = Math.max(0, Math.min(rawA, rawB, totalFrames - 1));
    const end = Math.max(start, Math.min(Math.max(rawA, rawB), totalFrames - 1));
    const frameCount = end - start + 1;
    const spanMs =
      end > start && activeBufferList[end]?.timestamp && activeBufferList[start]?.timestamp
        ? Math.max(0, activeBufferList[end].timestamp - activeBufferList[start].timestamp)
        : frameCount * 100;
    const durationSec = (spanMs / 1000).toFixed(1);
    return { start, end, frameCount, durationSec };
  })();
  const activeSectionDef = CHALLENGE_SECTIONS.find((s) => s.id === activeSectionId) || CHALLENGE_SECTIONS[0];
  const activeSectionCameras = getCamerasForSection(activeSectionId);

  const horizontalWrapperStyle =
    isVarHorizontal && isViewportPortrait
      ? {
          width: '100dvh',
          height: '100dvw',
          transform: 'translate(-50%, -50%) rotate(90deg)',
          transformOrigin: 'center center',
        }
      : undefined;

  return (
    <div
      style={horizontalWrapperStyle}
      className={
        isVarHorizontal
          ? isViewportPortrait
            ? 'fixed top-1/2 left-1/2 z-[150] bg-[#060912] border border-cyan-500/40 p-2.5 text-white shadow-2xl flex flex-col gap-3 overflow-y-auto overflow-x-hidden'
            : 'fixed inset-0 z-[150] bg-[#060912] p-2.5 sm:p-4 text-white shadow-2xl flex flex-col gap-3 overflow-y-auto'
          : 'bg-[#0b101d] border border-cyan-500/35 rounded-2xl p-4 md:p-6 text-white shadow-2xl flex flex-col gap-4'
      }
    >
      {/* Videos activos discretos dentro del viewport para que navegadores móviles nunca pausen la decodificación WebRTC */}
      {addedCameras.map((cam) =>
        cam.stream ? (
          <video
            key={cam.id}
            id={`var-cam-stream-${cam.id}`}
            ref={(el) => {
              if (el && cam.stream && el.srcObject !== cam.stream) {
                el.srcObject = cam.stream;
                el.play().catch(() => {});
              }
            }}
            onLoadedData={(e) => {
              const v = e.currentTarget;
              if (v.readyState >= 2 && v.videoWidth > 0) {
                markCameraStreamDecoded(cam.id, true);
              }
            }}
            onPlaying={(e) => {
              const v = e.currentTarget;
              if (v.readyState >= 2 && v.videoWidth > 0) {
                markCameraStreamDecoded(cam.id, true);
              }
            }}
            onResize={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth > 0 && v.videoHeight > 0) {
                markCameraStreamDecoded(cam.id, true);
              }
            }}
            muted
            playsInline
            autoPlay
            className="fixed left-0 top-0 w-2 h-2 opacity-[0.01] pointer-events-none"
          />
        ) : null
      )}

      {/* Encabezado limpio (SIN botón global de Agregar Cámara) */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-white/10">
        <div className="flex items-center gap-3">
          <div className="bg-red-600/20 border border-red-500/40 p-2.5 rounded-xl text-red-400 flex items-center justify-center shrink-0">
            <span className="text-xl">📹</span>
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span className="text-red-400 font-bold uppercase tracking-wider">Sistema VAR Challenge</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-emerald-400">
                Búfer 5 min ({bufferDurationSec}s)
              </span>
              {isLiveBroadcast && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-red-400 font-bold">En Vivo en TV</span>
                </>
              )}
            </div>
            <h2 className="text-lg md:text-xl font-black uppercase tracking-tight text-white mt-0.5">
              {viewStage === 'sections'
                ? 'Secciones de Desafío y Cámaras'
                : `Pantalla General · ${getSelectedCameraInfo().label}`}
            </h2>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto justify-end flex-wrap">
          <button
            type="button"
            onClick={toggleVarHorizontal}
            className={`px-3.5 py-2 rounded-xl font-black text-xs border transition min-h-[42px] whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
              isVarHorizontal
                ? 'bg-cyan-500 text-slate-950 border-cyan-300 shadow-lg shadow-cyan-500/30'
                : 'bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border-cyan-400/40'
            }`}
            title="Cambiar la pantalla del VAR a modo horizontal completo"
          >
            <span>{isVarHorizontal ? '↩️' : '↔️'}</span>
            <span>{isVarHorizontal ? 'Salir Horizontal' : 'Pantalla Horizontal'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowHighlightModal(true)}
            className={`px-3.5 py-2 rounded-xl font-black text-xs border transition min-h-[42px] whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
              match.highlightBroadcast?.isActive
                ? 'bg-gradient-to-r from-orange-500 to-red-600 text-white border-amber-300 shadow-lg shadow-orange-500/30 animate-pulse'
                : 'bg-gradient-to-r from-orange-600/30 to-red-600/30 hover:from-orange-500 hover:to-red-600 text-amber-200 hover:text-white border-orange-400/50'
            }`}
            title="Buscar video guardado en PC y enviar jugada buena o Monster Block en vivo a TV"
          >
            <span>🔥</span>
            <span>
              {match.highlightBroadcast?.isActive
                ? `${match.highlightBroadcast.categoryLabel} EN VIVO`
                : 'Jugadas Buenas / Monster Block'}
            </span>
          </button>
          {onUpdateMatch && (
            <>
              <button
                type="button"
                onClick={() =>
                  onUpdateMatch({
                    tvSettings: {
                      ...(match.tvSettings || { style: 'horizontal' }),
                      showDigitalScoreboard: !match.tvSettings?.showDigitalScoreboard,
                      halftimeActive: false,
                    },
                  })
                }
                className={`px-3.5 py-2 rounded-xl font-bold text-xs border transition min-h-[42px] whitespace-nowrap shrink-0 ${
                  match.tvSettings?.showDigitalScoreboard
                    ? 'bg-amber-400 hover:bg-amber-300 text-slate-950 border-amber-300'
                    : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/35'
                }`}
                title="Mostrar u ocultar el Stat Set como Marcador Digital en pantalla pública"
              >
                {match.tvSettings?.showDigitalScoreboard
                  ? '📊 Ocultar Stat Set'
                  : '📊 Marcador Stat Set'}
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateMatch({
                    tvSettings: {
                      ...(match.tvSettings || { style: 'horizontal' }),
                      halftimeActive: !match.tvSettings?.halftimeActive,
                      showDigitalScoreboard: false,
                    },
                  })
                }
                className={`px-3.5 py-2 rounded-xl font-bold text-xs border transition min-h-[42px] whitespace-nowrap shrink-0 ${
                  match.tvSettings?.halftimeActive
                    ? 'bg-[#1543d1] hover:bg-blue-600 text-white border-cyan-300'
                    : 'bg-blue-500/15 hover:bg-blue-500/25 text-blue-200 border-blue-400/35'
                }`}
                title="Activar o desactivar pantalla dividida de Medio Tiempo"
              >
                {match.tvSettings?.halftimeActive ? '⏱️ Quitar Medio Tiempo' : '⏱️ Medio Tiempo'}
              </button>
            </>
          )}
          {viewStage === 'general' && (
            <button
              type="button"
              onClick={() => setViewStage('sections')}
              className="bg-slate-800 hover:bg-slate-700 text-cyan-300 px-3.5 py-2 rounded-xl font-bold text-xs border border-white/10 transition min-h-[42px] whitespace-nowrap shrink-0"
            >
              ← Volver a Secciones
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="bg-red-500/20 hover:bg-red-500 text-red-300 hover:text-white px-3.5 py-2 rounded-xl font-bold text-xs border border-red-500/30 transition min-h-[42px] whitespace-nowrap shrink-0"
            >
              ✕ Cerrar
            </button>
          )}
        </div>
      </div>

      {/* Barra de Grabación de Set (~5 min) directo a la PC (sin ocupar espacio en el sistema) */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/75 border border-indigo-500/30 rounded-2xl px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${isRecordingSet ? 'bg-red-500 animate-ping' : 'bg-indigo-400'}`} />
          <span className="text-xs font-black uppercase tracking-wide text-white">
            {isRecordingSet
              ? `Grabando Set ${match.currentSet} · Parte ${recordSegmentNum} · ${String(Math.floor(recordElapsedSec / 60)).padStart(2, '0')}:${String(recordElapsedSec % 60).padStart(2, '0')} / 05:00`
              : `Grabación de Set ${match.currentSet} en tu PC (~5 min por archivo)`}
          </span>
          {pcFolderName && (
            <span className="text-[10px] font-mono bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 px-2 py-0.5 rounded-lg">
              📁 {pcFolderName}
            </span>
          )}
          {!isRecordingSet && pcSaveNotice && (
            <span className="text-[10px] font-bold text-cyan-200 truncate max-w-[340px]">
              {pcSaveNotice}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleChoosePCFolder}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-white/10 text-[11px] font-bold transition whitespace-nowrap"
            title="Elegir una carpeta de tu PC para guardar los videos de 5 min y cortes (opcional)"
          >
            📁 {pcFolderName ? 'Cambiar Carpeta' : 'Carpeta PC'}
          </button>
          {!isRecordingSet ? (
            <button
              type="button"
              onClick={startSetRecording}
              className="px-3.5 py-1.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-[11px] font-black uppercase tracking-wider transition whitespace-nowrap"
              title="Graba la cámara activa en bloques de 5 minutos directo a tu PC sin ocupar espacio en la nube"
            >
              ⏺️ Grabar Set (5 min) en PC
            </button>
          ) : (
            <button
              type="button"
              onClick={() => stopSetRecordingInternal(true)}
              className="px-3.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-[11px] font-black uppercase tracking-wider transition whitespace-nowrap"
            >
              ⏹️ Detener y Guardar en PC
            </button>
          )}
        </div>
      </div>

      {/* ETAPA 1: SECCIONES DEL DESAFÍO (Cada sección administra y agrega sus propias cámaras) */}
      {viewStage === 'sections' && (
        <div className="space-y-4">
          <div className="text-xs text-slate-300 bg-slate-900/60 border border-white/10 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span>
              {hasConnectedCameras
                ? `${addedCameras.length} cámara(s) conectada(s) en vivo. Toca una cámara para abrirla o presiona "Enviar En Vivo" directo.`
                : 'Agrega cámaras dentro de cada sección del desafío o envía directo al en vivo usando la cámara/simulación activa.'}
            </span>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!isLiveBroadcast ? (
                <button
                  type="button"
                  onClick={() => {
                    const firstCam = addedCameras[0];
                    if (firstCam) {
                      handleBroadcastChallenge(true, 'live', {
                        id: firstCam.id,
                        sectionId: firstCam.sectionId,
                        label: firstCam.label,
                        peerId: firstCam.peerId,
                      });
                    } else {
                      handleBroadcastChallenge(true, 'live');
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white text-xs font-black uppercase tracking-wider shadow-lg shadow-red-600/30 whitespace-nowrap"
                >
                  🔴 Enviar Directo al En Vivo
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleBroadcastChallenge(false)}
                  className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-bold whitespace-nowrap"
                >
                  ⏹️ Detener Desafío en Vivo
                </button>
              )}
            </div>
          </div>

          {challengeErrorMsg && (
            <div className="rounded-xl bg-red-500/15 border border-red-500/40 px-3.5 py-2 text-xs text-red-200 font-bold">
              ⚠️ {challengeErrorMsg}
            </div>
          )}
          {challengeStatusMsg && (
            <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/40 px-3.5 py-2 text-xs text-emerald-200 font-bold">
              {challengeStatusMsg}
            </div>
          )}

          {hasConnectedCameras && (
            <div className="bg-emerald-950/35 border border-emerald-500/40 rounded-2xl p-3 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                  <h3 className="text-xs font-black uppercase tracking-wider text-emerald-300">
                    Cámaras Conectadas en el Sistema ({addedCameras.length})
                  </h3>
                </div>
                <span className="text-[11px] text-emerald-200/80">
                  Toca "Enviar En Vivo" o abre la cámara en grande
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5">
                {addedCameras.map((cam) => {
                  const secDef = CHALLENGE_SECTIONS.find((s) => s.id === cam.sectionId);
                  const frames = buffersRef.current[cam.id] || [];
                  const latestUrl =
                    latestFrameByCamRef.current[cam.id] ||
                    (frames.length > 0 ? frames[frames.length - 1]?.dataUrl : undefined);
                  const hiddenVideo =
                    typeof document !== 'undefined'
                      ? (document.getElementById(`var-cam-stream-${cam.id}`) as HTMLVideoElement | null)
                      : null;
                  const hasDecodedStream = Boolean(
                    cam.stream &&
                      (decodedStreamMap[cam.id] ||
                        (hiddenVideo && hiddenVideo.readyState >= 2 && hiddenVideo.videoWidth > 0))
                  );
                  return (
                    <div
                      key={`live-strip-${cam.id}`}
                      onClick={() => handleSelectCameraToGeneral(cam.id, cam.sectionId, cam.label)}
                      className="rounded-xl border border-emerald-400/50 bg-black overflow-hidden cursor-pointer hover:border-cyan-400 transition group flex flex-col"
                    >
                      <div className="aspect-video w-full bg-slate-950 relative overflow-hidden flex items-center justify-center">
                        {latestUrl && (
                          <img
                            ref={(el) => bindLiveImgEl(cam.id, el)}
                            src={latestUrl}
                            alt={cam.label}
                            className="absolute inset-0 w-full h-full object-contain bg-black"
                          />
                        )}
                        {cam.stream && (
                          <video
                            ref={(el) => {
                              if (el && cam.stream && el.srcObject !== cam.stream) {
                                el.srcObject = cam.stream;
                                el.play().catch(() => {});
                              }
                            }}
                            onLoadedData={(e) => {
                              const v = e.currentTarget;
                              if (v.readyState >= 2 && v.videoWidth > 0) {
                                markCameraStreamDecoded(cam.id, true);
                              }
                            }}
                            onPlaying={(e) => {
                              const v = e.currentTarget;
                              if (v.readyState >= 2 && v.videoWidth > 0) {
                                markCameraStreamDecoded(cam.id, true);
                              }
                            }}
                            onResize={(e) => {
                              const v = e.currentTarget;
                              if (v.videoWidth > 0 && v.videoHeight > 0) {
                                markCameraStreamDecoded(cam.id, true);
                              }
                            }}
                            muted
                            playsInline
                            autoPlay
                            className={`absolute inset-0 w-full h-full object-contain bg-black transition-opacity ${
                              hasDecodedStream ? 'opacity-100' : 'opacity-0'
                            }`}
                          />
                        )}
                        {!latestUrl && !hasDecodedStream && (
                          <span className="text-[11px] text-emerald-300 font-mono animate-pulse">
                            Recibiendo video...
                          </span>
                        )}
                        <div className="absolute top-1.5 left-1.5 bg-red-600/90 text-white text-[9px] font-black px-1.5 py-0.5 rounded uppercase tracking-wider flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                          EN VIVO
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleBroadcastChallenge(true, 'live', {
                              id: cam.id,
                              sectionId: cam.sectionId,
                              label: cam.label,
                              peerId: cam.peerId,
                            });
                          }}
                          className="absolute top-1.5 right-1.5 px-2 py-0.5 rounded bg-red-600 hover:bg-red-500 text-white text-[9px] font-black uppercase shadow border border-white/25 z-10"
                          title="Enviar esta cámara directo al en vivo en TV"
                        >
                          📡 En Vivo TV
                        </button>
                        <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/90 to-transparent px-2 py-1.5 flex items-center justify-between gap-1">
                          <div className="min-w-0">
                            <div className="text-[10px] font-black text-white truncate">{cam.label}</div>
                            <div className="text-[9px] text-emerald-300 truncate">{secDef?.label || 'VAR'}</div>
                          </div>
                          <span className="text-[10px] font-black text-cyan-300 shrink-0">Ver →</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {CHALLENGE_SECTIONS.map((sec) => {
              const secCameras = getCamerasForSection(sec.id);
              const realSecCount = addedCameras.filter((c) => c.sectionId === sec.id).length;
              const isActiveSec = activeSectionId === sec.id;
              const missingRecommended = Math.max(0, sec.recommendedCount - secCameras.length);
              return (
                <section
                  key={sec.id}
                  className={`rounded-2xl border p-4 flex flex-col gap-3 transition-colors ${
                    isActiveSec
                      ? 'bg-[#0E1629] border-cyan-500/45'
                      : 'bg-slate-900/55 border-white/10'
                  }`}
                >
                  {/* Encabezado de Sección con botón propio para agregar múltiples cámaras */}
                  <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-white/10">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-lg">{sec.icon}</span>
                        <h3 className="text-sm font-black uppercase tracking-wide text-white truncate">
                          {sec.label}
                        </h3>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
                        <span>{sec.shortDesc}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-cyan-300 font-semibold font-mono">
                          {realSecCount}/{sec.recommendedCount} cámaras conectadas
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => openAddCameraForSection(sec.id)}
                      className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-black whitespace-nowrap shrink-0 transition"
                    >
                      ➕ Agregar Cámara ({realSecCount + 1})
                    </button>
                  </div>

                  {/* Cuadrícula multi-cámara dentro de ESTA sección */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {secCameras.map((cam, idx) => {
                      const frames = buffersRef.current[cam.id] || [];
                      const latestUrl =
                        latestFrameByCamRef.current[cam.id] ||
                        (frames.length > 0 ? frames[frames.length - 1]?.dataUrl : undefined);
                      const isCurrentSelected = selectedCamId === cam.id;
                      const isRealStream = 'stream' in cam && Boolean(cam.stream);
                      const hiddenVideoEl =
                        isRealStream && typeof document !== 'undefined'
                          ? (document.getElementById(`var-cam-stream-${cam.id}`) as HTMLVideoElement | null)
                          : null;
                      const isStreamDecoded = Boolean(
                        isRealStream &&
                          (decodedStreamMap[cam.id] ||
                            (hiddenVideoEl && hiddenVideoEl.readyState >= 2 && hiddenVideoEl.videoWidth > 0))
                      );

                      return (
                        <div
                          key={cam.id}
                          onClick={() => handleSelectCameraToGeneral(cam.id, sec.id, cam.label)}
                          className={`group relative rounded-xl border overflow-hidden cursor-pointer transition bg-black flex flex-col ${
                            isCurrentSelected
                              ? 'border-cyan-400 ring-1 ring-cyan-400/50'
                              : 'border-white/15 hover:border-cyan-400/70'
                          }`}
                        >
                          <div className="aspect-video w-full bg-slate-950 relative overflow-hidden flex items-center justify-center">
                            {latestUrl && (
                              <img
                                ref={(el) => bindLiveImgEl(cam.id, el)}
                                src={latestUrl}
                                alt={cam.label}
                                className="absolute inset-0 w-full h-full object-contain bg-black"
                              />
                            )}
                            {isRealStream && 'stream' in cam && cam.stream && (
                              <video
                                ref={(el) => {
                                  if (el && el.srcObject !== cam.stream) {
                                    el.srcObject = cam.stream!;
                                    el.play().catch(() => {});
                                  }
                                }}
                                onLoadedData={(e) => {
                                  const v = e.currentTarget;
                                  if (v.readyState >= 2 && v.videoWidth > 0) {
                                    markCameraStreamDecoded(cam.id, true);
                                  }
                                }}
                                onPlaying={(e) => {
                                  const v = e.currentTarget;
                                  if (v.readyState >= 2 && v.videoWidth > 0) {
                                    markCameraStreamDecoded(cam.id, true);
                                  }
                                }}
                                onResize={(e) => {
                                  const v = e.currentTarget;
                                  if (v.videoWidth > 0 && v.videoHeight > 0) {
                                    markCameraStreamDecoded(cam.id, true);
                                  }
                                }}
                                muted
                                playsInline
                                autoPlay
                                className={`absolute inset-0 w-full h-full object-contain bg-black transition-opacity ${
                                  isStreamDecoded ? 'opacity-100' : 'opacity-0'
                                }`}
                              />
                            )}
                            {!latestUrl && !isStreamDecoded && (
                              <span className="text-xs text-emerald-400 font-mono animate-pulse">Conectando señal...</span>
                            )}

                            {cam.kind !== 'builtin' && (
                              <div className="absolute top-1.5 left-1.5 bg-red-600/90 text-white text-[9px] font-black px-1.5 py-0.5 rounded uppercase tracking-wider flex items-center gap-1 pointer-events-none">
                                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                                EN VIVO
                              </div>
                            )}

                            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/30 opacity-90 group-hover:opacity-75 transition pointer-events-none" />

                            <div className="absolute bottom-1.5 left-2 right-2 flex items-center justify-between gap-1">
                              <span className="text-[10px] font-bold text-white truncate">
                                {idx + 1}. {cam.label}
                              </span>
                              <span className="text-[9px] font-mono text-cyan-300 shrink-0">
                                Abrir →
                              </span>
                            </div>

                            {cam.kind !== 'builtin' ? (
                              <div className="absolute top-1.5 right-1.5 flex items-center gap-1 z-10">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleBroadcastChallenge(true, 'live', {
                                      id: cam.id,
                                      sectionId: sec.id,
                                      label: cam.label,
                                      peerId: 'peerId' in cam ? cam.peerId : undefined,
                                    });
                                  }}
                                  className="px-1.5 py-0.5 rounded bg-red-600 hover:bg-red-500 text-white text-[9px] font-black uppercase shadow"
                                  title="Enviar directo al en vivo (TV)"
                                >
                                  🔴 En Vivo
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleRemoveCamera(cam.id);
                                  }}
                                  className="w-6 h-6 rounded-md bg-black/75 hover:bg-red-600 text-slate-200 hover:text-white text-[10px] font-bold flex items-center justify-center"
                                  title="Quitar cámara"
                                >
                                  ✕
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleBroadcastChallenge(true, 'live', {
                                    id: cam.id,
                                    sectionId: sec.id,
                                    label: cam.label,
                                  });
                                }}
                                className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-red-600/90 hover:bg-red-500 text-white text-[9px] font-black uppercase shadow z-10"
                                title="Enviar directo al en vivo (TV)"
                              >
                                🔴 En Vivo
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    {/* Ranuras visibles para agregar múltiples cámaras (ej. 4 en Red/Ataque, 2 en Saque) */}
                    {Array.from({ length: missingRecommended }).map((_, slotOffset) => {
                      const slotNum = secCameras.length + slotOffset + 1;
                      return (
                        <button
                          key={`${sec.id}_slot_${slotNum}`}
                          type="button"
                          onClick={() => openAddCameraForSection(sec.id, slotNum)}
                          className="aspect-video rounded-xl border border-dashed border-cyan-500/35 bg-black/35 hover:bg-cyan-500/10 hover:border-cyan-400 transition flex flex-col items-center justify-center gap-1 p-2 text-center"
                        >
                          <span className="text-base">📹</span>
                          <span className="text-[11px] font-bold text-cyan-300">
                            + Cámara {slotNum}
                          </span>
                          <span className="text-[9px] text-slate-400">
                            Clic para conectar
                          </span>
                        </button>
                      );
                    })}

                    {/* Botón extra si ya llenó las recomendadas para permitir seguir agregando más cámaras */}
                    {missingRecommended === 0 && (
                      <button
                        type="button"
                        onClick={() => openAddCameraForSection(sec.id, realSecCount + 1)}
                        className="aspect-video rounded-xl border border-dashed border-white/20 bg-black/25 hover:bg-white/10 hover:border-cyan-400 transition flex flex-col items-center justify-center gap-1 p-2 text-center"
                      >
                        <span className="text-base">➕</span>
                        <span className="text-[11px] font-bold text-slate-200">
                          Otra Cámara ({realSecCount + 1})
                        </span>
                      </button>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}

      {/* ETAPA 2: PANTALLA GENERAL (Ver desafío, detectar error, seleccionar parte y enviar al EN VIVO) */}
      {viewStage === 'general' && (
        <div className="flex flex-col gap-4">
          {/* Selector rápido de cámaras dentro de la sección actual + botón agregar cámara a esta sección */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/70 border border-white/10 rounded-xl p-2.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-bold text-slate-400 mr-1">
                {hasConnectedCameras ? '📹 Cámaras Conectadas:' : `${activeSectionDef.icon} ${activeSectionDef.label}:`}
              </span>
              {(hasConnectedCameras ? addedCameras : activeSectionCameras).map((cam, idx) => (
                <button
                  key={cam.id}
                  type="button"
                  onClick={() => handleSelectCameraToGeneral(cam.id, cam.sectionId, cam.label)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                    selectedCamId === cam.id
                      ? 'bg-cyan-500 text-slate-950'
                      : 'bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700'
                  }`}
                >
                  {hasConnectedCameras && <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />}
                  <span>{idx + 1}. {cam.label}</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => openAddCameraForSection(activeSectionId)}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-cyan-300 text-xs font-bold whitespace-nowrap shrink-0"
            >
              ➕ Agregar en {activeSectionDef.label}
            </button>
          </div>

          {/* Barra de Herramientas: Mover/Zoom, Seleccionar Parte del Error, Marcar Círculo */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#080d19] border border-white/10 rounded-2xl p-2.5">
            <div className="flex flex-wrap items-center gap-1.5 bg-black/60 p-1 rounded-xl border border-white/10">
              <button
                type="button"
                onClick={() => setInteractionMode('pan')}
                className={`px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider flex items-center gap-1.5 transition whitespace-nowrap shrink-0 ${
                  interactionMode === 'pan'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <span>✋</span> Mover / Zoom
              </button>
              <button
                type="button"
                onClick={() => setInteractionMode('select')}
                className={`px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider flex items-center gap-1.5 transition whitespace-nowrap shrink-0 ${
                  interactionMode === 'select'
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <span>✂️</span> Seleccionar Parte del Error
              </button>
              <button
                type="button"
                onClick={() => {
                  setInteractionMode('circle');
                  setShowInspectionCircle(true);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider flex items-center gap-1.5 transition whitespace-nowrap shrink-0 ${
                  interactionMode === 'circle' && showInspectionCircle
                    ? 'bg-red-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <span>🎯</span> Marcar Error
              </button>
            </div>

            {showInspectionCircle && (
              <div className="flex items-center gap-2 bg-red-950/40 border border-red-500/40 px-3 py-1 rounded-xl">
                <span className="text-[10px] font-bold text-red-300 uppercase">Tamaño:</span>
                {[30, 45, 65].map((rad) => (
                  <button
                    key={rad}
                    type="button"
                    onClick={() => setCircleRadius(rad)}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      circleRadius === rad ? 'bg-red-500 text-white font-black' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {rad === 30 ? 'P' : rad === 45 ? 'M' : 'G'}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setShowInspectionCircle(false)}
                  className="text-slate-400 hover:text-red-400 text-xs ml-1 font-bold"
                  title="Quitar círculo"
                >
                  ✕
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 bg-black/60 p-1 rounded-xl border border-white/10">
                <button
                  type="button"
                  onClick={() => applyConsoleZoom(zoomLevel - 0.5)}
                  disabled={zoomLevel <= 1}
                  className="px-2 py-1 rounded text-xs font-black text-slate-200 hover:bg-white/10 disabled:opacity-40 transition"
                  title="Alejar"
                >
                  −
                </button>
                {[1, 2, 3, 4, 6].map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => applyConsoleZoom(z)}
                    className={`px-2 py-1 rounded text-[10px] font-black transition ${
                      Math.abs(zoomLevel - z) < 0.05 ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {z}x
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => applyConsoleZoom(zoomLevel + 0.5)}
                  disabled={zoomLevel >= 6}
                  className="px-2 py-1 rounded text-xs font-black text-slate-200 hover:bg-white/10 disabled:opacity-40 transition"
                  title="Acercar"
                >
                  +
                </button>
              </div>

              <button
                type="button"
                onClick={toggleVarHorizontal}
                className={`text-[10px] font-black px-2.5 py-1.5 rounded-xl border uppercase transition whitespace-nowrap ${
                  isVarHorizontal
                    ? 'bg-cyan-500 text-slate-950 border-cyan-300'
                    : 'bg-slate-800 hover:bg-slate-700 text-cyan-300 border-white/10'
                }`}
                title="Cambiar pantalla VAR a horizontal / vertical"
              >
                {isVarHorizontal ? '↩️ Vertical' : '↔️ Horizontal'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setVideoRotationDeg((prev) => {
                    const next = ((prev + 90) % 360) as 0 | 90 | 180 | 270;
                    try {
                      localStorage.setItem('jsport_var_console_rotation_deg', String(next));
                    } catch {}
                    return next;
                  });
                  setSelectedRegion(null);
                  setShowInspectionCircle(false);
                  setPanOffset({ x: 0, y: 0 });
                }}
                className={`text-[10px] font-black px-2.5 py-1.5 rounded-xl border uppercase transition whitespace-nowrap ${
                  videoRotationDeg !== 0
                    ? 'bg-amber-500 text-slate-950 border-amber-300'
                    : 'bg-slate-800 hover:bg-slate-700 text-amber-300 border-white/10'
                }`}
                title="Girar video 90° (se mantiene hasta que vuelvas a cambiarlo)"
              >
                ↻ {videoRotationDeg === 0 ? 'Rotar 90°' : `Horizontal ${videoRotationDeg}°`}
              </button>

              <button
                type="button"
                onClick={() => {
                  setZoomLevel(1);
                  setPanOffset({ x: 0, y: 0 });
                  setShowInspectionCircle(false);
                  setSelectedRegion(null);
                  setSelectionConfirmed(false);
                  setSelectedPreviewUrl(null);
                }}
                className="bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-[10px] font-bold px-2.5 py-1.5 rounded-xl border border-white/10 uppercase transition"
              >
                🔄 Reset
              </button>
            </div>
          </div>

          {/* Visor de la Pantalla General */}
          {(() => {
            const activeCamObj = addedCameras.find((c) => c.id === selectedCamId);
            const activeHiddenVideo =
              activeCamObj && typeof document !== 'undefined'
                ? (document.getElementById(`var-cam-stream-${activeCamObj.id}`) as HTMLVideoElement | null)
                : null;
            const hasLiveVideoStream = Boolean(
              activeCamObj?.stream &&
              activeCamObj.stream.active &&
              activeCamObj.stream.getVideoTracks().some((t) => t.readyState === 'live') &&
              (decodedStreamMap[activeCamObj.id] ||
                (activeHiddenVideo &&
                  activeHiddenVideo.readyState >= 2 &&
                  activeHiddenVideo.videoWidth > 0))
            );
            const isAtLiveEdge =
              isPlaying &&
              isFollowingLive &&
              !previewClipOnly &&
              !selectedRegion &&
              !showInspectionCircle &&
              hasLiveVideoStream;
            const latestRelayFrameUrl =
              latestFrameByCamRef.current[selectedCamId] ||
              (activeBufferList.length > 0 ? activeBufferList[activeBufferList.length - 1]?.dataUrl : undefined);
            const isLiveRelayOverlay =
              isPlaying &&
              isFollowingLive &&
              !previewClipOnly &&
              !selectedRegion &&
              !showInspectionCircle &&
              !hasLiveVideoStream &&
              Boolean(latestRelayFrameUrl);
            const liveTransformStyle =
              zoomLevel !== 1 || panOffset.x !== 0 || panOffset.y !== 0 || videoRotationDeg !== 0
                ? {
                    transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${zoomLevel}) rotate(${videoRotationDeg}deg)`,
                  }
                : undefined;

            return (
              <div
                className={`relative w-full aspect-video rounded-2xl overflow-hidden border-2 border-cyan-500/35 bg-black ${isVarHorizontal ? 'max-h-[68vh]' : 'max-h-[76vh]'} mx-auto shadow-2xl flex items-center justify-center select-none touch-none ${
                  interactionMode === 'circle' || interactionMode === 'select'
                    ? 'cursor-crosshair'
                    : zoomLevel > 1
                      ? isDragging
                        ? 'cursor-grabbing'
                        : 'cursor-grab'
                      : 'cursor-zoom-in'
                }`}
                onWheel={(e) => {
                  e.preventDefault();
                  const factor = e.deltaY < 0 ? 1.25 : 1 / 1.25;
                  applyConsoleZoom(zoomLevel * factor);
                }}
                onDoubleClick={() => {
                  if (interactionMode === 'pan') {
                    applyConsoleZoom(zoomLevel > 1.05 ? 1 : 2.5);
                  }
                }}
                onMouseDown={(e) => handleCanvasPointerDown(e.clientX, e.clientY)}
                onMouseMove={(e) => handleCanvasPointerMove(e.clientX, e.clientY)}
                onMouseUp={handleCanvasPointerUp}
                onMouseLeave={handleCanvasPointerUp}
                onTouchStart={(e) => {
                  if (e.touches.length === 2) {
                    const dx = e.touches[0].clientX - e.touches[1].clientX;
                    const dy = e.touches[0].clientY - e.touches[1].clientY;
                    pinchRef.current = {
                      active: true,
                      startDist: Math.max(1, Math.hypot(dx, dy)),
                      startZoom: zoomLevel,
                    };
                    setIsDragging(false);
                    return;
                  }
                  const t = e.touches[0];
                  if (!t) return;
                  if (interactionMode === 'pan') {
                    const now = Date.now();
                    if (now - lastTapRef.current < 280) {
                      lastTapRef.current = 0;
                      applyConsoleZoom(zoomLevel > 1.05 ? 1 : 2.5);
                      return;
                    }
                    lastTapRef.current = now;
                  }
                  handleCanvasPointerDown(t.clientX, t.clientY);
                }}
                onTouchMove={(e) => {
                  if (e.touches.length === 2 && pinchRef.current.active) {
                    e.preventDefault();
                    const dx = e.touches[0].clientX - e.touches[1].clientX;
                    const dy = e.touches[0].clientY - e.touches[1].clientY;
                    applyConsoleZoom(pinchRef.current.startZoom * (Math.hypot(dx, dy) / pinchRef.current.startDist));
                    return;
                  }
                  const t = e.touches[0];
                  if (t) handleCanvasPointerMove(t.clientX, t.clientY);
                }}
                onTouchEnd={handleCanvasPointerUp}
                onTouchCancel={handleCanvasPointerUp}
              >
                <canvas
                  ref={previewCanvasRef}
                  className="w-full h-full object-contain pointer-events-none block"
                />

                {isLiveRelayOverlay && latestRelayFrameUrl && (
                  <img
                    ref={(el) => bindLiveImgEl(selectedCamId, el)}
                    src={latestRelayFrameUrl}
                    alt={getSelectedCameraInfo().label}
                    style={liveTransformStyle}
                    className="absolute inset-0 w-full h-full object-contain pointer-events-none z-10 bg-black"
                    draggable={false}
                  />
                )}

                {isPlaying && isFollowingLive && !previewClipOnly && !selectedRegion && !showInspectionCircle && activeCamObj?.stream && (
                  <video
                    autoPlay
                    playsInline
                    muted
                    ref={(el) => {
                      if (el && el.srcObject !== activeCamObj.stream) {
                        el.srcObject = activeCamObj.stream!;
                        el.play().catch(() => {});
                      }
                    }}
                    onLoadedData={(e) => {
                      const v = e.currentTarget;
                      if (v.readyState >= 2 && v.videoWidth > 0) {
                        markCameraStreamDecoded(activeCamObj.id, true);
                      }
                    }}
                    onPlaying={(e) => {
                      const v = e.currentTarget;
                      if (v.readyState >= 2 && v.videoWidth > 0) {
                        markCameraStreamDecoded(activeCamObj.id, true);
                      }
                    }}
                    onResize={(e) => {
                      const v = e.currentTarget;
                      if (v.videoWidth > 0 && v.videoHeight > 0) {
                        markCameraStreamDecoded(activeCamObj.id, true);
                      }
                    }}
                    style={liveTransformStyle}
                    className={`absolute inset-0 w-full h-full object-contain pointer-events-none bg-black transition-opacity ${
                      hasLiveVideoStream ? 'opacity-100 z-10' : 'opacity-0 z-0'
                    }`}
                  />
                )}

                <div className="absolute top-3 left-3 z-20 pointer-events-none flex flex-wrap items-center gap-1.5">
                  <div className="bg-black/75 backdrop-blur-md text-cyan-300 font-mono font-bold text-[10px] px-2.5 py-1 rounded-lg border border-white/15 flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full ${isAtLiveEdge ? 'bg-red-500 animate-pulse' : 'bg-cyan-400'}`} />
                    <span className="uppercase">{getSelectedCameraInfo().label}</span>
                    {previewCanvasRef.current && previewCanvasRef.current.width > 0 && (
                      <span className="text-slate-400">
                        {previewCanvasRef.current.width}×{previewCanvasRef.current.height}
                      </span>
                    )}
                  </div>
                  {isLiveBroadcast && (
                    <div className="bg-red-600 text-white font-black text-[10px] px-2.5 py-1 rounded-lg uppercase tracking-widest border border-red-400">
                      EN VIVO TV
                    </div>
                  )}
                </div>

            {tournament?.logoUrl && (
              <div className="absolute top-3 right-3 z-20 pointer-events-none">
                <img src={tournament.logoUrl} alt="Torneo" className="h-10 md:h-12 object-contain" />
              </div>
            )}

            {activeSectionId === 'halcon' && !hasConnectedCameras && (
              <div className="absolute bottom-3 left-3 z-20 flex items-center gap-2 bg-black/80 backdrop-blur p-1.5 rounded-xl border border-white/20">
                <span className="text-[10px] font-bold text-slate-300 uppercase">Simulación:</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setHawkEyeIn(true);
                  }}
                  className={`px-2.5 py-1 rounded text-xs font-black uppercase ${
                    hawkEyeIn ? 'bg-green-500 text-slate-950' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  🟢 Dentro (IN)
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setHawkEyeIn(false);
                  }}
                  className={`px-2.5 py-1 rounded text-xs font-black uppercase ${
                    !hawkEyeIn ? 'bg-red-500 text-white' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  🔴 Fuera (OUT)
                </button>
              </div>
            )}

            <div className="absolute bottom-2.5 right-2.5 z-20 pointer-events-none bg-black/75 px-2.5 py-1 rounded-lg border border-white/10 text-[10px] font-mono text-slate-200 max-w-[90%] truncate">
              {interactionMode === 'select'
                ? 'Arrastra para seleccionar la parte del error'
                : interactionMode === 'circle'
                  ? 'Toca donde ocurrió el error'
                  : zoomLevel > 1
                    ? `Zoom ${zoomLevel.toFixed(1)}x · Arrastra para mover`
                    : 'Zoom 1x · Rueda, pellizca o doble clic para acercar'}
            </div>
          </div>
            );
          })()}

          {/* Barra de Tiempo del Búfer y Corte de Clip para TV */}
          <div className="bg-slate-950/80 p-3 sm:p-3.5 rounded-2xl border border-white/10 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-mono">
                <span className="text-slate-400">Posición:</span>
                <span className="font-bold text-cyan-300 tabular-nums">
                  {currentSecondsFromLive === 0 ? 'EN VIVO (0s)' : `-${currentSecondsFromLive}s antes`}
                </span>
                {trimRange && (
                  <span className="bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 font-bold text-[10px] px-2 py-0.5 rounded-full">
                    ✂️ Corte: {trimRange.durationSec}s ({trimRange.frameCount} fr · 16:9)
                  </span>
                )}
              </div>
              <span className="text-[10px] text-slate-400 font-mono">Búfer Horizontal 16:9</span>
            </div>

            <div className="relative pt-1">
              {trimRange && totalFrames > 1 && (
                <div className="relative w-full h-1.5 bg-slate-800 rounded-full mb-1.5 overflow-hidden">
                  <div
                    className="absolute top-0 bottom-0 bg-gradient-to-r from-emerald-400 to-cyan-400 rounded-full"
                    style={{
                      left: `${(trimRange.start / (totalFrames - 1)) * 100}%`,
                      width: `${Math.max(2, ((trimRange.end - trimRange.start) / (totalFrames - 1)) * 100)}%`,
                    }}
                  />
                </div>
              )}
              <input
                type="range"
                min={0}
                max={Math.max(1, totalFrames - 1)}
                value={playheadIndex}
                onChange={(e) => {
                  const nextIdx = parseInt(e.target.value);
                  setIsPlaying(false);
                  setIsFollowingLive(nextIdx >= Math.max(0, totalFrames - 1));
                  setPlayheadIndex(nextIdx);
                }}
                className="w-full accent-cyan-400 cursor-pointer h-3 sm:h-2 bg-slate-800 rounded-lg"
              />
            </div>

            {/* Controles rápidos para CORTAR el video (Inicio y Fin del clip para TV) */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/90 border border-cyan-500/25 rounded-xl p-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-black uppercase tracking-wider text-cyan-300 mr-1">
                  ✂️ Cortar Video:
                </span>
                <button
                  type="button"
                  disabled={totalFrames === 0}
                  onClick={() => {
                    setClipStartIndex(playheadIndex);
                    if (clipEndIndex !== null && playheadIndex > clipEndIndex) {
                      setClipEndIndex(playheadIndex);
                    }
                  }}
                  className={`px-2.5 py-1.5 min-h-[36px] rounded-lg text-[11px] font-black uppercase transition ${
                    clipStartIndex !== null
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/30'
                  }`}
                  title="Fija el punto donde comienza el video de la jugada"
                >
                  ✂️ Inicio Corte
                </button>
                <button
                  type="button"
                  disabled={totalFrames === 0}
                  onClick={() => {
                    setClipEndIndex(playheadIndex);
                    if (clipStartIndex !== null && playheadIndex < clipStartIndex) {
                      setClipStartIndex(playheadIndex);
                    }
                  }}
                  className={`px-2.5 py-1.5 min-h-[36px] rounded-lg text-[11px] font-black uppercase transition ${
                    clipEndIndex !== null
                      ? 'bg-cyan-500 text-slate-950'
                      : 'bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30'
                  }`}
                  title="Fija el punto donde termina el video de la jugada"
                >
                  🏁 Fin Corte
                </button>
                <button
                  type="button"
                  disabled={totalFrames === 0}
                  onClick={() => {
                    const end = Math.max(0, totalFrames - 1);
                    const cutoffTs = (activeBufferList[end]?.timestamp || Date.now()) - 4000;
                    let start = end;
                    while (start > 0 && activeBufferList[start - 1].timestamp >= cutoffTs) {
                      start--;
                    }
                    if (start === end) start = Math.max(0, end - 26);
                    setClipStartIndex(start);
                    setClipEndIndex(end);
                    setPlayheadIndex(start);
                    setPreviewClipOnly(true);
                    setIsFollowingLive(false);
                    setIsPlaying(true);
                  }}
                  className="px-2.5 py-1.5 min-h-[36px] rounded-lg text-[11px] font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-white/10"
                  title="Corta automáticamente los últimos 4 segundos de la cámara"
                >
                  ⏱️ Últimos 4s
                </button>
                {trimRange && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const nextPreview = !previewClipOnly;
                        setPreviewClipOnly(nextPreview);
                        if (nextPreview) {
                          setIsFollowingLive(false);
                          setPlayheadIndex(trimRange.start);
                          setIsPlaying(true);
                        } else {
                          setIsFollowingLive(true);
                        }
                      }}
                      className={`px-2.5 py-1.5 min-h-[36px] rounded-lg text-[11px] font-black uppercase transition ${
                        previewClipOnly
                          ? 'bg-amber-400 text-slate-950'
                          : 'bg-white/10 hover:bg-white/20 text-white'
                      }`}
                    >
                      {previewClipOnly ? '🔁 Viendo Corte' : '▶ Ver Corte'}
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveCutClipToPC}
                      disabled={isExportingClip}
                      className="px-2.5 py-1.5 min-h-[36px] rounded-lg text-[11px] font-black uppercase bg-indigo-500 hover:bg-indigo-400 text-white transition disabled:opacity-50"
                      title="Guarda el clip cortado como video .webm horizontal directo en tu PC sin llenar el sistema"
                    >
                      {isExportingClip ? '⏳ Guardando...' : '💾 Guardar en PC'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setClipStartIndex(null);
                        setClipEndIndex(null);
                        setPreviewClipOnly(false);
                        setPlaybackSpeed(1);
                      }}
                      className="px-2.5 py-1.5 min-h-[36px] rounded-lg text-[11px] font-bold bg-red-500/15 hover:bg-red-500/30 text-red-300"
                    >
                      🧹 Quitar Corte
                    </button>
                  </>
                )}
              </div>
              {!trimRange && (
                <span className="text-[10px] text-slate-400">
                  Mueve la barra al inicio → <strong>Inicio Corte</strong> · avanza al final → <strong>Fin Corte</strong>
                </span>
              )}
              {trimRange && (
                <div className="w-full pt-2 mt-1 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-black uppercase tracking-wider text-amber-300">
                    ⚡ Velocidad del Clip Cortado:
                  </span>
                  <div className="flex items-center gap-1 flex-wrap">
                    {[
                      { val: 0.1, label: '0.1x' },
                      { val: 0.25, label: '0.25x' },
                      { val: 0.5, label: '0.5x' },
                      { val: 0.75, label: '0.75x' },
                      { val: 1.0, label: '1.0x Original' },
                      { val: 1.5, label: '1.5x' },
                      { val: 2.0, label: '2.0x' },
                    ].map((spd) => (
                      <button
                        key={spd.val}
                        type="button"
                        onClick={() => {
                          setPlaybackSpeed(spd.val);
                          setIsFollowingLive(false);
                          if (!previewClipOnly) {
                            setPreviewClipOnly(true);
                            setPlayheadIndex(trimRange.start);
                            setIsPlaying(true);
                          }
                        }}
                        className={`px-2.5 py-1.5 min-h-[34px] rounded-lg text-[10px] font-mono font-black transition ${
                          playbackSpeed === spd.val
                            ? 'bg-amber-400 text-slate-950'
                            : 'bg-slate-800 text-slate-300 hover:text-white border border-white/10'
                        }`}
                      >
                        {spd.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    const nextPlaying = !isPlaying;
                    setIsPlaying(nextPlaying);
                    if (nextPlaying && playheadIndex >= Math.max(0, totalFrames - 2) && !previewClipOnly) {
                      setIsFollowingLive(true);
                    }
                  }}
                  className={`px-3 py-2 min-h-[42px] rounded-xl text-xs font-black uppercase tracking-wider ${
                    isPlaying ? 'bg-amber-500 text-slate-950' : 'bg-green-500 text-slate-950'
                  }`}
                >
                  {isPlaying ? '⏸️ Pausar' : '▶️ Reproducir'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setIsFollowingLive(false);
                    setPlayheadIndex((prev) => Math.max(0, prev - 1));
                  }}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-2 min-h-[42px] rounded-xl text-xs font-mono font-bold"
                >
                  ◀ 1 Frame
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setIsFollowingLive(false);
                    setPlayheadIndex((prev) => Math.min(totalFrames - 1, prev + 1));
                  }}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-2 min-h-[42px] rounded-xl text-xs font-mono font-bold"
                >
                  ▶ 1 Frame
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewClipOnly(false);
                    setPlaybackSpeed(1);
                    setIsFollowingLive(true);
                    setPlayheadIndex(Math.max(0, totalFrames - 1));
                    setIsPlaying(true);
                  }}
                  className="bg-slate-800 hover:bg-slate-700 text-cyan-300 px-3 py-2 min-h-[42px] rounded-xl text-xs font-bold"
                >
                  ⏱️ Ir al En Vivo
                </button>
              </div>

              <div className="flex items-center gap-1.5 text-[10px] font-mono bg-slate-900/80 border border-white/10 rounded-lg px-2.5 py-2 text-slate-300">
                <span className="font-bold uppercase text-slate-400">Velocidad:</span>
                {trimRange && previewClipOnly ? (
                  <span className="font-black text-amber-300">
                    {playbackSpeed === 1 ? 'Original 1.0x' : `${playbackSpeed}x`} (corte)
                  </span>
                ) : (
                  <span className="font-black text-cyan-300">Original 1.0x</span>
                )}
                {!trimRange && (
                  <span className="text-slate-500 hidden sm:inline">· corta el video para cambiar</span>
                )}
              </div>
            </div>
          </div>

          {/* Detalles del Desafío + Parte Seleccionada y Envío al En Vivo */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 bg-slate-900/60 p-3 sm:p-4 rounded-2xl border border-white/10">
            <div className="lg:col-span-7 flex flex-col gap-3">
              <span className="text-xs font-black uppercase tracking-wider text-slate-300">
                ⚖️ Detalles y Veredicto del Desafío
              </span>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase">Equipo Solicitante:</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRequestingTeamId(teamA.id)}
                      className={`p-2 min-h-[44px] rounded-xl text-xs font-black uppercase truncate border transition ${
                        requestingTeamId === teamA.id
                          ? 'bg-cyan-600 text-white border-cyan-300'
                          : 'bg-slate-800 text-slate-400 border-white/5'
                      }`}
                    >
                      🔵 {teamA.name.split(' ')[0]}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRequestingTeamId(teamB.id)}
                      className={`p-2 min-h-[44px] rounded-xl text-xs font-black uppercase truncate border transition ${
                        requestingTeamId === teamB.id
                          ? 'bg-rose-600 text-white border-rose-300'
                          : 'bg-slate-800 text-slate-400 border-white/5'
                      }`}
                    >
                      🔴 {teamB.name.split(' ')[0]}
                    </button>
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase">Motivo del Desafío:</label>
                  <select
                    value={challengeType}
                    onChange={(e) => {
                      const val = e.target.value as VarChallengeState['challengeType'];
                      setChallengeType(val);
                      if (val === 'net_touch') setChallengeLabel('TOQUE DE RED');
                      else if (val === 'attack_touch') setChallengeLabel('TOQUE DE BLOQUEO');
                      else if (val === 'in_out') setChallengeLabel('BALÓN DENTRO / FUERA');
                      else if (val === 'serve_foot') setChallengeLabel('FALTA DE PIE EN SAQUE');
                      else setChallengeLabel('REVISIÓN GENERAL');
                    }}
                    className="min-h-[44px] bg-black/60 border border-white/15 rounded-xl p-2 text-xs text-white outline-none focus:border-cyan-400"
                  >
                    <option value="net_touch">🏐 Toque de Red</option>
                    <option value="attack_touch">✋ Toque de Bloqueo / Manos</option>
                    <option value="in_out">🦅 Balón Dentro / Fuera</option>
                    <option value="serve_foot">🦶 Falta de Pie en Saque</option>
                    <option value="general">🔍 Revisión General de Jugada</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-col gap-1.5 mt-1">
                <label className="text-[10px] font-bold text-slate-400 uppercase">Veredicto del Árbitro:</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {[
                    { id: 'IN_PROGRESS', label: '⏳ En Revisión', color: 'bg-yellow-500/20 text-yellow-300 border-yellow-500/40' },
                    { id: 'CONFIRMED', label: '✅ Confirmada', color: 'bg-blue-500/20 text-blue-300 border-blue-500/40' },
                    { id: 'BALL_IN', label: '🟢 Balón Dentro', color: 'bg-green-500/20 text-green-300 border-green-500/40' },
                    { id: 'BALL_OUT', label: '🔴 Balón Fuera', color: 'bg-red-500/20 text-red-300 border-red-500/40' },
                    { id: 'TOUCH_NET', label: '🏐 Toque de Red', color: 'bg-purple-500/20 text-purple-300 border-purple-500/40' },
                    { id: 'OVERTURNED', label: '❌ Revocada', color: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
                  ].map((ver) => (
                    <button
                      key={ver.id}
                      type="button"
                      onClick={() => handleSetVerdict(ver.id as VarChallengeState['verdict'])}
                      className={`p-2 min-h-[44px] rounded-xl text-xs font-black uppercase border transition ${
                        verdict === ver.id ? ver.color : 'bg-slate-800 text-slate-400 border-white/5 hover:text-white'
                      }`}
                    >
                      {ver.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Panel derecho: Selección de parte del error + Envío al En Vivo */}
            <div className="lg:col-span-5 flex flex-col justify-between gap-3 bg-black/45 p-4 rounded-2xl border border-white/10">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black uppercase tracking-wider text-cyan-300">
                    📡 Parte Seleccionada para En Vivo
                  </span>
                  {hasSelectedErrorPart && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRegion(null);
                        setShowInspectionCircle(false);
                        setSelectionConfirmed(false);
                        setSelectedPreviewUrl(null);
                      }}
                      className="text-[10px] font-bold text-slate-400 hover:text-white underline"
                    >
                      Cambiar parte
                    </button>
                  )}
                </div>

                {hasSelectedErrorPart && selectedPreviewUrl ? (
                  <div className="rounded-xl overflow-hidden border border-emerald-400/50 bg-black aspect-video relative">
                    <img src={selectedPreviewUrl} alt="Parte seleccionada del error" className="w-full h-full object-contain" />
                    <div className="absolute bottom-1.5 left-2 bg-emerald-500 text-slate-950 px-2 py-0.5 rounded text-[10px] font-black uppercase">
                      ✓ Listo para enviar al En Vivo
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-cyan-400/35 bg-cyan-950/20 p-3 text-xs text-slate-200 space-y-2">
                    <p className="leading-relaxed">
                      Opcional: usa <strong>✂️ Seleccionar Parte</strong> o <strong>🎯 Marcar Error</strong>, o envía directo la toma actual al en vivo.
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setInteractionMode('select')}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-500 text-slate-950 font-bold text-[11px]"
                      >
                        ✂️ Recortar Zona
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsPlaying(false);
                          setSelectionConfirmed(true);
                          const url = buildSelectedPartDataUrl();
                          if (url) setSelectedPreviewUrl(url);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-bold text-[11px]"
                      >
                        ✓ Usar Encuadre Actual
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-2">
                <div className="grid grid-cols-2 gap-1.5 bg-slate-950/90 p-1 rounded-xl border border-white/10">
                  <button
                    type="button"
                    onClick={() => {
                      setLiveStreamMode('replay');
                      if (isLiveBroadcast) handleBroadcastChallenge(true, 'replay');
                    }}
                    className={`py-1.5 px-2 rounded-lg text-[10px] font-black uppercase transition ${
                      liveStreamMode === 'replay'
                        ? 'bg-cyan-500 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    🎬 Video Cámara Lenta
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLiveStreamMode('live');
                      if (isLiveBroadcast) handleBroadcastChallenge(true, 'live');
                    }}
                    className={`py-1.5 px-2 rounded-lg text-[10px] font-black uppercase transition ${
                      liveStreamMode === 'live'
                        ? 'bg-red-500 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    🔴 Señal En Vivo
                  </button>
                </div>

                {trimRange && (
                  <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/35 px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-emerald-200">
                      ✂️ Clip cortado ({trimRange.durationSec}s · 16:9 Horizontal)
                    </span>
                    <span className="font-mono text-emerald-300 text-[10px]">
                      {trimRange.frameCount} frames
                    </span>
                  </div>
                )}

                {challengeErrorMsg && (
                  <div className="rounded-xl bg-red-500/15 border border-red-500/40 px-3 py-2 text-[11px] text-red-200 font-bold">
                    ⚠️ {challengeErrorMsg}
                  </div>
                )}
                {challengeStatusMsg && (
                  <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/40 px-3 py-2 text-[11px] text-emerald-200 font-bold">
                    {challengeStatusMsg}
                  </div>
                )}

                {!isLiveBroadcast ? (
                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleBroadcastChallenge(true, 'live')}
                      className="w-full font-black text-xs py-3 rounded-xl uppercase tracking-wider transition bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white shadow-lg shadow-red-600/30"
                    >
                      🔴 Enviar Directo al En Vivo (Tiempo Real)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBroadcastChallenge(true, 'replay')}
                      className="w-full font-black text-[11px] py-2.5 rounded-xl uppercase tracking-wider transition bg-cyan-500/20 hover:bg-cyan-500/35 text-cyan-200 border border-cyan-400/40"
                    >
                      🎬 {trimRange ? `Enviar Video Cortado (${trimRange.durationSec}s) a TV` : 'Enviar Repetición / Cámara Lenta a TV'}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleBroadcastChallenge(false)}
                    className="w-full bg-slate-700 hover:bg-slate-600 text-white font-black text-xs py-3 rounded-xl uppercase tracking-wider border border-white/20 transition"
                  >
                    ⏹️ Finalizar Desafío y Volver al Partido
                  </button>
                )}

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={totalFrames === 0 || isExportingClip}
                    onClick={handleSaveCutClipToPC}
                    className="bg-indigo-600/90 hover:bg-indigo-500 disabled:opacity-45 text-white font-black text-[11px] py-2.5 px-2 rounded-xl uppercase tracking-wide transition"
                    title="Descarga el corte en formato .webm directo a tu PC para no ocupar espacio en la nube"
                  >
                    {isExportingClip ? '⏳ Exportando...' : '💾 Guardar Corte en PC'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowHighlightModal(true)}
                    className="bg-gradient-to-r from-orange-600 to-red-600 hover:brightness-110 text-white font-black text-[11px] py-2.5 px-2 rounded-xl uppercase tracking-wide transition"
                    title="Abrir buscador de PC para enviar Jugada Buena o Monster Block al en vivo"
                  >
                    🔥 Monster Block / Jugada
                  </button>
                </div>

                {onUpdateMatch && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateMatch({
                        tvSettings: {
                          ...(match.tvSettings || { style: 'horizontal' }),
                          showDigitalScoreboard: !match.tvSettings?.showDigitalScoreboard,
                        },
                      })
                    }
                    className={`w-full text-xs font-black py-2.5 rounded-xl uppercase tracking-wider transition border ${
                      match.tvSettings?.showDigitalScoreboard
                        ? 'bg-amber-400/90 hover:bg-amber-300 text-slate-950 border-amber-300'
                        : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/35'
                    }`}
                  >
                    {match.tvSettings?.showDigitalScoreboard
                      ? '🖥️ Desactivar Marcador Digital (Pantalla Pública)'
                      : '🖥️ Activar Marcador Digital para el Público'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const url = selectedPreviewUrl || buildSelectedPartDataUrl();
                    if (url) {
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `var_error_${challengeType}_${Date.now()}.jpg`;
                      a.click();
                    }
                  }}
                  className="w-full bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold py-2 rounded-xl uppercase transition border border-white/10"
                >
                  💾 Descargar Captura del Error
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal para agregar cámara DENTRO de la sección elegida */}
      {modalSectionId && (() => {
        const secDef = CHALLENGE_SECTIONS.find((s) => s.id === modalSectionId)!;
        const secRealCameras = addedCameras.filter((c) => c.sectionId === modalSectionId);
        const camTitle = newCameraName.trim() || `${secDef.label} - Cám ${secRealCameras.length + 1}`;
        const activeCode = varConnectCode || generateVarConnectCode('CAM');
        const localTabUrl = getVarDirectUrl(
          match.matchId,
          modalSectionId,
          camTitle,
          varHostPeerId || undefined,
          true,
          activeCode
        );

        return (
          <div className="fixed inset-0 z-[200] flex items-center justify-center p-3 bg-black/85 backdrop-blur-md overflow-y-auto">
            <div className="bg-[#0f172a] border border-cyan-500/40 rounded-3xl max-w-lg w-full p-5 text-white flex flex-col gap-4 shadow-2xl relative max-h-[92vh] overflow-y-auto">
              <button
                type="button"
                onClick={() => setModalSectionId(null)}
                className="absolute top-4 right-4 text-slate-400 hover:text-white text-base w-8 h-8 rounded-full bg-white/5 flex items-center justify-center"
              >
                ✕
              </button>

              <div className="text-center space-y-1">
                <div className="text-2xl">{secDef.icon}</div>
                <h3 className="text-lg font-black uppercase text-white">
                  Agregar Cámara en {secDef.label}
                </h3>
                <p className="text-xs text-slate-400">
                  {secDef.shortDesc} · Cámaras conectadas aquí: {secRealCameras.length}
                </p>
              </div>

              {(cameraModalSuccess || secRealCameras.length > 0) && (
                <div className="bg-emerald-950/60 border border-emerald-500/40 rounded-2xl p-3 flex flex-col gap-2">
                  <div className="text-xs font-bold text-emerald-300">
                    {cameraModalSuccess || `✅ ${secRealCameras.length} cámara(s) conectada(s) en ${secDef.label}`}
                  </div>
                  {secRealCameras.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {secRealCameras.map((cam) => (
                        <button
                          key={cam.id}
                          type="button"
                          onClick={() => {
                            setModalSectionId(null);
                            handleSelectCameraToGeneral(cam.id, modalSectionId, cam.label);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-emerald-500 text-slate-950 text-[11px] font-black hover:bg-emerald-400 transition"
                        >
                          👁️ Abrir {cam.label} →
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                  Nombre de esta cámara
                </label>
                <input
                  type="text"
                  value={newCameraName}
                  onChange={(e) => setNewCameraName(e.target.value)}
                  className="w-full px-3 py-2 bg-black/60 border border-white/15 rounded-xl text-white text-xs font-bold outline-none focus:border-cyan-400"
                />
              </div>

              {/* Conexión de Celular Remoto por Código */}
              <div className="bg-black/60 p-4 rounded-2xl flex flex-col items-center gap-3 border border-cyan-500/30">
                <div className="text-center space-y-1">
                  <span className="text-[10px] font-black uppercase tracking-widest text-cyan-300 block">
                    🔑 Código de Conexión en Tiempo Real
                  </span>
                  <div className="text-3xl sm:text-4xl font-mono font-black tracking-[0.2em] text-white bg-slate-900/90 border border-cyan-400/50 rounded-2xl px-6 py-3 select-all shadow-lg">
                    {activeCode}
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 pt-1">
                    Código Consola Multi-Cámara: <strong className="text-cyan-200 select-all">{consoleVarCode}</strong>
                  </div>
                </div>

                <p className="text-[11px] text-slate-300 text-center leading-relaxed">
                  En otros celulares, abre la app → pulsa <strong>Conectar Celular (Código Cámara VAR)</strong> e ingresa este código (o el Código Consola). Puedes conectar varios celulares a la vez en <strong>{secDef.label}</strong>.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full">
                  <button
                    type="button"
                    onClick={() => {
                      if (navigator.clipboard) {
                        navigator.clipboard.writeText(activeCode).catch(() => {});
                      }
                      setCopiedLink(true);
                      setTimeout(() => setCopiedLink(false), 2000);
                    }}
                    className="w-full bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-black py-2.5 px-3 rounded-xl uppercase transition"
                  >
                    {copiedLink ? '✅ Código Copiado' : '📋 Copiar Código'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const regenerated = generateVarConnectCode('CAM');
                      setVarConnectCode(regenerated);
                      setCopiedLink(false);
                      registerCameraConnectCode(regenerated, modalSectionId, camTitle, true);
                    }}
                    className="w-full bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold py-2.5 px-3 rounded-xl uppercase transition border border-white/10"
                  >
                    🔄 Nuevo Código
                  </button>
                </div>

                <a
                  href={localTabUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full bg-white/5 hover:bg-white/10 text-cyan-200 text-[11px] font-bold py-2 px-3 rounded-xl uppercase transition border border-white/10 text-center"
                >
                  ↗️ Abrir Cámara en Otra Pestaña de Este Dispositivo
                </a>
              </div>

              {/* Cámara directa de ESTE Celular / USB / Ventana */}
              <div className="bg-black/40 p-3.5 rounded-2xl border border-white/10 space-y-2.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-300 block">
                  📱 Usar Cámara de Este Dispositivo / USB
                </span>

                {cameraModalError && (
                  <div className="bg-rose-500/15 border border-rose-500/40 rounded-xl p-2.5 text-[11px] text-rose-200 font-bold">
                    {cameraModalError}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleAddDeviceCamera('environment')}
                    className="bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/35 text-emerald-200 text-xs font-bold py-2.5 px-3 rounded-xl uppercase transition"
                  >
                    📸 Celular Trasera
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddDeviceCamera('user')}
                    className="bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/35 text-emerald-200 text-xs font-bold py-2.5 px-3 rounded-xl uppercase transition"
                  >
                    🤳 Celular Frontal
                  </button>
                </div>

                {usbDevices.length > 0 && (
                  <select
                    value={selectedUsbDeviceId}
                    onChange={(e) => setSelectedUsbDeviceId(e.target.value)}
                    className="w-full bg-slate-900 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
                  >
                    {usbDevices.map((dev, i) => (
                      <option key={dev.deviceId || i} value={dev.deviceId}>
                        {dev.label || `Cámara USB #${i + 1}`}
                      </option>
                    ))}
                  </select>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleAddUsbCamera}
                    className="bg-white/10 hover:bg-white/20 text-white text-xs font-bold py-2.5 px-3 rounded-xl uppercase transition"
                  >
                    📷 Cámara USB
                  </button>
                  <button
                    type="button"
                    onClick={handleAddScreenCamera}
                    className="bg-white/10 hover:bg-white/20 text-white text-xs font-bold py-2.5 px-3 rounded-xl uppercase transition"
                  >
                    🖥️ Captura Ventana
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setModalSectionId(null)}
                className="w-full bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-black py-2.5 rounded-xl uppercase transition"
              >
                Listo
              </button>
            </div>
          </div>
        );
      })()}

      {showHighlightModal && (
        <HighlightPickerModal
          match={match}
          teamA={teamA}
          teamB={teamB}
          onUpdateMatch={onUpdateMatch}
          onClose={() => setShowHighlightModal(false)}
          onSaveBlobToPC={saveBlobToPC}
        />
      )}
    </div>
  );
};
