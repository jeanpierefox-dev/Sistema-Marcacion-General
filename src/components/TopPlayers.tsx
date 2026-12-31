import React, { useMemo, useState } from 'react';
import {
  Tournament,
  PlayerRole,
  PlayerStats,
  MVP_AWARD_BONUS,
  createEmptyPlayerStats,
  isSemifinalOrFinalGroup,
} from '../types';

interface TopPlayersProps {
  tournament: Tournament;
}

type CategoryTab = 'mvpScore' | 'blocks' | 'aces';
type PositionTab =
  | PlayerRole.Setter
  | PlayerRole.OutsideHitter
  | PlayerRole.Opposite
  | PlayerRole.MiddleBlocker
  | PlayerRole.Libero;

type ActiveTab = CategoryTab | PositionTab;

interface ComputedPlayerRow {
  id: string;
  name: string;
  number: number;
  role: PlayerRole;
  teamId: string;
  teamName: string;
  teamLogo?: string;
  photoUrl?: string;
  points: number;
  attackPoints: number;
  blocks: number;
  aces: number;
  mvps: number;
  mvpScore: number;
  setterPlays: number;
  liberoReceptions: number;
  liberoDigs: number;
  liberoPlays: number;
}

const buildRow = (
  player: Tournament['teams'][number]['players'][number],
  team: Tournament['teams'][number],
  rawStats?: Partial<PlayerStats>
): ComputedPlayerRow => {
  const s = rawStats || createEmptyPlayerStats();
  const points = s.points || 0;
  const blocks = s.blocks || 0;
  const aces = s.aces || 0;
  const mvps = s.mvps || 0;
  const setterPlays = s.setterPlays || 0;
  const liberoReceptions = s.liberoReceptions || 0;
  const liberoDigs = s.liberoDigs || 0;
  const attackPoints = Math.max(0, points - blocks - aces);
  const mvpScore = points + mvps * MVP_AWARD_BONUS;
  const liberoPlays = liberoReceptions + liberoDigs;

  return {
    id: player.id,
    name: player.name,
    number: player.number,
    role: player.role,
    teamId: team.id,
    teamName: team.name,
    teamLogo: team.logoUrl,
    photoUrl: player.profile?.photoUrl,
    points,
    attackPoints,
    blocks,
    aces,
    mvps,
    mvpScore,
    setterPlays,
    liberoReceptions,
    liberoDigs,
    liberoPlays,
  };
};

const getRankStyle = (idx: number) => {
  if (idx === 0)
    return 'border-amber-400/60 bg-gradient-to-br from-amber-500/20 via-amber-950/20 to-black/50 text-amber-300';
  if (idx === 1)
    return 'border-slate-300/45 bg-gradient-to-br from-slate-300/15 via-slate-900/40 to-black/50 text-slate-200';
  return 'border-orange-500/45 bg-gradient-to-br from-orange-600/15 via-orange-950/20 to-black/50 text-orange-300';
};

const getRankLabel = (idx: number) => {
  if (idx === 0) return '1°';
  if (idx === 1) return '2°';
  return '3°';
};

const CATEGORY_TABS: Array<{ key: CategoryTab; label: string; icon: string }> = [
  { key: 'mvpScore', label: 'MVP', icon: '⭐' },
  { key: 'blocks', label: 'Bloqueos', icon: '✋' },
  { key: 'aces', label: 'Aces', icon: '⚡' },
];

const POSITION_TABS: PositionTab[] = [
  PlayerRole.Setter,
  PlayerRole.OutsideHitter,
  PlayerRole.Opposite,
  PlayerRole.MiddleBlocker,
  PlayerRole.Libero,
];

const isPositionTab = (tab: ActiveTab): tab is PositionTab =>
  POSITION_TABS.includes(tab as PositionTab);

