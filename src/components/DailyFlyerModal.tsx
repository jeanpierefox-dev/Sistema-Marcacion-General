import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Team, Tournament } from '../types';
import {
  downloadDailyFlyerImage,
  downloadGroupsFlyerImage,
  getSortedDayDates,
  getSortedTournamentGroups,
  renderDailyFlyerDataUrl,
  renderGroupsFlyerDataUrl,
  shareDailyFlyerImage,
  shareGroupsFlyerImage,
  sortFixturesForDay,
} from '../utils/fixtureExport';

interface DailyFlyerModalProps {
  tournament: Tournament;
  isAdmin: boolean;
  resolveTeam: (id: string, teams: Team[]) => { id: string; name: string; logoUrl?: string } | undefined;
  onUpdateMatchNumber: (tournamentId: string, fixtureId: string, matchNumber: number | undefined) => void;
  onUpdateMatchTime: (tournamentId: string, fixtureId: string, time: string) => void;
  onRenumberDay: (tournamentId: string, dateStr: string) => void;
  onRenumberAllDays: (tournamentId: string) => void;
  onClose: () => void;
}

const formatDayTabLabel = (dateStr: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  const day = String(d.getDate()).padStart(2, '0');
  const month = d.toLocaleString('es-ES', { month: 'short' }).replace('.', '').toUpperCase();
  return `${day} ${month}`;
};

