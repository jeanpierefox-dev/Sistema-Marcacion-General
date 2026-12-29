import { GoogleGenAI, Type } from "@google/genai";
import { Team } from "../types";

// Safely retrieve API Key without crashing if process is not defined in browser
const getApiKey = () => {
  try {
    // @ts-ignore
    if (typeof process !== 'undefined' && process.env) {
      // @ts-ignore
      if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
      // @ts-ignore
      if (process.env.API_KEY) return process.env.API_KEY;
    }
  } catch (e) {
    // Ignore error in browser environments where process is undefined
  }
  try {
    const metaEnv = (import.meta as any).env;
    if (metaEnv?.VITE_GEMINI_API_KEY) return metaEnv.VITE_GEMINI_API_KEY;
    if (metaEnv?.GEMINI_API_KEY) return metaEnv.GEMINI_API_KEY;
  } catch (e) {
    // Ignore
  }
  return '';
};

const apiKey = getApiKey();

const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

export type FixtureFormat = 'AUTO' | 'LEAGUE' | 'GROUPS' | 'KNOCKOUT' | 'KNOCKOUT_4';
export type AutoStrategyId = 'LEAGUE' | 'GROUPS_RR' | 'GROUPS_2M' | 'KNOCKOUT';
export type KnockoutDepth = 'NONE' | 'FINAL' | 'SEMIS' | 'QUARTERS' | 'OCTAVOS';

export interface TournamentPlan {
  strategy: AutoStrategyId;
  effectiveFormat: 'LEAGUE' | 'GROUPS' | 'KNOCKOUT';
  title: string;
  shortTag: string;
  groupSizes: number[];
  groupMatchesCount: number;
  knockoutStage: KnockoutDepth;
  includeThirdPlace: boolean;
  knockoutMatchesCount: number;
  totalMatches: number;
  totalDays: number;
  courts: number;
  avgMatchesPerDay: number;
  maxMatchesPerCourtDay: number;
  dayBreakdown: Array<{ dayIndex: number; matches: number; label: string }>;
  daySummary: string[];
  recommended: boolean;
  feasible: boolean;
  reason: string;
}

export interface FixtureGenerationConfig {
  format: FixtureFormat;
  knockout: 'SEMIS' | 'FINAL' | 'NONE';
  courts?: number;
  planOverride?: AutoStrategyId;
  matchesPerTeamPerDay?: number | null;
  maxMatchesPerDay?: number | null;
  includeThirdPlace?: boolean;
  groupCount?: number | null;
  customGroups?: Record<string, string[]>;
}

const shuffleArray = <T,>(items: T[]): T[] => {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};

const distributeBalancedSizes = (totalTeams: number, numGroups: number): number[] => {
  const clampedGroups = Math.max(1, Math.min(numGroups, totalTeams));
  const base = Math.floor(totalTeams / clampedGroups);
  const remainder = totalTeams % clampedGroups;
  return Array.from({ length: clampedGroups }, (_, idx) => (idx < remainder ? base + 1 : base));
};

export const computeGroupSizes = (totalTeams: number, preferredGroupCount?: number | null): number[] => {
  if (totalTeams <= 0) return [];
  if (preferredGroupCount && preferredGroupCount >= 1) {
    const clamped = Math.max(1, Math.min(Math.floor(preferredGroupCount), totalTeams));
    return distributeBalancedSizes(totalTeams, clamped);
  }
  if (totalTeams <= 3) return [totalTeams];
  if (totalTeams === 4) return [2, 2];
  if (totalTeams === 5) return [3, 2];

  const numGroups = Math.max(2, Math.floor(totalTeams / 3));
  return distributeBalancedSizes(totalTeams, numGroups);
};

// Choose balanced groups of 3-5 teams ideal for full round-robin inside each group
const computeRoundRobinGroupSizes = (totalTeams: number, preferredGroupCount?: number | null): number[] => {
  if (preferredGroupCount && preferredGroupCount >= 1) {
    const clamped = Math.max(1, Math.min(Math.floor(preferredGroupCount), totalTeams));
    return distributeBalancedSizes(totalTeams, clamped);
  }
  if (totalTeams <= 5) return [totalTeams];
  if (totalTeams <= 7) return distributeBalancedSizes(totalTeams, 2); // [3,3], [4,3]
  if (totalTeams <= 10) return distributeBalancedSizes(totalTeams, 2); // [4,4], [5,4], [5,5]
  if (totalTeams <= 11) return distributeBalancedSizes(totalTeams, 3); // [4,4,3]
  if (totalTeams <= 16) return distributeBalancedSizes(totalTeams, 4); // [3,3,3,3]..[4,4,4,4]
  const numGroups = Math.max(4, Math.ceil(totalTeams / 4));
  return distributeBalancedSizes(totalTeams, numGroups);
};

const countRoundRobinMatches = (groupSizes: number[]): number =>
  groupSizes.reduce((sum, s) => sum + (s * (s - 1)) / 2, 0);

const countTwoMatchGroupMatches = (groupSizes: number[]): number =>
  groupSizes.reduce((sum, s) => (s < 2 ? sum : s === 2 ? sum + 2 : sum + s), 0);

const formatGroupSizesLabel = (sizes: number[]): string => {
  if (sizes.length === 0) return '';
  if (sizes.length === 1) return `1 grupo de ${sizes[0]}`;
  const allEqual = sizes.every((s) => s === sizes[0]);
  if (allEqual) return `${sizes.length} grupos de ${sizes[0]}`;
  return `${sizes.length} grupos (${sizes.join('-')})`;
};

export const formatGroupPreview = (totalTeams: number, preferredGroupCount?: number | null): string => {
  if (totalTeams < 2) return 'Selecciona al menos 2 equipos para formar grupos.';
  const sizes = computeGroupSizes(totalTeams, preferredGroupCount);
  const parityLabel = totalTeams % 2 === 1 ? 'impar' : 'par';
  const allEqual = sizes.every((s) => s === sizes[0]);
  const groupSummary =
    sizes.length === 1
      ? `1 grupo (${sizes[0]} equipos)`
      : allEqual
        ? `${sizes.length} grupos de ${sizes[0]} equipos`
        : `${sizes.length} grupos`;
  const breakdown = sizes.map((s, i) => `Grupo ${String.fromCharCode(65 + i)}: ${s}`).join(', ');
  return `${totalTeams} equipos (${parityLabel}) → ${groupSummary} (${breakdown}) · 2 partidos por equipo`;
};

export const formatKnockoutPreview = (totalTeams: number): string => {
  if (totalTeams < 2) return 'Selecciona al menos 2 equipos para armar la llave.';
  if (totalTeams === 2) return '2 equipos → Gran Final directa';
  if (totalTeams === 3) return '3 equipos → 1 Semifinal + Gran Final (1 equipo pasa directo)';
  if (totalTeams === 4) return '4 equipos → Semifinales + 3er Puesto + Gran Final';
  if (totalTeams <= 8) {
    const byes = 8 - totalTeams;
    return `${totalTeams} equipos → Cuartos + Semifinales + 3er Puesto + Gran Final${byes > 0 ? ` (${byes} pase${byes > 1 ? 's' : ''} directo${byes > 1 ? 's' : ''})` : ''}`;
  }
  const byes = Math.max(0, 16 - totalTeams);
  return `${totalTeams} equipos → Octavos + Cuartos + Semifinales + 3er Puesto + Gran Final${byes > 0 ? ` (${byes} pase${byes > 1 ? 's' : ''} directo${byes > 1 ? 's' : ''})` : ''}`;
};

const getLocalDateIso = (date: Date = new Date()): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const parseStrictIsoDate = (dateStr?: string): { y: number; m: number; d: number } | null => {
  if (!dateStr) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
};

export const buildAvailableDates = (
  startDate: string,
  endDate: string,
  matchDays: string[] = []
): string[] => {
  const startParts = parseStrictIsoDate(startDate);
  const endParts = parseStrictIsoDate(endDate);
  const fallbackStart = startParts ? new Date(Date.UTC(startParts.y, startParts.m - 1, startParts.d)) : (() => {
    const now = new Date();
    return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  })();
  let fallbackEnd = endParts ? new Date(Date.UTC(endParts.y, endParts.m - 1, endParts.d)) : new Date(fallbackStart);
  if (fallbackEnd < fallbackStart) fallbackEnd = new Date(fallbackStart);

  const normalizeDay = (d: string) =>
    d.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const dayMap: Record<string, number> = {
    domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6,
  };
  const allowedDayIndices = matchDays.length > 0
    ? matchDays.map(d => dayMap[normalizeDay(d)]).filter(d => d !== undefined)
    : null;

  const dates: string[] = [];
  const current = new Date(fallbackStart);
  let safetyCounter = 0;
  while (current <= fallbackEnd && safetyCounter < 365) {
    const dayIndex = current.getUTCDay();
    if (!allowedDayIndices || allowedDayIndices.length === 0 || allowedDayIndices.includes(dayIndex)) {
      const y = current.getUTCFullYear();
      const m = String(current.getUTCMonth() + 1).padStart(2, '0');
      const d = String(current.getUTCDate()).padStart(2, '0');
      dates.push(`${y}-${m}-${d}`);
    }
    current.setUTCDate(current.getUTCDate() + 1);
    safetyCounter++;
  }

  if (dates.length === 0) {
    const y = fallbackStart.getUTCFullYear();
    const m = String(fallbackStart.getUTCMonth() + 1).padStart(2, '0');
    const d = String(fallbackStart.getUTCDate()).padStart(2, '0');
    dates.push(`${y}-${m}-${d}`);
  }
  return dates;
};

