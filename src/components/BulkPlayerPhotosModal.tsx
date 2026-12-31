import React, { useMemo, useState } from 'react';
import { Player, Team } from '../types';
import { processUploadedImageFile } from '../utils/imageUtils';

interface BulkPlayerPhotosModalProps {
  team: Team;
  onSaveBatch: (teamId: string, photoUpdates: Record<string, string>) => void;
  onClose: () => void;
}

interface PendingPhotoEntry {
  key: string;
  fileName: string;
  url: string;
  playerId: string;
  matchReason: 'number' | 'name' | 'auto' | 'manual' | 'none';
  isGif: boolean;
  warning?: string;
}

const normalizeText = (s: string): string =>
  (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const matchFileToPlayer = (
  fileName: string,
  players: Player[],
  usedIds: Set<string>
): { playerId: string; reason: PendingPhotoEntry['matchReason'] } => {
  const baseName = fileName.replace(/\.[^.]+$/, '');
  const normFile = normalizeText(baseName);

  // 1. Exact jersey number match in filename (e.g., "10", "#10", "07-juan", "jugador_12")
  const numberTokens = baseName.match(/(?:^|[^0-9])#?(\d{1,2})(?=[^0-9]|$)/g) || [];
  for (const rawTok of numberTokens) {
    const numMatch = rawTok.match(/(\d{1,2})/);
    if (!numMatch) continue;
    const num = parseInt(numMatch[1], 10);
    const hit = players.find((p) => p.number === num && !usedIds.has(p.id));
    if (hit) return { playerId: hit.id, reason: 'number' };
  }

  // 2. Full or partial name match
  if (normFile.length >= 2) {
    const exactHit = players.find(
      (p) => !usedIds.has(p.id) && normalizeText(p.name) === normFile
    );
    if (exactHit) return { playerId: exactHit.id, reason: 'name' };

    const fileWords = normFile.split(' ').filter((w) => w.length >= 3);
    const partialHit = players.find((p) => {
      if (usedIds.has(p.id)) return false;
      const pNorm = normalizeText(p.name);
      if (!pNorm || pNorm.startsWith('jugador ')) return false;
      return (
        normFile.includes(pNorm) ||
        pNorm.includes(normFile) ||
        fileWords.some((w) => pNorm.split(' ').includes(w))
      );
    });
    if (partialHit) return { playerId: partialHit.id, reason: 'name' };
  }

  // 3. Fallback: assign to first unused player without a photo, then any unused player
  const withoutPhoto = players.find((p) => !usedIds.has(p.id) && !p.profile?.photoUrl);
  if (withoutPhoto) return { playerId: withoutPhoto.id, reason: 'auto' };
  const anyUnused = players.find((p) => !usedIds.has(p.id));
  if (anyUnused) return { playerId: anyUnused.id, reason: 'auto' };

  return { playerId: '', reason: 'none' };
};

export const BulkPlayerPhotosModal: React.FC<BulkPlayerPhotosModalProps> = ({
  team,
  onSaveBatch,
  onClose,
}) => {
  const players = useMemo(
    () => [...(team.players || [])].sort((a, b) => a.number - b.number),
    [team.players]
  );
  const [entries, setEntries] = useState<PendingPhotoEntry[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const photosReadyCount = useMemo(
    () => players.filter((p) => Boolean(p.profile?.photoUrl)).length,
    [players]
  );

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const files = Array.from(fileList);
    setErrorMsg(null);
    setStatusMsg(null);
    setIsProcessing(true);

    try {
      const usedIds = new Set<string>(entries.map((item) => item.playerId).filter(Boolean));
      const newEntries: PendingPhotoEntry[] = [];
      let skippedCount = 0;

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
          const result = await processUploadedImageFile(file, 320, 48000);
          const matched = matchFileToPlayer(file.name, players, usedIds);
          if (matched.playerId) usedIds.add(matched.playerId);
          newEntries.push({
            key: `${Date.now()}-${i}-${file.name}`,
            fileName: file.name,
            url: result.url,
            playerId: matched.playerId,
            matchReason: matched.reason,
            isGif: result.isGif,
            warning: result.warning,
          });
        } catch {
          skippedCount += 1;
        }
      }

      if (newEntries.length > 0) {
        setEntries((prev) => [...prev, ...newEntries]);
        setStatusMsg(
          `${newEntries.length} imagen${newEntries.length === 1 ? '' : 'es'} lista${
            newEntries.length === 1 ? '' : 's'
          } para asignar${skippedCount > 0 ? ` (${skippedCount} omitida)` : ''}.`
        );
      } else {
        setErrorMsg('No se pudo procesar ninguna de las imágenes seleccionadas.');
      }
    } finally {
      setIsProcessing(false);
      e.target.value = '';
    }
  };

  const handleAssignPlayer = (entryKey: string, playerId: string) => {
    setEntries((prev) =>
      prev.map((item) =>
        item.key === entryKey ? { ...item, playerId, matchReason: 'manual' } : item
      )
    );
  };

  const handleRemoveEntry = (entryKey: string) => {
    setEntries((prev) => prev.filter((item) => item.key !== entryKey));
  };

  const assignedUpdates = useMemo(() => {
    const map: Record<string, string> = {};
    entries.forEach((item) => {
      if (item.playerId && item.url) {
        map[item.playerId] = item.url;
      }
    });
    return map;
  }, [entries]);

  const assignedCount = Object.keys(assignedUpdates).length;

  const handleSave = () => {
    if (assignedCount === 0) {
      setErrorMsg('Asigna al menos una foto a un jugador antes de guardar.');
      return;
    }
    onSaveBatch(team.id, assignedUpdates);
    onClose();
  };

  const matchLabel = (reason: PendingPhotoEntry['matchReason']) => {
    if (reason === 'number') return 'Por dorsal';
    if (reason === 'name') return 'Por nombre';
    if (reason === 'manual') return 'Manual';
    if (reason === 'auto') return 'Sugerido';
    return 'Sin asignar';
  };

  return (
    <div className="fixed inset-0 bg-black/90 z-[130] flex items-center justify-center p-3 sm:p-6 overflow-y-auto backdrop-blur-md animate-in fade-in duration-200">
      <div className="bg-vnl-panel border border-white/20 rounded-2xl shadow-[0_0_50px_rgba(0,0,0,0.85)] w-full max-w-3xl flex flex-col max-h-[92vh] overflow-hidden">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-white/10 flex items-center justify-between gap-3 bg-black/40 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base sm:text-xl font-black text-white uppercase italic tracking-tight truncate">
              Cargar Fotos del Equipo
            </h2>
            <p className="text-[11px] text-slate-400 font-bold uppercase tracking-wider mt-0.5 truncate">
              {team.name} · {photosReadyCount}/{players.length} con foto actualmente
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-lg bg-white/5 hover:bg-white/15 text-slate-400 hover:text-white flex items-center justify-center text-lg font-bold transition shrink-0"
            aria-label="Cerrar"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          <label className="block w-full border-2 border-dashed border-cyan-400/45 hover:border-cyan-300 bg-cyan-950/20 hover:bg-cyan-950/35 rounded-2xl p-5 text-center cursor-pointer transition">
            <input
              type="file"
              accept="image/*,.gif,.webp,.avif,.png,.jpg,.jpeg"
              multiple
              className="hidden"
              onChange={handleFilesSelected}
              disabled={isProcessing}
            />
            <div className="text-2xl mb-1.5">{isProcessing ? '⏳' : '📸'}</div>
            <div className="text-sm font-black text-white uppercase tracking-wider">
              {isProcessing
                ? 'Optimizando imágenes...'
                : 'Seleccionar una o varias fotos de jugadores'}
            </div>
            <p className="text-[11px] text-slate-300/80 mt-1">
              Puedes subir todas las fotos juntas (PNG, JPG, WebP o GIF). Si el archivo lleva el dorsal o nombre (ej. <span className="font-mono text-cyan-300">10.png</span> o <span className="font-mono text-cyan-300">Aron.png</span>), se asigna solo.
            </p>
          </label>

          {statusMsg && (
            <div className="px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-xs font-bold">
              {statusMsg}
            </div>
          )}
          {errorMsg && (
            <div className="px-3 py-2 rounded-xl bg-red-500/15 border border-red-400/35 text-red-200 text-xs font-bold">
              {errorMsg}
            </div>
          )}

          {entries.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                <span>Imágenes seleccionadas ({entries.length})</span>
                <span className="text-cyan-300">{assignedCount} asignadas</span>
              </div>
              <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                {entries.map((entry) => (
                  <div
                    key={entry.key}
                    className="flex flex-col sm:flex-row sm:items-center gap-3 p-2.5 rounded-xl bg-black/35 border border-white/10"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-12 h-12 rounded-xl bg-slate-900 border border-white/15 overflow-hidden shrink-0 flex items-center justify-center">
                        <img
                          src={entry.url}
                          alt={entry.fileName}
                          className="w-full h-full object-contain object-bottom"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-white truncate">{entry.fileName}</div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="text-[10px] font-bold uppercase text-cyan-300/90">
                            {matchLabel(entry.matchReason)}
                          </span>
                          {entry.isGif && (
                            <span className="text-[10px] font-bold uppercase text-purple-300">
                              · GIF
                            </span>
                          )}
                          {entry.warning && (
                            <span className="text-[10px] text-amber-300 truncate max-w-[260px]">
                              · {entry.warning}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <select
                        value={entry.playerId}
                        onChange={(e) => handleAssignPlayer(entry.key, e.target.value)}
                        className="p-2 bg-slate-900 border border-white/20 text-white text-xs font-bold rounded-lg outline-none focus:border-cyan-400 max-w-[210px]"
                      >
                        <option value="">-- Sin asignar --</option>
                        {players.map((p) => (
                          <option key={p.id} value={p.id}>
                            #{p.number} {p.name} ({p.role})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleRemoveEntry(entry.key)}
                        className="w-8 h-8 rounded-lg bg-red-500/15 hover:bg-red-500/30 border border-red-400/30 text-red-300 flex items-center justify-center text-xs font-bold transition"
                        title="Quitar imagen"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Quick roster overview */}
          <div className="pt-2 border-t border-white/10">
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">
              Estado actual de la plantilla ({team.name})
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
              {players.map((p) => {
                const pendingUrl = assignedUpdates[p.id];
                const finalUrl = pendingUrl || p.profile?.photoUrl || '';
                return (
                  <div
                    key={p.id}
                    className={`flex items-center gap-2 p-1.5 rounded-lg border ${
                      pendingUrl
                        ? 'bg-emerald-950/35 border-emerald-400/45'
                        : finalUrl
                          ? 'bg-black/35 border-cyan-500/30'
                          : 'bg-black/25 border-white/10'
                    }`}
                  >
                    <div className="w-8 h-8 rounded-md bg-slate-900 overflow-hidden shrink-0 flex items-center justify-center text-[10px] font-black text-slate-300">
                      {finalUrl ? (
                        <img src={finalUrl} alt={p.name} className="w-full h-full object-cover object-top" />
                      ) : (
                        `#${p.number}`
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold text-white truncate">
                        #{p.number} {p.name.split(' ')[0]}
                      </div>
                      <div
                        className={`text-[9px] font-bold uppercase ${
                          pendingUrl
                            ? 'text-emerald-300'
                            : finalUrl
                              ? 'text-cyan-300'
                              : 'text-slate-500'
                        }`}
                      >
                        {pendingUrl ? 'Nueva' : finalUrl ? 'Con foto' : 'Sin foto'}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 sm:p-5 border-t border-white/10 bg-black/60 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-3 rounded-xl bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white font-bold uppercase text-xs tracking-wider transition min-h-[44px]"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={isProcessing || assignedCount === 0}
            className="px-6 py-3 rounded-xl bg-vnl-accent hover:bg-cyan-400 disabled:opacity-45 disabled:cursor-not-allowed text-black font-black uppercase text-xs tracking-wider transition shadow-[0_0_20px_rgba(6,182,212,0.35)] min-h-[44px]"
          >
            Guardar {assignedCount > 0 ? `(${assignedCount})` : 'Fotos'}
          </button>
        </div>
      </div>
    </div>
  );
};