const getTabMeta = (tab: ActiveTab) => {
  switch (tab) {
    case 'mvpScore':
      return {
        title: '⭐ Ranking MVP · Acumulado del Torneo',
        subtitle: `Suma total en todos los partidos jugados: Ataque + Bloqueo + Ace + Bonus MVP (+${MVP_AWARD_BONUS} pts c/u).`,
        short: 'MVP',
        accent: 'border-amber-400/40',
      };
    case 'blocks':
      return {
        title: '✋ Mejores Bloqueadores',
        subtitle: 'Conteo exclusivo de bloqueos registrados en el torneo.',
        short: 'BLQ',
        accent: 'border-blue-400/40',
      };
    case 'aces':
      return {
        title: '⚡ Mejores Sacadores (Aces)',
        subtitle: 'Conteo exclusivo de saques directos (aces) registrados en el torneo.',
        short: 'ACE',
        accent: 'border-emerald-400/40',
      };
    case PlayerRole.Setter:
      return {
        title: '🙌 Top Armadores',
        subtitle: 'Solo jugadores con rol Armador · Conteo exclusivo de jugadas especiales.',
        short: 'ESP',
        accent: 'border-cyan-400/40',
      };
    case PlayerRole.Libero:
      return {
        title: '🎯 Top Líberos',
        subtitle: 'Solo jugadores con rol Líbero · Conteo exclusivo de recepciones y defensas buenas.',
        short: 'TOTAL',
        accent: 'border-amber-400/40',
      };
    case PlayerRole.OutsideHitter:
      return {
        title: '🏐 Top Puntas',
        subtitle: 'Solo jugadores con rol Punta · Conteo exclusivo de puntos de ataque.',
        short: 'ATAQ',
        accent: 'border-rose-400/40',
      };
    case PlayerRole.Opposite:
      return {
        title: '🏐 Top Opuestos',
        subtitle: 'Solo jugadores con rol Opuesto · Conteo exclusivo de puntos de ataque.',
        short: 'ATAQ',
        accent: 'border-purple-400/40',
      };
    case PlayerRole.MiddleBlocker:
      return {
        title: '🏐 Top Centrales',
        subtitle: 'Solo jugadores con rol Central · Conteo exclusivo de puntos de ataque.',
        short: 'ATAQ',
        accent: 'border-teal-400/40',
      };
  }
};

const getScoreValue = (row: ComputedPlayerRow, tab: ActiveTab): number => {
  switch (tab) {
    case 'mvpScore':
      return row.mvpScore;
    case 'blocks':
      return row.blocks;
    case 'aces':
      return row.aces;
    case PlayerRole.Setter:
      return row.setterPlays;
    case PlayerRole.Libero:
      return row.liberoPlays;
    case PlayerRole.OutsideHitter:
    case PlayerRole.Opposite:
    case PlayerRole.MiddleBlocker:
      return row.attackPoints;
  }
};

const filterAndSortRows = (players: ComputedPlayerRow[], tab: ActiveTab): ComputedPlayerRow[] => {
  const filtered = isPositionTab(tab) ? players.filter((p) => p.role === tab) : players;
  return [...filtered].sort((a, b) => {
    const diff = getScoreValue(b, tab) - getScoreValue(a, tab);
    if (diff !== 0) return diff;
    if (tab === 'mvpScore') {
      if (b.mvps !== a.mvps) return b.mvps - a.mvps;
      return b.points - a.points;
    }
    if (tab === PlayerRole.Libero) {
      return b.liberoReceptions - a.liberoReceptions;
    }
    return a.name.localeCompare(b.name, 'es');
  });
};

const renderPlayerCell = (row: ComputedPlayerRow) => (
  <div className="flex items-center gap-2.5 min-w-[150px]">
    <div className="w-9 h-9 rounded-full bg-black border border-white/15 overflow-hidden shrink-0">
      {row.photoUrl ? (
        <img src={row.photoUrl} alt={row.name} className="w-full h-full object-cover object-top" />
      ) : (
        <div className="w-full h-full flex items-center justify-center text-[11px] font-black text-slate-400">
          #{row.number}
        </div>
      )}
    </div>
    <div className="min-w-0">
      <div className="font-black text-white truncate">{row.name}</div>
      <div className="flex items-center gap-1.5 text-[10px] text-slate-400 uppercase font-bold truncate">
        {row.teamLogo && <img src={row.teamLogo} alt="" className="w-3.5 h-3.5 object-contain shrink-0" />}
        <span className="truncate">{row.teamName}</span>
        <span>·</span>
        <span className="text-slate-500">{row.role}</span>
      </div>
    </div>
  </div>
);