export const redistributeFixtureDates = <T extends { date: string }>(
  fixtures: T[],
  startDate: string,
  endDate: string,
  matchDays: string[] = []
): T[] => {
  const validDates = buildAvailableDates(startDate, endDate, matchDays);
  if (fixtures.length === 0 || validDates.length === 0) return fixtures;
  if (validDates.length === 1) {
    return fixtures.map((f) => ({ ...f, date: validDates[0] }));
  }
  const uniqueOldDates = Array.from(new Set(fixtures.map((f) => f.date))).sort();
  if (uniqueOldDates.length <= 1) {
    return fixtures.map((f) => ({ ...f, date: validDates[0] }));
  }
  return fixtures.map((f) => {
    const oldIdx = uniqueOldDates.indexOf(f.date);
    const ratio = oldIdx / Math.max(1, uniqueOldDates.length - 1);
    const targetIdx = Math.min(validDates.length - 1, Math.max(0, Math.round(ratio * (validDates.length - 1))));
    return { ...f, date: validDates[targetIdx] };
  });
};

// Distribute a count of matches into `days` buckets sequentially as evenly as possible
const splitMatchesAcrossDays = (totalMatches: number, days: number): number[] => {
  const d = Math.max(1, days);
  if (totalMatches <= 0) return Array(d).fill(0);
  const base = Math.floor(totalMatches / d);
  const rem = totalMatches % d;
  return Array.from({ length: d }, (_, idx) => (idx < rem ? base + 1 : base));
};

const buildDayBreakdownForPlan = (
  groupMatchesCount: number,
  knockoutStage: KnockoutDepth,
  includeThirdPlace: boolean,
  totalTeams: number,
  totalDays: number,
  strategy: AutoStrategyId
): Array<{ dayIndex: number; matches: number; label: string }> => {
  const d = Math.max(1, totalDays);

  if (strategy === 'KNOCKOUT') {
    const rounds: Array<{ count: number; label: string }> = [];
    if (totalTeams <= 2) {
      rounds.push({ count: 1, label: 'Final' });
    } else if (totalTeams === 3) {
      rounds.push({ count: 1, label: 'Semifinal' });
      rounds.push({ count: 1, label: 'Final' });
    } else if (totalTeams === 4) {
      rounds.push({ count: 2, label: 'Semis' });
      rounds.push({ count: includeThirdPlace ? 2 : 1, label: includeThirdPlace ? '3ro y Final' : 'Final' });
    } else if (totalTeams <= 8) {
      const qfCount = totalTeams - 4;
      rounds.push({ count: qfCount, label: 'Cuartos' });
      rounds.push({ count: 2, label: 'Semis' });
      rounds.push({ count: includeThirdPlace ? 2 : 1, label: includeThirdPlace ? '3ro y Final' : 'Final' });
    } else {
      const ofCount = Math.min(8, totalTeams - 8);
      rounds.push({ count: ofCount, label: 'Octavos' });
      rounds.push({ count: 4, label: 'Cuartos' });
      rounds.push({ count: 2, label: 'Semis' });
      rounds.push({ count: includeThirdPlace ? 2 : 1, label: includeThirdPlace ? '3ro y Final' : 'Final' });
    }

    const buckets = Array.from({ length: d }, (_, i) => ({
      dayIndex: i,
      matches: 0,
      labels: [] as string[],
    }));
    rounds.forEach((r, idx) => {
      const pos = d <= 1 ? 0 : Math.min(d - 1, Math.round((idx / Math.max(1, rounds.length - 1)) * (d - 1)));
      buckets[pos].matches += r.count;
      buckets[pos].labels.push(r.label);
    });
    return buckets.map((b) => ({
      dayIndex: b.dayIndex,
      matches: b.matches,
      label: b.labels.length > 0 ? b.labels.join(' + ') : 'Libre',
    }));
  }

  // Group / League + Knockout
  const stageLabel = strategy === 'LEAGUE' ? 'Liga' : 'Grupos';
  if (d === 1) {
    const koLabels: string[] = [];
    let koCount = 0;
    if (knockoutStage === 'QUARTERS') {
      koCount = 4 + 2 + (includeThirdPlace ? 2 : 1);
      koLabels.push('Cuartos + Semis + Final');
    } else if (knockoutStage === 'SEMIS') {
      koCount = 2 + (includeThirdPlace ? 2 : 1);
      koLabels.push('Semis + Final');
    } else if (knockoutStage === 'FINAL') {
      koCount = 1;
      koLabels.push('Final');
    }
    return [{
      dayIndex: 0,
      matches: groupMatchesCount + koCount,
      label: koLabels.length > 0 ? `${stageLabel} + ${koLabels[0]}` : stageLabel,
    }];
  }

  if (knockoutStage === 'QUARTERS' && d >= 3) {
    const groupDays = d - 2;
    const perGroupDay = splitMatchesAcrossDays(groupMatchesCount, groupDays);
    const out = perGroupDay.map((m, idx) => ({
      dayIndex: idx,
      matches: m,
      label: stageLabel,
    }));
    out.push({ dayIndex: d - 2, matches: 4, label: 'Cuartos' });
    out.push({
      dayIndex: d - 1,
      matches: 2 + (includeThirdPlace ? 2 : 1),
      label: includeThirdPlace ? 'Semis, 3ro y Final' : 'Semis y Final',
    });
    return out;
  }

  if (knockoutStage === 'QUARTERS' && d === 2) {
    return [
      { dayIndex: 0, matches: groupMatchesCount, label: stageLabel },
      { dayIndex: 1, matches: 4 + 2 + (includeThirdPlace ? 2 : 1), label: includeThirdPlace ? 'Cuartos, Semis, 3ro y Final' : 'Cuartos, Semis y Final' },
    ];
  }

  if (knockoutStage === 'SEMIS') {
    const groupDays = d - 1;
    const perGroupDay = splitMatchesAcrossDays(groupMatchesCount, groupDays);
    const out = perGroupDay.map((m, idx) => ({
      dayIndex: idx,
      matches: m,
      label: stageLabel,
    }));
    out.push({
      dayIndex: d - 1,
      matches: 2 + (includeThirdPlace ? 2 : 1),
      label: includeThirdPlace ? 'Semis, 3ro y Final' : 'Semis y Final',
    });
    return out;
  }

  if (knockoutStage === 'FINAL') {
    const groupDays = d - 1;
    const perGroupDay = splitMatchesAcrossDays(groupMatchesCount, groupDays);
    const out = perGroupDay.map((m, idx) => ({
      dayIndex: idx,
      matches: m,
      label: stageLabel,
    }));
    out.push({ dayIndex: d - 1, matches: 1, label: 'Gran Final' });
    return out;
  }

  // No knockout stage
  return splitMatchesAcrossDays(groupMatchesCount, d).map((m, idx) => ({
    dayIndex: idx,
    matches: m,
    label: stageLabel,
  }));
};

const summarizeKnockoutLabel = (stage: KnockoutDepth, includeThirdPlace: boolean): string => {
  if (stage === 'NONE') return 'Sin fase final';
  if (stage === 'FINAL') return 'Gran Final';
  if (stage === 'SEMIS') return includeThirdPlace ? 'Semis + 3ro + Final' : 'Semis + Final';
  if (stage === 'QUARTERS') return includeThirdPlace ? 'Cuartos + Semis + 3ro + Final' : 'Cuartos + Semis + Final';
  return includeThirdPlace ? 'Octavos + Cuartos + Semis + 3ro + Final' : 'Octavos + Cuartos + Semis + Final';
};