export const DailyFlyerModal: React.FC<DailyFlyerModalProps> = ({
  tournament,
  isAdmin,
  resolveTeam,
  onUpdateMatchNumber,
  onUpdateMatchTime,
  onRenumberDay,
  onRenumberAllDays,
  onClose,
}) => {
  const resolveTeamRef = useRef(resolveTeam);
  resolveTeamRef.current = resolveTeam;

  const dayDates = useMemo(
    () => getSortedDayDates(tournament.fixtures || []),
    [tournament.fixtures]
  );
  const groups = useMemo(
    () => getSortedTournamentGroups(tournament),
    [tournament.groups]
  );

  const [mode, setMode] = useState<'daily' | 'groups'>(
    dayDates.length === 0 && groups.length > 0 ? 'groups' : 'daily'
  );
  const [selectedDate, setSelectedDate] = useState<string>(dayDates[0] || '');
  const [headline, setHeadline] = useState<string>('PROGRAMACIÓN OFICIAL');
  const [groupsHeadline, setGroupsHeadline] = useState<string>('CONFORMACIÓN OFICIAL');
  const [subtitle, setSubtitle] = useState<string>('');
  const [footerText, setFooterText] = useState<string>('');
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [shareMsg, setShareMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!dayDates.includes(selectedDate)) {
      setSelectedDate(dayDates[0] || '');
    }
  }, [dayDates, selectedDate]);

  const selectedDayIndex = Math.max(0, dayDates.indexOf(selectedDate));
  const dayMatches = useMemo(
    () => (selectedDate ? sortFixturesForDay(tournament.fixtures || [], selectedDate) : []),
    [tournament.fixtures, selectedDate]
  );

  // Live preview of the generated PNG flyer (daily fixture OR groups)
  useEffect(() => {
    if (mode === 'daily' && !selectedDate) {
      setPreviewUrl('');
      return;
    }
    if (mode === 'groups' && groups.length === 0) {
      setPreviewUrl('');
      return;
    }
    let cancelled = false;
    setIsGenerating(true);
    const timer = window.setTimeout(() => {
      const task =
        mode === 'groups'
          ? renderGroupsFlyerDataUrl(tournament, resolveTeamRef.current, {
              headline: groupsHeadline,
              subtitle,
              footerText,
              theme: 'broadcast',
            })
          : renderDailyFlyerDataUrl(tournament, selectedDate, selectedDayIndex, resolveTeamRef.current, {
              headline,
              subtitle,
              footerText,
              theme: 'broadcast',
            });
      task
        .then((url) => {
          if (!cancelled) setPreviewUrl(url);
        })
        .catch((err) => {
          console.error('Error generando vista previa del flyer:', err);
        })
        .finally(() => {
          if (!cancelled) setIsGenerating(false);
        });
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    mode,
    tournament,
    groups.length,
    selectedDate,
    selectedDayIndex,
    headline,
    groupsHeadline,
    subtitle,
    footerText,
  ]);

  const handleDownload = async () => {
    if (mode === 'daily' && !selectedDate) return;
    if (mode === 'groups' && groups.length === 0) return;
    setIsDownloading(true);
    setShareMsg(null);
    try {
      if (mode === 'groups') {
        await downloadGroupsFlyerImage(tournament, resolveTeam, {
          headline: groupsHeadline,
          subtitle,
          footerText,
          theme: 'broadcast',
        });
      } else {
        await downloadDailyFlyerImage(tournament, selectedDate, selectedDayIndex, resolveTeam, {
          headline,
          subtitle,
          footerText,
          theme: 'broadcast',
        });
      }
    } catch (err) {
      console.error('Error descargando flyer:', err);
    } finally {
      setIsDownloading(false);
    }
  };

  const handleShare = async () => {
    if (mode === 'daily' && !selectedDate) return;
    if (mode === 'groups' && groups.length === 0) return;
    setShareMsg(null);
    try {
      const ok =
        mode === 'groups'
          ? await shareGroupsFlyerImage(tournament, resolveTeam, {
              headline: groupsHeadline,
              subtitle,
              footerText,
              theme: 'broadcast',
            })
          : await shareDailyFlyerImage(tournament, selectedDate, selectedDayIndex, resolveTeam, {
              headline,
              subtitle,
              footerText,
              theme: 'broadcast',
            });
      if (!ok) {
        setShareMsg('Usa "Descargar" para enviarlo por WhatsApp desde este dispositivo.');
      }
    } catch {
      setShareMsg('No se pudo compartir automáticamente. Descarga el PNG para enviarlo.');
    }
  };

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const disableActions = mode === 'groups' ? groups.length === 0 : dayMatches.length === 0;

  return (
    <div className="fixed inset-0 bg-black/90 z-[130] flex items-center justify-center p-2 sm:p-5 backdrop-blur-md overflow-y-auto">
      <div className="bg-vnl-panel border border-white/20 rounded-2xl w-full max-w-6xl max-h-[94vh] flex flex-col shadow-[0_0_60px_rgba(6,182,212,0.22)] overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-white/10 bg-black/35">
          <div>
            <h3 className="text-lg sm:text-xl font-black text-white uppercase italic tracking-tight">
              Flyers del <span className="text-vnl-accent">Campeonato</span>
            </h3>
            <p className="text-[11px] text-slate-400">
              {mode === 'groups'
                ? 'Genera el flyer oficial de grupos con el mismo estilo visual del fixture para compartirlo con los equipos.'
                : isAdmin
                  ? 'Edita el número de partido (P1, P2, P3…) y la hora antes de descargar o enviar el flyer a los equipos.'
                  : 'Descarga la imagen de cada jornada para compartirla con los equipos.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {/* Mode switch: Flyer por Día vs Flyer de Grupos */}
            <div className="flex items-center bg-black/50 border border-white/15 rounded-xl p-1 gap-1">
              <button
                type="button"
                onClick={() => {
                  setMode('daily');
                  setShareMsg(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider transition ${
                  mode === 'daily'
                    ? 'bg-vnl-accent text-slate-950 shadow'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                📅 Por Día ({dayDates.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('groups');
                  setShareMsg(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider transition ${
                  mode === 'groups'
                    ? 'bg-amber-400 text-slate-950 shadow'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                🗂️ Grupos ({groups.length})
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white font-black flex items-center justify-center transition"
              aria-label="Cerrar"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Day Selector Tabs (only when in daily mode) */}
        {mode === 'daily' && dayDates.length > 0 && (
          <div className="flex items-center gap-2 px-4 sm:px-6 py-3 border-b border-white/10 overflow-x-auto bg-slate-950/60">
            {dayDates.map((dStr, idx) => {
              const count = sortFixturesForDay(tournament.fixtures || [], dStr).length;
              const active = dStr === selectedDate;
              return (
                <button
                  key={dStr}
                  type="button"
                  onClick={() => setSelectedDate(dStr)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-black uppercase tracking-wider whitespace-nowrap border transition ${
                    active
                      ? 'bg-amber-400 text-slate-950 border-amber-200 shadow-md'
                      : 'bg-white/5 hover:bg-white/10 text-slate-200 border-white/15'
                  }`}
                >
                  Día {idx + 1} · {formatDayTabLabel(dStr)} ({count}p)
                </button>
              );
            })}
          </div>
        )}

        {/* Content Grid */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-5 p-4 sm:p-6">
          {/* Left column: Editor */}
          <div className="lg:col-span-7 space-y-4">
            {/* Shared flyer header copy (Broadcast TV style) */}
            <div className="bg-black/35 border border-white/10 rounded-xl p-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">
                    Título
                  </label>
                  <input
                    type="text"
                    value={mode === 'groups' ? groupsHeadline : headline}
                    onChange={(e) =>
                      mode === 'groups'
                        ? setGroupsHeadline(e.target.value)
                        : setHeadline(e.target.value)
                    }
                    placeholder={mode === 'groups' ? 'CONFORMACIÓN OFICIAL' : 'PROGRAMACIÓN OFICIAL'}
                    className="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/15 focus:border-vnl-accent text-white text-xs font-bold outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">
                    Lugar / Sede
                  </label>
                  <input
                    type="text"
                    value={subtitle}
                    onChange={(e) => setSubtitle(e.target.value)}
                    placeholder="Coliseo Principal"
                    className="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/15 focus:border-vnl-accent text-white text-xs font-bold outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">
                    Pie / Organizador
                  </label>
                  <input
                    type="text"
                    value={footerText}
                    onChange={(e) => setFooterText(e.target.value)}
                    placeholder={mode === 'groups' ? 'Sorteo oficial' : 'Llegar 15 min antes'}
                    className="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/15 focus:border-vnl-accent text-white text-xs font-bold outline-none"
                  />
                </div>
              </div>
            </div>

            {mode === 'groups' ? (
              <div className="bg-black/35 border border-white/10 rounded-xl p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                  <span className="text-xs font-black text-amber-300 uppercase tracking-wider">
                    Grupos del Torneo ({groups.length})
                  </span>
                  <span className="text-[10px] font-bold text-slate-400">
                    Para mover equipos usa &ldquo;Editar Grupos&rdquo; en el Fixture
                  </span>
                </div>

                {groups.length === 0 ? (
                  <div className="py-10 text-center space-y-2">
                    <div className="text-xs font-bold text-slate-400">
                      Este torneo aún no tiene grupos definidos.
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Genera un fixture por Fase de Grupos o créalos manualmente con &ldquo;Editar Grupos&rdquo;.
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {groups.map((g) => (
                      <div
                        key={g.name}
                        className="bg-slate-950/75 border border-white/10 rounded-xl p-3 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                          <span className="text-xs font-black text-cyan-300 uppercase tracking-wider">
                            {g.name}
                          </span>
                          <span className="text-[10px] font-bold text-slate-400">
                            {g.teamIds.length} {g.teamIds.length === 1 ? 'equipo' : 'equipos'}
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {g.teamIds.map((tid) => {
                            const team = resolveTeam(tid, tournament.teams);
                            return (
                              <div
                                key={tid}
                                className="flex items-center gap-2.5 bg-black/40 border border-white/5 rounded-lg px-2.5 py-1.5"
                              >
                                {team?.logoUrl ? (
                                  <img
                                    src={team.logoUrl}
                                    alt=""
                                    className="w-7 h-7 object-contain shrink-0 rounded-md bg-white/5 p-0.5"
                                  />
                                ) : (
                                  <span className="w-7 h-7 rounded-md bg-white/10 text-[10px] font-black text-slate-300 flex items-center justify-center shrink-0">
                                    {(team?.name || 'TB').slice(0, 2).toUpperCase()}
                                  </span>
                                )}
                                <span className="text-xs font-extrabold text-white truncate">
                                  {team?.name || 'Por Definir'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              /* Match number & time list */
              <div className="bg-black/35 border border-white/10 rounded-xl p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                  <span className="text-xs font-black text-cyan-300 uppercase tracking-wider">
                    Partidos del Día {selectedDayIndex + 1} ({dayMatches.length})
                  </span>
                  {isAdmin && (
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => onRenumberDay(tournament.id, selectedDate)}
                        className="px-2.5 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/40 text-cyan-200 text-[10px] font-black uppercase transition"
                      >
                        🔢 Enumerar 1..{dayMatches.length} (Día)
                      </button>
                      <button
                        type="button"
                        onClick={() => onRenumberAllDays(tournament.id)}
                        className="px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/35 border border-indigo-400/40 text-indigo-200 text-[10px] font-black uppercase transition"
                      >
                        🔢 Enumerar Todo el Torneo
                      </button>
                    </div>
                  )}
                </div>

                {dayMatches.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 font-bold">
                    No hay partidos programados para este día.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {dayMatches.map((fix, idx) => {
                      const teamA = resolveTeam(fix.teamAId, tournament.teams);
                      const teamB = resolveTeam(fix.teamBId, tournament.teams);
                      const displayNum =
                        typeof fix.matchNumber === 'number' && fix.matchNumber > 0
                          ? fix.matchNumber
                          : idx + 1;

                      return (
                        <div
                          key={fix.id}
                          className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 bg-slate-950/75 border border-white/10 rounded-xl px-3 py-2.5"
                        >
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[10px] font-black text-slate-400 uppercase">P#</span>
                            {isAdmin ? (
                              <input
                                type="number"
                                min={1}
                                max={999}
                                value={fix.matchNumber ?? ''}
                                placeholder={String(displayNum)}
                                onChange={(e) => {
                                  const raw = e.target.value.trim();
                                  if (!raw) {
                                    onUpdateMatchNumber(tournament.id, fix.id, undefined);
                                    return;
                                  }
                                  const parsed = parseInt(raw, 10);
                                  if (Number.isFinite(parsed) && parsed >= 1) {
                                    onUpdateMatchNumber(tournament.id, fix.id, Math.min(999, parsed));
                                  }
                                }}
                                aria-label={`Número de partido ${teamA?.name || 'A'} vs ${teamB?.name || 'B'}`}
                                className="w-14 h-9 rounded-lg bg-black/60 border border-cyan-400/45 focus:border-vnl-accent text-cyan-200 font-black text-sm text-center outline-none"
                              />
                            ) : (
                              <span className="inline-flex items-center justify-center w-10 h-8 rounded-lg bg-cyan-500/20 border border-cyan-400/35 text-cyan-200 font-black text-xs">
                                P{displayNum}
                              </span>
                            )}
                          </div>

                          <div className="flex-1 min-w-[160px]">
                            <div className="text-[10px] font-black text-amber-300 uppercase tracking-wider leading-none mb-1">
                              {fix.group}
                            </div>
                            <div className="flex items-center gap-1.5 text-xs font-extrabold text-white truncate">
                              {teamA?.logoUrl && (
                                <img src={teamA.logoUrl} alt="" className="w-4 h-4 object-contain shrink-0" />
                              )}
                              <span className="truncate">{teamA?.name || 'Por Definir'}</span>
                              <span className="text-vnl-accent text-[10px] font-black px-0.5">VS</span>
                              {teamB?.logoUrl && (
                                <img src={teamB.logoUrl} alt="" className="w-4 h-4 object-contain shrink-0" />
                              )}
                              <span className="truncate">{teamB?.name || 'Por Definir'}</span>
                            </div>
                          </div>

                          {isAdmin ? (
                            <input
                              type="time"
                              value={fix.time || ''}
                              onChange={(e) => onUpdateMatchTime(tournament.id, fix.id, e.target.value)}
                              className="bg-black/60 border border-white/15 focus:border-amber-400 rounded-lg px-2 py-1.5 text-xs font-mono font-bold text-amber-200 outline-none w-[98px] shrink-0 [color-scheme:dark]"
                            />
                          ) : (
                            fix.time && (
                              <span className="text-xs font-mono font-bold text-amber-300 bg-amber-500/10 border border-amber-400/25 px-2 py-1 rounded-lg shrink-0">
                                {fix.time}
                              </span>
                            )
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right column: Live Flyer Preview & Actions */}
          <div className="lg:col-span-5 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-black text-slate-300 uppercase tracking-widest">
                Vista Previa (1080px PNG)
              </span>
              {isGenerating && (
                <span className="text-[10px] font-bold text-vnl-accent uppercase">Actualizando...</span>
              )}
            </div>

            <div className="bg-slate-950 border border-white/15 rounded-2xl p-2 flex items-center justify-center min-h-[280px] overflow-hidden">
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt={mode === 'groups' ? 'Flyer de Grupos' : `Flyer Día ${selectedDayIndex + 1}`}
                  className="w-full h-auto max-h-[540px] object-contain rounded-xl shadow-2xl"
                />
              ) : (
                <span className="text-xs text-slate-500 font-bold text-center px-4">
                  {mode === 'groups' && groups.length === 0
                    ? 'Aún no hay grupos para previsualizar.'
                    : 'Generando vista previa...'}
                </span>
              )}
            </div>

            {shareMsg && (
              <div className="px-3 py-2 rounded-lg bg-amber-950/50 border border-amber-400/35 text-[11px] font-bold text-amber-200">
                {shareMsg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleDownload}
                disabled={isDownloading || disableActions}
                className="w-full py-3 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-slate-950 font-black uppercase tracking-wider text-xs shadow-lg transition flex items-center justify-center gap-2"
              >
                <span>📥</span>
                <span>
                  {isDownloading
                    ? 'Generando...'
                    : mode === 'groups'
                      ? 'Descargar Grupos'
                      : `Descargar Día ${selectedDayIndex + 1}`}
                </span>
              </button>
              {canShare && (
                <button
                  type="button"
                  onClick={handleShare}
                  disabled={disableActions}
                  className="w-full py-3 px-4 rounded-xl bg-vnl-accent hover:bg-cyan-400 disabled:opacity-40 text-slate-950 font-black uppercase tracking-wider text-xs shadow-lg transition flex items-center justify-center gap-2"
                >
                  <span>📤</span>
                  <span>Enviar / Compartir</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