const renderTop3Table = (
  rows: ComputedPlayerRow[],
  tab: ActiveTab,
  titleOverride?: string,
  subtitleOverride?: string
) => {
  const meta = getTabMeta(tab);
  const top3 = rows.slice(0, 3);
  const isMvp = tab === 'mvpScore';
  const isLibero = tab === PlayerRole.Libero;
  const colSpan = isMvp ? 7 : isLibero ? 5 : 3;

  return (
    <div className={`bg-corp-panel border rounded-2xl overflow-hidden shadow-xl ${meta.accent}`}>
      <div className="px-4 py-3 bg-black/40 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm sm:text-base font-black uppercase italic tracking-tight text-white">
            {titleOverride || meta.title}
          </h3>
          <p className="text-[11px] text-slate-400">{subtitleOverride || meta.subtitle}</p>
        </div>
        <span className="text-[10px] font-black uppercase tracking-widest px-2.5 py-1 rounded-lg bg-white/10 text-slate-200">
          Top 1 – 3
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs sm:text-sm text-left">
          <thead className="bg-black/30 text-[10px] uppercase font-bold tracking-widest text-slate-400 border-b border-white/10">
            <tr>
              <th className="px-3 py-2.5 text-center w-14">Pos</th>
              <th className="px-3 py-2.5">Jugador</th>
              {isMvp && (
                <>
                  <th className="px-2 py-2.5 text-center">Ataq</th>
                  <th className="px-2 py-2.5 text-center text-blue-300">Blq</th>
                  <th className="px-2 py-2.5 text-center text-emerald-300">Ace</th>
                  <th className="px-2 py-2.5 text-center text-yellow-300">MVP</th>
                </>
              )}
              {isLibero && (
                <>
                  <th className="px-2 py-2.5 text-center text-amber-300">Recep.</th>
                  <th className="px-2 py-2.5 text-center text-orange-300">Def.</th>
                </>
              )}
              <th className="px-3 py-2.5 text-center text-white w-24">{meta.short}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {top3.map((row, idx) => (
              <tr key={row.id} className={idx === 0 ? 'bg-amber-500/10' : 'hover:bg-white/5'}>
                <td className="px-3 py-2.5 text-center">
                  <span
                    className={`inline-flex items-center justify-center w-7 h-7 rounded-lg border text-xs font-black ${getRankStyle(
                      idx
                    )}`}
                  >
                    {getRankLabel(idx)}
                  </span>
                </td>
                <td className="px-3 py-2.5">{renderPlayerCell(row)}</td>
                {isMvp && (
                  <>
                    <td className="px-2 py-2.5 text-center font-mono tabular-nums text-slate-200">
                      {row.attackPoints}
                    </td>
                    <td className="px-2 py-2.5 text-center font-mono tabular-nums text-blue-300">
                      {row.blocks}
                    </td>
                    <td className="px-2 py-2.5 text-center font-mono tabular-nums text-emerald-300">
                      {row.aces}
                    </td>
                    <td className="px-2 py-2.5 text-center font-mono tabular-nums text-yellow-300">
                      {row.mvps}
                      {row.mvps > 0 && (
                        <span className="text-[9px] opacity-75 ml-0.5">(+{row.mvps * MVP_AWARD_BONUS})</span>
                      )}
                    </td>
                  </>
                )}
                {isLibero && (
                  <>
                    <td className="px-2 py-2.5 text-center font-mono tabular-nums text-amber-300">
                      {row.liberoReceptions}
                    </td>
                    <td className="px-2 py-2.5 text-center font-mono tabular-nums text-orange-300">
                      {row.liberoDigs}
                    </td>
                  </>
                )}
                <td className="px-3 py-2.5 text-center font-black text-base sm:text-lg text-vnl-accent tabular-nums">
                  {getScoreValue(row, tab)}
                </td>
              </tr>
            ))}
            {top3.length === 0 && (
              <tr>
                <td colSpan={colSpan} className="py-6 text-center text-xs font-bold uppercase text-slate-500">
                  No hay jugadores registrados para esta categoría
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const TopPlayers: React.FC<TopPlayersProps> = ({ tournament }) => {
  const [activeTab, setActiveTab] = useState<ActiveTab>('mvpScore');
  const [semiTab, setSemiTab] = useState<ActiveTab>('mvpScore');

  const allPlayers = useMemo(() => {
    return (tournament.teams || []).flatMap((t) =>
      (t.players || []).map((p) => buildRow(p, t, p.stats))
    );
  }, [tournament.teams]);

  // Identify semifinalist team IDs from tournament record + Semifinal/3rd/Final fixtures
  const semifinalTeamIds = useMemo(() => {
    const ids = new Set<string>(tournament.semifinalTeamIds || []);
    (tournament.fixtures || []).forEach((f) => {
      if (isSemifinalOrFinalGroup(f.group)) {
        if (f.teamAId && !f.teamAId.startsWith('PLACEHOLDER')) ids.add(f.teamAId);
        if (f.teamBId && !f.teamBId.startsWith('PLACEHOLDER')) ids.add(f.teamBId);
      }
    });
    return ids;
  }, [tournament.fixtures, tournament.semifinalTeamIds]);

  const hasSemifinalPhase = semifinalTeamIds.size > 0;

  const semiPlayers = useMemo(() => {
    if (!hasSemifinalPhase) return [];
    const semiStatsMap = tournament.semifinalPlayerStats || {};
    return (tournament.teams || [])
      .filter((t) => semifinalTeamIds.has(t.id))
      .flatMap((t) =>
        (t.players || []).map((p) => buildRow(p, t, semiStatsMap[p.id] || createEmptyPlayerStats()))
      );
  }, [hasSemifinalPhase, tournament.teams, tournament.semifinalPlayerStats, semifinalTeamIds]);

  const semifinalTeams = useMemo(() => {
    return (tournament.teams || []).filter((t) => semifinalTeamIds.has(t.id));
  }, [tournament.teams, semifinalTeamIds]);

  const generalSorted = useMemo(() => filterAndSortRows(allPlayers, activeTab), [allPlayers, activeTab]);
  const generalList = generalSorted.slice(0, 12);
  const semiSorted = useMemo(() => filterAndSortRows(semiPlayers, semiTab), [semiPlayers, semiTab]);

  const renderControlBars = (current: ActiveTab, onChange: (next: ActiveTab) => void) => (
    <div className="flex flex-col md:flex-row gap-3 justify-between items-stretch md:items-center bg-corp-panel p-3 sm:p-4 rounded-xl border border-white/5">
      {/* Barra de Posiciones (solo jugadores de cada rol) */}
      <div className="flex gap-2 overflow-x-auto pb-1 md:pb-0 scrollbar-thin">
        {POSITION_TABS.map((role) => (
          <button
            key={role}
            type="button"
            onClick={() => onChange(role)}
            className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-bold uppercase whitespace-nowrap transition ${
              current === role
                ? 'bg-white text-black shadow-md'
                : 'bg-black/40 text-slate-400 hover:text-white border border-white/5'
            }`}
          >
            {role}
          </button>
        ))}
      </div>

      {/* Barra de Categorías (MVP, Bloqueos, Aces) */}
      <div className="grid grid-cols-3 gap-2 w-full md:w-auto md:min-w-[270px]">
        {CATEGORY_TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => onChange(item.key)}
            className={`min-h-[46px] px-3 py-2 rounded-lg border flex flex-col items-center justify-center gap-0.5 transition ${
              current === item.key
                ? 'bg-corp-accent text-white border-corp-accent shadow-md'
                : 'bg-slate-800/90 text-slate-100 border-sky-200/30 hover:bg-slate-700 hover:text-white'
            }`}
          >
            <span className="text-base leading-none">{item.icon}</span>
            <span className="text-[10px] font-bold uppercase tracking-wider whitespace-nowrap">
              {item.label}
            </span>
          </button>
        ))}
      </div>
    </div>
  );

  const renderCardSubStats = (player: ComputedPlayerRow, tab: ActiveTab) => {
    if (tab === 'mvpScore') {
      return (
        <div className="flex flex-wrap gap-1.5 mt-1 text-[9px] font-bold text-slate-400">
          <span>Ataq {player.attackPoints}</span>
          <span className="text-blue-300">Blq {player.blocks}</span>
          <span className="text-emerald-300">Ace {player.aces}</span>
          {player.mvps > 0 && <span className="text-yellow-300">MVP x{player.mvps}</span>}
        </div>
      );
    }
    if (tab === PlayerRole.Libero) {
      return (
        <div className="flex flex-wrap gap-2 mt-1 text-[9px] font-bold">
          <span className="text-amber-300">Recep. {player.liberoReceptions}</span>
          <span className="text-orange-300">Def. {player.liberoDigs}</span>
        </div>
      );
    }
    return null;
  };

  const activeMeta = getTabMeta(activeTab);

  return (
    <div className="space-y-6">
      {/* 1. BARRAS DE SELECCIÓN: POSICIONES + CATEGORÍAS (MVP / BLOQUEOS / ACES) */}
      {renderControlBars(activeTab, setActiveTab)}

      {/* 2. TABLA TOP 1 AL 3 SEGÚN LA SELECCIÓN ACTUAL */}
      {renderTop3Table(generalSorted, activeTab)}

      {/* 3. LISTA COMPLETA FILTRADA (SOLO ROL O CATEGORÍA SELECCIONADA) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
        {generalList.map((player, index) => (
          <div
            key={player.id}
            className="bg-corp-panel border border-white/10 p-3 sm:p-4 rounded-xl flex items-center justify-between gap-2 hover:border-corp-accent/30 transition relative overflow-hidden"
          >
            <div className="absolute left-0 top-0 bottom-0 w-1 bg-gradient-to-b from-transparent via-corp-accent to-transparent opacity-50" />

            <div className="flex items-center gap-3 sm:gap-4 min-w-0">
              <div className="text-xl sm:text-2xl font-black text-white/25 w-7 text-center italic shrink-0 tabular-nums">
                {index + 1}
              </div>
              <div className="w-10 h-10 sm:w-12 sm:h-12 bg-black rounded-full border border-white/10 overflow-hidden shrink-0">
                {player.photoUrl ? (
                  <img src={player.photoUrl} alt={player.name} className="w-full h-full object-cover object-top" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-xs font-bold text-slate-500">
                    #{player.number}
                  </div>
                )}
              </div>
              <div className="min-w-0">
                <h3 className="text-white font-bold text-sm truncate">{player.name}</h3>
                <div className="flex items-center gap-1.5 text-xs text-slate-400 truncate">
                  {player.teamLogo && (
                    <img src={player.teamLogo} alt="" className="w-3.5 h-3.5 object-contain shrink-0" />
                  )}
                  <span className="uppercase font-bold text-[10px] truncate">{player.teamName}</span>
                  <span className="w-1 h-1 rounded-full bg-slate-600 shrink-0" />
                  <span className="truncate">{player.role || 'Jugador'}</span>
                </div>
                {renderCardSubStats(player, activeTab)}
              </div>
            </div>

            <div className="flex flex-col items-end shrink-0">
              <span className="text-2xl sm:text-3xl font-black text-corp-accent italic tracking-tighter leading-none tabular-nums">
                {getScoreValue(player, activeTab)}
              </span>
              <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest mt-0.5">
                {activeMeta.short}
              </span>
            </div>
          </div>
        ))}
        {generalList.length === 0 && (
          <div className="col-span-full py-10 text-center text-slate-500 font-bold uppercase text-xs">
            No hay jugadores registrados para esta selección
          </div>
        )}
      </div>

      {/* 4. TABLA APARTE: FASE SEMIFINAL (REINICIO DESDE 0 SOLO CLASIFICADOS) */}
      {hasSemifinalPhase && (
        <div className="space-y-4 bg-indigo-950/20 border border-indigo-400/35 rounded-2xl p-4 sm:p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-3">
            <div>
              <h3 className="text-lg sm:text-xl font-black uppercase italic tracking-tight text-white">
                🏆 Fase Semifinal · <span className="text-indigo-300">Conteo Independiente</span>
              </h3>
              <p className="text-xs text-slate-300">
                Reiniciado desde 0 exclusivamente con los equipos clasificados a semifinales.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {semifinalTeams.map((t) => (
                <span
                  key={t.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/45 border border-indigo-400/30 text-[10px] font-black uppercase text-indigo-100"
                >
                  {t.logoUrl && <img src={t.logoUrl} alt="" className="w-3.5 h-3.5 object-contain" />}
                  {t.name}
                </span>
              ))}
            </div>
          </div>

          {renderControlBars(semiTab, setSemiTab)}

          {renderTop3Table(
            semiSorted,
            semiTab,
            `Semifinales · ${getTabMeta(semiTab).title}`,
            'Tabla exclusiva del 1° al 3° puesto con puntos acumulados desde semifinales.'
          )}
        </div>
      )}
    </div>
  );
};
