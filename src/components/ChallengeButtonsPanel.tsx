import React, { useState } from 'react';
import { LiveMatchState, Team, VarChallengeState } from '../types';

interface ChallengeButtonsPanelProps {
  match: LiveMatchState;
  teamA: Team;
  teamB: Team;
  onUpdateMatch: (updates: Partial<LiveMatchState>) => void;
  onOpenHighlights?: () => void;
  onClose: () => void;
}

const CHALLENGE_PRESETS: {
  type: VarChallengeState['challengeType'];
  label: string;
  shortLabel: string;
  icon: string;
  accentClass: string;
}[] = [
  {
    type: 'net_touch',
    label: 'TOQUE DE RED',
    shortLabel: 'Toque de Red',
    icon: '🏐',
    accentClass: 'hover:border-red-400 hover:bg-red-500/20 text-red-100 border-red-500/35 bg-red-950/30',
  },
  {
    type: 'attack_touch',
    label: 'TOQUE DE BLOQUEO',
    shortLabel: 'Toque de Bloqueo / Manos',
    icon: '✋',
    accentClass: 'hover:border-amber-400 hover:bg-amber-500/20 text-amber-100 border-amber-500/35 bg-amber-950/30',
  },
  {
    type: 'in_out',
    label: 'BALÓN DENTRO / FUERA',
    shortLabel: 'Balón Dentro / Fuera',
    icon: '🦅',
    accentClass: 'hover:border-cyan-400 hover:bg-cyan-500/20 text-cyan-100 border-cyan-500/35 bg-cyan-950/30',
  },
  {
    type: 'serve_foot',
    label: 'FALTA DE PIE EN SAQUE',
    shortLabel: 'Falta de Pie en Saque',
    icon: '🦶',
    accentClass: 'hover:border-orange-400 hover:bg-orange-500/20 text-orange-100 border-orange-500/35 bg-orange-950/30',
  },
  {
    type: 'invasion',
    label: 'INVASIÓN / LÍNEA CENTRAL',
    shortLabel: 'Invasión / Línea',
    icon: '⚠️',
    accentClass: 'hover:border-yellow-400 hover:bg-yellow-500/20 text-yellow-100 border-yellow-500/35 bg-yellow-950/30',
  },
  {
    type: 'four_touches',
    label: 'CUATRO TOQUES',
    shortLabel: 'Cuatro Toques',
    icon: '4️⃣',
    accentClass: 'hover:border-purple-400 hover:bg-purple-500/20 text-purple-100 border-purple-500/35 bg-purple-950/30',
  },
  {
    type: 'general',
    label: 'REVISIÓN DE JUGADA',
    shortLabel: 'Revisión General',
    icon: '🔍',
    accentClass: 'hover:border-slate-300 hover:bg-white/15 text-slate-100 border-white/25 bg-white/5',
  },
];

const VERDICT_OPTIONS: {
  id: NonNullable<VarChallengeState['verdict']>;
  label: string;
  icon: string;
  activeClass: string;
}[] = [
  { id: 'IN_PROGRESS', label: 'En Revisión', icon: '⏳', activeClass: 'bg-cyan-500 text-slate-950 border-cyan-300' },
  { id: 'BALL_IN', label: 'Balón Dentro', icon: '🟢', activeClass: 'bg-emerald-500 text-slate-950 border-emerald-300' },
  { id: 'BALL_OUT', label: 'Balón Fuera', icon: '🔴', activeClass: 'bg-red-600 text-white border-red-300' },
  { id: 'TOUCH_NET', label: 'Toque de Red', icon: '🏐', activeClass: 'bg-orange-500 text-slate-950 border-orange-300' },
  { id: 'TOUCH_BLOCK', label: 'Toque Bloqueo', icon: '✋', activeClass: 'bg-amber-400 text-slate-950 border-amber-200' },
  { id: 'CONFIRMED', label: 'Confirmada', icon: '✅', activeClass: 'bg-emerald-600 text-white border-emerald-300' },
  { id: 'OVERTURNED', label: 'Revocada', icon: '❌', activeClass: 'bg-rose-600 text-white border-rose-300' },
];