export const buildTournamentPlanOptions = (
  totalTeams: number,
  startDate: string,
  endDate: string,
  matchDays: string[] = [],
  courts = 1
): TournamentPlan[] => {
  const safeTeams = Math.max(2, totalTeams);
  const safeCourts = Math.max(1, Math.min(8, Math.floor(courts || 1)));
  const dates = buildAvailableDates(startDate || getLocalDateIso(), endDate || startDate || getLocalDateIso(), matchDays);
  const totalDays = dates.length;
  const maxComfortPerCourtDay = 8;
  const maxHardPerCourtDay = 12;

  const makePlan = (
    strategy: AutoStrategyId,
    groupSizes: number[],
    groupMatchesCount: number,
    knockoutStage: KnockoutDepth,
    includeThirdPlace: boolean,
    title: string,
    shortTag: string,
    reasonBase: string
  ): TournamentPlan => {
    const dayBreakdown = buildDayBreakdownForPlan(
      groupMatchesCount,
      knockoutStage,
      includeThirdPlace,
      safeTeams,
      totalDays,
      strategy
    );
    const totalMatches = dayBreakdown.reduce((sum, d) => sum + d.matches, 0);
    const knockoutMatchesCount = totalMatches - groupMatchesCount;
    const maxDayMatches = Math.max(1, ...dayBreakdown.map((d) => d.matches));
    const maxMatchesPerCourtDay = Math.ceil(maxDayMatches / safeCourts);
    const avgMatchesPerDay = Number((totalMatches / totalDays).toFixed(1));
    const feasible = maxMatchesPerCourtDay <= maxHardPerCourtDay;
    const daySummary = dayBreakdown.map((d) => `Día ${d.dayIndex + 1}: ${d.matches}p (${d.label})`);

    return {
      strategy,
      effectiveFormat: strategy === 'KNOCKOUT' ? 'KNOCKOUT' : strategy === 'LEAGUE' ? 'LEAGUE' : 'GROUPS',
      title,
      shortTag,
      groupSizes,
      groupMatchesCount,
      knockoutStage,
      includeThirdPlace,
      knockoutMatchesCount,
      totalMatches,
      totalDays,
      courts: safeCourts,
      avgMatchesPerDay,
      maxMatchesPerCourtDay,
      dayBreakdown,
      daySummary,
      recommended: false,
      feasible,
      reason: reasonBase,
    };
  };

  const candidates: TournamentPlan[] = [];

  // 1. DIRECT KNOCKOUT (Always finishes in minimum possible matches!)
  const koStage: KnockoutDepth =
    safeTeams <= 2 ? 'FINAL' : safeTeams <= 4 ? 'SEMIS' : safeTeams <= 8 ? 'QUARTERS' : 'OCTAVOS';
  const koThird = safeTeams >= 4;
  candidates.push(
    makePlan(
      'KNOCKOUT',
      [],
      0,
      koStage,
      koThird,
      `Eliminación Directa (${summarizeKnockoutLabel(koStage, koThird)})`,
      'Llave directa',
      `Mínimo de partidos posible (${safeTeams >= 4 ? safeTeams : safeTeams - 1}p). Ideal cuando hay pocos días o muchos equipos.`
    )
  );

  // 2. COMPACT GROUPS (2 matches per team) + KNOCKOUT
  if (safeTeams >= 4) {
    const g2Sizes = computeGroupSizes(safeTeams);
    const g2Matches = countTwoMatchGroupMatches(g2Sizes);
    const g2KoStage: KnockoutDepth =
      safeTeams >= 8 && totalDays >= 3
        ? 'QUARTERS'
        : 'SEMIS';
    const g2Third = true;
    candidates.push(
      makePlan(
        'GROUPS_2M',
        g2Sizes,
        g2Matches,
        g2KoStage,
        g2Third,
        `${formatGroupSizesLabel(g2Sizes)} (2p/eq) + ${summarizeKnockoutLabel(g2KoStage, g2Third)}`,
        'Grupos rápido',
        `Cada equipo juega mínimo 2 partidos en grupos y luego ${g2KoStage === 'QUARTERS' ? 'Cuartos, Semis y Final' : 'Semis y Final'} dentro de los ${totalDays} día${totalDays > 1 ? 's' : ''}.`
      )
    );
  }

  // 3. FULL ROUND-ROBIN GROUPS + KNOCKOUT
  if (safeTeams >= 6) {
    const rrSizes = computeRoundRobinGroupSizes(safeTeams);
    const rrMatches = countRoundRobinMatches(rrSizes);
    const rrKoStage: KnockoutDepth =
      rrSizes.length >= 4 && totalDays >= 3
        ? 'QUARTERS'
        : totalDays >= 2
          ? 'SEMIS'
          : 'FINAL';
    const rrThird = rrKoStage === 'SEMIS' || rrKoStage === 'QUARTERS';
    candidates.push(
      makePlan(
        'GROUPS_RR',
        rrSizes,
        rrMatches,
        rrKoStage,
        rrThird,
        `${formatGroupSizesLabel(rrSizes)} (Todos c/ todos) + ${summarizeKnockoutLabel(rrKoStage, rrThird)}`,
        'Grupos completo',
        `Todos se enfrentan dentro de su grupo (${rrMatches}p) y cierran con ${summarizeKnockoutLabel(rrKoStage, rrThird)}.`
      )
    );
  }

  // 4. SINGLE LEAGUE (Everyone vs Everyone) + optional knockout
  if (safeTeams >= 2 && safeTeams <= 14) {
    const lgMatches = (safeTeams * (safeTeams - 1)) / 2;
    const lgKoStage: KnockoutDepth =
      safeTeams >= 4 && totalDays >= 3 ? 'SEMIS' : safeTeams >= 2 && totalDays >= 2 ? 'FINAL' : 'NONE';
    const lgThird = lgKoStage === 'SEMIS';
    candidates.push(
      makePlan(
        'LEAGUE',
        [safeTeams],
        lgMatches,
        lgKoStage,
        lgThird,
        `Liga Todos c/ Todos${lgKoStage !== 'NONE' ? ` + ${summarizeKnockoutLabel(lgKoStage, lgThird)}` : ''}`,
        'Liga completa',
        `Máxima justicia deportiva: cada equipo enfrenta a todos los demás.`
      )
    );
  }

  // Score candidates to pick the best tournament experience that genuinely finishes comfortably inside totalDays
  let bestPlan = candidates[0];
  let bestScore = -Infinity;

  for (const plan of candidates) {
    let score = 0;

    // Strong penalty if a single day overwhelms the courts
    if (plan.maxMatchesPerCourtDay > maxHardPerCourtDay) {
      score -= 1000 + (plan.maxMatchesPerCourtDay - maxHardPerCourtDay) * 60;
    } else if (plan.maxMatchesPerCourtDay > maxComfortPerCourtDay) {
      score -= (plan.maxMatchesPerCourtDay - maxComfortPerCourtDay) * 30;
    }

    // Special handling for 1-day blitz: knockout is cleaner unless <= 4 teams
    if (totalDays === 1) {
      if (plan.strategy === 'KNOCKOUT' && safeTeams >= 4) score += 220;
      else if (plan.strategy === 'LEAGUE' && safeTeams <= 4) score += 180;
      else if (plan.strategy === 'GROUPS_2M' && safeTeams <= 6 && safeCourts >= 2) score += 190;
      else score -= 80;
    } else {
      // Multi-day tournaments: prioritize guarantees of >= 2 matches/team + exciting knockout finale
      if (plan.strategy === 'LEAGUE') {
        if (safeTeams <= 5 && plan.maxMatchesPerCourtDay <= 6) score += 260;
        else if (safeTeams <= 6 && plan.maxMatchesPerCourtDay <= 7) score += 220;
        else score -= 90;
      }

      if (plan.strategy === 'GROUPS_RR') {
        if (plan.maxMatchesPerCourtDay <= 7) score += 275;
        else if (plan.maxMatchesPerCourtDay <= 10) score += 155;
        else score -= 40;
      }

      if (plan.strategy === 'GROUPS_2M') {
        if (plan.maxMatchesPerCourtDay <= 8) score += 235;
        else if (plan.maxMatchesPerCourtDay <= 10) score += 210;
        else score += 90;
        // Bonus when it fits an exciting Quarters -> Semis -> Final curve across 3 days (e.g. 10 teams in 3 days on 1 court!)
        if (totalDays === 3 && plan.knockoutStage === 'QUARTERS' && plan.maxMatchesPerCourtDay <= 10) {
          score += 50;
        }
        // Bonus when 2 days is tight for full round-robin groups
        if (totalDays === 2 && plan.maxMatchesPerCourtDay <= 10) {
          score += 45;
        }
      }

      if (plan.strategy === 'KNOCKOUT') {
        // Prefer knockout automatically only when group formats exceed comfortable capacity
        score += 110;
      }
    }

    // Prefer balanced days (avoid empty/1-match filler days if another plan is better balanced)
    const minDayMatches = Math.min(...plan.dayBreakdown.map((d) => d.matches));
    if (minDayMatches === 0 && totalDays > 1) score -= 120;
    if (plan.totalMatches >= totalDays * 2) score += 25;

    // Slight tie-breaker favoring rich competition inside comfort capacity
    if (plan.maxMatchesPerCourtDay <= maxComfortPerCourtDay) {
      score += Math.min(plan.totalMatches, 28);
    }

    if (score > bestScore) {
      bestScore = score;
      bestPlan = plan;
    }
  }

  bestPlan.recommended = true;
  // Sort so recommended is always first, then feasible before overloaded
  return [...candidates].sort((a, b) => {
    if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
    if (a.feasible !== b.feasible) return a.feasible ? -1 : 1;
    return b.totalMatches - a.totalMatches;
  });
};

export const computeOptimalTournamentPlan = (
  totalTeams: number,
  startDate: string,
  endDate: string,
  matchDays: string[] = [],
  courts = 1,
  planOverride?: AutoStrategyId
): TournamentPlan => {
  const options = buildTournamentPlanOptions(totalTeams, startDate, endDate, matchDays, courts);
  if (planOverride) {
    const matched = options.find((o) => o.strategy === planOverride);
    if (matched) return matched;
  }
  return options[0];
};

export const formatAutoPlanPreview = (
  totalTeams: number,
  startDate: string,
  endDate: string,
  matchDays: string[] = [],
  courts = 1,
  planOverride?: AutoStrategyId
): string => {
  if (totalTeams < 2) return 'Selecciona al menos 2 equipos para calcular el plan automático.';
  const plan = computeOptimalTournamentPlan(totalTeams, startDate, endDate, matchDays, courts, planOverride);
  return `${plan.title} · ${plan.totalMatches} partidos en ${plan.totalDays} día${plan.totalDays > 1 ? 's' : ''} (${plan.daySummary.join(' | ')})`;
};

