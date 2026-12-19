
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

const shuffleArray = <T,>(items: T[]): T[] => {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};

export const computeGroupSizes = (totalTeams: number): number[] => {
  if (totalTeams <= 0) return [];
  if (totalTeams <= 3) return [totalTeams];
  if (totalTeams === 4) return [2, 2];
  if (totalTeams === 5) return [3, 2];

  const numGroups = Math.max(2, Math.floor(totalTeams / 3));
  const base = Math.floor(totalTeams / numGroups);
  const remainder = totalTeams % numGroups;
  return Array.from({ length: numGroups }, (_, idx) => (idx < remainder ? base + 1 : base));
};

export const formatGroupPreview = (totalTeams: number): string => {
  if (totalTeams < 2) return 'Selecciona al menos 2 equipos para formar grupos.';
  const sizes = computeGroupSizes(totalTeams);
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

  const dayMap: Record<string, number> = {
    'Domingo': 0, 'Lunes': 1, 'Martes': 2, 'Miércoles': 3, 'Jueves': 4, 'Viernes': 5, 'Sábado': 6
  };
  const allowedDayIndices = matchDays.length > 0
    ? matchDays.map(d => dayMap[d]).filter(d => d !== undefined)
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

export const generateSmartFixture = async (
  teams: Team[],
  startDate: string,
  endDate: string,
  matchDays: string[] = [],
  config: { format: 'LEAGUE' | 'GROUPS' | 'KNOCKOUT' | 'KNOCKOUT_4', knockout: 'SEMIS' | 'FINAL' | 'NONE' } = { format: 'LEAGUE', knockout: 'SEMIS' }
): Promise<{ groups: any, fixtures: any[] }> => {
  
  try {
    // Use deterministic scheduler for GROUPS and direct KNOCKOUT brackets
    if (config.format === 'GROUPS' || config.format === 'KNOCKOUT' || config.format === 'KNOCKOUT_4') {
      return generateBasicFixture(teams, startDate, endDate, matchDays, config);
    }

    // Use Mock if no API key is present
    if (!ai || !apiKey) {
      console.warn("No API Key or AI client, returning mock fixture");
      return generateBasicFixture(teams, startDate, endDate, matchDays, config);
    }

    const shuffledInputTeams = shuffleArray(teams);
    const teamNames = shuffledInputTeams.map(t => ({ id: t.id, name: t.name }));
    const daysString = matchDays.length > 0 ? matchDays.join(', ') : "any day";
    
    const prompt = `
      Create a volleyball tournament fixture for these teams (already randomly shuffled): ${JSON.stringify(teamNames)}.
      The tournament runs from ${startDate} to ${endDate}.
      
      CONFIGURATION:
      - Format: SINGLE LEAGUE (Round Robin - Everyone plays everyone).
      - Knockout Phase: ${config.knockout}.

      IMPORTANT RULES:
      1. Put ALL teams in a single group called "Fase Regular".
      2. Generate a RANDOMIZED match schedule ensuring teams play according to the format. Do NOT keep teams in alphabetical or input order.
      3. **CRITICAL**: Matches MUST ONLY be scheduled on the following days of the week: ${daysString}.
      4. Distribute matches evenly across the available dates.

      **KNOCKOUT PHASE INSTRUCTIONS:**
      ${config.knockout === 'SEMIS' ? `
      - Schedule 2 Semifinal matches AFTER the regular phase.
      - Semifinal 1: "PLACEHOLDER_SF1_A" (1st Place) vs "PLACEHOLDER_SF1_B" (4th Place/2nd Group B).
      - Semifinal 2: "PLACEHOLDER_SF2_A" (2nd Place) vs "PLACEHOLDER_SF2_B" (3rd Place/2nd Group A).
      - Final: "PLACEHOLDER_FINAL_A" vs "PLACEHOLDER_FINAL_B" (Winners of SF).
      ` : config.knockout === 'FINAL' ? `
      - Schedule 1 Final match AFTER the regular phase.
      - Final: "PLACEHOLDER_FINAL_A" (1st Place) vs "PLACEHOLDER_FINAL_B" (2nd Place).
      ` : ''}
      
      Set the 'group' property for knockout matches to "Semifinal" or "Final".
      
      5. Return JSON with 'groupsArray' (list of groups with name and teamIds) and 'fixtures'.
    `;

    // Retry logic for robust API calls
    let retries = 3;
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
            
            // Clean up potential markdown formatting from AI
            text = text.replace(/```json/g, '').replace(/```/g, '').trim();
            
            const data = JSON.parse(text);
            
            // Transform groupsArray back to Map for the app: { "Group A": ["id1", "id2"] }
            const groupsMap: Record<string, string[]> = {};
            if (data.groupsArray && Array.isArray(data.groupsArray)) {
                data.groupsArray.forEach((g: any) => {
                    if (g.groupName && g.teamIds) {
                        groupsMap[g.groupName] = g.teamIds;
                    }
                });
            }

            // Safety check for fixtures and clamp AI dates strictly within [startDate, endDate]
            const rawFixtures = Array.isArray(data.fixtures) ? data.fixtures : [];

            if (rawFixtures.length === 0) {
                console.warn("AI returned empty fixtures, using fallback");
                return generateBasicFixture(teams, startDate, endDate, matchDays, config);
            }

            const validDates = buildAvailableDates(startDate, endDate, matchDays);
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
                // Exponential backoff: 1s, 2s, 4s...
                await new Promise(resolve => setTimeout(resolve, 1000 * (4 - retries)));
            }
        }
    }
    
    throw lastError || new Error("All retry attempts failed");

  } catch (error) {
    console.error("Gemini Service Failed - Using Fallback Generator", error);
    // Fallback to mock generation if AI fails entirely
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
}