export const ChallengeButtonsPanel: React.FC<ChallengeButtonsPanelProps> = ({
  match,
  teamA,
  teamB,
  onUpdateMatch,
  onOpenHighlights,
  onClose,
}) => {
  const activeChallenge = match.varChallenge?.isActive ? match.varChallenge : null;
  const [selectedTeamId, setSelectedTeamId] = useState<string>(
    activeChallenge?.requestingTeamId || teamA.id
  );
  const [customTitle, setCustomTitle] = useState<string>('');

  const selectedTeam = selectedTeamId === teamB.id ? teamB : teamA;

  const pushEmphasisTitle = (
    type: VarChallengeState['challengeType'],
    label: string,
    verdict: VarChallengeState['verdict'] = 'IN_PROGRESS',
    challengeResult: VarChallengeState['challengeResult'] = null
  ) => {
    const cleanLabel = label.trim().toUpperCase() || 'REVISIÓN DE JUGADA';
    onUpdateMatch({
      varChallenge: {
        isActive: true,
        emphasisOnly: true,
        requestingTeamId: selectedTeam.id,
        requestingTeamName: selectedTeam.name,
        challengeType: type,
        challengeLabel: cleanLabel,
        cameraAngle: 'title',
        verdict,
        challengeResult,
        slowMoSpeed: 1,
        updatedAt: Date.now(),
      },
    });
  };

  const handleSetVerdict = (verdict: NonNullable<VarChallengeState['verdict']>) => {
    if (activeChallenge) {
      const autoResult: VarChallengeState['challengeResult'] =
        verdict === 'CONFIRMED'
          ? 'SUCCESSFUL'
          : verdict === 'OVERTURNED'
          ? 'UNSUCCESSFUL'
          : verdict === 'IN_PROGRESS'
          ? null
          : activeChallenge.challengeResult ?? null;
      onUpdateMatch({
        varChallenge: {
          ...activeChallenge,
          emphasisOnly: true,
          verdict,
          challengeResult: autoResult,
          updatedAt: Date.now(),
        },
      });
      return;
    }
    const autoResult: VarChallengeState['challengeResult'] =
      verdict === 'CONFIRMED' ? 'SUCCESSFUL' : verdict === 'OVERTURNED' ? 'UNSUCCESSFUL' : null;
    pushEmphasisTitle('general', 'REVISIÓN DE JUGADA', verdict, autoResult);
  };

  const handleSetChallengeResult = (result: 'SUCCESSFUL' | 'UNSUCCESSFUL') => {
    if (activeChallenge) {
      onUpdateMatch({
        varChallenge: {
          ...activeChallenge,
          emphasisOnly: true,
          challengeResult: result,
          verdict:
            activeChallenge.verdict && activeChallenge.verdict !== 'IN_PROGRESS'
              ? activeChallenge.verdict
              : result === 'SUCCESSFUL'
              ? 'CONFIRMED'
              : 'OVERTURNED',
          updatedAt: Date.now(),
        },
      });
      return;
    }
    pushEmphasisTitle(
      'general',
      'REVISIÓN DE JUGADA',
      result === 'SUCCESSFUL' ? 'CONFIRMED' : 'OVERTURNED',
      result
    );
  };

  const handleHideFromLive = () => {
    onUpdateMatch({
      varChallenge: {
        ...(match.varChallenge || {
          challengeType: 'general',
          challengeLabel: 'REVISIÓN DE JUGADA',
          cameraAngle: 'title',
          slowMoSpeed: 1,
        }),
        isActive: false,
        emphasisOnly: true,
        updatedAt: Date.now(),
      },
    });
  };

  return (
    <div className="bg-slate-950/90 border border-white/15 rounded-2xl p-4 sm:p-5 shadow-2xl space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-lg">
            🚩
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-black text-white uppercase italic tracking-tight">
              Botones de Desafío en Vivo
            </h3>
            <p className="text-[11px] text-slate-400">
              Se muestra en la esquina superior derecha del En Vivo para dejar libre el video de la jugada.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onOpenHighlights && (
            <button
              type="button"
              onClick={onOpenHighlights}
              className="px-3 py-2 rounded-xl bg-orange-500/20 hover:bg-orange-500/35 border border-orange-400/40 text-orange-200 text-[11px] font-black uppercase tracking-wider transition flex items-center gap-1.5 min-h-[38px]"
            >
              <span>🔥</span>
              <span className="hidden sm:inline">Monster Block / Jugadas</span>
              <span className="sm:hidden">Jugadas</span>
            </button>
          )}
          {activeChallenge && (
            <button
              type="button"
              onClick={handleHideFromLive}
              className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-[11px] font-black uppercase tracking-wider shadow-lg transition min-h-[38px]"
            >
              ✕ Quitar del En Vivo
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white flex items-center justify-center text-sm font-bold transition"
            aria-label="Cerrar panel de desafíos"
          >
            ✕
          </button>
        </div>
      </div>

      {/* Team Selector + Active Status */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest mr-1">
            Solicita:
          </span>
          {[teamA, teamB].map((team) => {
            const isSelected = selectedTeamId === team.id;
            return (
              <button
                key={team.id}
                type="button"
                onClick={() => setSelectedTeamId(team.id)}
                className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-black uppercase tracking-wider transition min-h-[40px] ${
                  isSelected
                    ? 'bg-vnl-accent text-slate-950 border-cyan-200 shadow-[0_0_15px_rgba(6,182,212,0.35)]'
                    : 'bg-white/5 text-slate-200 border-white/10 hover:bg-white/10'
                }`}
              >
                {team.logoUrl && (
                  <img src={team.logoUrl} alt={team.name} className="w-5 h-5 object-contain shrink-0" />
                )}
                <span className="truncate max-w-[140px]">{team.name}</span>
              </button>
            );
          })}
        </div>

        {activeChallenge && (
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-red-600/20 border border-red-400/50 text-red-200 text-xs font-black uppercase tracking-wider">
            <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
            <span className="truncate max-w-[220px]">EN VIVO: {activeChallenge.challengeLabel}</span>
          </div>
        )}
      </div>

      {/* Challenge Emphasis Title Buttons */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
        {CHALLENGE_PRESETS.map((preset) => {
          const isCurrent =
            activeChallenge?.isActive &&
            activeChallenge.challengeLabel === preset.label;
          return (
            <button
              key={preset.type}
              type="button"
              onClick={() => pushEmphasisTitle(preset.type, preset.label)}
              className={`px-3.5 py-3 rounded-xl border font-black text-xs uppercase tracking-wider transition active:scale-[0.98] flex items-center justify-center gap-2 text-center min-h-[52px] ${
                isCurrent
                  ? 'bg-red-600 text-white border-red-300 shadow-[0_0_20px_rgba(239,68,68,0.45)] ring-2 ring-red-400/60'
                  : preset.accentClass
              }`}
            >
              <span className="text-base shrink-0">{preset.icon}</span>
              <span className="leading-tight">{preset.shortLabel}</span>
            </button>
          );
        })}
      </div>

      {/* Custom Emphasis Title */}
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={customTitle}
          onChange={(e) => setCustomTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && customTitle.trim()) {
              pushEmphasisTitle('general', customTitle.trim());
            }
          }}
          placeholder="Título personalizado (ej: FALTA DE POSICIÓN, DOBLE TOQUE...)"
          className="flex-1 px-3.5 py-2.5 rounded-xl bg-black/50 border border-white/15 focus:border-vnl-accent outline-none text-white text-xs font-bold uppercase tracking-wide placeholder:normal-case placeholder:font-normal placeholder:text-slate-500 min-h-[42px]"
        />
        <button
          type="button"
          disabled={!customTitle.trim()}
          onClick={() => {
            if (!customTitle.trim()) return;
            pushEmphasisTitle('general', customTitle.trim());
          }}
          className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-black text-xs uppercase tracking-wider transition min-h-[42px] shrink-0"
        >
          Mostrar Título
        </button>
      </div>

      {/* Verdict Quick Buttons */}
      <div className="pt-2 border-t border-white/10 space-y-3">
        <div className="space-y-1.5">
          <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">
            Resultado del Challenge
          </span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleSetChallengeResult('SUCCESSFUL')}
              className={`px-3.5 py-2.5 rounded-xl border text-xs font-black uppercase tracking-wider transition flex items-center justify-center gap-2 min-h-[42px] ${
                activeChallenge?.challengeResult === 'SUCCESSFUL' ||
                (!activeChallenge?.challengeResult && activeChallenge?.verdict === 'CONFIRMED')
                  ? 'bg-emerald-500 text-slate-950 border-emerald-200 shadow-[0_0_18px_rgba(16,185,129,0.45)]'
                  : 'bg-emerald-950/35 hover:bg-emerald-900/50 text-emerald-200 border-emerald-500/35'
              }`}
            >
              <span>✅</span>
              <span>Challenge Acertado</span>
            </button>
            <button
              type="button"
              onClick={() => handleSetChallengeResult('UNSUCCESSFUL')}
              className={`px-3.5 py-2.5 rounded-xl border text-xs font-black uppercase tracking-wider transition flex items-center justify-center gap-2 min-h-[42px] ${
                activeChallenge?.challengeResult === 'UNSUCCESSFUL' ||
                (!activeChallenge?.challengeResult && activeChallenge?.verdict === 'OVERTURNED')
                  ? 'bg-rose-600 text-white border-rose-200 shadow-[0_0_18px_rgba(244,63,94,0.45)]'
                  : 'bg-rose-950/35 hover:bg-rose-900/50 text-rose-200 border-rose-500/35'
              }`}
            >
              <span>❌</span>
              <span>Challenge No Acertado</span>
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">
            Detalle / Decisión Arbitral
          </span>
          <div className="flex flex-wrap gap-2">
            {VERDICT_OPTIONS.map((v) => {
              const isSelected = activeChallenge?.verdict === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => handleSetVerdict(v.id)}
                  className={`px-3 py-2 rounded-lg border text-[11px] font-black uppercase tracking-wider transition flex items-center gap-1.5 min-h-[36px] ${
                    isSelected
                      ? `${v.activeClass} shadow-md`
                      : 'bg-white/5 hover:bg-white/10 text-slate-300 border-white/10'
                  }`}
                >
                  <span>{v.icon}</span>
                  <span>{v.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