export const generateSmartFixture = async (
  teams: Team[],
  startDate: string,
  endDate: string,
  matchDays: string[] = [],
  config: FixtureGenerationConfig = { format: 'AUTO', knockout: 'SEMIS', courts: 1 }
): Promise<{ groups: any; fixtures: any[]; appliedPlan?: TournamentPlan; suggestedEndDate?: string }> => {
  try {
    // Use deterministic duration-aware scheduler for AUTO, GROUPS, direct KNOCKOUT brackets,
    // or whenever exact matchesPerTeamPerDay or maxMatchesPerDay is requested.
    if (
      config.format === 'AUTO' ||
      config.format === 'GROUPS' ||
      config.format === 'KNOCKOUT' ||
      config.format === 'KNOCKOUT_4' ||
      Boolean(config.matchesPerTeamPerDay && config.matchesPerTeamPerDay >= 1) ||
      Boolean(config.maxMatchesPerDay && config.maxMatchesPerDay >= 1) ||
      Boolean(config.customGroups && Object.keys(config.customGroups).length > 0)
    ) {
      return generateBasicFixture(teams, startDate, endDate, matchDays, config);
    }

    // Use deterministic fallback if no API key is present
    if (!ai || !apiKey) {
      return generateBasicFixture(teams, startDate, endDate, matchDays, config);
    }

    const shuffledInputTeams = shuffleArray(teams);
    const teamNames = shuffledInputTeams.map(t => ({ id: t.id, name: t.name }));
    const daysString = matchDays.length > 0 ? matchDays.join(', ') : "any day";
    const validDates = buildAvailableDates(startDate, endDate, matchDays);
    const lastDate = validDates[validDates.length - 1] || endDate;

    const prompt = `
      Create a volleyball tournament fixture for these teams (already randomly shuffled): ${JSON.stringify(teamNames)}.
      The tournament runs from ${startDate} to ${endDate}.
      Valid dates: ${validDates.join(', ')}.

      CONFIGURATION:
      - Format: SINGLE LEAGUE (Round Robin - Everyone plays everyone).
      - Knockout Phase: ${config.knockout}.

      IMPORTANT RULES:
      1. Put ALL teams in a single group called "Fase Regular".
      2. Generate a RANDOMIZED match schedule ensuring teams play according to the format. Do NOT keep teams in alphabetical or input order.
      3. **CRITICAL**: Matches MUST ONLY be scheduled on the following days of the week: ${daysString}.
      4. Schedule regular phase matches strictly BEFORE ${lastDate} when there are multiple valid dates and a knockout phase.

      **KNOCKOUT PHASE INSTRUCTIONS:**
      ${config.knockout === 'SEMIS' ? `
      - Schedule 2 Semifinal matches on ${lastDate}.
      - Semifinal 1: "PLACEHOLDER_SF1_A" vs "PLACEHOLDER_SF1_B".
      - Semifinal 2: "PLACEHOLDER_SF2_A" vs "PLACEHOLDER_SF2_B".
      - Final on ${lastDate}: "PLACEHOLDER_FINAL_A" vs "PLACEHOLDER_FINAL_B".
      ` : config.knockout === 'FINAL' ? `
      - Schedule 1 Final match on ${lastDate}: "PLACEHOLDER_FINAL_A" vs "PLACEHOLDER_FINAL_B".
      ` : ''}

      Set the 'group' property for knockout matches to "Semifinal" or "Final".
      5. Return JSON with 'groupsArray' and 'fixtures'.
    `;

    let retries = 2;
    let lastError = null;

    while (retries > 0) {
      try {
        const response = await ai.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: prompt,
          config: {
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                groupsArray: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      groupName: { type: Type.STRING },
                      teamIds: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING }
                      }
                    },
                    required: ["groupName", "teamIds"]
                  }
                },
                fixtures: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      date: { type: Type.STRING, description: "YYYY-MM-DD format" },
                      teamAId: { type: Type.STRING },
                      teamBId: { type: Type.STRING },
                      group: { type: Type.STRING }
                    },
                    required: ["date", "teamAId", "teamBId", "group"]
                  }
                }
              },
              required: ["groupsArray", "fixtures"]
            }
          }
        });

        let text = response.text;
        if (!text) throw new Error("Empty response from AI");

        text = text.replace(/```json/g, '').replace(/```/g, '').trim();
        const data = JSON.parse(text);

        const groupsMap: Record<string, string[]> = {};
        if (data.groupsArray && Array.isArray(data.groupsArray)) {
          data.groupsArray.forEach((g: any) => {
            if (g.groupName && g.teamIds) {
              groupsMap[g.groupName] = g.teamIds;
            }
          });
        }

        const rawFixtures = Array.isArray(data.fixtures) ? data.fixtures : [];
        if (rawFixtures.length === 0) {
          return generateBasicFixture(teams, startDate, endDate, matchDays, config);
        }

        const validDateSet = new Set(validDates);
        const fixtures = rawFixtures.map((f: any, idx: number) => {
          const candidate = typeof f.date === 'string' ? f.date.slice(0, 10) : '';
          return {
            ...f,
            date: validDateSet.has(candidate)
              ? candidate
              : validDates[idx % validDates.length]
          };
        });

        return { groups: groupsMap, fixtures };
      } catch (err: any) {
        console.warn(`Gemini attempt failed (${retries} left):`, err.message);
        lastError = err;
        retries--;
        if (retries > 0) {
          await new Promise(resolve => setTimeout(resolve, 800));
        }
      }
    }

    throw lastError || new Error("All retry attempts failed");
  } catch (error) {
    console.error("Gemini Service Failed - Using Deterministic Generator", error);
    return generateBasicFixture(teams, startDate, endDate, matchDays, config);
  }
};

export const analyzeMatchStats = async (matchStats: any) => {
  if (!ai || !apiKey) return "Análisis de IA no disponible (Falta API Key).";

  try {
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: `Analyze these volleyball match statistics and provide a brief, professional commentary in Spanish highlighting the MVP and key moments: ${JSON.stringify(matchStats)}`
    });
    return response.text;
  } catch (e) {
    return "Error generando análisis.";
  }
};

// Build quarterfinal pairings based on number of groups (2, 3, or 4+)
const buildQuarterfinalPairingsFromGroups = (numGroups: number): Array<[string, string]> => {
  if (numGroups === 2) {
    return [
      ['PLACEHOLDER_GRP_1A', 'PLACEHOLDER_GRP_4B'],
      ['PLACEHOLDER_GRP_2B', 'PLACEHOLDER_GRP_3A'],
      ['PLACEHOLDER_GRP_1B', 'PLACEHOLDER_GRP_4A'],
      ['PLACEHOLDER_GRP_2A', 'PLACEHOLDER_GRP_3B'],
    ];
  }
  if (numGroups === 3) {
    return [
      ['PLACEHOLDER_GRP_1A', 'PLACEHOLDER_BEST3_1'],
      ['PLACEHOLDER_GRP_2B', 'PLACEHOLDER_GRP_2C'],
      ['PLACEHOLDER_GRP_1B', 'PLACEHOLDER_BEST3_2'],
      ['PLACEHOLDER_GRP_1C', 'PLACEHOLDER_GRP_2A'],
    ];
  }
  if (numGroups >= 4) {
    return [
      ['PLACEHOLDER_GRP_1A', 'PLACEHOLDER_GRP_2B'],
      ['PLACEHOLDER_GRP_1C', 'PLACEHOLDER_GRP_2D'],
      ['PLACEHOLDER_GRP_1B', 'PLACEHOLDER_GRP_2A'],
      ['PLACEHOLDER_GRP_1D', 'PLACEHOLDER_GRP_2C'],
    ];
  }
  // Single group fallback: 1v8, 4v5, 2v7, 3v6
  return [
    ['PLACEHOLDER_SEED_1', 'PLACEHOLDER_SEED_8'],
    ['PLACEHOLDER_SEED_4', 'PLACEHOLDER_SEED_5'],
    ['PLACEHOLDER_SEED_2', 'PLACEHOLDER_SEED_7'],
    ['PLACEHOLDER_SEED_3', 'PLACEHOLDER_SEED_6'],
  ];
};

const buildSemifinalPairingsFromGroups = (numGroups: number): Array<[string, string]> => {
  if (numGroups === 2) {
    return [
      ['PLACEHOLDER_SF1_A', 'PLACEHOLDER_SF1_B'], // 1ºA vs 2ºB
      ['PLACEHOLDER_SF2_A', 'PLACEHOLDER_SF2_B'], // 1ºB vs 2ºA
    ];
  }
  if (numGroups === 3) {
    return [
      ['PLACEHOLDER_GRP_1A', 'PLACEHOLDER_BEST2_1'],
      ['PLACEHOLDER_GRP_1B', 'PLACEHOLDER_GRP_1C'],
    ];
  }
  if (numGroups >= 4) {
    return [
      ['PLACEHOLDER_GRP_1A', 'PLACEHOLDER_GRP_1D'],
      ['PLACEHOLDER_GRP_1B', 'PLACEHOLDER_GRP_1C'],
    ];
  }
  return [
    ['PLACEHOLDER_SF1_A', 'PLACEHOLDER_SF1_B'],
    ['PLACEHOLDER_SF2_A', 'PLACEHOLDER_SF2_B'],
  ];
};

// Build disjoint Circle Method rounds (1-factors for even N, max-matchings for odd N)
const buildCircleRounds = (groupTeams: Team[], groupName: string) => {
  const randomized = shuffleArray(groupTeams);
  const items: Array<Team | null> = [...randomized];
  if (items.length % 2 === 1) {
    items.push(null);
  }
  const n = items.length;
  const totalRounds = n - 1;
  const rounds: Array<Array<{ teamAId: string; teamBId: string; group: string }>> = [];

  for (let round = 0; round < totalRounds; round++) {
    const roundMatches: Array<{ teamAId: string; teamBId: string; group: string }> = [];
    for (let i = 0; i < n / 2; i++) {
      const a = items[i];
      const b = items[n - 1 - i];
      if (!a || !b) continue;
      const flip = Math.random() < 0.5;
      roundMatches.push({
        teamAId: flip ? b.id : a.id,
        teamBId: flip ? a.id : b.id,
        group: groupName,
      });
    }
    rounds.push(shuffleArray(roundMatches));
    const last = items.pop()!;
    items.splice(1, 0, last);
  }
  return rounds;
};

