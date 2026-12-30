
import React from 'react';
import { Player, PlayerRole, PointLogType, UserRole } from '../types';
import { Court } from './Court';

interface ScoreControlProps {
  role: UserRole;
  linkedTeamId?: string;
  onPoint: (teamId: string, type: PointLogType, playerId?: string) => void;
  onSubtractPoint?: (teamId: string) => void; 
  onRequestTimeout: (teamId: string) => void;
  onRequestSub: (teamId: string) => void;
  onModifyRotation: (teamId: string) => void;
  onSetServe: (teamId: string) => void;
  onToggleRotationView?: () => void; // New prop
  showRotationView?: boolean; // New prop
  teamId: string;
  teamName: string;
  players: Player[]; 
  rotation?: (Player | null)[]; // Active 6 players on court
  disabled: boolean;
  timeoutsUsed: number;
  subsUsed: number;
  isServing: boolean;
}

export const ScoreControl: React.FC<ScoreControlProps> = ({
  role,
  linkedTeamId,
  onPoint,
  onSubtractPoint,
  onRequestTimeout,
  onRequestSub,
  onModifyRotation,
  onSetServe,
  onToggleRotationView,
  showRotationView,
  teamId,
  teamName,
  players,
  rotation,
  disabled,
  timeoutsUsed,
  subsUsed,
  isServing
}) => {
  const isAdmin = role === 'ADMIN' || role === 'MAIN_REFEREE';
  const isReferee = role === 'REFEREE';
  const isTeamCoach = (role === 'COACH_A' || role === 'COACH_B') && linkedTeamId === teamId; 
  
  const [selectedAction, setSelectedAction] = React.useState<PointLogType | null>(null);
  const [specialFeedback, setSpecialFeedback] = React.useState<string | null>(null);
  const feedbackTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  const isLiberoPlayer = (p: Player) =>
    p.role === PlayerRole.Libero || (p.role || '').toLowerCase().includes('libero');
  const isSetterPlayer = (p: Player) =>
    p.role === PlayerRole.Setter || (p.role || '').toLowerCase().includes('armador');

  const getPickerPlayers = (): Player[] => {
    if (!selectedAction) return players;
    if (selectedAction === 'setter_play') {
      const setters = players.filter(isSetterPlayer);
      return setters.length > 0 ? setters : players;
    }
    if (selectedAction === 'libero_reception' || selectedAction === 'libero_dig') {
      const liberos = players.filter(isLiberoPlayer);
      return liberos.length > 0 ? liberos : players;
    }
    if (selectedAction === 'attack' || selectedAction === 'block' || selectedAction === 'ace') {
      const nonLiberos = players.filter((p) => !isLiberoPlayer(p));
      return nonLiberos.length > 0 ? nonLiberos : players;
    }
    return players;
  };

  const getActionLabel = (action: PointLogType): string => {
    switch (action) {
      case 'attack': return 'Ataque (+1 marcador)';
      case 'block': return 'Bloqueo (+1 marcador · incluye Armador)';
      case 'ace': return 'Saque Ace (+1 marcador · incluye Armador)';
      case 'yellow_card': return 'Tarjeta Amarilla';
      case 'red_card': return 'Tarjeta Roja (+1 rival)';
      case 'setter_play': return 'Especial Armador · No suma marcador';
      case 'libero_reception': return 'Recepción Buena (Líbero) · No suma marcador';
      case 'libero_dig': return 'Defensa Buena (Líbero) · No suma marcador';
      default: return 'Seleccionar Jugador';
    }
  };

  const triggerSpecialFeedback = (msg: string) => {
    setSpecialFeedback(msg);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setSpecialFeedback(null), 2200);
  };

  if (!isAdmin && !isTeamCoach && !isReferee) return null;

  // --- REFEREE VIEW (Rotation List Only) ---
  if (isReferee) {
      // Usar la rotación real de 6 jugadores en cancha (P1 a P6), normalizando si viene como objeto de Firebase
      const rawRot: (Player | null)[] = rotation
        ? (Array.isArray(rotation) ? rotation : (Object.values(rotation) as (Player | null)[]))
        : [];
      const activeRotation: (Player | null)[] = rawRot.length > 0
        ? rawRot
        : (players.slice(0, 6) as (Player | null)[]);

      return (
          <div className={`bg-slate-900/90 backdrop-blur p-3.5 sm:p-4 rounded-2xl border ${isServing ? 'border-yellow-500/60 shadow-[0_0_20px_rgba(234,179,8,0.2)]' : 'border-white/10'} h-full flex flex-col`}>
              <div className="flex justify-between items-center border-b border-white/10 pb-3 mb-3 gap-2">
                  <div className="min-w-0">
                    <h3 className={`font-black text-base sm:text-lg uppercase tracking-wider truncate ${isServing ? 'text-yellow-400' : 'text-white'}`}>{teamName}</h3>
                    <span className="text-[10px] text-slate-400 uppercase font-mono">Alineación en Cancha</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                      {isServing && <span className="text-[10px] font-black bg-yellow-400 text-slate-950 px-2 py-1 rounded uppercase flex items-center gap-1 shadow-sm"><span>🏐</span> Saque</span>}
                      {onToggleRotationView && (
                          <button 
                              onClick={onToggleRotationView}
                              className={`px-3 py-2 min-h-[44px] rounded-xl text-xs font-black uppercase flex items-center gap-1.5 transition-all border ${
                                showRotationView 
                                  ? 'bg-cyan-500 border-cyan-300 text-slate-950 shadow-[0_0_12px_rgba(6,182,212,0.4)]' 
                                  : 'bg-slate-800 hover:bg-slate-700 border-white/10 text-slate-200'
                              }`}
                              title="Abrir Tablero Táctico Separado"
                          >
                              <span>📋</span> Ver Tablero
                          </button>
                      )}
                  </div>
              </div>
              
              <div className="flex-grow space-y-3 overflow-y-auto">
                  {/* Visual Court rotation view for Floor Referee */}
                  <div className="my-1 rounded-xl overflow-hidden border border-white/10 shadow-inner">
                      <Court 
                          players={activeRotation} 
                          serving={isServing}
                          teamName={teamName}
                          variant="referee"
                          isVertical={false}
                      />
                  </div>
                  
                  {/* Standard Rotation Display P1-P6 */}
                  <div>
                    <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                      Sexteto en Cancha (Posiciones 1 a 6):
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                        {[1, 2, 3, 4, 5, 6].map((pos) => {
                            const p = activeRotation[pos - 1];
                            const isServer = pos === 1 && isServing;
                            return (
                                <div 
                                  key={pos} 
                                  className={`flex flex-col items-center p-2 rounded-xl border transition-all ${
                                    isServer 
                                      ? 'bg-yellow-500/25 border-yellow-400 shadow-[0_0_10px_rgba(250,204,21,0.2)]' 
                                      : 'bg-slate-800/60 border-white/5'
                                  }`}
                                >
                                    <div className="flex items-center gap-1.5 w-full justify-between px-1">
                                        <span className={`text-[10px] font-mono font-black ${isServer ? 'text-yellow-400' : 'text-slate-400'}`}>P{pos}</span>
                                        {isServer && <span className="text-[8px] bg-yellow-400 text-slate-950 px-1 rounded font-black">SAQUE</span>}
                                        {p && (
                                          <span className={`font-mono font-black text-xs ${p.role?.toLowerCase().includes('libero') ? 'text-amber-300' : 'text-cyan-300'}`}>
                                            #{p.number}
                                          </span>
                                        )}
                                    </div>
                                    <span className="text-[11px] font-bold text-white uppercase truncate max-w-[110px] mt-0.5">
                                      {p ? p.name : <span className="text-slate-500 italic">Sin Asignar</span>}
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                  </div>
              </div>
              
              <div className="mt-3 pt-2.5 border-t border-white/10 flex items-center justify-between gap-2">
                  <p className="text-[9px] text-slate-400 uppercase font-bold tracking-widest">Planilla de Rotación Oficial</p>
                  {onToggleRotationView && (
                    <button 
                      onClick={onToggleRotationView}
                      className="min-h-[40px] px-3 py-1.5 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-[11px] font-black text-cyan-300 hover:bg-cyan-500/20 uppercase tracking-wider"
                    >
                      Ampliar Pantalla ↗
                    </button>
                  )}
              </div>
          </div>
      );
  }

  // --- ADMIN & COACH VIEW ---
  return (
    <div className={`bg-vnl-panel/90 backdrop-blur p-3 sm:p-4 md:p-5 rounded-xl border shadow-xl transition-all duration-300 ${isServing ? 'border-yellow-400/50 shadow-[0_0_15px_rgba(250,204,21,0.1)]' : 'border-white/10'} ${disabled ? 'opacity-50 pointer-events-none grayscale' : ''}`}>
      <div className="flex justify-between items-center border-b border-white/10 pb-2.5 md:pb-3 mb-3 md:mb-4 gap-2">
          <div className="flex items-center gap-2 md:gap-3 min-w-0">
            {/* Manual Serve Toggle Button */}
            <button 
                onClick={() => isAdmin && onSetServe(teamId)}
                disabled={!isAdmin || disabled}
                className={`w-9 h-9 md:w-8 md:h-8 rounded-full flex items-center justify-center border shrink-0 transition-all ${isServing ? 'bg-yellow-400 border-yellow-500 text-black shadow-[0_0_10px_yellow]' : 'bg-black/40 border-white/10 text-slate-600 grayscale hover:grayscale-0'}`}
                title={isAdmin ? "Click para asignar saque" : "Indicador de Saque"}
            >
                <span className="text-sm">🏐</span>
            </button>
            
            <h3 className={`font-bold text-sm md:text-lg uppercase tracking-wider ${isServing ? 'text-yellow-400' : 'text-white'} truncate`}>{teamName}</h3>
            
            {isAdmin && onSubtractPoint && !disabled && (
              <button 
                onClick={() => onSubtractPoint(teamId)}
                className="bg-red-900/40 hover:bg-red-800 text-red-300 min-w-[36px] min-h-[36px] md:min-w-[28px] md:min-h-[28px] rounded-lg flex items-center justify-center text-xs font-black border border-red-500/30 transition shrink-0"
                title="Restar Punto"
              >
                -1
              </button>
            )}
            
            {/* Rotation View Toggle (Admin / Main Referee) */}
            {(role === 'ADMIN' || role === 'MAIN_REFEREE') && onToggleRotationView && (
                <button 
                    onClick={onToggleRotationView}
                    className={`w-9 h-9 md:w-8 md:h-8 rounded-full flex items-center justify-center border shrink-0 transition-all ${showRotationView ? 'bg-blue-500 border-blue-400 text-white shadow-[0_0_10px_blue]' : 'bg-black/40 border-white/10 text-slate-400 hover:text-white'}`}
                    title="Mostrar/Ocultar Rotación en Pantalla"
                >
                    <span className="text-xs font-black">R</span>
                </button>
            )}
          </div>
          {(isAdmin || isTeamCoach) && (
              <button 
                onClick={() => onModifyRotation(teamId)}
                className="text-[10px] bg-white/10 hover:bg-white/20 text-slate-200 px-3 py-2 min-h-[38px] flex-shrink-0 rounded-lg border border-white/10 transition uppercase font-bold tracking-wider"
                disabled={disabled}
              >
                Rotación
              </button>
          )}
      </div>
      
      {isAdmin ? (
        <div className="space-y-2.5 md:space-y-4">
          {/* Quick Point Button */}
          <button 
            onClick={() => onPoint(teamId, 'opponent_error')}
            disabled={disabled}
            className="w-full bg-corp-accent hover:bg-corp-accent-hover text-white min-h-[52px] py-3 md:py-4 rounded-xl font-black text-base md:text-xl shadow-lg transition transform active:scale-[0.97] flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span className="text-xl md:text-2xl">+</span> PUNTO DIRECTO
          </button>

          <div className="grid grid-cols-2 gap-2 md:gap-3">
             <button 
                onClick={() => setSelectedAction('attack')}
                disabled={disabled}
                className={`min-h-[44px] p-2.5 md:p-3 rounded-lg text-xs md:text-sm font-black uppercase tracking-wider transition border ${selectedAction === 'attack' ? 'bg-white text-black border-vnl-accent' : 'bg-black/40 text-slate-200 border-white/10 hover:bg-black/60'}`}
             >
               Ataque
             </button>
             <button 
                onClick={() => setSelectedAction('block')}
                disabled={disabled}
                className={`min-h-[44px] p-2.5 md:p-3 rounded-lg text-xs md:text-sm font-black uppercase tracking-wider transition border ${selectedAction === 'block' ? 'bg-white text-black border-blue-500' : 'bg-black/40 text-slate-200 border-white/10 hover:bg-black/60'}`}
             >
               Bloqueo
             </button>
             <button 
                onClick={() => setSelectedAction('ace')}
                disabled={disabled}
                className={`min-h-[44px] p-2.5 md:p-3 rounded-lg text-xs md:text-sm font-black uppercase tracking-wider transition border ${selectedAction === 'ace' ? 'bg-white text-black border-green-500' : 'bg-black/40 text-slate-200 border-white/10 hover:bg-black/60'}`}
             >
               Ace
             </button>
             <button 
                onClick={() => onPoint(teamId, 'opponent_error')}
                disabled={disabled}
                className="min-h-[44px] p-2.5 md:p-3 rounded-lg text-xs md:text-sm font-black uppercase tracking-wider bg-red-900/50 text-red-200 border border-red-500/40 hover:bg-red-900/80 transition active:scale-[0.97]"
             >
               Error Rival
             </button>
          </div>

          {/* Special Libero & Armador Section (Does NOT increment scoreboard) */}
          <div className="border-t border-white/10 pt-2.5 md:pt-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-cyan-300">
                ★ Conteo Especial (No suma marcador)
              </span>
              <span className="text-[9px] text-slate-400 font-bold">
                Blq/Ace de Armador sí suman arriba
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5 md:gap-2">
              <button
                type="button"
                onClick={() => setSelectedAction(selectedAction === 'setter_play' ? null : 'setter_play')}
                disabled={disabled}
                className={`min-h-[44px] px-2 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider border transition flex flex-col items-center justify-center leading-tight ${
                  selectedAction === 'setter_play'
                    ? 'bg-cyan-400 text-slate-950 border-cyan-200 shadow-md'
                    : 'bg-cyan-500/15 hover:bg-cyan-500/30 text-cyan-200 border-cyan-400/40'
                }`}
                title="Jugada especial / armado bueno del Armador (no suma en el marcador)"
              >
                <span className="text-sm leading-none mb-0.5">🙌</span>
                <span>Armador</span>
                <span className="text-[8px] opacity-80 font-bold">Especial</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedAction(selectedAction === 'libero_reception' ? null : 'libero_reception')}
                disabled={disabled}
                className={`min-h-[44px] px-2 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider border transition flex flex-col items-center justify-center leading-tight ${
                  selectedAction === 'libero_reception'
                    ? 'bg-amber-400 text-slate-950 border-amber-200 shadow-md'
                    : 'bg-amber-500/15 hover:bg-amber-500/30 text-amber-200 border-amber-400/40'
                }`}
                title="Recepción buena del Líbero (no suma en el marcador)"
              >
                <span className="text-sm leading-none mb-0.5">🎯</span>
                <span>Líbero</span>
                <span className="text-[8px] opacity-80 font-bold">Recep. Buena</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedAction(selectedAction === 'libero_dig' ? null : 'libero_dig')}
                disabled={disabled}
                className={`min-h-[44px] px-2 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider border transition flex flex-col items-center justify-center leading-tight ${
                  selectedAction === 'libero_dig'
                    ? 'bg-orange-400 text-slate-950 border-orange-200 shadow-md'
                    : 'bg-orange-500/15 hover:bg-orange-500/30 text-orange-200 border-orange-400/40'
                }`}
                title="Defensa buena del Líbero (no suma en el marcador)"
              >
                <span className="text-sm leading-none mb-0.5">🛡️</span>
                <span>Líbero</span>
                <span className="text-[8px] opacity-80 font-bold">Def. Buena</span>
              </button>
            </div>
            {specialFeedback && (
              <div className="bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-black uppercase tracking-wider px-2.5 py-1.5 rounded-lg text-center">
                {specialFeedback}
              </div>
            )}
          </div>

          {/* Cards Section */}
          <div className="flex gap-2 border-t border-white/10 pt-2.5 md:pt-3">
              <button 
                onClick={() => setSelectedAction('yellow_card')}
                className={`flex-1 min-h-[40px] bg-yellow-500/20 hover:bg-yellow-500/40 text-yellow-300 border border-yellow-500/50 p-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition ${selectedAction === 'yellow_card' ? 'bg-yellow-500 text-black' : ''}`}
              >
                  🟨 Amarilla
              </button>
              <button 
                onClick={() => setSelectedAction('red_card')}
                className={`flex-1 min-h-[40px] bg-red-500/20 hover:bg-red-500/40 text-red-300 border border-red-500/50 p-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition ${selectedAction === 'red_card' ? 'bg-red-600 text-white' : ''}`}
              >
                  🟥 Roja (+1)
              </button>
          </div>

          {selectedAction && (
            <div className="bg-black/50 p-3 rounded-xl border border-white/15 animate-in fade-in slide-in-from-top-2">
              <div className="flex justify-between items-center mb-2.5 gap-2">
                <p className="text-[10px] text-vnl-accent uppercase tracking-widest font-bold truncate">
                  {getActionLabel(selectedAction)}
                </p>
                <button onClick={() => setSelectedAction(null)} className="text-[11px] text-slate-400 font-bold uppercase hover:text-white px-2 py-1 shrink-0">Cancelar</button>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-1.5 md:gap-2 max-h-44 overflow-y-auto pr-1">
                {getPickerPlayers().map(p => (
                  <button
                    key={p.id}
                    onClick={() => {
                      onPoint(teamId, selectedAction, p.id);
                      if (selectedAction === 'setter_play') {
                        triggerSpecialFeedback(`✓ Jugada Armador: #${p.number} ${p.name.split(' ')[0]}`);
                      } else if (selectedAction === 'libero_reception') {
                        triggerSpecialFeedback(`✓ Recep. Buena: #${p.number} ${p.name.split(' ')[0]}`);
                      } else if (selectedAction === 'libero_dig') {
                        triggerSpecialFeedback(`✓ Def. Buena: #${p.number} ${p.name.split(' ')[0]}`);
                      }
                      setSelectedAction(null);
                    }}
                    className={`min-h-[44px] border text-white font-black py-2 text-xs md:text-sm rounded-lg transition flex flex-col items-center justify-center truncate active:scale-95 ${
                      isLiberoPlayer(p)
                        ? 'bg-amber-500/15 border-amber-400/40 hover:bg-amber-400 hover:text-black'
                        : isSetterPlayer(p)
                          ? 'bg-cyan-500/15 border-cyan-400/40 hover:bg-cyan-400 hover:text-black'
                          : 'bg-white/5 border-white/10 hover:bg-vnl-accent hover:text-black hover:border-vnl-accent'
                    }`}
                    title={`${p.name} (${p.role})`}
                  >
                    <span>#{p.number}</span>
                    <span className="text-[9px] font-normal opacity-75 truncate w-full text-center px-1">{p.name.split(' ')[0]}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
         <div className="text-center text-xs text-slate-400 italic mb-4 bg-black/20 p-4 rounded border border-white/5">
            <span className="block font-bold text-white mb-1 uppercase">Panel de Entrenador</span>
            Solo solicitudes permitidas.
         </div>
      )}

      {/* Coach/Admin Actions */}
      <div className="mt-4 pt-4 border-t border-white/10 grid grid-cols-2 gap-2.5 sm:gap-3">
        <button
          onClick={() => onRequestTimeout(teamId)}
          disabled={disabled || timeoutsUsed >= 2}
          className="min-h-[52px] bg-yellow-600/80 hover:bg-yellow-500 disabled:opacity-30 disabled:grayscale text-white py-3 rounded-xl text-sm font-black uppercase tracking-wider flex flex-col items-center justify-center shadow-lg transition active:scale-[0.98]"
        >
          <span>TIEMPO</span>
          <span className="text-[10px] font-normal opacity-90 mt-0.5 tabular-nums">{timeoutsUsed}/2</span>
        </button>
        <button
          onClick={() => onRequestSub(teamId)}
          disabled={disabled || subsUsed >= 6}
          className="min-h-[52px] bg-blue-600/80 hover:bg-blue-500 disabled:opacity-30 disabled:grayscale text-white py-3 rounded-xl text-sm font-black uppercase tracking-wider flex flex-col items-center justify-center shadow-lg transition active:scale-[0.98]"
        >
          <span>CAMBIO</span>
          <span className="text-[10px] font-normal opacity-90 mt-0.5 tabular-nums">{subsUsed}/6</span>
        </button>
      </div>
    </div>
  );
};
