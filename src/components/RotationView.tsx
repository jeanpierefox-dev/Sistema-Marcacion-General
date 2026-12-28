import React, { useState } from 'react';
import { Player, Team } from '../types';

interface RotationViewProps {
  teamA: Team;
  teamB: Team;
  rotationA: (Player | null)[];
  rotationB: (Player | null)[];
  isVertical?: boolean;
  servingTeamId?: string;
  initialTab?: 'both' | 'teamA' | 'teamB';
  onTabChange?: (tab: 'both' | 'teamA' | 'teamB') => void;
  onClose?: () => void;
  isBroadcast?: boolean;
  refereeVerticalCourt?: boolean;
}

export const RotationView: React.FC<RotationViewProps> = ({ 
  teamA, 
  teamB, 
  rotationA, 
  rotationB, 
  isVertical = false,
  servingTeamId,
  initialTab = 'both',
  onTabChange,
  onClose,
  isBroadcast = false,
  refereeVerticalCourt = false,
}) => {
  // Modo de visualización: ambos separados lado a lado, solo Equipo A, o solo Equipo B
  const [activeTab, setActiveTab] = useState<'both' | 'teamA' | 'teamB'>(initialTab);

  React.useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  const handleTabSelect = (tab: 'both' | 'teamA' | 'teamB') => {
    setActiveTab(tab);
    onTabChange?.(tab);
  };

  const getPlayer = (rot: (Player | null)[] | Record<string, Player | null> | undefined, pos: number): Player | null => {
    if (!rot) return null;
    const arr = Array.isArray(rot) ? rot : Object.values(rot);
    return arr[pos - 1] || null; // pos es 1..6
  };

  const getRoleBadge = (player: Player) => {
    const role = (player.role || '').toLowerCase();
    if (role.includes('libero') || player.name.toLowerCase().includes('libero')) {
      return { label: 'LÍBERO', bg: 'bg-amber-400 text-slate-950 border-amber-300 font-black' };
    }
    if (role.includes('armador') || role.includes('setter')) {
      return { label: 'ARMADOR', bg: 'bg-cyan-500/30 text-cyan-200 border-cyan-400/40' };
    }
    if (role.includes('central') || role.includes('middle')) {
      return { label: 'CENTRAL', bg: 'bg-emerald-500/30 text-emerald-200 border-emerald-400/40' };
    }
    if (role.includes('opuesto') || role.includes('opposite')) {
      return { label: 'OPUESTO', bg: 'bg-purple-500/30 text-purple-200 border-purple-400/40' };
    }
    return { label: 'PUNTA', bg: 'bg-blue-500/30 text-blue-200 border-blue-400/40' };
  };

  const renderPlayerSlot = (
    player: Player | null, 
    pos: number, 
    posName: string, 
    isServing: boolean,
    teamAccentColor: 'cyan' | 'rose'
  ) => {
    if (!player) {
      return (
        <div className="flex flex-col items-center justify-center p-2 rounded-xl bg-black/15 border-2 border-dashed border-white/45 min-h-[104px]">
          <span className="w-9 h-9 rounded-full border-2 border-white/55 bg-black/15 flex items-center justify-center text-xs font-mono font-black text-white">
            P{pos}
          </span>
          <span className="text-[9px] uppercase tracking-wider font-black text-white/90 mt-1 drop-shadow">
            {posName}
          </span>
          <span className="text-[10px] text-white/75 italic">Vacío</span>
        </div>
      );
    }

    const roleInfo = getRoleBadge(player);
    const isLibero = roleInfo.label === 'LÍBERO';
    const isServerNow = isServing && pos === 1;

    return (
      <div 
        className={`relative flex flex-col items-center justify-center p-2.5 rounded-xl transition-all duration-300 ${
          isServerNow 
            ? 'bg-slate-950/75 border-2 border-yellow-300 shadow-[0_0_20px_rgba(253,224,71,0.55)] scale-[1.03]' 
            : 'bg-slate-950/40 border border-white/30 backdrop-blur-[2px]'
        }`}
      >
        {/* Zona / Posición tag */}
        <div className="absolute top-1 left-1.5 flex items-center gap-1">
          <span className="text-[8px] font-mono font-black px-1.5 py-0.5 rounded bg-slate-950/85 text-white border border-white/25">
            Z{pos}
          </span>
          {isServerNow && (
            <span className="text-[8px] font-black px-1.5 py-0.5 rounded bg-yellow-400 text-slate-950 shadow-[0_0_8px_#facc15] animate-pulse flex items-center gap-0.5">
              <span>🏐</span> SAQUE
            </span>
          )}
        </div>

        {/* Posición rol corta (Delantero / Zaguero) */}
        <span className="absolute top-1 right-1.5 text-[8px] font-black uppercase tracking-wider text-white/90 drop-shadow">
          {posName}
        </span>

        {/* Camiseta / Avatar con Número destacado */}
        <div className="mt-4 flex items-center justify-center relative">
          <div 
            className={`w-12 h-12 md:w-14 md:h-14 rounded-full flex items-center justify-center font-black text-lg md:text-xl shadow-xl border-[3px] relative z-10 ${
              isLibero 
                ? 'bg-amber-300 text-slate-950 border-white shadow-[0_0_12px_rgba(251,191,36,0.65)]' 
                : teamAccentColor === 'cyan'
                  ? 'bg-[#12264a] text-white border-white shadow-[0_4px_14px_rgba(0,0,0,0.45)]'
                  : 'bg-[#4a1226] text-white border-white shadow-[0_4px_14px_rgba(0,0,0,0.45)]'
            }`}
          >
            {player.profile?.photoUrl ? (
              <img 
                src={player.profile.photoUrl} 
                alt={player.name} 
                className="w-full h-full object-cover rounded-full" 
              />
            ) : (
              <span>#{player.number}</span>
            )}
            
            {player.isCaptain && (
              <span className="absolute -bottom-1 -right-1 bg-yellow-400 text-slate-950 text-[9px] font-black w-4 h-4 rounded-full flex items-center justify-center border border-slate-900 shadow">
                C
              </span>
            )}
          </div>
          {player.profile?.photoUrl && (
            <span className="absolute -bottom-1 -left-1 z-20 px-1.5 py-0.5 rounded bg-slate-950 text-white border border-white/60 text-[9px] font-black leading-none shadow">
              #{player.number}
            </span>
          )}
        </div>

        {/* Nombre del jugador */}
        <h4 className="mt-2 px-2 py-0.5 rounded bg-slate-950/85 text-[11px] md:text-xs font-black text-white text-center truncate max-w-[140px] uppercase tracking-wide shadow">
          {player.name}
        </h4>

        {/* Rol pill */}
        <div className="mt-1 flex items-center gap-1">
          <span className={`text-[8px] md:text-[9px] uppercase px-2 py-0.5 rounded border font-black shadow-sm ${
            isLibero ? 'bg-amber-300 text-slate-950 border-white' : 'bg-slate-950/80 text-white border-white/25'
          }`}>
            {roleInfo.label}
          </span>
        </div>
      </div>
    );
  };

  const renderTeamTacticalCard = (
    team: Team, 
    rotation: (Player | null)[], 
    teamBadge: 'EQ. A' | 'EQ. B', 
    accentColor: 'cyan' | 'rose'
  ) => {
    const isServing = servingTeamId === team.id;
    const borderGlow = accentColor === 'cyan' 
      ? 'border-cyan-500/40 shadow-[0_10px_35px_rgba(6,182,212,0.15)]' 
      : 'border-rose-500/40 shadow-[0_10px_35px_rgba(244,63,94,0.15)]';
    const badgeBg = accentColor === 'cyan' 
      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40' 
      : 'bg-rose-500/20 text-rose-300 border-rose-400/40';

    return (
      <div className={`bg-gradient-to-b from-[#0f172a] via-[#090d16] to-[#04070e] border ${borderGlow} rounded-2xl p-4 md:p-5 flex flex-col gap-4 text-white w-full transition-all`}>
        {/* Encabezado del Equipo */}
        <div className="flex items-center justify-between pb-3 border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 md:w-13 md:h-13 rounded-xl bg-black/60 border border-white/10 p-1 flex items-center justify-center shrink-0 shadow-md">
              {team.logoUrl ? (
                <img src={team.logoUrl} alt={team.name} className="w-full h-full object-contain" />
              ) : (
                <span className="text-lg font-black text-slate-300">{team.name[0]}</span>
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className={`text-[9px] md:text-[10px] font-black uppercase px-2 py-0.5 rounded border tracking-widest ${badgeBg}`}>
                  {teamBadge}
                </span>
                {isServing && (
                  <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded bg-yellow-400 text-slate-950 flex items-center gap-1 shadow-sm">
                    <span>🏐</span> AL SERVICIO
                  </span>
                )}
              </div>
              <h3 className="text-base md:text-xl font-black uppercase tracking-wider text-white truncate mt-0.5">
                {team.name}
              </h3>
              {team.coachName && (
                <p className="text-[10px] text-slate-400 truncate">
                  DT: <span className="text-slate-300 font-semibold">{team.coachName}</span>
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Cancha Táctica de Vóley Real (Zona azul externa + Cancha naranja oficial + Líneas blancas) */}
        <div className="rounded-xl bg-[#1f63d8] p-2.5 sm:p-3.5 border-2 border-blue-300/40 shadow-inner">
          <div className="relative rounded-md overflow-hidden border-[4px] border-white bg-gradient-to-b from-[#f49348] via-[#ec8033] to-[#df7125] p-3 shadow-[inset_0_0_30px_rgba(0,0,0,0.12)]">
            {/* Subtle zone dividers */}
            <div className="pointer-events-none absolute inset-y-0 left-1/3 w-px border-l border-dashed border-white/30" />
            <div className="pointer-events-none absolute inset-y-0 left-2/3 w-px border-l border-dashed border-white/30" />

            {/* LÍNEA DE RED (Frente / Red con malla realista) */}
            <div className="mb-3 h-5 bg-slate-950/90 border-y-2 border-white rounded-sm flex items-center justify-center relative shadow-[0_3px_10px_rgba(0,0,0,0.45)] overflow-hidden">
              <div
                className="absolute inset-0 opacity-35 pointer-events-none"
                style={{
                  backgroundImage:
                    'repeating-linear-gradient(90deg, #fff 0px, #fff 1px, transparent 1px, transparent 9px), repeating-linear-gradient(0deg, #fff 0px, #fff 1px, transparent 1px, transparent 6px)',
                }}
              />
              <span className="relative z-10 bg-white text-slate-950 font-black text-[9px] md:text-[10px] px-3 py-0.5 rounded-full tracking-[0.22em] uppercase shadow leading-none">
                RED / BLOQUEO
              </span>
            </div>

            {/* FILA DELANTERA (Zona 4 - Ataque Izq, Zona 3 - Central, Zona 2 - Ataque Der) */}
            <div className="relative z-10">
              <div className="flex items-center justify-between mb-1.5 px-1">
                <span className="text-[9px] font-black text-white tracking-wider uppercase drop-shadow">
                  Fila Delantera (Ataque y Bloqueo)
                </span>
                <span className="text-[8px] font-bold text-white/90 uppercase drop-shadow">Zona de Red</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {renderPlayerSlot(getPlayer(rotation, 4), 4, 'Ataque Izq', isServing, accentColor)}
                {renderPlayerSlot(getPlayer(rotation, 3), 3, 'Central', isServing, accentColor)}
                {renderPlayerSlot(getPlayer(rotation, 2), 2, 'Ataque Der', isServing, accentColor)}
              </div>
            </div>

            {/* LÍNEA DE ATAQUE DE 3 METROS (Blanca sólida oficial) */}
            <div className="relative z-10 my-3 flex items-center gap-2">
              <div className="flex-1 h-[4px] bg-white shadow-sm" />
              <span className="text-[8px] font-black uppercase text-white bg-[#d9671c] px-2.5 py-0.5 rounded border-2 border-white shadow tracking-widest">
                Línea 3m
              </span>
              <div className="flex-1 h-[4px] bg-white shadow-sm" />
            </div>

            {/* FILA ZAGUERA (Zona 5 - Defensa Izq, Zona 6 - Zaguero Centro, Zona 1 - Saque Der) */}
            <div className="relative z-10">
              <div className="flex items-center justify-between mb-1.5 px-1">
                <span className="text-[9px] font-black text-white tracking-wider uppercase drop-shadow">
                  Fila Zaguera (Defensa y Saque)
                </span>
                <span className="text-[8px] font-bold text-white/90 uppercase drop-shadow">Fondo de Cancha</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {renderPlayerSlot(getPlayer(rotation, 5), 5, 'Defensa Izq', isServing, accentColor)}
                {renderPlayerSlot(getPlayer(rotation, 6), 6, 'Zaguero Centro', isServing, accentColor)}
                {renderPlayerSlot(getPlayer(rotation, 1), 1, 'Zona Saque', isServing, accentColor)}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  // --- MODO ÁRBITRO: CANCHA VERTICAL IGUAL AL MARCADOR (Equipo A arriba / RED / Equipo B abajo) ---
  if (refereeVerticalCourt && !isBroadcast) {
    const renderRefereeCell = (
      player: Player | null,
      pos: number,
      isServing: boolean,
      isCompact: boolean
    ) => {
      const isLibero = Boolean(
        player && ((player.role || '').toLowerCase().includes('libero') || player.name.toLowerCase().includes('libero'))
      );
      const isServerNow = isServing && pos === 1;

      return (
        <div
          key={pos}
          className="relative flex flex-col items-center justify-center p-1 border border-white/15 min-h-0"
        >
          <span className={`absolute top-1 right-1.5 font-black text-black/25 leading-none ${isCompact ? 'text-[10px] sm:text-xs' : 'text-xs sm:text-sm'}`}>
            {pos}
          </span>
          {isServerNow && (
            <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-[#ffd529] text-black font-black text-[7px] sm:text-[8px] uppercase tracking-wider shadow leading-none">
              SAQUE
            </span>
          )}
          {player ? (
            <div className="flex flex-col items-center max-w-full">
              <div
                className={`rounded-full flex items-center justify-center text-white font-black border-2 shadow-md bg-[#18233f] relative ${
                  isCompact ? 'w-11 h-11 sm:w-14 sm:h-14 text-base sm:text-xl' : 'w-14 h-14 sm:w-16 sm:h-16 text-xl sm:text-2xl'
                } ${
                  isServerNow
                    ? 'border-[#ffd529] ring-2 ring-yellow-300 shadow-[0_0_14px_rgba(255,213,41,0.75)]'
                    : isLibero
                      ? 'border-white ring-2 ring-yellow-400'
                      : 'border-white'
                }`}
              >
                {player.number}
                {player.isCaptain && (
                  <span className="absolute -bottom-0.5 -right-0.5 bg-[#ffd529] text-black text-[8px] font-black w-4 h-4 rounded-full flex items-center justify-center border border-[#18233f] leading-none">
                    C
                  </span>
                )}
              </div>
              <div
                className={`-mt-1 px-2 sm:px-3 py-0.5 bg-[#6b5036] rounded-sm text-white font-black uppercase tracking-widest shadow-md truncate text-center ${
                  isCompact ? 'text-[9px] sm:text-[10px] max-w-[92px] sm:max-w-[115px]' : 'text-[10px] sm:text-xs max-w-[125px]'
                }`}
              >
                {player.name.split(' ')[0]}
              </div>
            </div>
          ) : (
            <span className="text-black/30 text-[10px] uppercase font-bold">N/A</span>
          )}
        </div>
      );
    };

    const renderTeamHeaderStrip = (team: Team, rotationIsServing: boolean, badge: 'EQ. A' | 'EQ. B') => (
      <div className="flex items-center justify-between gap-2 px-1.5 py-1.5">
        <div className="flex items-center gap-2 min-w-0">
          {team.logoUrl && (
            <img
              src={team.logoUrl}
              alt={team.name}
              className="w-6 h-6 sm:w-7 sm:h-7 rounded object-contain bg-white/10 p-0.5 shrink-0"
            />
          )}
          <span className="text-[10px] font-black uppercase tracking-widest bg-black/25 text-white px-1.5 py-0.5 rounded shrink-0">
            {badge}
          </span>
          <span className="font-black text-white italic text-base sm:text-xl tracking-wider uppercase truncate">
            {team.name}
          </span>
        </div>
        {rotationIsServing && (
          <div className="flex items-center gap-1.5 bg-[#ffd529] px-2.5 py-0.5 rounded shadow shrink-0">
            <span className="w-2 h-2 rounded-full bg-yellow-700 animate-pulse"></span>
            <span className="text-black font-black text-[10px] tracking-widest uppercase">Saque</span>
          </div>
        )}
      </div>
    );

    const isServingA = servingTeamId === teamA.id;
    const isServingB = servingTeamId === teamB.id;

    return (
      <div className="fixed inset-0 z-[130] bg-slate-950/95 backdrop-blur-md flex flex-col p-2 sm:p-3 overflow-y-auto animate-in fade-in duration-200">
        <div className="w-full max-w-xl mx-auto flex flex-col gap-2.5 flex-1 min-h-0">
          {/* Header compacto con selector de vista y cerrar */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/95 border border-white/10 rounded-xl px-3 py-2 shadow-xl shrink-0">
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black text-white uppercase italic tracking-wide leading-tight">
                Rotación Arbitral
              </h2>
              <p className="text-[10px] text-slate-400">
                Cancha vertical · {teamA.name} arriba / {teamB.name} abajo
              </p>
            </div>

            {onClose && (
              <button
                onClick={onClose}
                className="bg-red-500/20 hover:bg-red-500 text-red-200 hover:text-white px-3 py-1.5 rounded-lg font-black uppercase text-xs border border-red-500/40 transition-all shrink-0 min-h-[38px]"
              >
                ✕ Cerrar
              </button>
            )}

            <div className="grid grid-cols-3 gap-1.5 bg-slate-950/80 p-1 rounded-lg border border-white/10 w-full">
              <button
                onClick={() => handleTabSelect('both')}
                className={`py-1.5 px-2 rounded text-[11px] font-black uppercase transition ${
                  activeTab === 'both'
                    ? 'bg-[#ffd529] text-slate-950 shadow'
                    : 'text-slate-300 hover:text-white hover:bg-white/5'
                }`}
              >
                Ambos (A / B)
              </button>
              <button
                onClick={() => handleTabSelect('teamA')}
                className={`py-1.5 px-2 rounded text-[11px] font-black uppercase truncate transition ${
                  activeTab === 'teamA'
                    ? 'bg-[#2a7df5] text-white shadow'
                    : 'text-slate-300 hover:text-white hover:bg-white/5'
                }`}
              >
                ▲ {teamA.name.split(' ')[0]}
              </button>
              <button
                onClick={() => handleTabSelect('teamB')}
                className={`py-1.5 px-2 rounded text-[11px] font-black uppercase truncate transition ${
                  activeTab === 'teamB'
                    ? 'bg-[#2a7df5] text-white shadow'
                    : 'text-slate-300 hover:text-white hover:bg-white/5'
                }`}
              >
                ▼ {teamB.name.split(' ')[0]}
              </button>
            </div>
          </div>

          {/* Cancha Vertical estilo Marcador */}
          {activeTab === 'both' && (
            <div className="bg-[#2a7df5] ring-2 ring-blue-400 rounded-xl p-2 sm:p-3 shadow-2xl flex flex-col flex-1 min-h-[540px]">
              {/* Encabezado Equipo A (Arriba) */}
              {renderTeamHeaderStrip(teamA, isServingA, 'EQ. A')}

              {/* Cancha naranja completa vertical */}
              <div className="flex-1 min-h-0 flex flex-col bg-[#f28e46] border-[3px] sm:border-4 border-white shadow-inner relative overflow-hidden">
                {/* Mitad SUPERIOR: Equipo A (Z1,Z6,Z5 atrás | línea 3m | Z2,Z3,Z4 frente a la red) */}
                <div className="flex-1 min-h-0 relative flex flex-col">
                  {/* Línea de fondo / saque superior */}
                  <div className="absolute top-1 left-0 right-0 border-t-[5px] border-dashed border-white/45 pointer-events-none"></div>
                  {/* Fila zaguera A */}
                  <div className="flex-1 min-h-0 grid grid-cols-3">
                    {renderRefereeCell(getPlayer(rotationA, 1), 1, isServingA, true)}
                    {renderRefereeCell(getPlayer(rotationA, 6), 6, isServingA, true)}
                    {renderRefereeCell(getPlayer(rotationA, 5), 5, isServingA, true)}
                  </div>
                  {/* Línea de ataque 3m A */}
                  <div className="h-[3px] bg-white/80 w-full relative flex items-center justify-center shrink-0">
                    <span className="bg-[#f28e46] px-1.5 text-[8px] font-black text-white/90 uppercase tracking-widest leading-none">
                      3m
                    </span>
                  </div>
                  {/* Fila delantera A (frente a la red) */}
                  <div className="flex-1 min-h-0 grid grid-cols-3">
                    {renderRefereeCell(getPlayer(rotationA, 2), 2, isServingA, true)}
                    {renderRefereeCell(getPlayer(rotationA, 3), 3, isServingA, true)}
                    {renderRefereeCell(getPlayer(rotationA, 4), 4, isServingA, true)}
                  </div>
                </div>

                {/* RED CENTRAL */}
                <div className="h-5 sm:h-6 bg-slate-950/90 border-y-[3px] border-white flex items-center justify-center relative shrink-0 shadow-[0_0_16px_rgba(0,0,0,0.6)]">
                  <div
                    className="absolute inset-0 opacity-30 pointer-events-none"
                    style={{
                      backgroundImage:
                        'repeating-linear-gradient(90deg, #fff 0px, #fff 1px, transparent 1px, transparent 10px), repeating-linear-gradient(0deg, #fff 0px, #fff 1px, transparent 1px, transparent 8px)',
                    }}
                  ></div>
                  <span className="relative z-10 px-3 py-0.5 rounded-full bg-white text-slate-950 font-black text-[9px] sm:text-[10px] tracking-[0.25em] uppercase shadow leading-none">
                    RED
                  </span>
                </div>

                {/* Mitad INFERIOR: Equipo B (Z4,Z3,Z2 frente a la red | línea 3m | Z5,Z6,Z1 atrás) */}
                <div className="flex-1 min-h-0 relative flex flex-col">
                  {/* Fila delantera B (frente a la red) */}
                  <div className="flex-1 min-h-0 grid grid-cols-3">
                    {renderRefereeCell(getPlayer(rotationB, 4), 4, isServingB, true)}
                    {renderRefereeCell(getPlayer(rotationB, 3), 3, isServingB, true)}
                    {renderRefereeCell(getPlayer(rotationB, 2), 2, isServingB, true)}
                  </div>
                  {/* Línea de ataque 3m B */}
                  <div className="h-[3px] bg-white/80 w-full relative flex items-center justify-center shrink-0">
                    <span className="bg-[#f28e46] px-1.5 text-[8px] font-black text-white/90 uppercase tracking-widest leading-none">
                      3m
                    </span>
                  </div>
                  {/* Fila zaguera B */}
                  <div className="flex-1 min-h-0 grid grid-cols-3">
                    {renderRefereeCell(getPlayer(rotationB, 5), 5, isServingB, true)}
                    {renderRefereeCell(getPlayer(rotationB, 6), 6, isServingB, true)}
                    {renderRefereeCell(getPlayer(rotationB, 1), 1, isServingB, true)}
                  </div>
                  {/* Línea de fondo / saque inferior */}
                  <div className="absolute bottom-1 left-0 right-0 border-b-[5px] border-dashed border-white/45 pointer-events-none"></div>
                </div>
              </div>

              {/* Encabezado Equipo B (Abajo) */}
              {renderTeamHeaderStrip(teamB, isServingB, 'EQ. B')}
            </div>
          )}

          {activeTab === 'teamA' && (
            <div className="bg-[#2a7df5] ring-2 ring-blue-400 rounded-xl p-2.5 sm:p-4 shadow-2xl flex flex-col my-auto">
              {renderTeamHeaderStrip(teamA, isServingA, 'EQ. A')}
              <div className="bg-[#f28e46] border-[3px] sm:border-4 border-white shadow-inner relative flex flex-col h-[380px] sm:h-[440px]">
                <div className="absolute top-1 left-0 right-0 border-t-[5px] border-dashed border-white/45 pointer-events-none"></div>
                <div className="flex-1 min-h-0 grid grid-cols-3">
                  {renderRefereeCell(getPlayer(rotationA, 1), 1, isServingA, false)}
                  {renderRefereeCell(getPlayer(rotationA, 6), 6, isServingA, false)}
                  {renderRefereeCell(getPlayer(rotationA, 5), 5, isServingA, false)}
                </div>
                <div className="h-[3px] bg-white/80 w-full relative flex items-center justify-center shrink-0">
                  <span className="bg-[#f28e46] px-2 text-[9px] font-black text-white uppercase tracking-widest leading-none">
                    Línea 3m
                  </span>
                </div>
                <div className="flex-1 min-h-0 grid grid-cols-3">
                  {renderRefereeCell(getPlayer(rotationA, 2), 2, isServingA, false)}
                  {renderRefereeCell(getPlayer(rotationA, 3), 3, isServingA, false)}
                  {renderRefereeCell(getPlayer(rotationA, 4), 4, isServingA, false)}
                </div>
                <div className="h-4 bg-slate-950/90 border-t-[3px] border-white flex items-center justify-center shrink-0">
                  <span className="text-[9px] font-black text-white tracking-[0.25em] uppercase leading-none">
                    RED
                  </span>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'teamB' && (
            <div className="bg-[#2a7df5] ring-2 ring-blue-400 rounded-xl p-2.5 sm:p-4 shadow-2xl flex flex-col my-auto">
              <div className="bg-[#f28e46] border-[3px] sm:border-4 border-white shadow-inner relative flex flex-col h-[380px] sm:h-[440px]">
                <div className="h-4 bg-slate-950/90 border-b-[3px] border-white flex items-center justify-center shrink-0">
                  <span className="text-[9px] font-black text-white tracking-[0.25em] uppercase leading-none">
                    RED
                  </span>
                </div>
                <div className="flex-1 min-h-0 grid grid-cols-3">
                  {renderRefereeCell(getPlayer(rotationB, 4), 4, isServingB, false)}
                  {renderRefereeCell(getPlayer(rotationB, 3), 3, isServingB, false)}
                  {renderRefereeCell(getPlayer(rotationB, 2), 2, isServingB, false)}
                </div>
                <div className="h-[3px] bg-white/80 w-full relative flex items-center justify-center shrink-0">
                  <span className="bg-[#f28e46] px-2 text-[9px] font-black text-white uppercase tracking-widest leading-none">
                    Línea 3m
                  </span>
                </div>
                <div className="flex-1 min-h-0 grid grid-cols-3">
                  {renderRefereeCell(getPlayer(rotationB, 5), 5, isServingB, false)}
                  {renderRefereeCell(getPlayer(rotationB, 6), 6, isServingB, false)}
                  {renderRefereeCell(getPlayer(rotationB, 1), 1, isServingB, false)}
                </div>
                <div className="absolute bottom-1 left-0 right-0 border-b-[5px] border-dashed border-white/45 pointer-events-none"></div>
              </div>
              {renderTeamHeaderStrip(teamB, isServingB, 'EQ. B')}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={`fixed inset-0 z-[130] flex flex-col items-center justify-center p-3 md:p-6 ${
      isBroadcast 
        ? 'pointer-events-none bg-black/25' 
        : 'bg-black/90 backdrop-blur-xl'
    } animate-in fade-in duration-200 overflow-y-auto ${
      isVertical ? 'rotate-90 origin-center' : ''
    }`}>
      <div className={`w-full max-w-6xl flex flex-col gap-4 my-auto ${
        isBroadcast ? 'scale-90 sm:scale-95 origin-center drop-shadow-[0_20px_50px_rgba(0,0,0,0.85)]' : ''
      }`}>
        
        {/* Barra superior con Título, Selector de Vista y Botón Cerrar (Solo en modo interactivo/árbitro, NUNCA en transmisión TV) */}
        {!isBroadcast && (
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-slate-950/80 border border-white/10 rounded-2xl p-3.5 px-5 shadow-2xl backdrop-blur-md">
            <div className="flex items-center gap-3">
              <div className="w-3 h-3 rounded-full bg-cyan-400 animate-ping"></div>
              <div>
                <h2 className="text-lg md:text-2xl font-black text-white uppercase italic tracking-wider">
                  Rotación Táctica de Cancha
                </h2>
                <p className="text-[10px] md:text-xs text-slate-400">
                  Alineación reglamentaria de cada equipo con zonas 1 a 6
                </p>
              </div>
            </div>

            {/* Selector de modo: Ambos Equipos o individual */}
            <div className="flex flex-wrap items-center justify-center gap-1.5 bg-slate-900 p-1.5 rounded-xl border border-white/10 w-full sm:w-auto">
              <button
                onClick={() => handleTabSelect('both')}
                className={`px-3 py-2 rounded-lg text-xs font-bold transition-all min-h-[40px] flex-1 sm:flex-none ${
                  activeTab === 'both'
                    ? 'bg-cyan-500 text-slate-950 shadow-md font-black'
                    : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                👥 Ambos
              </button>
              <button
                onClick={() => handleTabSelect('teamA')}
                className={`px-3 py-2 rounded-lg text-xs font-bold transition-all min-h-[40px] flex-1 sm:flex-none ${
                  activeTab === 'teamA'
                    ? 'bg-cyan-600 text-white shadow-md font-black'
                    : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                🔵 {teamA.name.split(' ')[0]}
              </button>
              <button
                onClick={() => handleTabSelect('teamB')}
                className={`px-3 py-2 rounded-lg text-xs font-bold transition-all min-h-[40px] flex-1 sm:flex-none ${
                  activeTab === 'teamB'
                    ? 'bg-rose-600 text-white shadow-md font-black'
                    : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                🔴 {teamB.name.split(' ')[0]}
              </button>
            </div>

            {/* Botón Cerrar */}
            {onClose && (
              <button
                onClick={onClose}
                className="bg-red-500/20 hover:bg-red-500 text-red-300 hover:text-white px-4 py-2 rounded-xl font-bold uppercase text-xs border border-red-500/40 transition-all flex items-center justify-center gap-1.5 min-h-[40px] w-full sm:w-auto"
              >
                <span>✕</span> Cerrar
              </button>
            )}
          </div>
        )}

        {/* Tableros Tácticos (Separados) */}
        <div className="w-full">
          {activeTab === 'both' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
              {renderTeamTacticalCard(teamA, rotationA, 'EQ. A', 'cyan')}
              {renderTeamTacticalCard(teamB, rotationB, 'EQ. B', 'rose')}
            </div>
          )}

          {activeTab === 'teamA' && (
            <div className="max-w-2xl mx-auto w-full">
              {renderTeamTacticalCard(teamA, rotationA, 'EQ. A', 'cyan')}
            </div>
          )}

          {activeTab === 'teamB' && (
            <div className="max-w-2xl mx-auto w-full">
              {renderTeamTacticalCard(teamB, rotationB, 'EQ. B', 'rose')}
            </div>
          )}
        </div>

      </div>
    </div>
  );
};