// Build disjoint 2-regular layers for odd N: each layer gives EVERY team EXACTLY 2 unique matches
const buildOddTwoRegularLayers = (groupTeams: Team[], groupName: string) => {
  const randomized = shuffleArray(groupTeams);
  const n = randomized.length;
  const maxStep = Math.floor((n - 1) / 2);
  const layers: Array<Array<{ teamAId: string; teamBId: string; group: string }>> = [];

  for (let step = 1; step <= maxStep; step++) {
    const evenIdxMatches: Array<{ teamAId: string; teamBId: string; group: string }> = [];
    const oddIdxMatches: Array<{ teamAId: string; teamBId: string; group: string }> = [];
    for (let i = 0; i < n; i++) {
      const a = randomized[i].id;
      const b = randomized[(i + step) % n].id;
      const flip = Math.random() < 0.5;
      const match = {
        teamAId: flip ? b : a,
        teamBId: flip ? a : b,
        group: groupName,
      };
      if (i % 2 === 0) evenIdxMatches.push(match);
      else oddIdxMatches.push(match);
    }
    // Split even/odd edges so teams get rest between their 2 matches on the same day
    layers.push(
      Math.random() < 0.5
        ? [...shuffleArray(evenIdxMatches), ...shuffleArray(oddIdxMatches)]
        : [...shuffleArray(oddIdxMatches), ...shuffleArray(evenIdxMatches)]
    );
  }
  return shuffleArray(layers);
};

const getStageOrderRank = (groupName = ''): number => {
  const g = groupName.toLowerCase();
  if (g.includes('octavo')) return 2;
  if (g.includes('cuarto')) return 3;
  if (g.includes('semi')) return 4;
  if (g.includes('tercer') || g.includes('3er')) return 5;
  if (g === 'final' || g.includes('gran final')) return 6;
  return 1; // Regular / Group stage
};

const getShortStageLabel = (groupName = ''): string => {
  const g = groupName.toLowerCase();
  if (g.includes('octavo')) return 'Octavos';
  if (g.includes('cuarto')) return 'Cuartos';
  if (g.includes('semi')) return 'Semis';
  if (g.includes('tercer') || g.includes('3er')) return '3ro';
  if (g === 'final' || g.includes('gran final')) return 'Final';
  return 'Grupos';
};

const buildExtendedValidDates = (
  startDate: string,
  minDaysCount: number,
  matchDays: string[] = []
): string[] => {
  const startParts = parseStrictIsoDate(startDate);
  const base = startParts
    ? new Date(Date.UTC(startParts.y, startParts.m - 1, startParts.d))
    : (() => {
        const now = new Date();
        return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
      })();

  const normalizeDay = (d: string) =>
    d.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const dayMap: Record<string, number> = {
    domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6,
  };
  const allowedDayIndices = matchDays.length > 0
    ? matchDays.map(d => dayMap[normalizeDay(d)]).filter(d => d !== undefined)
    : null;

  const dates: string[] = [];
  const current = new Date(base);
  let safety = 0;
  while (dates.length < Math.max(1, minDaysCount) && safety < 365) {
    const dayIndex = current.getUTCDay();
    if (!allowedDayIndices || allowedDayIndices.length === 0 || allowedDayIndices.includes(dayIndex)) {
      const y = current.getUTCFullYear();
      const m = String(current.getUTCMonth() + 1).padStart(2, '0');
      const d = String(current.getUTCDate()).padStart(2, '0');
      dates.push(`${y}-${m}-${d}`);
    }
    current.setUTCDate(current.getUTCDate() + 1);
    safety++;
  }
  return dates;
};

// Pack fixtures sequentially in strict stage order with at most `maxMatchesPerDay` per day
export const redistributeFixturesByMaxPerDay = <T extends { date: string; group?: string }>(
  fixtures: T[],
  startDate: string,
  matchDays: string[] = [],
  maxMatchesPerDay: number
): { fixtures: T[]; endDate: string } => {
  const cap = Math.max(1, Math.floor(maxMatchesPerDay));
  if (fixtures.length === 0) return { fixtures, endDate: startDate };

  // Stable sort by stage priority so knockout rounds never precede group games or finals precede semis
  const indexed = fixtures.map((f, idx) => ({ f, idx, rank: getStageOrderRank(f.group) }));
  indexed.sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.idx - b.idx));

  const neededDays = Math.ceil(indexed.length / cap);
  const targetDates = buildExtendedValidDates(startDate || getLocalDateIso(), neededDays, matchDays);

  const redistributed = indexed.map(({ f }, pos) => {
    const dayIdx = Math.floor(pos / cap);
    return {
      ...f,
      date: targetDates[Math.min(dayIdx, targetDates.length - 1)],
    };
  });

  return {
    fixtures: redistributed,
    endDate: targetDates[targetDates.length - 1] || startDate,
  };
};

// Schedule `k` unique matches per team per day with zero repeated matchups across days
const buildMatchesPerTeamPerDaySchedule = (
  groupTeams: Team[],
  groupName: string,
  targetDates: string[],
  matchesPerTeamPerDay: number
): Array<{ date: string; teamAId: string; teamBId: string; group: string }> => {
  const n = groupTeams.length;
  const k = Math.max(1, Math.floor(matchesPerTeamPerDay));
  if (n < 2 || targetDates.length === 0) return [];

  const result: Array<{ date: string; teamAId: string; teamBId: string; group: string }> = [];
  const usedPairs = new Set<string>();
  const pairKey = (a: string, b: string) => (a < b ? `${a}__${b}` : `${b}__${a}`);

  const pushUnique = (date: string, m: { teamAId: string; teamBId: string; group: string }) => {
    const key = pairKey(m.teamAId, m.teamBId);
    if (usedPairs.has(key)) return;
    usedPairs.add(key);
    result.push({ ...m, date });
  };

  if (n % 2 === 1 && k === 2) {
    // Exact 2-regular disjoint layers: every team plays EXACTLY 2 unique matches every day!
    const layers = buildOddTwoRegularLayers(groupTeams, groupName);
    targetDates.forEach((date, dIdx) => {
      if (dIdx < layers.length) {
        layers[dIdx].forEach((m) => pushUnique(date, m));
      }
    });
    return result;
  }

  // Even N (exact k matches/team/day via k disjoint 1-factors) or odd N with k != 2 (unique Circle rounds)
  const rounds = shuffleArray(buildCircleRounds(groupTeams, groupName));
  let roundCursor = 0;

  targetDates.forEach((date) => {
    for (let r = 0; r < k && roundCursor < rounds.length; r++) {
      const roundMatches = rounds[roundCursor++];
      roundMatches.forEach((m) => pushUnique(date, m));
    }
  });

  return result;
};

// Build round-robin matches ordered by circle rounds so every team gets rest between games
const buildRoundRobinQueue = (groupTeams: Team[], groupName: string) => {
  return buildCircleRounds(groupTeams, groupName).flat();
};

// Live preview for Knockout schedule with editable matches-per-day cap
export const formatKnockoutSchedulePreview = (
  totalTeams: number,
  startDate: string,
  endDate: string,
  matchDays: string[] = [],
  maxMatchesPerDay?: number | null,
  includeThirdPlace = true
): { summary: string; days: string[]; totalDays: number; suggestedEndDate?: string } => {
  if (totalTeams < 2) {
    return {
      summary: 'Selecciona al menos 2 equipos para armar la llave.',
      days: [],
      totalDays: 1,
    };
  }
  const n = Math.min(16, totalTeams);
  const stageSeq: string[] = [];
  if (n === 2) {
    stageSeq.push('Final');
  } else if (n === 3) {
    stageSeq.push('Semis', 'Final');
  } else if (n === 4) {
    stageSeq.push('Semis', 'Semis');
    if (includeThirdPlace) stageSeq.push('3ro');
    stageSeq.push('Final');
  } else if (n <= 8) {
    const qfCount = n - 4;
    for (let i = 0; i < qfCount; i++) stageSeq.push('Cuartos');
    stageSeq.push('Semis', 'Semis');
    if (includeThirdPlace) stageSeq.push('3ro');
    stageSeq.push('Final');
  } else {
    const ofCount = n - 8;
    for (let i = 0; i < ofCount; i++) stageSeq.push('Octavos');
    for (let i = 0; i < 4; i++) stageSeq.push('Cuartos');
    stageSeq.push('Semis', 'Semis');
    if (includeThirdPlace) stageSeq.push('3ro');
    stageSeq.push('Final');
  }

  const totalMatches = stageSeq.length;
  const availableDates = buildAvailableDates(startDate || getLocalDateIso(), endDate || startDate || getLocalDateIso(), matchDays);

  if (maxMatchesPerDay && maxMatchesPerDay >= 1) {
    const cap = Math.floor(maxMatchesPerDay);
    const neededDays = Math.ceil(totalMatches / cap);
    const extDates = buildExtendedValidDates(startDate || getLocalDateIso(), neededDays, matchDays);
    const days: string[] = [];
    for (let d = 0; d < neededDays; d++) {
      const slice = stageSeq.slice(d * cap, (d + 1) * cap);
      const uniqueLabels = Array.from(new Set(slice));
      days.push(`Día ${d + 1}: ${slice.length}p (${uniqueLabels.join(' + ')})`);
    }
    const suggestedEndDate = extDates[extDates.length - 1];
    return {
      summary: `${totalMatches} partidos en total · máx. ${cap}/día → ${neededDays} día${neededDays > 1 ? 's' : ''}`,
      days,
      totalDays: neededDays,
      suggestedEndDate,
    };
  }

  // Default distribution across selected dates
  const totalDays = availableDates.length;
  return {
    summary: `${totalMatches} partidos en total · ${totalDays} día${totalDays > 1 ? 's' : ''}`,
    days: [formatKnockoutPreview(totalTeams)],
    totalDays,
  };
};

