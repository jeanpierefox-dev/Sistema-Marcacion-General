import React, { useEffect, useRef, useState } from 'react';
import {
  HighlightBroadcastState,
  HighlightCategory,
  LiveMatchState,
  Team,
} from '../types';
import {
  clearHighlightVideoFromRelay,
  uploadHighlightVideoToRelay,
} from '../services/cloud';

export const HIGHLIGHT_CATEGORIES: {
  id: HighlightCategory;
  label: string;
  shortLabel: string;
  icon: string;
  badgeClass: string;
  buttonActiveClass: string;
}[] = [
  {
    id: 'monster_block',
    label: 'MONSTER BLOCK',
    shortLabel: 'Monster Block',
    icon: '🧱',
    badgeClass: 'from-red-600 via-orange-600 to-amber-500 border-amber-300 text-white',
    buttonActiveClass: 'bg-gradient-to-r from-red-600 to-orange-500 text-white border-amber-300 shadow-lg shadow-orange-600/30',
  },
  {
    id: 'jugada_buena',
    label: 'JUGADA BUENA',
    shortLabel: 'Jugada Buena',
    icon: '🔥',
    badgeClass: 'from-emerald-600 via-teal-500 to-cyan-500 border-emerald-200 text-slate-950',
    buttonActiveClass: 'bg-gradient-to-r from-emerald-500 to-cyan-400 text-slate-950 border-emerald-200 shadow-lg shadow-emerald-500/30',
  },
  {
    id: 'super_remate',
    label: 'SUPER REMATE',
    shortLabel: 'Super Remate',
    icon: '⚡',
    badgeClass: 'from-amber-500 via-yellow-400 to-orange-500 border-yellow-200 text-slate-950',
    buttonActiveClass: 'bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950 border-yellow-200 shadow-lg shadow-amber-500/30',
  },
  {
    id: 'defensa_epica',
    label: 'DEFENSA ÉPICA',
    shortLabel: 'Defensa Épica',
    icon: '🛡️',
    badgeClass: 'from-blue-600 via-cyan-500 to-sky-400 border-cyan-200 text-white',
    buttonActiveClass: 'bg-gradient-to-r from-blue-600 to-cyan-500 text-white border-cyan-200 shadow-lg shadow-blue-500/30',
  },
  {
    id: 'ace_imparable',
    label: 'ACE IMPARABLE',
    shortLabel: 'Ace Imparable',
    icon: '🎯',
    badgeClass: 'from-purple-600 via-fuchsia-500 to-pink-500 border-pink-200 text-white',
    buttonActiveClass: 'bg-gradient-to-r from-purple-600 to-pink-500 text-white border-pink-200 shadow-lg shadow-purple-500/30',
  },
];

const formatSec = (sec: number): string => {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

const pickWebmMimeType = (): string => {
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(c)) {
      return c;
    }
  }
  return '';
};

interface HighlightPickerModalProps {
  match: LiveMatchState;
  teamA: Team;
  teamB: Team;
  onUpdateMatch?: (updates: Partial<LiveMatchState>) => void;
  onClose: () => void;
  onSaveBlobToPC?: (blob: Blob, filename: string) => Promise<void>;
}