// Robust Fallback Generator (Exported for App.tsx usage)
export const generateBasicFixture = (
  teams: Team[], 
  startDate: string, 
  endDate: string, 
  matchDays: string[],
  config: { format: 'LEAGUE' | 'GROUPS' | 'KNOCKOUT' | 'KNOCKOUT_4', knockout: 'SEMIS' | 'FINAL' | 'NONE' } = { format: 'LEAGUE', knockout: 'SEMIS' }
) => {
  const groups: Record<string, string[]> = {};
  const fixtures: any[] = [];
  
  // 1. Calculate available dates strictly from YYYY-MM-DD (no timezone shifts)
  const dates = buildAvailableDates(startDate || getLocalDateIso(), endDate || startDate || getLocalDateIso(), matchDays);

  // 2. Generate Randomized Matches
  if ((config.format === 'KNOCKOUT' || config.format === 'KNOCKOUT_4') && teams.length >= 2) {
      // DIRECT ELIMINATION BRACKET FROM THE START (2 to 16 teams, automatic byes)
      const shuffledTeams = shuffleArray(teams).slice(0, 16);
      groups["Eliminatoria"] = shuffledTeams.map(t => t.id);

      const getDateAt = (roundIdx: number, totalRounds: number) => {
        if (dates.length <= 1) return dates[0];
        const pos = Math.round((roundIdx / Math.max(1, totalRounds - 1)) * (dates.length - 1));
        return dates[Math.min(dates.length - 1, Math.max(0, pos))];
      };

      const n = shuffledTeams.length;

      if (n === 2) {
        fixtures.push({
          date: getDateAt(0, 1),
          teamAId: shuffledTeams[0].id,
          teamBId: shuffledTeams[1].id,
          group: 'Final'
        });
      } else if (n === 3) {
        // 1 Semifinal + 1 team with bye directly to Final
        fixtures.push({
          date: getDateAt(0, 2),
          teamAId: shuffledTeams[0].id,
          teamBId: shuffledTeams[1].id,
          group: 'Semifinal'
        });
        fixtures.push({
          date: getDateAt(1, 2),
          teamAId: 'PLACEHOLDER_FINAL_A',
          teamBId: shuffledTeams[2].id,
          group: 'Final'
        });
      } else if (n === 4) {
        const semiDate = getDateAt(0, 2);
        const finalDate = getDateAt(1, 2);
        fixtures.push({
          date: semiDate,
          teamAId: shuffledTeams[0].id,
          teamBId: shuffledTeams[1].id,
          group: 'Semifinal'
        });
        fixtures.push({
          date: semiDate,
          teamAId: shuffledTeams[2].id,
          teamBId: shuffledTeams[3].id,
          group: 'Semifinal'
        });
        if (config.knockout !== 'FINAL') {
          fixtures.push({
            date: finalDate,
            teamAId: 'PLACEHOLDER_3RD_A',
            teamBId: 'PLACEHOLDER_3RD_B',
            group: 'Tercer Puesto'
          });
        }
        fixtures.push({
          date: finalDate,
          teamAId: 'PLACEHOLDER_FINAL_A',
          teamBId: 'PLACEHOLDER_FINAL_B',
          group: 'Final'
        });
      } else if (n <= 8) {
        // 5-8 teams -> Cuartos de Final (with automatic byes straight into Semis)
        const qfDate = getDateAt(0, 3);
        const sfDate = getDateAt(1, 3);
        const finalDate = getDateAt(2, 3);
        const byeCount = 8 - n; // 0..3 teams advance directly to Semis
        const sfSlots = ['PLACEHOLDER_QF1', 'PLACEHOLDER_QF2', 'PLACEHOLDER_QF3', 'PLACEHOLDER_QF4'];
        const qfMatchesNeeded = 4 - byeCount;
        let teamCursor = 0;

        for (let q = 0; q < qfMatchesNeeded; q++) {
          const teamA = shuffledTeams[teamCursor++];
          const teamB = shuffledTeams[teamCursor++];
          fixtures.push({
            date: qfDate,
            teamAId: teamA.id,
            teamBId: teamB.id,
            group: 'Cuartos de Final'
          });
          sfSlots[q] = `PLACEHOLDER_QF${q + 1}_W`;
        }
        // Remaining teams receive a direct BYE into the Semifinals
        for (let s = qfMatchesNeeded; s < 4; s++) {
          sfSlots[s] = shuffledTeams[teamCursor++].id;
        }

        fixtures.push({
          date: sfDate,
          teamAId: sfSlots[0],
          teamBId: sfSlots[1],
          group: 'Semifinal'
        });
        fixtures.push({
          date: sfDate,
          teamAId: sfSlots[2],
          teamBId: sfSlots[3],
          group: 'Semifinal'
        });
        fixtures.push({
          date: finalDate,
          teamAId: 'PLACEHOLDER_3RD_A',
          teamBId: 'PLACEHOLDER_3RD_B',
          group: 'Tercer Puesto'
        });
        fixtures.push({
          date: finalDate,
          teamAId: 'PLACEHOLDER_FINAL_A',
          teamBId: 'PLACEHOLDER_FINAL_B',
          group: 'Final'
        });
      } else {
        // 9-16 teams -> Octavos de Final (with automatic byes straight into Cuartos)
        const ofDate = getDateAt(0, 4);
        const qfDate = getDateAt(1, 4);
        const sfDate = getDateAt(2, 4);
        const finalDate = getDateAt(3, 4);
        const byeCount = 16 - n;
        const qfSlots: string[] = [];
        const ofMatchesNeeded = 8 - byeCount;
        let teamCursor = 0;

        for (let o = 0; o < ofMatchesNeeded; o++) {
          const teamA = shuffledTeams[teamCursor++];
          const teamB = shuffledTeams[teamCursor++];
          fixtures.push({
            date: ofDate,
            teamAId: teamA.id,
            teamBId: teamB.id,
            group: 'Octavos de Final'
          });
          qfSlots.push(`PLACEHOLDER_OF${o + 1}_W`);
        }
        while (qfSlots.length < 8) {
          qfSlots.push(shuffledTeams[teamCursor++].id);
        }

        for (let q = 0; q < 4; q++) {
          fixtures.push({
            date: qfDate,
            teamAId: qfSlots[q * 2],
            teamBId: qfSlots[q * 2 + 1],
            group: 'Cuartos de Final'
          });
        }
        fixtures.push({
          date: sfDate,
          teamAId: 'PLACEHOLDER_QF1_W',
          teamBId: 'PLACEHOLDER_QF2_W',
          group: 'Semifinal'
        });
        fixtures.push({
          date: sfDate,
          teamAId: 'PLACEHOLDER_QF3_W',
          teamBId: 'PLACEHOLDER_QF4_W',
          group: 'Semifinal'
        });
        fixtures.push({
          date: finalDate,
          teamAId: 'PLACEHOLDER_3RD_A',
          teamBId: 'PLACEHOLDER_3RD_B',
          group: 'Tercer Puesto'
        });
        fixtures.push({
          date: finalDate,
          teamAId: 'PLACEHOLDER_FINAL_A',
          teamBId: 'PLACEHOLDER_FINAL_B',
          group: 'Final'
        });
      }

  } else {
      // ROUND ROBIN / GROUPS LOGIC
      const generateRoundRobinFixtures = (groupTeams: Team[], groupName: string) => {
          const randomizedTeams = shuffleArray(groupTeams);
          const pairings: Array<{ teamAId: string; teamBId: string; group: string }> = [];
          for (let i = 0; i < randomizedTeams.length; i++) {
            for (let j = i + 1; j < randomizedTeams.length; j++) {
              const flip = Math.random() < 0.5;
              pairings.push({
                teamAId: flip ? randomizedTeams[j].id : randomizedTeams[i].id,
                teamBId: flip ? randomizedTeams[i].id : randomizedTeams[j].id,
                group: groupName
              });
            }
          }
          const shuffledPairings = shuffleArray(pairings);
          shuffledPairings.forEach((pairing, idx) => {
            fixtures.push({
              ...pairing,
              date: dates[idx % dates.length]
            });
          });
      };

      const buildTwoMatchGroupQueue = (groupTeams: Team[], groupName: string) => {
          const randomizedTeams = shuffleArray(groupTeams);
          const count = randomizedTeams.length;
          if (count < 2) return [];

          if (count === 2) {
              // Ida y vuelta en orden aleatorio: cada equipo juega exactamente 2 partidos
              const firstLocal = Math.random() < 0.5 ? 0 : 1;
              const secondLocal = firstLocal === 0 ? 1 : 0;
              return [
                { teamAId: randomizedTeams[firstLocal].id, teamBId: randomizedTeams[secondLocal].id, group: groupName },
                { teamAId: randomizedTeams[secondLocal].id, teamBId: randomizedTeams[firstLocal].id, group: groupName }
              ];
          }

          // Ciclo regular sobre orden aleatorio: exactamente 2 partidos por equipo.
          // Separar índices pares e impares, mezclar cada tanda y sortear cuál sale primero
          // para que el orden sea aleatorio minimizando partidos consecutivos.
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

      if (config.format === 'GROUPS' && teams.length >= 2) {
          // Sorteo aleatorio de equipos antes de repartirlos en Grupo A, Grupo B, ...
          const randomizedAllTeams = shuffleArray(teams);
          const sizes = computeGroupSizes(randomizedAllTeams.length);
          const groupQueues: Array<Array<{ teamAId: string; teamBId: string; group: string }>> = [];
          let cursor = 0;

          sizes.forEach((size, gIdx) => {
              const groupName = `Grupo ${String.fromCharCode(65 + gIdx)}`;
              const groupTeams = randomizedAllTeams.slice(cursor, cursor + size);
              cursor += size;
              groups[groupName] = groupTeams.map(t => t.id);
              groupQueues.push(buildTwoMatchGroupQueue(groupTeams, groupName));
          });

          // Interleave matches round-by-round across groups in shuffled group order per round
          const maxQueueLen = groupQueues.reduce((max, q) => Math.max(max, q.length), 0);
          let globalDateIndex = 0;
          for (let round = 0; round < maxQueueLen; round++) {
              const activeQueues = shuffleArray(groupQueues.filter(q => round < q.length));
              for (const q of activeQueues) {
                  fixtures.push({
                      ...q[round],
                      date: dates[globalDateIndex % dates.length]
                  });
                  globalDateIndex++;
              }
          }
      } else {
          const randomizedLeagueTeams = shuffleArray(teams);
          groups["Fase Regular"] = randomizedLeagueTeams.map(t => t.id);
          generateRoundRobinFixtures(randomizedLeagueTeams, "Fase Regular");
      }

      // 3. Add Knockout Phase Placeholders (Only for League/Groups)
      const lastDate = dates[dates.length - 1] || endDate;
      
      if (config.knockout === 'SEMIS' && teams.length >= 4) {
          fixtures.push({
              date: lastDate,
              teamAId: 'PLACEHOLDER_SF1_A',
              teamBId: 'PLACEHOLDER_SF1_B',
              group: 'Semifinal'
          });
          fixtures.push({
              date: lastDate,
              teamAId: 'PLACEHOLDER_SF2_A',
              teamBId: 'PLACEHOLDER_SF2_B',
              group: 'Semifinal'
          });
          fixtures.push({
              date: lastDate,
              teamAId: 'PLACEHOLDER_FINAL_A',
              teamBId: 'PLACEHOLDER_FINAL_B',
              group: 'Final'
          });
      } else if (config.knockout === 'FINAL' && teams.length >= 2) {
          fixtures.push({
              date: lastDate,
              teamAId: 'PLACEHOLDER_FINAL_A',
              teamBId: 'PLACEHOLDER_FINAL_B',
              group: 'Final'
          });
      }
  }

  return { groups, fixtures };
};
