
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

export const generateSmartFixture = async (
  teams: Team[],
  startDate: string,
  endDate: string,
  matchDays: string[] = [],
  config: { format: 'LEAGUE' | 'GROUPS' | 'KNOCKOUT_4', knockout: 'SEMIS' | 'FINAL' | 'NONE' } = { format: 'LEAGUE', knockout: 'SEMIS' }
): Promise<{ groups: any, fixtures: any[] }> => {
  
  try {
    // Always use the deterministic scheduler for GROUPS so even/odd team counts
    // form balanced groups with exactly 2 matches per team.
    if (config.format === 'GROUPS') {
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
      - Format: ${config.format === 'LEAGUE' ? 'SINGLE LEAGUE (Round Robin - Everyone plays everyone)' : 'KNOCKOUT_4 (Direct Semifinals and Final)'}.
      - Knockout Phase: ${config.knockout}.

      IMPORTANT RULES:
      1. ${config.format === 'LEAGUE' ? 'Put ALL teams in a single group called "Fase Regular".' : 'No group phase. Direct knockout.'}
      2. Generate a RANDOMIZED match schedule ensuring teams play according to the format. Do NOT keep teams in alphabetical or input order.
      3. **CRITICAL**: Matches MUST ONLY be scheduled on the following days of the week: ${daysString}.
      4. Distribute matches evenly across the available dates.

      **KNOCKOUT PHASE INSTRUCTIONS:**
      ${config.format === 'KNOCKOUT_4' ? `
      - Schedule 2 Semifinal matches FIRST.
      - Semifinal 1: Random Pair from the 4 teams.
      - Semifinal 2: Random Pair of the remaining 2 teams.
      - Final: "PLACEHOLDER_FINAL_A" vs "PLACEHOLDER_FINAL_B" (Winners of SF).
      - Set the 'group' property for Semifinals to "Semifinal" and Final to "Final".
      ` : config.knockout === 'SEMIS' ? `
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

            // Safety check for fixtures
            const fixtures = Array.isArray(data.fixtures) ? data.fixtures : [];

            if (fixtures.length === 0) {
                console.warn("AI returned empty fixtures, using fallback");
                return generateBasicFixture(teams, startDate, endDate, matchDays, config);
            }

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
  config: { format: 'LEAGUE' | 'GROUPS' | 'KNOCKOUT_4', knockout: 'SEMIS' | 'FINAL' | 'NONE' } = { format: 'LEAGUE', knockout: 'SEMIS' }
) => {
  const groups: Record<string, string[]> = {};
  const fixtures: any[] = [];
  
  // 1. Calculate available dates correctly using UTC to avoid timezone shifts
  const dates: string[] = [];
  // Ensure valid date objects
  // Parse YYYY-MM-DD strings as UTC midnight to avoid timezone shifts
  const parseDate = (d: string) => {
      if (!d) return new Date();
      const [y, m, day] = d.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, day));
  };

  const start = parseDate(startDate);
  const end = parseDate(endDate);
  
  // Mapping Spanish days to JS getUTCDay() (0=Sunday, 1=Monday...)
  const dayMap: Record<string, number> = {
      'Domingo': 0, 'Lunes': 1, 'Martes': 2, 'Miércoles': 3, 'Jueves': 4, 'Viernes': 5, 'Sábado': 6
  };
  
  const allowedDayIndices = matchDays.length > 0 ? matchDays.map(d => dayMap[d]).filter(d => d !== undefined) : null;

  let current = new Date(start);
  let safetyCounter = 0;
  
  // Iterate dates (Safe loop limit 365 days)
  while (current <= end && safetyCounter < 365) {
      const dayIndex = current.getUTCDay();
      // If no allowed days specified, allow all. Otherwise check filter.
      if (!allowedDayIndices || allowedDayIndices.length === 0 || allowedDayIndices.includes(dayIndex)) {
          dates.push(current.toISOString().split('T')[0]);
      }
      current.setUTCDate(current.getUTCDate() + 1);
      safetyCounter++;
  }
  
  // If no matching dates found (e.g. range too short or no match), fallback to start date to ensure fixture isn't empty
  if (dates.length === 0) dates.push(startDate);

  // 2. Generate Randomized Matches
  if (config.format === 'KNOCKOUT_4' && teams.length >= 4) {
      // KNOCKOUT_4 LOGIC
      const shuffledTeams = shuffleArray(teams);
      groups["Eliminatoria"] = shuffledTeams.map(t => t.id);

      // Semifinals
      const semiDate = dates[0];
      const finalDate = dates.length > 1 ? dates[dates.length - 1] : dates[0];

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

      // Final Placeholder
      fixtures.push({
          date: finalDate,
          teamAId: 'PLACEHOLDER_FINAL_A',
          teamBId: 'PLACEHOLDER_FINAL_B',
          group: 'Final'
      });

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