export const HighlightPickerModal: React.FC<HighlightPickerModalProps> = ({
  match,
  teamA,
  teamB,
  onUpdateMatch,
  onClose,
  onSaveBlobToPC,
}) => {
  const [category, setCategory] = useState<HighlightCategory>(
    match.highlightBroadcast?.category || 'monster_block'
  );
  const [selectedTeamId, setSelectedTeamId] = useState<string>(
    match.highlightBroadcast?.teamId || teamA.id
  );
  const [customTitle, setCustomTitle] = useState<string>(
    match.highlightBroadcast?.title || ''
  );
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(
    match.highlightBroadcast?.playbackSpeed || 1
  );
  const [loopClip, setLoopClip] = useState<boolean>(true);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [durationSec, setDurationSec] = useState<number>(0);
  const [currentSec, setCurrentSec] = useState<number>(0);
  const [trimStartSec, setTrimStartSec] = useState<number | null>(null);
  const [trimEndSec, setTrimEndSec] = useState<number | null>(null);

  const [isSending, setIsSending] = useState<boolean>(false);
  const [isTrimmingExport, setIsTrimmingExport] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.playbackRate = playbackSpeed;
  }, [playbackSpeed, previewUrl]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const nextUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(nextUrl);
    setTrimStartSec(null);
    setTrimEndSec(null);
    setCurrentSec(0);
    setDurationSec(0);
    setErrorMsg(null);
    setStatusMsg(null);
  };

  // Trims the selected range from a large PC video into a lightweight horizontal 16:9 .webm blob
  const renderTrimmedWebmBlob = async (): Promise<Blob | null> => {
    if (!previewUrl) return null;
    if (typeof MediaRecorder === 'undefined') {
      throw new Error('Tu navegador no soporta recorte automático de video.');
    }

    const srcVideo = document.createElement('video');
    srcVideo.src = previewUrl;
    srcVideo.muted = true;
    srcVideo.playsInline = true;
    srcVideo.preload = 'auto';

    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('No se pudo leer el video.')), 10000);
      srcVideo.onloadedmetadata = () => {
        clearTimeout(t);
        resolve();
      };
      srcVideo.onerror = () => {
        clearTimeout(t);
        reject(new Error('Formato de video no compatible.'));
      };
    });

    const safeDuration =
      Number.isFinite(srcVideo.duration) && srcVideo.duration > 0
        ? srcVideo.duration
        : Number.isFinite(durationSec) && durationSec > 0
          ? durationSec
          : 0;
    const rawStart = Math.max(0, trimStartSec ?? 0);
    const computedEnd =
      trimEndSec !== null
        ? trimEndSec
        : safeDuration > rawStart + 0.5
          ? Math.min(safeDuration, rawStart + 15)
          : rawStart + 10;
    const end = Math.max(rawStart + 0.5, safeDuration > 0 ? Math.min(safeDuration, computedEnd) : computedEnd);
    const start = Math.min(rawStart, Math.max(0, end - 0.5));

    if (end - start < 0.35) {
      throw new Error('Marca un tramo válido (mínimo 0.5 segundos).');
    }
    if (end - start > 60) {
      throw new Error('Para envío rápido en vivo, recorta un tramo menor a 60 segundos.');
    }

    const vw = srcVideo.videoWidth || 1280;
    const vh = srcVideo.videoHeight || 720;
    const outW = 1280;
    const outH = 720;
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Error al preparar el lienzo horizontal.');

    const drawFit = () => {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, outW, outH);
      const scale = Math.min(outW / vw, outH / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      ctx.drawImage(srcVideo, (outW - dw) / 2, (outH - dh) / 2, dw, dh);
    };

    srcVideo.currentTime = start;
    await new Promise<void>((resolve) => {
      let resolved = false;
      const finishSeek = () => {
        if (resolved) return;
        resolved = true;
        resolve();
      };
      srcVideo.onseeked = finishSeek;
      setTimeout(finishSeek, 700);
    });
    drawFit();

    const stream = canvas.captureStream(24);
    const mimeType = pickWebmMimeType();
    const recorder = mimeType
      ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_200_000 })
      : new MediaRecorder(stream);
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const donePromise = new Promise<Blob>((resolve, reject) => {
      recorder.onerror = () => reject(new Error('Error al codificar el tramo de video.'));
      recorder.onstop = () => {
        const out = new Blob(chunks, { type: mimeType || 'video/webm' });
        if (out.size === 0) {
          reject(new Error('El recorte quedó vacío. Intenta reproducir el video un instante y vuelve a intentar.'));
          return;
        }
        resolve(out);
      };
    });

    recorder.start(150);
    srcVideo.playbackRate = 1;
    await srcVideo.play().catch(() => {});

    let rafId = 0;
    let drawInterval: ReturnType<typeof setInterval> | null = null;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const tick = () => {
        drawFit();
        if (srcVideo.currentTime >= end || srcVideo.ended) {
          done();
          return;
        }
        rafId = requestAnimationFrame(tick);
      };
      drawInterval = setInterval(() => {
        drawFit();
        if (srcVideo.currentTime >= end || srcVideo.ended) {
          done();
        }
      }, 33);
      rafId = requestAnimationFrame(tick);
      setTimeout(done, Math.ceil((end - start) * 1000) + 1500);
    });

    cancelAnimationFrame(rafId);
    if (drawInterval) clearInterval(drawInterval);
    srcVideo.pause();
    try {
      recorder.requestData();
    } catch {}
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    stream.getTracks().forEach((tr) => tr.stop());
    const blob = await donePromise;
    return blob;
  };

  const handleSaveTrimmedToPC = async () => {
    if (!selectedFile) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setIsTrimmingExport(true);
    try {
      const blob = await renderTrimmedWebmBlob();
      if (!blob) throw new Error('No se pudo generar el clip.');
      const cat = HIGHLIGHT_CATEGORIES.find((c) => c.id === category);
      const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
      const filename = `${cat?.id || 'jugada'}_Set${match.currentSet}_${stamp}.webm`;
      if (onSaveBlobToPC) {
        await onSaveBlobToPC(blob, filename);
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      }
      setStatusMsg(`✅ Guardado en tu PC: ${filename} (${(blob.size / (1024 * 1024)).toFixed(1)} MB)`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error al guardar el recorte en tu PC.');
    } finally {
      setIsTrimmingExport(false);
    }
  };

  const handleSendLiveToTV = async () => {
    if (!selectedFile) {
      setErrorMsg('Primero busca un video desde tu PC.');
      return;
    }
    setErrorMsg(null);
    setStatusMsg('Preparando jugada para transmisión en vivo...');
    setIsSending(true);

    try {
      const MAX_DIRECT_BYTES = 90 * 1024 * 1024;
      const needsTrimExtract =
        selectedFile.size > MAX_DIRECT_BYTES && (trimStartSec !== null || trimEndSec !== null);
      let blobToSend: Blob = selectedFile;
      let finalFileName = selectedFile.name;
      let finalTrimStart = trimStartSec ?? undefined;
      let finalTrimEnd = trimEndSec ?? undefined;

      if (needsTrimExtract) {
        setStatusMsg('Recortando tramo ligero en horizontal 16:9 para enviarlo en vivo...');
        const trimmed = await renderTrimmedWebmBlob();
        if (!trimmed) throw new Error('No se pudo recortar el video.');
        blobToSend = trimmed;
        finalFileName = `${category}_${Date.now()}.webm`;
        finalTrimStart = undefined;
        finalTrimEnd = undefined;
      } else if (selectedFile.size > MAX_DIRECT_BYTES) {
        throw new Error(
          'El video supera 90 MB. Marca "Inicio" y "Fin" de la jugada para enviar solo ese tramo en vivo.'
        );
      }

      const highlightId = `hl_${Date.now()}`;
      setStatusMsg('⏳ Enviando video a TV (0%)...');
      const uploadRes = await uploadHighlightVideoToRelay(match.matchId, blobToSend, {
        highlightId,
        fileName: finalFileName,
        onProgress: (pct) => {
          setStatusMsg(`⏳ Enviando video a TV (${pct}%)...`);
        },
      });
      if (!uploadRes.ok) {
        throw new Error(uploadRes.error || 'No se pudo enviar el video a la TV.');
      }

      const catObj = HIGHLIGHT_CATEGORIES.find((c) => c.id === category) || HIGHLIGHT_CATEGORIES[0];
      const teamObj =
        selectedTeamId === teamA.id ? teamA : selectedTeamId === teamB.id ? teamB : undefined;

      const payload: HighlightBroadcastState = {
        isActive: true,
        highlightId,
        category,
        categoryLabel: catObj.label,
        title: customTitle.trim() || undefined,
        teamId: teamObj?.id,
        teamName: teamObj?.name,
        fileName: finalFileName,
        trimStartSec: finalTrimStart,
        trimEndSec: finalTrimEnd,
        playbackSpeed,
        loop: loopClip,
        updatedAt: Date.now(),
      };

      onUpdateMatch?.({
        highlightBroadcast: payload,
      });
      setStatusMsg(`✅ ¡${catObj.label} enviado EN VIVO a la TV! (No ocupa espacio en la nube)`);
    } catch (err: any) {
      setStatusMsg(null);
      setErrorMsg(err?.message || 'Error al enviar la jugada a la TV.');
    } finally {
      setIsSending(false);
    }
  };

  const handleStopLiveHighlight = () => {
    clearHighlightVideoFromRelay(match.matchId);
    onUpdateMatch?.({
      highlightBroadcast: {
        isActive: false,
        highlightId: '',
        category,
        categoryLabel: '',
        playbackSpeed: 1,
        updatedAt: Date.now(),
      },
    });
    setStatusMsg('⏹️ Jugada retirada de la TV y memoria liberada.');
  };

  const isHighlightLive = Boolean(match.highlightBroadcast?.isActive);
  const fileSizeMb = selectedFile ? selectedFile.size / (1024 * 1024) : 0;

  return (
    <div className="fixed inset-0 z-[130] bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="w-full max-w-4xl rounded-3xl bg-[#0B1222] border border-orange-500/40 shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 bg-gradient-to-r from-[#1A0D12] via-[#13192D] to-[#0D1E2B] border-b border-white/10">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-amber-300">
              <span>🔥</span>
              <span>Desde PC · Sin ocupar espacio en el sistema</span>
            </div>
            <h3 className="text-base sm:text-lg font-black text-white uppercase tracking-tight truncate">
              Jugadas Buenas / Monster Block en Vivo
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-red-500 text-white font-black text-sm transition shrink-0"
          >
            ✕
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-4">
          {/* Category Picker */}
          <div className="space-y-1.5">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
              1. Elige el tipo de jugada emocionante
            </span>
            <div className="flex flex-wrap gap-2">
              {HIGHLIGHT_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-black uppercase border transition flex items-center gap-1.5 ${
                    category === cat.id
                      ? cat.buttonActiveClass
                      : 'bg-slate-900 text-slate-300 border-white/10 hover:border-white/30 hover:text-white'
                  }`}
                >
                  <span>{cat.icon}</span>
                  <span>{cat.shortLabel}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Team & Optional Title */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6 space-y-1">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Equipo Protagonista
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedTeamId(teamA.id)}
                  className={`px-2 py-2 rounded-xl text-[11px] font-black uppercase truncate border transition ${
                    selectedTeamId === teamA.id
                      ? 'bg-cyan-600 text-white border-cyan-300'
                      : 'bg-slate-900 text-slate-400 border-white/10 hover:text-white'
                  }`}
                >
                  {teamA.name}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedTeamId(teamB.id)}
                  className={`px-2 py-2 rounded-xl text-[11px] font-black uppercase truncate border transition ${
                    selectedTeamId === teamB.id
                      ? 'bg-rose-600 text-white border-rose-300'
                      : 'bg-slate-900 text-slate-400 border-white/10 hover:text-white'
                  }`}
                >
                  {teamB.name}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedTeamId('both')}
                  className={`px-2 py-2 rounded-xl text-[11px] font-black uppercase border transition ${
                    selectedTeamId === 'both'
                      ? 'bg-amber-400 text-slate-950 border-amber-200'
                      : 'bg-slate-900 text-slate-400 border-white/10 hover:text-white'
                  }`}
                >
                  General
                </button>
              </div>
            </div>
            <div className="sm:col-span-6 space-y-1">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Título / Nota (opcional)
              </span>
              <input
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="Ej: Bloqueo #12 · Punto decisivo"
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/15 text-xs text-white placeholder-slate-500 outline-none focus:border-amber-400"
              />
            </div>
          </div>

          {/* File Picker */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/75 border border-dashed border-cyan-500/40 rounded-2xl p-3.5">
            <div className="min-w-0">
              <div className="text-xs font-black text-white flex items-center gap-2">
                <span>📂</span>
                <span className="truncate">
                  {selectedFile
                    ? `${selectedFile.name} (${fileSizeMb.toFixed(1)} MB)`
                    : '2. Busca tu video guardado en la PC (.webm, .mp4, .mov)'}
                </span>
              </div>
              <p className="text-[10px] text-slate-400 mt-0.5">
                Puedes elegir un corte corto o una grabación de 5 min de un set y marcar el inicio/fin de la jugada.
              </p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black text-xs uppercase tracking-wider transition shrink-0"
            >
              📂 Buscar desde PC
            </button>
          </div>

          {/* Local Horizontal 16:9 Preview + Trim + Speed */}
          {previewUrl && (
            <div className="space-y-2.5 bg-black/50 p-3 rounded-2xl border border-white/10">
              <div className="relative w-full aspect-video bg-black rounded-xl overflow-hidden border border-white/15">
                <video
                  ref={videoRef}
                  src={previewUrl}
                  controls
                  playsInline
                  className="w-full h-full object-contain bg-black"
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    setDurationSec(Number.isFinite(v.duration) ? v.duration : 0);
                    v.playbackRate = playbackSpeed;
                  }}
                  onTimeUpdate={(e) => {
                    const v = e.currentTarget;
                    setCurrentSec(v.currentTime);
                    if (trimEndSec !== null && v.currentTime >= trimEndSec) {
                      if (loopClip) {
                        v.currentTime = trimStartSec ?? 0;
                        v.play().catch(() => {});
                      } else {
                        v.pause();
                      }
                    }
                  }}
                />
                {(() => {
                  const catObj = HIGHLIGHT_CATEGORIES.find((c) => c.id === category);
                  if (!catObj) return null;
                  return (
                    <div
                      className={`absolute top-2.5 left-2.5 pointer-events-none px-2.5 py-1 rounded-lg bg-gradient-to-r border text-[10px] font-black uppercase tracking-wider shadow-lg ${catObj.badgeClass}`}
                    >
                      {catObj.icon} {catObj.label}
                    </div>
                  );
                })()}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const t = videoRef.current?.currentTime ?? currentSec;
                      setTrimStartSec(t);
                      if (trimEndSec !== null && t >= trimEndSec) setTrimEndSec(null);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase border ${
                      trimStartSec !== null
                        ? 'bg-emerald-500 text-slate-950 border-emerald-300'
                        : 'bg-slate-800 text-emerald-300 border-emerald-500/30 hover:bg-slate-700'
                    }`}
                  >
                    ✂️ Inicio {trimStartSec !== null ? formatSec(trimStartSec) : ''}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const t = videoRef.current?.currentTime ?? currentSec;
                      setTrimEndSec(t);
                      if (trimStartSec !== null && t <= trimStartSec) setTrimStartSec(0);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase border ${
                      trimEndSec !== null
                        ? 'bg-cyan-500 text-slate-950 border-cyan-300'
                        : 'bg-slate-800 text-cyan-300 border-cyan-500/30 hover:bg-slate-700'
                    }`}
                  >
                    🏁 Fin {trimEndSec !== null ? formatSec(trimEndSec) : ''}
                  </button>
                  {(trimStartSec !== null || trimEndSec !== null) && (
                    <>
                      <button
                        type="button"
                        onClick={handleSaveTrimmedToPC}
                        disabled={isTrimmingExport}
                        className="px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase bg-indigo-500/25 hover:bg-indigo-500/40 text-indigo-200 border border-indigo-400/40 disabled:opacity-50"
                      >
                        {isTrimmingExport ? '⏳ Guardando...' : '💾 Guardar Tramo en PC'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTrimStartSec(null);
                          setTrimEndSec(null);
                        }}
                        className="px-2.5 py-1.5 rounded-lg text-[10px] font-bold bg-red-500/15 hover:bg-red-500/30 text-red-300"
                      >
                        ↺ Todo ({formatSec(durationSec)})
                      </button>
                    </>
                  )}
                </div>

                <label className="flex items-center gap-1.5 text-[10px] font-bold text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={loopClip}
                    onChange={(e) => setLoopClip(e.target.checked)}
                    className="accent-amber-400"
                  />
                  Repetir en bucle
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/10">
                <span className="text-[10px] font-bold uppercase text-slate-400">
                  Velocidad en Vivo:
                </span>
                <div className="flex flex-wrap gap-1">
                  {[
                    { val: 0.25, label: '0.25x' },
                    { val: 0.5, label: '0.5x' },
                    { val: 0.75, label: '0.75x' },
                    { val: 1, label: '1.0x Original' },
                    { val: 1.5, label: '1.5x' },
                    { val: 2, label: '2.0x' },
                  ].map((spd) => (
                    <button
                      key={spd.val}
                      type="button"
                      onClick={() => setPlaybackSpeed(spd.val)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-black transition ${
                        playbackSpeed === spd.val
                          ? 'bg-amber-400 text-slate-950'
                          : 'bg-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      {spd.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl bg-red-500/15 border border-red-500/40 px-3 py-2 text-xs text-red-200 font-bold">
              ⚠️ {errorMsg}
            </div>
          )}
          {statusMsg && (
            <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/40 px-3 py-2 text-xs text-emerald-200 font-bold">
              {statusMsg}
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {isHighlightLive ? (
              <button
                type="button"
                onClick={handleStopLiveHighlight}
                className="px-4 py-3 rounded-xl bg-slate-700 hover:bg-slate-600 text-white font-black text-xs uppercase tracking-wider border border-white/20 transition"
              >
                ⏹️ Quitar Jugada de TV
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs uppercase transition"
              >
                Cerrar
              </button>
            )}

            <button
              type="button"
              disabled={!selectedFile || isSending || isTrimmingExport}
              onClick={handleSendLiveToTV}
              className={`px-5 py-3 rounded-xl font-black text-xs uppercase tracking-wider transition ${
                selectedFile && !isSending && !isTrimmingExport
                  ? 'bg-gradient-to-r from-orange-500 via-red-600 to-rose-600 hover:brightness-110 text-white shadow-lg shadow-red-600/30'
                  : 'bg-slate-800 text-slate-500 cursor-not-allowed'
              }`}
            >
              {isSending ? '⏳ Enviando a TV...' : '📡 Enviar Jugada al En Vivo (TV)'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
