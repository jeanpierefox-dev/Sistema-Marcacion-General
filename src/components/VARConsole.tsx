import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Peer } from 'peerjs';
import { LiveMatchState, Team, Tournament, VarChallengeState } from '../types';
import { PEER_CONFIG, getVarPeerId, getVarDirectUrl } from '../constants/peerConfig';
import { QRCodeSVG } from 'qrcode.react';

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

  // Controles de Reproducción y Búfer (Pantalla General)
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(0.25);
  const [playheadIndex, setPlayheadIndex] = useState<number>(0);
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
  const [newCameraName, setNewCameraName] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [usbDevices, setUsbDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedUsbDeviceId, setSelectedUsbDeviceId] = useState<string>('');
  const [cameraModalError, setCameraModalError] = useState<string | null>(null);

  // Cámaras agregadas por sección
  const [addedCameras, setAddedCameras] = useState<AddedCamera[]>([]);
  const addedCamerasRef = useRef<AddedCamera[]>([]);
  addedCamerasRef.current = addedCameras;

  const peerRef = useRef<Peer | null>(null);
  const selectionStartRef = useRef<{ x: number; y: number } | null>(null);

  // Búfer Continuo de 5 Minutos por cada cámara/ángulo (Máx 1200 frames a 4 fps = 5 min)
  const MAX_BUFFER_FRAMES = 1200;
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

  // 1. Iniciar Receptor WebRTC único para recibir cámaras inalámbricas y ubicarlas en su sección
  useEffect(() => {
    const peerId = getVarPeerId(match.matchId);
    let peer: Peer | null = null;
    try {
      peer = new Peer(peerId, PEER_CONFIG);
      peerRef.current = peer;

      peer.on('call', (call) => {
        call.answer(new MediaStream());
        call.on('stream', (remoteStream) => {
          const metaSection = normalizeSectionId(
            typeof call.metadata?.section === 'string' ? call.metadata.section : undefined
          );
          setAddedCameras((prev) => {
            const existingIdx = prev.findIndex((c) => c.peerId === call.peer);
            const sectionCount = prev.filter((c) => c.sectionId === metaSection).length;
            const rawLabel = typeof call.metadata?.label === 'string' ? call.metadata.label.trim() : '';
            const secDef = CHALLENGE_SECTIONS.find((s) => s.id === metaSection);
            const camLabel =
              rawLabel && rawLabel !== 'Cámara Celular VAR'
                ? rawLabel
                : `${secDef?.label || 'Cámara'} #${sectionCount + 2}`;
            const camId = existingIdx >= 0 ? prev[existingIdx].id : `cam_peer_${call.peer}`;

            if (!buffersRef.current[camId]) {
              buffersRef.current[camId] = [];
            }

            const newEntry: AddedCamera = {
              id: camId,
              sectionId: metaSection,
              label: camLabel,
              kind: 'wireless',
              stream: remoteStream,
              peerId: call.peer,
            };

            if (existingIdx >= 0) {
              const updated = [...prev];
              updated[existingIdx] = newEntry;
              return updated;
            }
            return [...prev, newEntry];
          });
        });

        call.on('close', () => {
          setAddedCameras((prev) => prev.filter((c) => c.peerId !== call.peer));
        });
      });

      peer.on('error', (err) => {
        console.warn('PeerJS receptor en VARConsole:', err?.type || err);
      });
    } catch (e) {
      console.error('Error al iniciar PeerJS en VARConsole:', e);
    }

    return () => {
      if (peer) {
        try {
          peer.destroy();
        } catch {}
      }
      addedCamerasRef.current.forEach((c) => {
        if (c.stream && (c.kind === 'usb' || c.kind === 'screen')) {
          try {
            c.stream.getTracks().forEach((t) => t.stop());
          } catch {}
        }
      });
    };
  }, [match.matchId]);

  const getCamerasForSection = useCallback(
    (sectionId: ChallengeSectionId) => {
      const secDef = CHALLENGE_SECTIONS.find((s) => s.id === sectionId)!;
      const baseCam = {
        id: secDef.id,
        sectionId: secDef.id,
        label: `${secDef.label} · Principal`,
        kind: 'builtin' as const,
      };
      const extras = addedCameras.filter((c) => c.sectionId === sectionId);
      return [baseCam, ...extras];
    },
    [addedCameras]
  );

  // Abrir modal de cámara para UNA sección específica
  const openAddCameraForSection = async (sectionId: ChallengeSectionId) => {
    const secDef = CHALLENGE_SECTIONS.find((s) => s.id === sectionId)!;
    const countInSection = getCamerasForSection(sectionId).length + 1;
    setModalSectionId(sectionId);
    setNewCameraName(`${secDef.label} - Cám ${countInSection}`);
    setCameraModalError(null);
    setCopiedLink(false);
    try {
      if (navigator.mediaDevices?.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videos = devices.filter((d) => d.kind === 'videoinput');
        setUsbDevices(videos);
        if (videos.length > 0 && !selectedUsbDeviceId) {
          setSelectedUsbDeviceId(videos[0].deviceId);
        }
      }
    } catch {}
  };

  // Agregar cámara USB / Webcam a la sección seleccionada
  const handleAddUsbCamera = async () => {
    if (!modalSectionId) return;
    setCameraModalError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraModalError('Tu navegador no permite acceso a cámaras USB locales.');
      return;
    }
    try {
      const constraints: MediaStreamConstraints = {
        video: selectedUsbDeviceId
          ? { deviceId: { exact: selectedUsbDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const countInSection = getCamerasForSection(modalSectionId).length + 1;
      const cleanLabel = newCameraName.trim() || `Cámara ${countInSection}`;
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
          deviceId: selectedUsbDeviceId || undefined,
        },
      ]);
      const secDef = CHALLENGE_SECTIONS.find((s) => s.id === modalSectionId);
      setNewCameraName(`${secDef?.label || 'Cámara'} - Cám ${countInSection + 1}`);

      const devices = await navigator.mediaDevices.enumerateDevices();
      setUsbDevices(devices.filter((d) => d.kind === 'videoinput'));
    } catch {
      setCameraModalError('No se pudo abrir la cámara USB seleccionada. Verifica permisos o si está en uso.');
    }
  };

  // Agregar captura de ventana/pantalla (ideal para tarjetas capturadoras HDMI / OBS / multicámara)
  const handleAddScreenCamera = async () => {
    if (!modalSectionId) return;
    setCameraModalError(null);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setCameraModalError('Tu navegador no soporta captura de pantalla o ventana.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const countInSection = getCamerasForSection(modalSectionId).length + 1;
      const cleanLabel = newCameraName.trim() || `Cámara ${countInSection}`;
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
      const secDef = CHALLENGE_SECTIONS.find((s) => s.id === modalSectionId);
      setNewCameraName(`${secDef?.label || 'Cámara'} - Cám ${countInSection + 1}`);
    } catch {
      setCameraModalError('Captura cancelada o sin permisos.');
    }
  };

  // Agregar ángulo virtual adicional dentro de la sección (para configurar/probar múltiples cámaras ej. 4 en Red/Ataque o 2 en Saque)
  const handleAddVirtualCamera = () => {
    if (!modalSectionId) return;
    const countInSection = getCamerasForSection(modalSectionId).length + 1;
    const cleanLabel = newCameraName.trim() || `Ángulo ${countInSection}`;
    const camId = `cam_virt_${modalSectionId}_${Date.now()}_${countInSection}`;
    buffersRef.current[camId] = [];

    setAddedCameras((prev) => [
      ...prev,
      {
        id: camId,
        sectionId: modalSectionId,
        label: cleanLabel,
        kind: 'virtual',
      },
    ]);
    const secDef = CHALLENGE_SECTIONS.find((s) => s.id === modalSectionId);
    setNewCameraName(`${secDef?.label || 'Cámara'} - Cám ${countInSection + 1}`);
  };

  const handleRemoveCamera = (camId: string) => {
    const target = addedCameras.find((c) => c.id === camId);
    if (target?.stream) {
      try {
        target.stream.getTracks().forEach((t) => t.stop());
      } catch {}
    }
    delete buffersRef.current[camId];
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

    // Reiniciar encuadre y pedir selección limpia de la parte del error en la Pantalla General
    setZoomLevel(1);
    setPanOffset({ x: 0, y: 0 });
    setSelectedRegion(null);
    setShowInspectionCircle(false);
    setSelectionConfirmed(false);
    setSelectedPreviewUrl(null);
    setInteractionMode('pan');

    const buf = buffersRef.current[camId] || [];
    if (buf.length > 0) {
      setPlayheadIndex(buf.length - 1);
    } else {
      setPlayheadIndex(0);
    }
    setIsPlaying(true);
    setViewStage('general');
  };

  // 2. Captura continua del Búfer de 5 Minutos para TODAS las cámaras de todas las secciones
  useEffect(() => {
    const renderCanvas = document.createElement('canvas');
    renderCanvas.width = 480;
    renderCanvas.height = 270;
    const rCtx = renderCanvas.getContext('2d');
    if (!rCtx) return;

    const interval = setInterval(() => {
      const now = Date.now();
      const nextLengths: Record<string, number> = {};

      addedCamerasRef.current.forEach((cam, idx) => {
        if (!buffersRef.current[cam.id]) buffersRef.current[cam.id] = [];
        if (cam.kind === 'virtual') {
          rCtx.clearRect(0, 0, 480, 270);
          drawBuiltinFrame(cam.sectionId, rCtx, 480, 270, now + idx * 420, cam.label.toUpperCase());
          const dataUrl = renderCanvas.toDataURL('image/jpeg', 0.6);
          const list = buffersRef.current[cam.id];
          list.push({ timestamp: now, dataUrl });
          if (list.length > MAX_BUFFER_FRAMES) list.shift();
        } else {
          const videoEl = document.getElementById(`var-cam-stream-${cam.id}`) as HTMLVideoElement | null;
          if (videoEl && videoEl.readyState >= 2) {
            rCtx.clearRect(0, 0, 480, 270);
            try {
              rCtx.drawImage(videoEl, 0, 0, 480, 270);
              drawHudOverlay(rCtx, 480, 270, cam.label.toUpperCase(), now);
              const dataUrl = renderCanvas.toDataURL('image/jpeg', 0.6);
              const list = buffersRef.current[cam.id];
              list.push({ timestamp: now, dataUrl });
              if (list.length > MAX_BUFFER_FRAMES) list.shift();
            } catch {}
          }
        }
        nextLengths[cam.id] = buffersRef.current[cam.id].length;
      });

      CHALLENGE_SECTIONS.forEach((preset) => {
        if (!buffersRef.current[preset.id]) buffersRef.current[preset.id] = [];
        rCtx.clearRect(0, 0, 480, 270);
        drawBuiltinFrame(preset.id, rCtx, 480, 270, now);
        const dataUrl = renderCanvas.toDataURL('image/jpeg', 0.6);
        const list = buffersRef.current[preset.id];
        list.push({ timestamp: now, dataUrl });
        if (list.length > MAX_BUFFER_FRAMES) list.shift();
        nextLengths[preset.id] = list.length;
      });

      setBufferLengths(nextLengths);
    }, 250);

    return () => clearInterval(interval);
  }, [hawkEyeIn]);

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
    ctx.roundRect(tagX, tagY, tagW, tagH, 4);
    ctx.fill();
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.fillText(tagText, cx, tagY + 13);
    ctx.restore();
  };

  // Genera una imagen limpia SOLO con la parte seleccionada (o frame inspeccionado) para preview y envío EN VIVO
  const buildSelectedPartDataUrl = useCallback((): string | undefined => {
    const list = buffersRef.current[selectedCamId] || [];
    const targetIdx = Math.min(Math.max(0, playheadIndex), Math.max(0, list.length - 1));
    const targetFrame = list[targetIdx];

    const srcCanvas = previewCanvasRef.current;
    if (!srcCanvas) return targetFrame?.dataUrl;

    // Si hay región recortada válida, exportamos únicamente esa parte ampliada en formato 16:9 limpio
    const reg = selectedRegion;
    if (reg && reg.w >= 24 && reg.h >= 16) {
      const baseCanvas = document.createElement('canvas');
      baseCanvas.width = 640;
      baseCanvas.height = 360;
      const bCtx = baseCanvas.getContext('2d');
      const outCanvas = document.createElement('canvas');
      outCanvas.width = 640;
      outCanvas.height = 360;
      const oCtx = outCanvas.getContext('2d');

      if (bCtx && oCtx) {
        // Re-renderizar la fuente limpia (sin el recuadro punteado de UI) usando srcCanvas solo si no hubiera img, o desde el propio canvas
        bCtx.drawImage(srcCanvas, 0, 0);

        oCtx.fillStyle = '#040814';
        oCtx.fillRect(0, 0, 640, 360);

        const inset = reg.w > 30 && reg.h > 22 ? 3 : 0;
        const sx = reg.x + inset;
        const sy = reg.y + inset;
        const sw = Math.max(1, reg.w - inset * 2);
        const sh = Math.max(1, reg.h - inset * 2);

        const scale = Math.min(640 / sw, 360 / sh);
        const destW = sw * scale;
        const destH = sh * scale;
        const destX = (640 - destW) / 2;
        const destY = (360 - destH) / 2;

        oCtx.drawImage(baseCanvas, sx, sy, sw, sh, destX, destY, destW, destH);
        return outCanvas.toDataURL('image/jpeg', 0.9);
      }
    }

    try {
      return srcCanvas.toDataURL('image/jpeg', 0.88);
    } catch {
      return targetFrame?.dataUrl;
    }
  }, [selectedCamId, playheadIndex, selectedRegion]);

  // 3. Renderizar frame en la Pantalla General según cámara, playhead, zoom, pan, círculo y selección de zona
  useEffect(() => {
    if (viewStage !== 'general') return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const list = buffersRef.current[selectedCamId] || [];
    if (list.length === 0) {
      ctx.fillStyle = '#090d16';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('GRABANDO BÚFER CONTINUO DE 5 MINUTOS...', canvas.width / 2, canvas.height / 2);
      ctx.textAlign = 'left';
      return;
    }

    const targetIdx = Math.min(Math.max(0, playheadIndex), list.length - 1);
    const targetFrame = list[targetIdx];
    if (!targetFrame) return;

    const img = new Image();
    img.src = targetFrame.dataUrl;
    img.onload = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      ctx.save();
      ctx.translate(canvas.width / 2 + panOffset.x, canvas.height / 2 + panOffset.y);
      ctx.scale(zoomLevel, zoomLevel);
      ctx.translate(-canvas.width / 2, -canvas.height / 2);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      ctx.restore();

      if (showInspectionCircle) {
        drawInspectionReticle(ctx, circlePos.x, circlePos.y, circleRadius);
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

        ctx.fillStyle = '#22d3ee';
        ctx.fillRect(selectedRegion.x, Math.max(0, selectedRegion.y - 20), 175, 20);
        ctx.fillStyle = '#082f49';
        ctx.font = 'bold 10px monospace';
        ctx.fillText('PARTE SELECCIONADA VAR', selectedRegion.x + 6, Math.max(13, selectedRegion.y - 6));
        ctx.restore();
      }
    };
  }, [
    viewStage,
    selectedCamId,
    playheadIndex,
    zoomLevel,
    panOffset,
    showInspectionCircle,
    circlePos,
    circleRadius,
    selectedRegion,
    bufferLengths,
  ]);

  // Actualizar mini-preview de la parte seleccionada cuando el usuario selecciona zona o confirma círculo
  const hasSelectedErrorPart =
    Boolean(selectedRegion && selectedRegion.w >= 24 && selectedRegion.h >= 16) ||
    showInspectionCircle ||
    selectionConfirmed;

  useEffect(() => {
    if (viewStage !== 'general' || !hasSelectedErrorPart) {
      return;
    }
    const timer = setTimeout(() => {
      const url = buildSelectedPartDataUrl();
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
    circlePos,
    circleRadius,
    buildSelectedPartDataUrl,
  ]);

  // 4. Reproducción en cámara lenta
  useEffect(() => {
    if (!isPlaying) return;
    const total = (buffersRef.current[selectedCamId] || []).length;
    if (total === 0) return;

    const frameInterval = Math.max(20, Math.round(250 / (playbackSpeed * 4)));
    const timer = setInterval(() => {
      setPlayheadIndex((prev) => {
        const next = prev + 1;
        return next >= total ? total - 1 : next;
      });
    }, frameInterval);

    return () => clearInterval(timer);
  }, [isPlaying, playbackSpeed, selectedCamId, bufferLengths]);

  useEffect(() => {
    const total = (buffersRef.current[selectedCamId] || []).length;
    if (total > 0 && isPlaying && playheadIndex >= total - 2) {
      setPlayheadIndex(total - 1);
    }
  }, [bufferLengths, selectedCamId, isPlaying, playheadIndex]);

  const getSelectedCameraInfo = () => {
    const added = addedCameras.find((c) => c.id === selectedCamId);
    if (added) {
      return { label: added.label, peerId: added.peerId };
    }
    const preset = CHALLENGE_SECTIONS.find((p) => p.id === selectedCamId);
    return { label: preset ? `${preset.label} · Principal` : selectedCamId.toUpperCase(), peerId: undefined };
  };

  // Enviar la parte seleccionada del desafío al EN VIVO (TV Overlay y Cloud)
  const handleBroadcastChallenge = (activate: boolean) => {
    if (activate && !hasSelectedErrorPart) return;
    setIsLiveBroadcast(activate);
    const reqTeam = requestingTeamId === teamA.id ? teamA : teamB;
    const currentFrame = activate ? buildSelectedPartDataUrl() : undefined;
    const camInfo = getSelectedCameraInfo();

    const challengePayload: VarChallengeState = {
      isActive: activate,
      requestingTeamId: reqTeam.id,
      requestingTeamName: reqTeam.name,
      challengeType,
      challengeLabel,
      sectionId: activeSectionId,
      cameraAngle: selectedCamId,
      cameraLabel: camInfo.label,
      assignedWirelessPeerId: camInfo.peerId,
      replayDataUrl: currentFrame,
      selectedRegion: selectedRegion || null,
      verdict: activate ? verdict : null,
      slowMoSpeed: playbackSpeed,
      replayFrameIndex: playheadIndex,
      simulatedIn: hawkEyeIn,
      updatedAt: Date.now(),
    };

    if (onUpdateMatch) {
      onUpdateMatch({
        varChallenge: challengePayload,
      });
    }
  };

  const handleSetVerdict = (newVerdict: VarChallengeState['verdict']) => {
    setVerdict(newVerdict);
    const currentFrame = buildSelectedPartDataUrl();
    const camInfo = getSelectedCameraInfo();

    if (isLiveBroadcast && onUpdateMatch) {
      onUpdateMatch({
        varChallenge: {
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
          selectedRegion: selectedRegion || null,
          verdict: newVerdict,
          slowMoSpeed: playbackSpeed,
          replayFrameIndex: playheadIndex,
          simulatedIn: hawkEyeIn,
          updatedAt: Date.now(),
        },
      });
    }
  };

  const getCanvasPoint = (clientX: number, clientY: number) => {
    const rect = previewCanvasRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const x = Math.max(0, Math.min(640, Math.round(((clientX - rect.left) * 640) / rect.width)));
    const y = Math.max(0, Math.min(360, Math.round(((clientY - rect.top) * 360) / rect.height)));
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
    } else if (interactionMode === 'pan') {
      const rect = previewCanvasRef.current?.getBoundingClientRect();
      const scale = rect ? 640 / rect.width : 1;
      const dx = (clientX - dragStart.x) * scale;
      const dy = (clientY - dragStart.y) * scale;
      setPanOffset((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
      setDragStart({ x: clientX, y: clientY });
    }
  };

  const handleCanvasPointerUp = () => {
    setIsDragging(false);
    if (interactionMode === 'select') {
      selectionStartRef.current = null;
      setSelectedRegion((prev) => {
        if (!prev || prev.w < 24 || prev.h < 16) return null;
        return prev;
      });
    }
  };

  const totalFrames = (buffersRef.current[selectedCamId] || []).length;
  const currentSecondsFromLive = totalFrames > 0 ? Math.round((totalFrames - 1 - playheadIndex) * 0.25) : 0;
  const activeSectionDef = CHALLENGE_SECTIONS.find((s) => s.id === activeSectionId) || CHALLENGE_SECTIONS[0];
  const activeSectionCameras = getCamerasForSection(activeSectionId);

  return (
    <div className="bg-[#0b101d] border border-cyan-500/35 rounded-2xl p-4 md:p-6 text-white shadow-2xl flex flex-col gap-4">
      {/* Videos ocultos para captura de búfer en tiempo real */}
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
            muted
            playsInline
            autoPlay
            className="hidden"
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
                Búfer 5 min ({Math.round(totalFrames * 0.25)}s)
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

        <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
          {viewStage === 'general' && (
            <button
              type="button"
              onClick={() => setViewStage('sections')}
              className="bg-slate-800 hover:bg-slate-700 text-cyan-300 px-3.5 py-2 rounded-xl font-bold text-xs border border-white/10 transition min-h-[38px] whitespace-nowrap shrink-0"
            >
              ← Volver a Secciones
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="bg-red-500/20 hover:bg-red-500 text-red-300 hover:text-white px-3.5 py-2 rounded-xl font-bold text-xs border border-red-500/30 transition min-h-[38px] whitespace-nowrap shrink-0"
            >
              ✕ Cerrar
            </button>
          )}
        </div>
      </div>

      {/* ETAPA 1: SECCIONES DEL DESAFÍO (Cada sección administra y agrega sus propias cámaras) */}
      {viewStage === 'sections' && (
        <div className="space-y-4">
          <div className="text-xs text-slate-300 bg-slate-900/60 border border-white/10 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span>
              Agrega cámaras dentro de cada sección del desafío (por ejemplo 4 cámaras en <strong>Red / Ataque</strong> o 2 en <strong>Línea de Saque</strong>). Haz clic en cualquier cámara para abrir la <strong>Pantalla General</strong> de revisión.
            </span>
            {isLiveBroadcast && (
              <button
                type="button"
                onClick={() => handleBroadcastChallenge(false)}
                className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-bold whitespace-nowrap shrink-0"
              >
                ⏹️ Detener Desafío en Vivo
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {CHALLENGE_SECTIONS.map((sec) => {
              const secCameras = getCamerasForSection(sec.id);
              const isActiveSec = activeSectionId === sec.id;
              return (
                <section
                  key={sec.id}
                  className={`rounded-2xl border p-4 flex flex-col gap-3 transition-colors ${
                    isActiveSec
                      ? 'bg-[#0E1629] border-cyan-500/45'
                      : 'bg-slate-900/55 border-white/10'
                  }`}
                >
                  {/* Encabezado de Sección con botón propio para agregar más cámaras */}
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
                          {secCameras.length}/{sec.recommendedCount} cámaras
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => openAddCameraForSection(sec.id)}
                      className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-black whitespace-nowrap shrink-0 transition"
                    >
                      ➕ Cámara
                    </button>
                  </div>

                  {/* Cuadrícula de cámaras dentro de ESTA sección */}
                  <div className="grid grid-cols-2 gap-2.5">
                    {secCameras.map((cam, idx) => {
                      const frames = buffersRef.current[cam.id] || [];
                      const latestUrl = frames.length > 0 ? frames[frames.length - 1]?.dataUrl : undefined;
                      const isCurrentSelected = selectedCamId === cam.id;
                      const isRealStream = 'stream' in cam && Boolean(cam.stream);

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
                            {isRealStream && 'stream' in cam && cam.stream ? (
                              <video
                                ref={(el) => {
                                  if (el && el.srcObject !== cam.stream) {
                                    el.srcObject = cam.stream!;
                                    el.play().catch(() => {});
                                  }
                                }}
                                muted
                                playsInline
                                autoPlay
                                className="w-full h-full object-cover"
                              />
                            ) : latestUrl ? (
                              <img
                                src={latestUrl}
                                alt={cam.label}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span className="text-xs text-slate-500 font-mono">Iniciando...</span>
                            )}

                            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/30 opacity-90 group-hover:opacity-75 transition" />

                            <div className="absolute bottom-1.5 left-2 right-2 flex items-center justify-between gap-1">
                              <span className="text-[10px] font-bold text-white truncate">
                                {idx + 1}. {cam.label}
                              </span>
                              <span className="text-[9px] font-mono text-cyan-300 shrink-0">
                                Abrir →
                              </span>
                            </div>

                            {cam.kind !== 'builtin' && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRemoveCamera(cam.id);
                                }}
                                className="absolute top-1.5 right-1.5 w-6 h-6 rounded-md bg-black/75 hover:bg-red-600 text-slate-200 hover:text-white text-[10px] font-bold flex items-center justify-center"
                                title="Quitar cámara"
                              >
                                ✕
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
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
                {activeSectionDef.icon} {activeSectionDef.label}:
              </span>
              {activeSectionCameras.map((cam, idx) => (
                <button
                  key={cam.id}
                  type="button"
                  onClick={() => handleSelectCameraToGeneral(cam.id, activeSectionId, cam.label)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap shrink-0 ${
                    selectedCamId === cam.id
                      ? 'bg-cyan-500 text-slate-950'
                      : 'bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700'
                  }`}
                >
                  {idx + 1}. {cam.label}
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

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 bg-black/60 p-1 rounded-xl border border-white/10">
                {[1, 1.5, 2, 3, 4].map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => setZoomLevel(z)}
                    className={`px-2 py-1 rounded text-[10px] font-black transition ${
                      zoomLevel === z ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {z}x
                  </button>
                ))}
              </div>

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
          <div
            className={`relative rounded-2xl overflow-hidden border-2 border-white/15 bg-black aspect-video max-h-[420px] shadow-2xl flex items-center justify-center select-none ${
              interactionMode === 'circle' || interactionMode === 'select'
                ? 'cursor-crosshair'
                : isDragging
                  ? 'cursor-grabbing'
                  : 'cursor-grab'
            }`}
            onMouseDown={(e) => handleCanvasPointerDown(e.clientX, e.clientY)}
            onMouseMove={(e) => handleCanvasPointerMove(e.clientX, e.clientY)}
            onMouseUp={handleCanvasPointerUp}
            onMouseLeave={handleCanvasPointerUp}
            onTouchStart={(e) => {
              const t = e.touches[0];
              if (t) handleCanvasPointerDown(t.clientX, t.clientY);
            }}
            onTouchMove={(e) => {
              const t = e.touches[0];
              if (t) handleCanvasPointerMove(t.clientX, t.clientY);
            }}
            onTouchEnd={handleCanvasPointerUp}
          >
            <canvas
              ref={previewCanvasRef}
              width={640}
              height={360}
              className="w-full h-full object-contain pointer-events-none"
            />

            {isLiveBroadcast && (
              <div className="absolute top-3 left-3 bg-red-600 text-white font-black text-[10px] px-3 py-1 rounded-lg uppercase tracking-widest border border-red-400 flex items-center gap-1.5 z-20 pointer-events-none">
                TRANSMITIENDO PARTE SELECCIONADA EN VIVO
              </div>
            )}

            {tournament?.logoUrl && (
              <div className="absolute top-3 right-3 z-20 pointer-events-none">
                <img src={tournament.logoUrl} alt="Torneo" className="h-10 md:h-12 object-contain" />
              </div>
            )}

            {activeSectionId === 'halcon' && (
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

            <div className="absolute bottom-2.5 right-2.5 z-20 pointer-events-none bg-black/75 px-2.5 py-1 rounded-lg border border-white/10 text-[10px] font-mono text-slate-200">
              {interactionMode === 'select'
                ? 'Arrastra sobre la pantalla para seleccionar la parte del error'
                : interactionMode === 'circle'
                  ? 'Haz clic donde ocurrió el error'
                  : `Zoom ${zoomLevel}x · Arrastra para mover`}
            </div>
          </div>

          {/* Barra de Tiempo del Búfer de 5 Minutos */}
          <div className="bg-slate-950/80 p-3.5 rounded-2xl border border-white/10 flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 font-mono">
                <span className="text-slate-400">Posición:</span>
                <span className="font-bold text-cyan-300">
                  {currentSecondsFromLive === 0 ? 'EN VIVO (0s)' : `-${currentSecondsFromLive}s antes`}
                </span>
              </div>
              <span className="text-[10px] text-slate-400 font-mono">Búfer 5 Minutos</span>
            </div>

            <input
              type="range"
              min={0}
              max={Math.max(1, totalFrames - 1)}
              value={playheadIndex}
              onChange={(e) => {
                setIsPlaying(false);
                setPlayheadIndex(parseInt(e.target.value));
              }}
              className="w-full accent-cyan-400 cursor-pointer h-2 bg-slate-800 rounded-lg"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setIsPlaying(!isPlaying)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider ${
                    isPlaying ? 'bg-amber-500 text-slate-950' : 'bg-green-500 text-slate-950'
                  }`}
                >
                  {isPlaying ? '⏸️ Pausar' : '▶️ Reproducir'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setPlayheadIndex((prev) => Math.max(0, prev - 1));
                  }}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-200 px-2.5 py-1.5 rounded-xl text-xs font-mono font-bold"
                >
                  ◀ 1 Frame
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setPlayheadIndex((prev) => Math.min(totalFrames - 1, prev + 1));
                  }}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-200 px-2.5 py-1.5 rounded-xl text-xs font-mono font-bold"
                >
                  ▶ 1 Frame
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlayheadIndex(Math.max(0, totalFrames - 1));
                    setIsPlaying(true);
                  }}
                  className="bg-slate-800 hover:bg-slate-700 text-cyan-300 px-2.5 py-1.5 rounded-xl text-xs font-bold"
                >
                  ⏱️ Ir al En Vivo
                </button>
              </div>

              <div className="flex items-center gap-1">
                <span className="text-[10px] font-bold text-slate-400 uppercase mr-1">Velocidad:</span>
                {[
                  { val: 0.1, label: '0.1x' },
                  { val: 0.25, label: '0.25x' },
                  { val: 0.5, label: '0.5x' },
                  { val: 0.75, label: '0.75x' },
                  { val: 1.0, label: '1.0x' },
                ].map((spd) => (
                  <button
                    key={spd.val}
                    type="button"
                    onClick={() => setPlaybackSpeed(spd.val)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-mono font-black ${
                      playbackSpeed === spd.val
                        ? 'bg-cyan-500 text-slate-950'
                        : 'bg-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    {spd.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Detalles del Desafío + Parte Seleccionada y Envío al En Vivo */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 bg-slate-900/60 p-4 rounded-2xl border border-white/10">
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
                      className={`p-2 rounded-xl text-xs font-black uppercase truncate border transition ${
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
                      className={`p-2 rounded-xl text-xs font-black uppercase truncate border transition ${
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
                    className="bg-black/60 border border-white/15 rounded-xl p-2 text-xs text-white outline-none focus:border-cyan-400"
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
                      className={`p-2 rounded-xl text-xs font-black uppercase border transition ${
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
                  <div className="rounded-xl border border-dashed border-amber-400/40 bg-amber-950/20 p-3 text-xs text-amber-200 space-y-2">
                    <p className="leading-relaxed">
                      Primero selecciona dónde ocurrió el error en la pantalla general (usando <strong>✂️ Seleccionar Parte</strong> o <strong>🎯 Marcar Error</strong>) antes de enviar al en vivo.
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
                {!isLiveBroadcast ? (
                  <button
                    type="button"
                    disabled={!hasSelectedErrorPart}
                    onClick={() => handleBroadcastChallenge(true)}
                    className={`w-full font-black text-xs py-3 rounded-xl uppercase tracking-wider transition ${
                      hasSelectedErrorPart
                        ? 'bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white shadow-lg shadow-red-600/30'
                        : 'bg-slate-800 text-slate-500 cursor-not-allowed border border-white/5'
                    }`}
                  >
                    📡 Enviar Parte Seleccionada al En Vivo (TV)
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleBroadcastChallenge(false)}
                    className="w-full bg-slate-700 hover:bg-slate-600 text-white font-black text-xs py-3 rounded-xl uppercase tracking-wider border border-white/20 transition"
                  >
                    ⏹️ Finalizar Desafío y Volver al Partido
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
        const secCameras = getCamerasForSection(modalSectionId);
        const directUrl = getVarDirectUrl(
          match.matchId,
          modalSectionId,
          newCameraName.trim() || `${secDef.label} - Cám ${secCameras.length + 1}`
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
                  {secDef.shortDesc} · Cámaras actuales en esta sección: {secCameras.length}
                </p>
              </div>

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

              {/* Celular inalámbrico por QR */}
              <div className="bg-black/60 p-4 rounded-2xl flex flex-col items-center gap-3 border border-white/10">
                <div className="bg-white p-3 rounded-2xl shadow-xl">
                  <QRCodeSVG value={directUrl} size={140} />
                </div>
                <p className="text-[11px] text-slate-400 text-center">
                  Escanea este QR desde otro celular para conectarlo directo a <strong>{secDef.label}</strong>.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    if (navigator.clipboard) {
                      navigator.clipboard.writeText(directUrl);
                      setCopiedLink(true);
                      setTimeout(() => setCopiedLink(false), 2000);
                    }
                  }}
                  className="w-full bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold py-2.5 rounded-xl uppercase transition border border-white/10"
                >
                  {copiedLink ? '✅ Enlace Copiado' : '📋 Copiar Enlace de Cámara'}
                </button>
              </div>

              {/* Cámara USB / Captura / Ángulo adicional */}
              <div className="bg-black/40 p-3.5 rounded-2xl border border-white/10 space-y-2.5">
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
                {cameraModalError && <p className="text-[11px] text-rose-400 font-bold">{cameraModalError}</p>}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={handleAddUsbCamera}
                    className="bg-white/10 hover:bg-white/20 text-white text-xs font-bold py-2.5 px-2 rounded-xl uppercase transition"
                  >
                    📷 Cámara USB
                  </button>
                  <button
                    type="button"
                    onClick={handleAddScreenCamera}
                    className="bg-white/10 hover:bg-white/20 text-white text-xs font-bold py-2.5 px-2 rounded-xl uppercase transition"
                  >
                    🖥️ Captura Ventana
                  </button>
                  <button
                    type="button"
                    onClick={handleAddVirtualCamera}
                    className="bg-white/10 hover:bg-white/20 text-cyan-300 text-xs font-bold py-2.5 px-2 rounded-xl uppercase transition"
                  >
                    🎥 Ángulo Extra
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
    </div>
  );
};