// Compute live preview text for exact matchesPerTeamPerDay mode (and optional maxMatchesPerDay)
export const formatPerDayPlanPreview = (
  totalTeams: number,
  format: FixtureFormat,
  startDate: string,
  endDate: string,
  matchDays: string[] = [],
  matchesPerTeamPerDay: number,
  knockout: 'SEMIS' | 'FINAL' | 'NONE' = 'SEMIS',
  includeThirdPlace = false,
  maxMatchesPerDay?: number | null,
  groupCount?: number | null
): { summary: string; days: string[]; warning?: string } => {
  if (totalTeams < 2) {
    return {
      summary: 'Selecciona al menos 2 equipos para calcular los partidos por día.',
      days: [],
    };
  }
  const k = Math.max(1, Math.floor(matchesPerTeamPerDay));
  const dates = buildAvailableDates(startDate || getLocalDateIso(), endDate || startDate || getLocalDateIso(), matchDays);
  const totalDays = dates.length;
  const reservedKnockoutDays = totalDays <= 1 || knockout === 'NONE' ? 0 : 1;
  const groupDays = Math.max(1, totalDays - reservedKnockoutDays);

  const sizes =
    format === 'GROUPS'
      ? computeRoundRobinGroupSizes(totalTeams, groupCount)
      : [totalTeams];

  const days: string[] = [];
  let totalPhaseMatches = 0;
  let hasShortageWarning = false;

  const perDayMatches = Array(groupDays).fill(0);
  sizes.forEach((s) => {
    const dummyTeams: Team[] = Array.from({ length: s }, (_, i) => ({
      id: `t${i}`,
      name: `E${i}`,
      color: '',
      coachName: '',
      players: [],
    }));
    const maxUnique = (s * (s - 1)) / 2;
    const desiredPerTeam = groupDays * k;
    if (desiredPerTeam > s - 1) hasShortageWarning = true;
    const dummyDates = Array.from({ length: groupDays }, (_, i) => `D${i + 1}`);
    const sched = buildMatchesPerTeamPerDaySchedule(dummyTeams, 'G', dummyDates, k);
    sched.forEach((m) => {
      const idx = Number(m.date.slice(1)) - 1;
      if (idx >= 0 && idx < groupDays) perDayMatches[idx]++;
    });
    totalPhaseMatches += Math.min(sched.length, maxUnique);
  });

  if (maxMatchesPerDay && maxMatchesPerDay >= 1) {
    const cap = Math.floor(maxMatchesPerDay);
    let koCount = 0;
    if (knockout === 'SEMIS' && totalTeams >= 4) koCount = includeThirdPlace ? 4 : 3;
    else if (knockout === 'FINAL' && totalTeams >= 2) koCount = 1;
    const totalMatches = totalPhaseMatches + koCount;
    const neededDays = Math.ceil(totalMatches / cap);
    const dummyList: Array<{ date: string; group: string }> = [
      ...Array.from({ length: totalPhaseMatches }, () => ({ date: '', group: 'Grupo A' })),
      ...(knockout === 'SEMIS' && totalTeams >= 4
        ? [
            { date: '', group: 'Semifinal' },
            { date: '', group: 'Semifinal' },
            ...(includeThirdPlace ? [{ date: '', group: 'Tercer Puesto' }] : []),
            { date: '', group: 'Final' },
          ]
        : knockout === 'FINAL' && totalTeams >= 2
          ? [{ date: '', group: 'Final' }]
          : []),
    ];
    const packed = redistributeFixturesByMaxPerDay(dummyList, startDate, matchDays, cap);
    const byDate: Record<string, string[]> = {};
    packed.fixtures.forEach((m) => {
      if (!byDate[m.date]) byDate[m.date] = [];
      byDate[m.date].push(getShortStageLabel(m.group));
    });
    Object.values(byDate).forEach((labels, idx) => {
      const uniq = Array.from(new Set(labels));
      days.push(`Día ${idx + 1}: ${labels.length}p (${uniq.join(' + ')})`);
    });
    const formatLabel = format === 'GROUPS' ? formatGroupSizesLabel(sizes) : 'Todos contra Todos';
    return {
      summary: `${totalTeams} equipos · ${formatLabel} · ${totalMatches}p (máx. ${cap}/día → ${neededDays} día${neededDays > 1 ? 's' : ''})`,
      days,
      warning: hasShortageWarning ? 'Sin repetir rivales en la fase regular.' : undefined,
    };
  }

  for (let d = 0; d < groupDays; d++) {
    const count = perDayMatches[d];
    days.push(`Día ${d + 1}: ${count}p (${k}/eq sin repetir)`);
  }

  let knockoutMatches = 0;
  if (knockout === 'SEMIS' && totalTeams >= 4) {
    knockoutMatches = includeThirdPlace ? 4 : 3;
    const koLabel = includeThirdPlace ? 'Semis + 3ro + Final' : 'Semis + Final (solo 1er puesto)';
    if (reservedKnockoutDays > 0) {
      days.push(`Día ${totalDays}: ${knockoutMatches}p (${koLabel})`);
    } else {
      days[0] = `${days[0]} + ${koLabel}`;
    }
  } else if (knockout === 'FINAL' && totalTeams >= 2) {
    knockoutMatches = 1;
    if (reservedKnockoutDays > 0) {
      days.push(`Día ${totalDays}: 1p (Gran Final)`);
    } else {
      days[0] = `${days[0]} + Gran Final`;
    }
  }

  const totalMatches = totalPhaseMatches + knockoutMatches;
  const formatLabel = format === 'GROUPS' ? formatGroupSizesLabel(sizes) : 'Todos contra Todos';
  const summary = `${totalTeams} equipos · ${formatLabel} · ${totalMatches} partidos en ${totalDays} día${totalDays > 1 ? 's' : ''}`;
  const warning = hasShortageWarning
    ? format === 'GROUPS'
      ? `Nota: en grupos pequeños cada equipo tiene menos rivales distintos; no se repiten partidos.`
      : `Nota: con ${totalTeams} equipos cada uno tiene máx. ${totalTeams - 1} rivales distintos; no se repiten partidos.`
    : totalTeams % 2 === 1 && k === 3
      ? `Con número impar (${totalTeams} eq.) y 3p/día, algunos equipos juegan 2 y otros 3 sin repetir rival.`
      : undefined;

  return { summary, days, warning };
};

// Build compact 2-match-per-team queue minimizing consecutive games
const buildTwoMatchGroupQueue = (groupTeams: Team[], groupName: string) => {
  const randomizedTeams = shuffleArray(groupTeams);
  const count = randomizedTeams.length;
  if (count < 2) return [];

  if (count === 2) {
    const firstLocal = Math.random() < 0.5 ? 0 : 1;
    const secondLocal = firstLocal === 0 ? 1 : 0;
    return [
      { teamAId: randomizedTeams[firstLocal].id, teamBId: randomizedTeams[secondLocal].id, group: groupName },
      { teamAId: randomizedTeams[secondLocal].id, teamBId: randomizedTeams[firstLocal].id, group: groupName }
    ];
  }

  const evenMatches: Array<{ teamAId: string; teamBId: string; group: string }> = [];
  const oddMatches: Array<{ teamAId: string; teamBId: string; group: string }> = [];

  for (let i = 0; i < count; i++) {
    const a = randomizedTeams[i].id;
    const b = randomizedTeams[(i + 1) % count].id;
    const flip = Math.random() < 0.5;
    const match = {
      teamAId: flip ? b : a,
      teamBId: flip ? a : b,
      group: groupName
    };
    if (i % 2 === 0) evenMatches.push(match);
    else oddMatches.push(match);
  }

  const shuffledEven = shuffleArray(evenMatches);
  const shuffledOdd = shuffleArray(oddMatches);
  return Math.random() < 0.5
    ? [...shuffledEven, ...shuffledOdd]
    : [...shuffledOdd, ...shuffledEven];
};

// Assign ordered matches strictly across a list of day strings sequentially in balanced buckets
const assignMatchesToDates = (
  orderedMatches: Array<{ teamAId: string; teamBId: string; group: string }>,
  targetDates: string[]
) => {
  if (targetDates.length === 0) return orderedMatches.map((m) => ({ ...m, date: getLocalDateIso() }));
  const counts = splitMatchesAcrossDays(orderedMatches.length, targetDates.length);
  const result: Array<{ date: string; teamAId: string; teamBId: string; group: string }> = [];
  let cursor = 0;
  counts.forEach((cnt, dIdx) => {
    for (let k = 0; k < cnt && cursor < orderedMatches.length; k++) {
      result.push({
        ...orderedMatches[cursor++],
        date: targetDates[dIdx],
      });
    }
  });
  return result;
};

// Robust Deterministic Generator (supports AUTO, GROUPS, LEAGUE, KNOCKOUT)
export const generateBasicFixture = (
  teams: Team[],
  startDate: string,
  endDate: string,
  matchDays: string[],
  config: FixtureGenerationConfig = { format: 'AUTO', knockout: 'SEMIS', courts: 1 }
): { groups: Record<string, string[]>; fixtures: any[]; appliedPlan?: TournamentPlan; suggestedEndDate?: string } => {
  const groups: Record<string, string[]> = {};
  const fixtures: any[] = [];

  // 1. Calculate available dates strictly from YYYY-MM-DD (no timezone shifts)
  const dates = buildAvailableDates(startDate || getLocalDateIso(), endDate || startDate || getLocalDateIso(), matchDays);
  const totalDays = dates.length;
  const courts = Math.max(1, config.courts || 1);

  // Resolve plan when AUTO mode is selected
  const appliedPlan: TournamentPlan | undefined =
    config.format === 'AUTO'
      ? computeOptimalTournamentPlan(teams.length, startDate, endDate, matchDays, courts, config.planOverride)
      : undefined;

  const effectiveFormat: 'LEAGUE' | 'GROUPS' | 'KNOCKOUT' | 'KNOCKOUT_4' = appliedPlan
    ? appliedPlan.effectiveFormat
    : config.format === 'AUTO'
      ? 'GROUPS'
      : config.format;

  const strategy: AutoStrategyId = appliedPlan
    ? appliedPlan.strategy
    : effectiveFormat === 'KNOCKOUT' || effectiveFormat === 'KNOCKOUT_4'
      ? 'KNOCKOUT'
      : effectiveFormat === 'GROUPS'
        ? (config.planOverride === 'GROUPS_RR' ? 'GROUPS_RR' : 'GROUPS_2M')
        : 'LEAGUE';

  const knockoutDepth: KnockoutDepth = appliedPlan
    ? appliedPlan.knockoutStage
    : config.knockout === 'NONE'
      ? 'NONE'
      : config.knockout === 'FINAL'
        ? 'FINAL'
        : 'SEMIS';

  const includeThirdPlace =
    config.includeThirdPlace !== undefined
      ? config.includeThirdPlace && teams.length >= 4 && knockoutDepth !== 'FINAL' && knockoutDepth !== 'NONE'
      : appliedPlan
        ? appliedPlan.includeThirdPlace
        : config.knockout !== 'FINAL' && teams.length >= 4;

  const perDayLimit: number | null =
    effectiveFormat !== 'KNOCKOUT' &&
    effectiveFormat !== 'KNOCKOUT_4' &&
    config.matchesPerTeamPerDay &&
    config.matchesPerTeamPerDay >= 1
      ? Math.floor(config.matchesPerTeamPerDay)
      : null;

  const maxPerDayCap: number | null =
    config.maxMatchesPerDay && config.maxMatchesPerDay >= 1
      ? Math.floor(config.maxMatchesPerDay)
      : null;

  // 2. DIRECT ELIMINATION BRACKET (strictly distributed across all available dates)
  if ((effectiveFormat === 'KNOCKOUT' || effectiveFormat === 'KNOCKOUT_4') && teams.length >= 2) {
    const shuffledTeams = shuffleArray(teams);
    const bracketTeams = shuffledTeams.slice(0, 16);
    groups["Eliminatoria"] = shuffledTeams.map(t => t.id);

    const getDateAt = (roundIdx: number, totalRounds: number) => {
      if (dates.length <= 1) return dates[0];
      const pos = Math.round((roundIdx / Math.max(1, totalRounds - 1)) * (dates.length - 1));
      return dates[Math.min(dates.length - 1, Math.max(0, pos))];
    };

    const n = bracketTeams.length;

    if (n === 2) {
      fixtures.push({
        date: getDateAt(0, 1),
        teamAId: bracketTeams[0].id,
        teamBId: bracketTeams[1].id,
        group: 'Final'
      });
    } else if (n === 3) {
      fixtures.push({
        date: getDateAt(0, 2),
        teamAId: bracketTeams[0].id,
        teamBId: bracketTeams[1].id,
        group: 'Semifinal'
      });
      fixtures.push({
        date: getDateAt(1, 2),
        teamAId: 'PLACEHOLDER_FINAL_A',
        teamBId: bracketTeams[2].id,
        group: 'Final'
      });
    } else if (n === 4) {
      const semiDate = getDateAt(0, 2);
      const finalDate = getDateAt(1, 2);
      fixtures.push({ date: semiDate, teamAId: bracketTeams[0].id, teamBId: bracketTeams[1].id, group: 'Semifinal' });
      fixtures.push({ date: semiDate, teamAId: bracketTeams[2].id, teamBId: bracketTeams[3].id, group: 'Semifinal' });
      if (includeThirdPlace) {
        fixtures.push({ date: finalDate, teamAId: 'PLACEHOLDER_3RD_A', teamBId: 'PLACEHOLDER_3RD_B', group: 'Tercer Puesto' });
      }
      fixtures.push({ date: finalDate, teamAId: 'PLACEHOLDER_FINAL_A', teamBId: 'PLACEHOLDER_FINAL_B', group: 'Final' });
    } else if (n <= 8) {
      const qfDate = getDateAt(0, 3);
      const sfDate = getDateAt(1, 3);
      const finalDate = getDateAt(2, 3);
      const byeCount = 8 - n;
      const sfSlots = ['PLACEHOLDER_QF1', 'PLACEHOLDER_QF2', 'PLACEHOLDER_QF3', 'PLACEHOLDER_QF4'];
      const qfMatchesNeeded = 4 - byeCount;
      let teamCursor = 0;

      for (let q = 0; q < qfMatchesNeeded; q++) {
        const teamA = bracketTeams[teamCursor++];
        const teamB = bracketTeams[teamCursor++];
        fixtures.push({ date: qfDate, teamAId: teamA.id, teamBId: teamB.id, group: 'Cuartos de Final' });
        sfSlots[q] = `PLACEHOLDER_QF${q + 1}_W`;
      }
      for (let s = qfMatchesNeeded; s < 4; s++) {
        sfSlots[s] = bracketTeams[teamCursor++].id;
      }

      fixtures.push({ date: sfDate, teamAId: sfSlots[0], teamBId: sfSlots[1], group: 'Semifinal' });
      fixtures.push({ date: sfDate, teamAId: sfSlots[2], teamBId: sfSlots[3], group: 'Semifinal' });
      if (includeThirdPlace) {
        fixtures.push({ date: finalDate, teamAId: 'PLACEHOLDER_3RD_A', teamBId: 'PLACEHOLDER_3RD_B', group: 'Tercer Puesto' });
      }
      fixtures.push({ date: finalDate, teamAId: 'PLACEHOLDER_FINAL_A', teamBId: 'PLACEHOLDER_FINAL_B', group: 'Final' });
    } else {
      // 9-16 teams (if >16, AUTO mode uses groups automatically; here we cap direct bracket cleanly to 16)
      const ofDate = getDateAt(0, 4);
      const qfDate = getDateAt(1, 4);
      const sfDate = getDateAt(2, 4);
      const finalDate = getDateAt(3, 4);
      const byeCount = 16 - n;
      const qfSlots: string[] = [];
      const ofMatchesNeeded = 8 - byeCount;
      let teamCursor = 0;

      for (let o = 0; o < ofMatchesNeeded; o++) {
        const teamA = bracketTeams[teamCursor++];
        const teamB = bracketTeams[teamCursor++];
        fixtures.push({ date: ofDate, teamAId: teamA.id, teamBId: teamB.id, group: 'Octavos de Final' });
        qfSlots.push(`PLACEHOLDER_OF${o + 1}_W`);
      }
      while (qfSlots.length < 8) {
        qfSlots.push(bracketTeams[teamCursor++].id);
      }

      for (let q = 0; q < 4; q++) {
        fixtures.push({
          date: qfDate,
          teamAId: qfSlots[q * 2],
          teamBId: qfSlots[q * 2 + 1],
          group: 'Cuartos de Final'
        });
      }
      fixtures.push({ date: sfDate, teamAId: 'PLACEHOLDER_QF1_W', teamBId: 'PLACEHOLDER_QF2_W', group: 'Semifinal' });
      fixtures.push({ date: sfDate, teamAId: 'PLACEHOLDER_QF3_W', teamBId: 'PLACEHOLDER_QF4_W', group: 'Semifinal' });
      if (includeThirdPlace) {
        fixtures.push({ date: finalDate, teamAId: 'PLACEHOLDER_3RD_A', teamBId: 'PLACEHOLDER_3RD_B', group: 'Tercer Puesto' });
      }
      fixtures.push({ date: finalDate, teamAId: 'PLACEHOLDER_FINAL_A', teamBId: 'PLACEHOLDER_FINAL_B', group: 'Final' });
    }

    if (maxPerDayCap) {
      const packed = redistributeFixturesByMaxPerDay(fixtures, startDate || getLocalDateIso(), matchDays, maxPerDayCap);
      return { groups, fixtures: packed.fixtures, appliedPlan, suggestedEndDate: packed.endDate };
    }
    return { groups, fixtures, appliedPlan };
  }

  // 3. GROUPS (2M or full Round-Robin) / LEAGUE
  const reservedKnockoutDays =
    totalDays <= 1 || knockoutDepth === 'NONE'
      ? 0
      : knockoutDepth === 'QUARTERS' && totalDays >= 3
        ? 2
        : 1;

  const groupDates = reservedKnockoutDays > 0
    ? dates.slice(0, Math.max(1, totalDays - reservedKnockoutDays))
    : dates;

  const orderedGroupMatches: Array<{ teamAId: string; teamBId: string; group: string }> = [];
  let numGroups = 1;

  // Resolve manual custom groups if provided (deduping and keeping only existing tournament teams)
  const customGroupEntries: Array<[string, Team[]]> | null = (() => {
    if (!config.customGroups || effectiveFormat !== 'GROUPS') return null;
    const teamById = new Map(teams.map((t) => [t.id, t]));
    const usedIds = new Set<string>();
    const entries: Array<[string, Team[]]> = [];
    Object.entries(config.customGroups).forEach(([gName, ids]) => {
      const cleanName = gName.trim();
      if (!cleanName || !Array.isArray(ids)) return;
      const gTeams: Team[] = [];
      ids.forEach((id) => {
        if (usedIds.has(id)) return;
        const found = teamById.get(id);
        if (found) {
          usedIds.add(id);
          gTeams.push(found);
        }
      });
      if (gTeams.length > 0) {
        entries.push([cleanName, gTeams]);
      }
    });
    return entries.length > 0 ? entries : null;
  })();

  if (perDayLimit) {
    // EXACT k UNIQUE matches per team per day with zero repeats across all days!
    if (effectiveFormat === 'GROUPS' && teams.length >= 2) {
      const byDate: Record<string, Array<{ date: string; teamAId: string; teamBId: string; group: string }>> = {};
      groupDates.forEach((d) => { byDate[d] = []; });

      if (customGroupEntries) {
        numGroups = customGroupEntries.length;
        customGroupEntries.forEach(([groupName, rawGroupTeams]) => {
          const groupTeams = shuffleArray(rawGroupTeams);
          groups[groupName] = rawGroupTeams.map(t => t.id);
          const groupDaily = buildMatchesPerTeamPerDaySchedule(groupTeams, groupName, groupDates, perDayLimit);
          groupDaily.forEach((m) => {
            if (!byDate[m.date]) byDate[m.date] = [];
            byDate[m.date].push(m);
          });
        });
      } else {
        const randomizedAllTeams = shuffleArray(teams);
        const sizes =
          config.groupCount && config.groupCount >= 1
            ? computeRoundRobinGroupSizes(randomizedAllTeams.length, config.groupCount)
            : appliedPlan && appliedPlan.groupSizes.length > 0
              ? appliedPlan.groupSizes
              : computeRoundRobinGroupSizes(randomizedAllTeams.length);
        numGroups = sizes.length;

        let cursor = 0;
        sizes.forEach((size, gIdx) => {
          const groupName = `Grupo ${String.fromCharCode(65 + gIdx)}`;
          const groupTeams = randomizedAllTeams.slice(cursor, cursor + size);
          cursor += size;
          groups[groupName] = groupTeams.map(t => t.id);
          const groupDaily = buildMatchesPerTeamPerDaySchedule(groupTeams, groupName, groupDates, perDayLimit);
          groupDaily.forEach((m) => {
            if (!byDate[m.date]) byDate[m.date] = [];
            byDate[m.date].push(m);
          });
        });
      }

      // Interleave matches within each day across groups so teams rest between games
      groupDates.forEach((d) => {
        const dayMatches = byDate[d] || [];
        const byGroup: Record<string, typeof dayMatches> = {};
        dayMatches.forEach((m) => {
          if (!byGroup[m.group]) byGroup[m.group] = [];
          byGroup[m.group].push(m);
        });
        const queues = Object.values(byGroup);
        const maxLen = queues.reduce((mx, q) => Math.max(mx, q.length), 0);
        for (let r = 0; r < maxLen; r++) {
          const active = shuffleArray(queues.filter((q) => r < q.length));
          active.forEach((q) => fixtures.push(q[r]));
        }
      });
    } else {
      const randomizedLeagueTeams = shuffleArray(teams);
      groups["Fase Regular"] = randomizedLeagueTeams.map(t => t.id);
      const leagueDaily = buildMatchesPerTeamPerDaySchedule(
        randomizedLeagueTeams,
        "Fase Regular",
        groupDates,
        perDayLimit
      );
      fixtures.push(...leagueDaily);
    }
  } else {
    if (effectiveFormat === 'GROUPS' && teams.length >= 2) {
      const groupQueues: Array<Array<{ teamAId: string; teamBId: string; group: string }>> = [];

      if (customGroupEntries) {
        numGroups = customGroupEntries.length;
        customGroupEntries.forEach(([groupName, rawGroupTeams]) => {
          const groupTeams = shuffleArray(rawGroupTeams);
          groups[groupName] = rawGroupTeams.map(t => t.id);
          if (groupTeams.length >= 2) {
            groupQueues.push(
              strategy === 'GROUPS_RR'
                ? buildRoundRobinQueue(groupTeams, groupName)
                : buildTwoMatchGroupQueue(groupTeams, groupName)
            );
          }
        });
      } else {
        const randomizedAllTeams = shuffleArray(teams);
        const sizes =
          config.groupCount && config.groupCount >= 1
            ? computeGroupSizes(randomizedAllTeams.length, config.groupCount)
            : appliedPlan && appliedPlan.groupSizes.length > 0
              ? appliedPlan.groupSizes
              : strategy === 'GROUPS_RR'
                ? computeRoundRobinGroupSizes(randomizedAllTeams.length)
                : computeGroupSizes(randomizedAllTeams.length);
        numGroups = sizes.length;

        let cursor = 0;
        sizes.forEach((size, gIdx) => {
          const groupName = `Grupo ${String.fromCharCode(65 + gIdx)}`;
          const groupTeams = randomizedAllTeams.slice(cursor, cursor + size);
          cursor += size;
          groups[groupName] = groupTeams.map(t => t.id);
          groupQueues.push(
            strategy === 'GROUPS_RR'
              ? buildRoundRobinQueue(groupTeams, groupName)
              : buildTwoMatchGroupQueue(groupTeams, groupName)
          );
        });
      }

      // Interleave matches round-by-round across groups so every team rests between matches
      const maxQueueLen = groupQueues.reduce((max, q) => Math.max(max, q.length), 0);
      for (let round = 0; round < maxQueueLen; round++) {
        const activeQueues = shuffleArray(groupQueues.filter(q => round < q.length));
        for (const q of activeQueues) {
          orderedGroupMatches.push(q[round]);
        }
      }
    } else {
      const randomizedLeagueTeams = shuffleArray(teams);
      groups["Fase Regular"] = randomizedLeagueTeams.map(t => t.id);
      orderedGroupMatches.push(...buildRoundRobinQueue(randomizedLeagueTeams, "Fase Regular"));
    }

    fixtures.push(...assignMatchesToDates(orderedGroupMatches, groupDates));
  }

  // 4. Add Knockout Phase strictly on the final day(s)
  const lastDate = dates[totalDays - 1] || endDate;
  const secondLastDate = totalDays >= 2 ? dates[totalDays - 2] : lastDate;

  if (knockoutDepth === 'QUARTERS' && teams.length >= 4) {
    const qfDate = totalDays >= 3 ? secondLastDate : lastDate;
    const sfDate = lastDate;
    const qfPairings = buildQuarterfinalPairingsFromGroups(effectiveFormat === 'GROUPS' ? numGroups : 1);
    qfPairings.forEach(([teamAId, teamBId]) => {
      fixtures.push({ date: qfDate, teamAId, teamBId, group: 'Cuartos de Final' });
    });
    fixtures.push({ date: sfDate, teamAId: 'PLACEHOLDER_QF1_W', teamBId: 'PLACEHOLDER_QF2_W', group: 'Semifinal' });
    fixtures.push({ date: sfDate, teamAId: 'PLACEHOLDER_QF3_W', teamBId: 'PLACEHOLDER_QF4_W', group: 'Semifinal' });
    if (includeThirdPlace) {
      fixtures.push({ date: lastDate, teamAId: 'PLACEHOLDER_3RD_A', teamBId: 'PLACEHOLDER_3RD_B', group: 'Tercer Puesto' });
    }
    fixtures.push({ date: lastDate, teamAId: 'PLACEHOLDER_FINAL_A', teamBId: 'PLACEHOLDER_FINAL_B', group: 'Final' });
  } else if (knockoutDepth === 'SEMIS' && teams.length >= 4) {
    const sfPairings = buildSemifinalPairingsFromGroups(effectiveFormat === 'GROUPS' ? numGroups : 1);
    sfPairings.forEach(([teamAId, teamBId]) => {
      fixtures.push({ date: lastDate, teamAId, teamBId, group: 'Semifinal' });
    });
    if (includeThirdPlace) {
      fixtures.push({ date: lastDate, teamAId: 'PLACEHOLDER_3RD_A', teamBId: 'PLACEHOLDER_3RD_B', group: 'Tercer Puesto' });
    }
    fixtures.push({ date: lastDate, teamAId: 'PLACEHOLDER_FINAL_A', teamBId: 'PLACEHOLDER_FINAL_B', group: 'Final' });
  } else if (knockoutDepth === 'FINAL' && teams.length >= 2) {
    fixtures.push({ date: lastDate, teamAId: 'PLACEHOLDER_FINAL_A', teamBId: 'PLACEHOLDER_FINAL_B', group: 'Final' });
  }

  if (maxPerDayCap) {
    const packed = redistributeFixturesByMaxPerDay(fixtures, startDate || getLocalDateIso(), matchDays, maxPerDayCap);
    return { groups, fixtures: packed.fixtures, appliedPlan, suggestedEndDate: packed.endDate };
  }
  return { groups, fixtures, appliedPlan };
};
