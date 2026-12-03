import React, { useState, useEffect, useRef } from 'react';
import { Layout } from './components/Layout';
import { Court } from './components/Court';
import { ScoreControl } from './components/ScoreControl';
import { Login } from './components/Login';
import TVOverlay from './components/TVOverlay';
import { VARTransmitter } from './components/VARTransmitter';
import { RotationView } from './components/RotationView';
import { VARConsole } from './components/VARConsole';
import { UserManagement } from './components/UserManagement';
import { SetStatsModal } from './components/SetStatsModal';
import { CloudConfig } from './components/CloudConfig';
import { StandingsTable } from './components/StandingsTable'; 
import { TopPlayers } from './components/TopPlayers'; 
import { TournamentBracket } from './components/TournamentBracket';
import { ProfileEditor } from './components/ProfileEditor';
import { StreamGuideModal } from './components/StreamGuideModal';
import { ImageSelectorModal } from './components/ImageSelectorModal';
import { 
  Tournament, Team, LiveMatchState, 
  Player, PlayerRole, MatchSet, RequestItem, User, MatchConfig,
  RouletteState, SyncedScoreboardPayload
} from './types';
import { generateSmartFixture, generateBasicFixture } from './services/geminiService';
import { 
  initCloud, syncData, pushData, loadConfig, checkForSyncLink, resetCloudData,
  sanitizeSyncCode, extractSyncCodeFromUrl, isHttpUrl, getShareableOrigins,
  generateShortSyncCode, publishScoreSync, subscribeScoreSync,
  onScoreHostPeerId, getActiveScoreHostPeerId,
  publishRouletteSync, subscribeRouletteSync, fetchExternalRouletteData
} from './services/cloud';

// --- HELPERS ---
const createEmptyPlayer = (id: string, number: number, role?: PlayerRole): Player => {
  return {
    id,
    name: `Jugador ${number}`,
    number,
    role: role || PlayerRole.OutsideHitter,
    isCaptain: false,
    stats: { points: 0, aces: 0, blocks: 0, errors: 0, matchesPlayed: 0, mvps: 0, yellowCards: 0, redCards: 0 },
    profile: {
      bio: "",
      height: 180,
      weight: 75,
      achievements: [],
      photoUrl: ""
    }
  };
};

const getAssignedRole = (index: number): PlayerRole => {
    if (index === 0 || index === 1) return PlayerRole.Setter; // 1, 2
    if (index >= 2 && index <= 5) return PlayerRole.OutsideHitter; // 3, 4, 5, 6
    if (index === 6 || index === 7) return PlayerRole.Opposite; // 7, 8
    if (index >= 8 && index <= 10) return PlayerRole.MiddleBlocker; // 9, 10, 11
    return PlayerRole.Libero; // 12+
};

// Initial Admin User
const DEFAULT_ADMIN: User = { id: 'admin', username: 'admin', password: '1234', role: 'ADMIN' };

const DAYS_OF_WEEK = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

export const App: React.FC = () => {
  // --- STATE ---
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  
  // Check for 'view', 'var', 'syncScore', or 'ruleta' params in URL on mount
  useEffect(() => {
      const params = new URLSearchParams(window.location.search);
      const hashStr = window.location.hash || '';
      const viewMatchId = params.get('view');
      if (viewMatchId) {
          // Create a temporary guest viewer user
          const guestUser: User = { id: 'guest-' + Date.now(), username: 'Espectador', role: 'VIEWER' };
          setCurrentUser(guestUser);
      }
      const varParam = params.get('var') || params.get('var_code') || params.get('transmitter');
      if (varParam) {
          setIsTransmitterMode(true);
      }
      const hashRuleta = hashStr.match(/(?:ruleta|roulette)=([^&]+)/i)?.[1] || '';
      const hashScore = hashStr.match(/(?:syncScore|scoreCode|marcador)=([^&]+)/i)?.[1] || '';
      const hashGeneric = hashStr.match(/(?:^#|&)(?:sync|code)=([^&]+)/i)?.[1] || '';

      const rawRuleta = params.get('ruleta') || params.get('roulette') || hashRuleta;
      const rawScore = params.get('syncScore') || params.get('scoreCode') || params.get('marcador') || hashScore;
      const rawGeneric = params.get('sync') || params.get('code') || hashGeneric;
      const rawHost = params.get('host') || params.get('p') || params.get('hostPeer') || hashStr.match(/(?:^#|&)(?:host|p|hostPeer)=([^&]+)/i)?.[1] || '';

      if (rawHost) {
          try { setSyncedScoreHostHint(decodeURIComponent(rawHost)); } catch { setSyncedScoreHostHint(rawHost); }
      }

      if (rawRuleta) {
          const clean = extractSyncCodeFromUrl(rawRuleta) || sanitizeSyncCode(rawRuleta);
          if (clean) {
              setSyncedRouletteViewCode(clean);
              setRouletteCodeInput(clean);
          }
      }
      if (rawScore) {
          const clean = extractSyncCodeFromUrl(rawScore) || sanitizeSyncCode(rawScore);
          if (clean) setSyncedScoreViewCode(clean);
      } else if (!rawRuleta && rawGeneric) {
          const clean = extractSyncCodeFromUrl(rawGeneric) || sanitizeSyncCode(rawGeneric);
          if (clean) {
              if (clean.startsWith('RUL-')) {
                  setSyncedRouletteViewCode(clean);
                  setRouletteCodeInput(clean);
              } else {
                  setSyncedScoreViewCode(clean);
              }
          }
      }
  }, []);

  const isAdmin = currentUser?.role === 'ADMIN';
  const isMainReferee = currentUser?.role === 'MAIN_REFEREE';
  // Privilege Check for Match Control (Admin or Main Referee)
  const canControlMatch = isAdmin || isMainReferee;
  
  // Navigation
  const [currentView, setCurrentView] = useState('home'); 
  
  // App Data State
  const [users, setUsers] = useState<User[]>([DEFAULT_ADMIN]);
  const [registeredTeams, setRegisteredTeams] = useState<Team[]>(() => {
    try {
      const cached = localStorage.getItem('vnl_registered_teams');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (e) {}
    return [];
  });
  
  // Tournament State
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [activeTournamentId, setActiveTournamentId] = useState<string | null>(null);
  
  const activeTournament = tournaments.find(t => t.id === activeTournamentId) || null;

  const [liveMatch, setLiveMatch] = useState<LiveMatchState | null>(null);
  
  // UI States
  const [swapSides, setSwapSides] = useState(false);
  const [tvMode, setTvMode] = useState(false);
  const [isTransmitterMode, setIsTransmitterMode] = useState(false);
  const [showVarConsole, setShowVarConsole] = useState(false);
  const [showBracket, setShowBracket] = useState(true);
  const [showStreamGuide, setShowStreamGuide] = useState(false);
  const [editingPlayer, setEditingPlayer] = useState<Player | null>(null);
  const [isVertical, setIsVertical] = useState(false);

  useEffect(() => {
    const handleResize = () => {
      setIsVertical(window.innerWidth < window.innerHeight);
    };
    window.addEventListener('resize', handleResize);
    handleResize();
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  const [loading, setLoading] = useState(false);
  const [viewingSetStats, setViewingSetStats] = useState<{setNum: number, data: MatchSet} | null>(null);
  
  // Match Config Modal
  const [showMatchConfigModal, setShowMatchConfigModal] = useState<string | null>(null); // holds fixtureId or 'LIVE_EDIT'
  const [matchConfig, setMatchConfig] = useState<MatchConfig>({ maxSets: 3, pointsPerSet: 25, tieBreakPoints: 15 });
  const [matchConfigMode, setMatchConfigMode] = useState<'control' | 'preview'>('control');
  const [isEditingRules, setIsEditingRules] = useState(false);

  // Create Tournament Modal State
  const [showCreateTourneyModal, setShowCreateTourneyModal] = useState(false);
  const [newTourneyData, setNewTourneyData] = useState({
      name: '',
      startDate: new Date().toISOString().split('T')[0],
      endDate: new Date(Date.now() + 30*24*60*60*1000).toISOString().split('T')[0],
      logoUrl: '',
      matchDays: [] as string[],
      format: 'LEAGUE' as 'LEAGUE' | 'GROUPS' | 'KNOCKOUT_4',
      knockout: 'SEMIS' as 'SEMIS' | 'FINAL' | 'NONE'
  });
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>([]);
  
  // Modals
  const [showSubModal, setShowSubModal] = useState<{teamId: string} | null>(null);
  const [showRotationModal, setShowRotationModal] = useState<{teamId: string} | null>(null);
  const [showRefereeRotationModal, setShowRefereeRotationModal] = useState(false);
  const [refereeRotationTab, setRefereeRotationTab] = useState<'both' | 'teamA' | 'teamB'>('both');
  const [refereePreviewMatch, setRefereePreviewMatch] = useState<{ teamA: Team; teamB: Team; rotationA: Player[]; rotationB: Player[]; servingTeamId?: string } | null>(null);
  const [mobileMatchTab, setMobileMatchTab] = useState<'scoring' | 'tv' | 'courts'>('scoring');
  const [showScoreSyncModal, setShowScoreSyncModal] = useState(false);
  const [syncedScoreViewCode, setSyncedScoreViewCode] = useState<string | null>(null);
  const [syncedScoreHostHint, setSyncedScoreHostHint] = useState<string>('');
  const [scoreHostPeerId, setScoreHostPeerId] = useState<string>('');
  const [syncedScorePayload, setSyncedScorePayload] = useState<SyncedScoreboardPayload | null>(null);
  const [scoreSyncStatus, setScoreSyncStatus] = useState<{ ok: boolean; at: string; error?: string } | null>(null);
  const [customScoreCodeInput, setCustomScoreCodeInput] = useState('');
  const [scoreWebhookInput, setScoreWebhookInput] = useState('');
  const [copiedSyncToast, setCopiedSyncToast] = useState<string | null>(null);
  const [showRouletteModal, setShowRouletteModal] = useState(false);
  const [showRouletteCrop, setShowRouletteCrop] = useState(false);
  const [syncedRouletteViewCode, setSyncedRouletteViewCode] = useState<string | null>(null);
  const [syncedRoulettePayload, setSyncedRoulettePayload] = useState<RouletteState | null>(null);
  const [rouletteCodeInput, setRouletteCodeInput] = useState('');
  const [rouletteImageInput, setRouletteImageInput] = useState('');
  const [roulettePersonInput, setRoulettePersonInput] = useState('');
  const [rouletteSyncStatus, setRouletteSyncStatus] = useState<'idle' | 'listening' | 'synced'>('idle');
  const [rouletteConnectError, setRouletteConnectError] = useState<string | null>(null);
  const [rouletteLoadingLink, setRouletteLoadingLink] = useState(false);

  useEffect(() => {
      if (showRouletteModal) {
          setRouletteConnectError(null);
          const cur = liveMatch?.tvSettings?.roulette;
          if (!rouletteCodeInput.trim() && (cur?.externalUrl || cur?.syncCode)) {
              setRouletteCodeInput(cur?.externalUrl || cur?.syncCode || '');
          }
      }
  }, [showRouletteModal]);
  const [showCloudConfig, setShowCloudConfig] = useState(false);
  const [isCloudConnected, setIsCloudConnected] = useState(false);

  const [subPlayerOutNum, setSubPlayerOutNum] = useState('');
  const [subPlayerInNum, setSubPlayerInNum] = useState('');
  const [rotationInput, setRotationInput] = useState<string[]>(Array(6).fill('')); 

  // New Team Form State
  const [newTeamName, setNewTeamName] = useState('');
  const [newTeamCoach, setNewTeamCoach] = useState('');
  const [newTeamLogo, setNewTeamLogo] = useState('');
  const [newTeamColor, setNewTeamColor] = useState('#1e3a8a');
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [showTeamLogoModal, setShowTeamLogoModal] = useState(false);
  const [showTourneyLogoModal, setShowTourneyLogoModal] = useState(false);

  // Auto-Start Countdown State
  const [nextSetCountdown, setNextSetCountdown] = useState<number | null>(null);

  // Player Stats Control Panel State
  const [statsPanelTeam, setStatsPanelTeam] = useState<string>('team_a');
  const [statsPanelPlayerId, setStatsPanelPlayerId] = useState<string>('');

  // Refs to track previous state for auto-opening modal
  const prevMatchStatus = useRef<string | undefined>(undefined);

  const toggleFullScreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(e => console.error(e));
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen();
      }
    }
  };

  // --- CLOUD SYNC INITIALIZATION ---
  useEffect(() => {
    // Cloud Firestore is automatically active and shared across all devices
    setIsCloudConnected(true);
  }, []);

  // --- CLOUD SYNC LISTENERS ---
  useEffect(() => {
      // Always sync (WebSocket handles connection internally if no Firebase)
      const normalizeArray = <T,>(val: any): T[] => {
          if (!val) return [];
          if (Array.isArray(val)) return val.filter(i => !!i); 
          if (typeof val === 'object') return Object.values(val);
          return [];
      };
      const unsubUsers = syncData<any>('users', (val) => {
          const loadedUsers = normalizeArray<User>(val);
          if (loadedUsers.length > 0) {
              setUsers(loadedUsers);
          } else {
              setUsers([DEFAULT_ADMIN]);
          }
      });
      const unsubTeams = syncData<any>('teams', (val) => {
          if (val === null || val === undefined) {
              try {
                  const cached = localStorage.getItem('vnl_registered_teams');
                  if (cached) {
                      const parsed = JSON.parse(cached);
                      if (Array.isArray(parsed) && parsed.length > 0) {
                          setRegisteredTeams(parsed);
                          return;
                      }
                  }
              } catch (e) {}
              return;
          }
          const loaded = normalizeArray<Team>(val).map(team => ({
              ...team,
              players: team.players || []
          }));
          setRegisteredTeams(loaded);
          try {
              localStorage.setItem('vnl_registered_teams', JSON.stringify(loaded));
          } catch (e) {}
      });
      const unsubTourneys = syncData<any>('tournaments', (val) => {
          const loaded = normalizeArray<Tournament>(val).map(t => ({
              ...t,
              teams: t.teams || [],
              fixtures: t.fixtures || []
          }));
          setTournaments(loaded);
      });
      const unsubLive = syncData<LiveMatchState | null>('liveMatch', (val) => {
          if (!val) {
              setLiveMatch(null);
              return;
          }
          let resolvedTvSettings = val.tvSettings;
          if (resolvedTvSettings?.roulette) {
              let pref: { isVisibleOnTV: boolean; at: number } | null = null;
              try {
                  const rawPref = localStorage.getItem('vnl_roulette_tv_pref');
                  if (rawPref) pref = JSON.parse(rawPref);
              } catch {}
              const curR = resolvedTvSettings.roulette;
              const remoteTs = Number(curR.updatedAt || 0);
              let resolvedVisible = Boolean(curR.isVisibleOnTV && curR.explicitlyActivatedAt);
              if (pref && (!remoteTs || pref.at >= remoteTs)) {
                  resolvedVisible = Boolean(pref.isVisibleOnTV);
              }
              resolvedTvSettings = {
                  ...resolvedTvSettings,
                  roulette: {
                      ...curR,
                      isVisibleOnTV: resolvedVisible,
                  },
              };
          }
          setLiveMatch({
              ...val,
              ...(resolvedTvSettings ? { tvSettings: resolvedTvSettings } : {}),
              rotationA: normalizeArray<Player>(val.rotationA),
              rotationB: normalizeArray<Player>(val.rotationB),
              benchA: normalizeArray<Player>(val.benchA),
              benchB: normalizeArray<Player>(val.benchB),
              sets: normalizeArray<MatchSet>(val.sets),
          });
      });
      return () => { unsubUsers(); unsubTeams(); unsubTourneys(); unsubLive(); };
  }, [isCloudConnected]);

  // --- TRACK ACTIVE SCOREBOARD P2P HOST ID ---
  useEffect(() => {
      const activeCode = liveMatch?.tvSettings?.scoreSyncCode || '';
      if (!activeCode || !liveMatch?.tvSettings?.scoreSyncActive) {
          setScoreHostPeerId('');
          return;
      }
      const existing = getActiveScoreHostPeerId(activeCode);
      if (existing) setScoreHostPeerId(existing);
      return onScoreHostPeerId(activeCode, (hostId) => {
          if (hostId) setScoreHostPeerId(hostId);
      });
  }, [liveMatch?.tvSettings?.scoreSyncCode, liveMatch?.tvSettings?.scoreSyncActive]);

  // --- STANDALONE SYNCED SCOREBOARD SUBSCRIBER ---
  useEffect(() => {
      if (!syncedScoreViewCode) {
          setSyncedScorePayload(null);
          return;
      }
      const unsub = subscribeScoreSync<SyncedScoreboardPayload>(syncedScoreViewCode, (data) => {
          if (data) {
              setSyncedScorePayload(data);
              try {
                  if (window.parent && window.parent !== window) {
                      window.parent.postMessage({ type: 'JSPORT_SCOREBOARD_UPDATE', ...data }, '*');
                  }
              } catch {}
          }
      }, syncedScoreHostHint || undefined);
      return () => unsub();
  }, [syncedScoreViewCode, syncedScoreHostHint]);

  // --- STANDALONE SYNCED ROULETTE SUBSCRIBER ---
  useEffect(() => {
      if (!syncedRouletteViewCode) {
          setSyncedRoulettePayload(null);
          return;
      }
      const unsub = subscribeRouletteSync<RouletteState>(syncedRouletteViewCode, (data) => {
          if (data) setSyncedRoulettePayload(data);
      });
      return () => unsub();
  }, [syncedRouletteViewCode]);

  // Helper to build scoreboard sync payload reliably with fallback teams
  const buildScoreSyncPayload = (match: LiveMatchState, code: string): SyncedScoreboardPayload => {
      const fixture = activeTournament?.fixtures?.find(f => f.id === match.matchId);
      const allKnownTeams = [...(activeTournament?.teams || []), ...registeredTeams];
      const tA = allKnownTeams.find(t => t.id === fixture?.teamAId) || {
          id: fixture?.teamAId || 'A',
          name: 'Equipo A',
          logoUrl: '',
          color: '#06b6d4',
      };
      const tB = allKnownTeams.find(t => t.id === fixture?.teamBId) || {
          id: fixture?.teamBId || 'B',
          name: 'Equipo B',
          logoUrl: '',
          color: '#f43f5e',
      };

      let setsWonA = 0;
      let setsWonB = 0;
      (match.sets || []).forEach((s, idx) => {
          if (idx + 1 < match.currentSet || match.status === 'finished') {
              if (s.scoreA > s.scoreB) setsWonA++;
              else if (s.scoreB > s.scoreA) setsWonB++;
          }
      });

      return {
          code,
          matchId: match.matchId,
          tournamentName: activeTournament?.name || 'Marcador Oficial en Vivo',
          tournamentLogo: activeTournament?.logoUrl,
          currentSet: match.currentSet,
          status: match.status,
          scoreA: match.scoreA,
          scoreB: match.scoreB,
          setsWonA,
          setsWonB,
          sets: (match.sets || []).map(s => ({ scoreA: s.scoreA, scoreB: s.scoreB })),
          servingTeamId: match.servingTeamId,
          timeoutsA: match.timeoutsA,
          timeoutsB: match.timeoutsB,
          substitutionsA: match.substitutionsA,
          substitutionsB: match.substitutionsB,
          teamA: { id: tA.id, name: tA.name, logoUrl: tA.logoUrl, color: tA.color },
          teamB: { id: tB.id, name: tB.name, logoUrl: tB.logoUrl, color: tB.color },
          swapSides,
          updatedAt: Date.now(),
      };
  };

  // --- AUTO-PUBLISH SCOREBOARD DATA TO SYNC CODE (ONLY SCORING DATA) ---
  useEffect(() => {
      const code = liveMatch?.tvSettings?.scoreSyncCode;
      const isActive = liveMatch?.tvSettings?.scoreSyncActive;
      if (!liveMatch || !isActive || !code) return;

      const payload = buildScoreSyncPayload(liveMatch, code);
      let cancelled = false;
      publishScoreSync(code, payload, liveMatch.tvSettings?.scoreWebhookUrl)
          .then((res) => {
              if (!cancelled) {
                  setScoreSyncStatus({ ok: res.ok, at: new Date().toLocaleTimeString(), error: res.error });
              }
          })
          .catch((err: any) => {
              if (!cancelled) {
                  setScoreSyncStatus({ ok: false, at: new Date().toLocaleTimeString(), error: err?.message || 'Error de conexión' });
              }
          });
      return () => { cancelled = true; };
  }, [
      liveMatch?.matchId,
      liveMatch?.currentSet,
      liveMatch?.status,
      liveMatch?.scoreA,
      liveMatch?.scoreB,
      liveMatch?.servingTeamId,
      liveMatch?.timeoutsA,
      liveMatch?.timeoutsB,
      liveMatch?.substitutionsA,
      liveMatch?.substitutionsB,
      liveMatch?.sets,
      liveMatch?.tvSettings?.scoreSyncActive,
      liveMatch?.tvSettings?.scoreSyncCode,
      liveMatch?.tvSettings?.scoreWebhookUrl,
      activeTournament?.id,
      activeTournament?.name,
      activeTournament?.logoUrl,
      activeTournament?.teams,
      registeredTeams,
      swapSides,
  ]);

  // --- EXTERNAL ROULETTE SYNC SUBSCRIBER ---
  const activeRouletteSyncCode = liveMatch?.tvSettings?.roulette?.syncCode || '';
  useEffect(() => {
      if (!activeRouletteSyncCode) {
          setRouletteSyncStatus('idle');
          return;
      }
      setRouletteSyncStatus('listening');
      const unsub = subscribeRouletteSync<any>(activeRouletteSyncCode, (remote) => {
          if (!remote) return;
          setRouletteSyncStatus('synced');
          const parsedItems: string[] = Array.isArray(remote.items)
              ? remote.items.map((x: any) => (typeof x === 'string' ? x : x?.label || x?.name || String(x))).filter(Boolean)
              : Array.isArray(remote.options)
                  ? remote.options.map((x: any) => (typeof x === 'string' ? x : x?.label || x?.name || String(x))).filter(Boolean)
                  : [];

          setLiveMatch(prev => {
              if (!prev) return prev;
              const cur = prev.tvSettings?.roulette;
              const mergedItems = parsedItems.length > 0 ? parsedItems : (cur?.items || ['Opción 1', 'Opción 2']);
              const nextRoulette: RouletteState = {
                  syncCode: activeRouletteSyncCode,
                  externalUrl: remote.externalUrl ?? cur?.externalUrl,
                  imageUrl: remote.imageUrl ?? cur?.imageUrl,
                  frameAllowed: typeof remote.frameAllowed === 'boolean' ? remote.frameAllowed : cur?.frameAllowed,
                  displayMode: remote.displayMode || cur?.displayMode || (remote.imageUrl ? 'image' : 'embed'),
                  isVisibleOnTV: cur?.isVisibleOnTV ?? false,
                  explicitlyActivatedAt: cur?.explicitlyActivatedAt,
                  title: remote.title || cur?.title || 'RULETA SINCRONIZADA',
                  items: mergedItems,
                  selectedPerson: remote.selectedPerson ?? remote.winner ?? remote.ganador ?? cur?.selectedPerson ?? null,
                  selectedStatus: remote.selectedStatus ?? cur?.selectedStatus ?? null,
                  eliminated: Array.isArray(remote.eliminated) ? remote.eliminated : (cur?.eliminated || []),
                  bannerPosition: remote.bannerPosition || cur?.bannerPosition || 'bottom',
                  cropTop: typeof remote.cropTop === 'number' ? remote.cropTop : cur?.cropTop,
                  cropBottom: typeof remote.cropBottom === 'number' ? remote.cropBottom : cur?.cropBottom,
                  zoom: typeof remote.zoom === 'number' ? remote.zoom : cur?.zoom,
                  isSpinning: Boolean(remote.isSpinning),
                  targetIndex: typeof remote.targetIndex === 'number' ? remote.targetIndex : cur?.targetIndex,
                  rotationDeg: typeof remote.rotationDeg === 'number' ? remote.rotationDeg : (cur?.rotationDeg || 0),
                  winner: remote.winner ?? remote.ganador ?? cur?.winner ?? null,
                  spinTrigger: remote.spinTrigger ?? cur?.spinTrigger ?? 0,
                  updatedAt: remote.updatedAt ?? cur?.updatedAt ?? 0,
              };
              if (cur && JSON.stringify({ ...cur, updatedAt: 0 }) === JSON.stringify({ ...nextRoulette, updatedAt: 0 })) {
                  return prev;
              }
              const updated = {
                  ...prev,
                  tvSettings: {
                      ...(prev.tvSettings || { style: 'horizontal' }),
                      roulette: nextRoulette,
                  },
              };
              pushData('liveMatch', updated).catch(() => {});
              return updated;
          });
      });
      return () => unsub();
  }, [activeRouletteSyncCode]);

  // Poll external roulette link periodically for spun data, image, eliminations, and winner updates
  const activeRouletteExternalUrl = liveMatch?.tvSettings?.roulette?.externalUrl || '';
  const activeRouletteVisible = Boolean(liveMatch?.tvSettings?.roulette?.isVisibleOnTV);
  useEffect(() => {
      if (!activeRouletteExternalUrl || (!activeRouletteVisible && !showRouletteModal)) return;
      let cancelled = false;
      const pollExternal = async () => {
          try {
              const res = await fetchExternalRouletteData(activeRouletteExternalUrl);
              if (cancelled || res.kind === 'error') return;
              setLiveMatch(prev => {
                  if (!prev || !prev.tvSettings?.roulette) return prev;
                  const cur = prev.tvSettings.roulette;
                  const nextWinner = res.winner !== undefined && res.winner !== null && res.winner !== '' ? String(res.winner) : cur.winner ?? null;
                  const incomingSelected = res.selectedPerson || (nextWinner !== cur.winner ? nextWinner : null);
                  const nextSelected = incomingSelected || cur.selectedPerson || null;
                  const nextStatus = res.selectedStatus || (nextWinner && nextWinner !== cur.winner ? 'ganador' : cur.selectedStatus ?? null);
                  let nextEliminated = Array.isArray(res.eliminated) ? res.eliminated : (cur.eliminated || []);
                  if (incomingSelected && nextStatus === 'eliminado' && !nextEliminated.includes(incomingSelected)) {
                      nextEliminated = [...nextEliminated, incomingSelected];
                  }
                  const nextItems = res.items && res.items.length > 0 ? res.items : cur.items;
                  const nextImage = res.imageUrl || cur.imageUrl;
                  const nextTitle = res.title || cur.title;
                  const nextSpinning = typeof res.isSpinning === 'boolean' ? res.isSpinning : cur.isSpinning;
                  if (
                      nextWinner === (cur.winner ?? null) &&
                      nextSelected === (cur.selectedPerson ?? null) &&
                      nextStatus === (cur.selectedStatus ?? null) &&
                      nextImage === cur.imageUrl &&
                      nextTitle === cur.title &&
                      nextSpinning === cur.isSpinning &&
                      JSON.stringify(nextEliminated) === JSON.stringify(cur.eliminated || []) &&
                      JSON.stringify(nextItems) === JSON.stringify(cur.items)
                  ) {
                      return prev;
                  }
                  setRouletteSyncStatus('synced');
                  const updated: LiveMatchState = {
                      ...prev,
                      tvSettings: {
                          ...(prev.tvSettings || { style: 'horizontal' }),
                          roulette: {
                              ...cur,
                              title: nextTitle,
                              imageUrl: nextImage,
                              items: nextItems,
                              selectedPerson: nextSelected,
                              selectedStatus: nextStatus,
                              eliminated: nextEliminated,
                              winner: nextWinner,
                              isSpinning: nextSpinning,
                              updatedAt: Date.now(),
                          },
                      },
                  };
                  pushData('liveMatch', updated).catch(() => {});
                  return updated;
              });
          } catch {}
      };
      const timer = setInterval(pollExternal, 2500);
      return () => { cancelled = true; clearInterval(timer); };
  }, [activeRouletteExternalUrl, activeRouletteVisible, showRouletteModal]);

  // Listen for postMessage events from embedded external roulette pages
  useEffect(() => {
      const onMessage = (ev: MessageEvent) => {
          if (!ev.data || typeof ev.data !== 'object') return;
          const d = ev.data as any;
          if (d.type === 'ROULETTE_RESULT' || d.type === 'ROULETTE_STATE' || d.rouletteWinner || d.winner || d.ganador || d.eliminated || d.selected) {
              const pickedName = d.selected || d.elegido || d.winner || d.ganador || d.rouletteWinner || d.result;
              const isElim = Boolean(d.isEliminated || d.eliminatedNow || d.status === 'eliminado' || d.status === 'eliminated');
              const extItems = Array.isArray(d.items)
                  ? d.items.map(String)
                  : Array.isArray(d.options)
                      ? d.options.map(String)
                      : undefined;
              const extElim = Array.isArray(d.eliminated) ? d.eliminated.map(String) : undefined;
              const extImage = d.imageUrl || d.image || d.wheelImage;
              setLiveMatch(prev => {
                  if (!prev || !prev.tvSettings?.roulette) return prev;
                  const cur = prev.tvSettings.roulette;
                  let nextElim = extElim || (cur.eliminated || []);
                  if (pickedName && isElim && !nextElim.includes(String(pickedName))) {
                      nextElim = [...nextElim, String(pickedName)];
                  }
                  const nextRoulette: RouletteState = {
                      ...cur,
                      ...(extItems && extItems.length > 0 ? { items: extItems } : {}),
                      ...(extImage ? { imageUrl: String(extImage) } : {}),
                      ...(d.title ? { title: String(d.title) } : {}),
                      ...(typeof d.isSpinning === 'boolean' ? { isSpinning: d.isSpinning } : {}),
                      eliminated: nextElim,
                      ...(pickedName ? {
                          selectedPerson: String(pickedName),
                          selectedStatus: isElim ? 'eliminado' : 'ganador',
                          ...(isElim ? {} : { winner: String(pickedName) }),
                          isSpinning: false,
                      } : {}),
                      updatedAt: Date.now(),
                  };
                  const updated: LiveMatchState = {
                      ...prev,
                      tvSettings: { ...(prev.tvSettings || { style: 'horizontal' }), roulette: nextRoulette },
                  };
                  pushData('liveMatch', updated).catch(() => {});
                  return updated;
              });
          }
      };
      window.addEventListener('message', onMessage);
      return () => window.removeEventListener('message', onMessage);
  }, []);

  // --- VIEWER AUTO-SYNC LOGIC ---
  useEffect(() => {
      if ((currentUser?.role === 'VIEWER' || currentUser?.role === 'REFEREE') && liveMatch && tournaments.length > 0) {
          if (!activeTournamentId || activeTournamentId !== tournaments.find(t => t.fixtures?.some(f => f.id === liveMatch.matchId))?.id) {
               const foundT = tournaments.find(t => t.fixtures?.some(f => f.id === liveMatch.matchId));
               if (foundT) {
                   setActiveTournamentId(foundT.id);
               }
          }
          // Only auto-switch for VIEWERS who are already in match view or just logged in
          // Referees control their own navigation to avoid being forced out of rotation view
          if (currentUser?.role === 'VIEWER' && currentView !== 'match') setCurrentView('match');
          if (currentUser?.role === 'VIEWER' && !tvMode) setTvMode(true);
      }
  }, [liveMatch, currentUser, tournaments, activeTournamentId, currentView, tvMode]);

  // --- AUTOMATIC SET TRANSITION EFFECT & AUTO-OPEN MODAL ---
  useEffect(() => {
    // Auto-open stats modal when set finishes
    if (liveMatch?.status === 'finished_set' && prevMatchStatus.current !== 'finished_set') {
        const setIndex = liveMatch.currentSet - 1;
        if (liveMatch.sets[setIndex]) {
            setViewingSetStats({ setNum: liveMatch.currentSet, data: liveMatch.sets[setIndex] });
        }
    }
    prevMatchStatus.current = liveMatch?.status;

    let timer: any;
    // Only run auto-countdown if the modal is NOT open, to avoid conflict
    if (liveMatch?.status === 'finished_set' && currentUser?.role === 'ADMIN' && !viewingSetStats) {
        setNextSetCountdown(10); 
        timer = setInterval(() => {
            setNextSetCountdown(prev => {
                if (prev !== null && prev <= 1) {
                    clearInterval(timer);
                    handleStartNextSet(); 
                    return null;
                }
                return prev !== null ? prev - 1 : null;
            });
        }, 1000);
    } else {
        setNextSetCountdown(null);
    }
    return () => clearInterval(timer);
  }, [liveMatch?.status, viewingSetStats, currentUser?.role]);


  // --- SYNC HELPERS ---
  const updateUsers = (newUsers: User[]) => { setUsers(newUsers); pushData('users', newUsers); };
  const updateTeams = (newTeamsOrUpdater: Team[] | ((prev: Team[]) => Team[])) => {
      setRegisteredTeams(prev => {
          const nextTeams = typeof newTeamsOrUpdater === 'function' ? newTeamsOrUpdater(prev) : newTeamsOrUpdater;
          try {
              localStorage.setItem('vnl_registered_teams', JSON.stringify(nextTeams));
          } catch (e) {
              console.warn('Could not save teams to localStorage:', e);
          }
          pushData('teams', nextTeams).catch(err => {
              console.error('Failed to sync teams to cloud:', err);
          });
          return nextTeams;
      });
  };
  const updateTournaments = (newTourneys: Tournament[]) => { setTournaments(newTourneys); pushData('tournaments', newTourneys); };
  const updateLiveMatch = (update: LiveMatchState | null | ((prev: LiveMatchState | null) => LiveMatchState | null)) => {
      setLiveMatch(prev => {
          const newVal = update instanceof Function ? update(prev) : update;
          pushData('liveMatch', newVal);
          return newVal;
      });
  };
  const setRouletteVisibilityOnTV = (nextVisible: boolean) => {
      const now = Date.now();
      try {
          localStorage.setItem('vnl_roulette_tv_pref', JSON.stringify({ isVisibleOnTV: nextVisible, at: now }));
      } catch {}
      updateLiveMatch(prev => {
          if (!prev) return null;
          const cur = prev.tvSettings?.roulette;
          const nextRoulette: RouletteState = {
              syncCode: cur?.syncCode,
              externalUrl: cur?.externalUrl,
              imageUrl: cur?.imageUrl,
              frameAllowed: cur?.frameAllowed,
              displayMode: cur?.displayMode || (cur?.externalUrl && cur?.frameAllowed !== false ? 'embed' : 'image'),
              title: '',
              items: cur?.items || [],
              selectedPerson: cur?.selectedPerson ?? null,
              selectedStatus: cur?.selectedStatus ?? null,
              eliminated: cur?.eliminated || [],
              bannerPosition: cur?.bannerPosition || 'bottom',
              cropTop: cur?.cropTop ?? 0,
              cropBottom: cur?.cropBottom ?? 0,
              zoom: cur?.zoom ?? 1,
              isSpinning: cur?.isSpinning ?? false,
              winner: cur?.winner ?? null,
              updatedAt: now,
              isVisibleOnTV: nextVisible,
              ...(nextVisible ? { explicitlyActivatedAt: now } : { explicitlyActivatedAt: undefined }),
          };
          if (cur?.syncCode) {
              publishRouletteSync(cur.syncCode, nextRoulette).catch(() => {});
          }
          return {
              ...prev,
              tvSettings: {
                  ...(prev.tvSettings || { style: 'horizontal' }),
                  roulette: nextRoulette,
              },
          };
      });
  };
  
  const handleAddTeam = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = newTeamName.trim();
    if (!trimmedName) return;
    
    if (editingTeamId) {
        updateTeams(prev => prev.map(t => {
            if (t.id === editingTeamId) {
                return { 
                    ...t, 
                    name: trimmedName, 
                    coachName: newTeamCoach.trim() || 'Sin entrenador', 
                    logoUrl: newTeamLogo || t.logoUrl,
                    color: newTeamColor || t.color || '#1e3a8a'
                };
            }
            return t;
        }));
        setEditingTeamId(null);
    } else {
        const newTeamId = `t-${Date.now()}`;
        const newTeam: Team = {
          id: newTeamId,
          name: trimmedName,
          color: newTeamColor || '#1e3a8a',
          coachName: newTeamCoach.trim() || 'Sin entrenador',
          logoUrl: newTeamLogo || '',
          players: Array.from({ length: 12 }, (_, i) => createEmptyPlayer(`${newTeamId}-p${i+1}`, i + 1, getAssignedRole(i)))
        };
        updateTeams(prev => {
            const exists = prev.some(t => t.id === newTeam.id);
            if (exists) return prev.map(t => t.id === newTeam.id ? newTeam : t);
            return [...prev, newTeam];
        });
    }
    setNewTeamName(''); 
    setNewTeamCoach(''); 
    setNewTeamLogo('');
    setNewTeamColor('#1e3a8a');
  };

  const handleEditTeam = (team: Team) => {
    if (!isAdmin) return;
    setEditingTeamId(team.id);
    setNewTeamName(team.name);
    setNewTeamCoach(team.coachName);
    setNewTeamLogo(team.logoUrl || '');
    setNewTeamColor(team.color || '#1e3a8a');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const cancelEditTeam = () => {
    setEditingTeamId(null);
    setNewTeamName('');
    setNewTeamCoach('');
    setNewTeamLogo('');
    setNewTeamColor('#1e3a8a');
  };

  const handleDeleteTeam = (teamId: string) => {
      if (!isAdmin) return;
      if (!confirm("¿Estás seguro de eliminar este equipo?")) return;
      updateTeams(prev => prev.filter(t => t.id !== teamId));
  };

  const handleSystemReset = async () => {
      if (currentUser?.role !== 'ADMIN') return;
      if (!confirm("⚠️ RESET TOTAL: ¿Borrar todo el sistema?")) return;
      try {
          localStorage.removeItem('vnl_registered_teams');
      } catch (e) {}
      await resetCloudData([DEFAULT_ADMIN]);
      setUsers([DEFAULT_ADMIN]);
      setRegisteredTeams([]);
      setTournaments([]);
      setLiveMatch(null);
      setActiveTournamentId(null);
      setCurrentView('home');
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>, setter: (val: string) => void) => {
      const file = e.target.files?.[0];
      if (file) {
          const reader = new FileReader();
          reader.onloadend = () => {
              const rawData = reader.result as string;
              // Compress image to ensure it does not exceed Firestore's 1MB document limit
              const img = new Image();
              img.onload = () => {
                  const canvas = document.createElement('canvas');
                  const MAX_SIZE = 256;
                  let width = img.width;
                  let height = img.height;
                  if (width > height) {
                      if (width > MAX_SIZE) {
                          height = Math.round((height * MAX_SIZE) / width);
                          width = MAX_SIZE;
                      }
                  } else {
                      if (height > MAX_SIZE) {
                          width = Math.round((width * MAX_SIZE) / height);
                          height = MAX_SIZE;
                      }
                  }
                  canvas.width = width;
                  canvas.height = height;
                  const ctx = canvas.getContext('2d');
                  if (ctx) {
                      ctx.drawImage(img, 0, 0, width, height);
                      const compressed = canvas.toDataURL('image/jpeg', 0.7);
                      setter(compressed);
                  } else {
                      setter(rawData);
                  }
              };
              img.onerror = () => setter(rawData);
              img.src = rawData;
          };
          reader.readAsDataURL(file);
      }
  };

  const handleAddUser = (user: User) => updateUsers([...users, user]);
  const handleDeleteUser = (userId: string) => updateUsers(users.filter(u => u.id !== userId));
  const handleUpdateUser = (updatedUser: User) => { updateUsers(users.map(u => u.id === updatedUser.id ? updatedUser : u)); };

  const handleCreateTournament = async () => {
    try {
        if (!currentUser) return;
        if (selectedTeamIds.length < 2) { alert("Debes seleccionar al menos 2 equipos para el torneo."); return; }
        if (newTourneyData.format === 'KNOCKOUT_4' && selectedTeamIds.length !== 4) {
            alert("Para el formato 'Eliminatoria (4 Equipos)', debes seleccionar exactamente 4 equipos.");
            return;
        }
        
        if (!newTourneyData.name.trim()) { alert("Ingresa un nombre para el torneo"); return; }

        setLoading(true);
        let fixtureData: { groups: any, fixtures: any[] } = { groups: {}, fixtures: [] };
        
        // Filter teams
        const tournamentTeams = registeredTeams.filter(t => selectedTeamIds.includes(t.id));

        try {
            fixtureData = await generateSmartFixture(
                tournamentTeams, 
                newTourneyData.startDate, 
                newTourneyData.endDate,
                newTourneyData.matchDays,
                { format: newTourneyData.format, knockout: newTourneyData.knockout }
            );
        } catch (e) {
            console.error("Smart Fixture Generation Failed, forcing basic fallback", e);
            fixtureData = generateBasicFixture(
                tournamentTeams, 
                newTourneyData.startDate, 
                newTourneyData.endDate, 
                newTourneyData.matchDays,
                { format: newTourneyData.format, knockout: newTourneyData.knockout }
            );
            alert("Aviso: Se generó un fixture básico debido a un problema de conexión con la IA.");
        } finally {
            const { groups, fixtures } = fixtureData;
            
            const newTournament: Tournament = {
              id: `tourney-${Date.now()}`,
              ownerId: currentUser.id, 
              name: newTourneyData.name,
              logoUrl: newTourneyData.logoUrl,
              startDate: newTourneyData.startDate,
              endDate: newTourneyData.endDate,
              teams: tournamentTeams,
              groups,
              fixtures: fixtures.map((f: any, i: number) => ({ ...f, id: `fix-${i}-${Date.now()}`, status: 'scheduled' }))
            };
            updateTournaments([...tournaments, newTournament]);
            setActiveTournamentId(newTournament.id);
            
            setShowCreateTourneyModal(false);
            setCurrentView('dashboard');
            
            setNewTourneyData({
                name: '',
                startDate: new Date().toISOString().split('T')[0],
                endDate: new Date(Date.now() + 30*24*60*60*1000).toISOString().split('T')[0],
                logoUrl: '',
                matchDays: [],
                format: 'LEAGUE',
                knockout: 'SEMIS'
            });
            setSelectedTeamIds([]);
            setLoading(false);
        }       
    } catch (e) {
        setLoading(false);
        console.error("Fatal error creating tournament:", e);
        alert("Ocurrió un error fatal al crear el torneo. Revisa la consola.");
    }
  };

  const toggleTeamSelection = (teamId: string) => {
      setSelectedTeamIds(prev => {
          if (prev.includes(teamId)) return prev.filter(id => id !== teamId);
          return [...prev, teamId];
      });
  };

  const toggleDaySelection = (day: string) => {
      setNewTourneyData(prev => {
          const exists = prev.matchDays.includes(day);
          return {
              ...prev,
              matchDays: exists ? prev.matchDays.filter(d => d !== day) : [...prev.matchDays, day]
          };
      });
  };

  const handleDeleteTournament = async (id?: string) => {
      const targetId = id || activeTournamentId;
      if (!targetId || currentUser?.role !== 'ADMIN') return;
      if (!confirm("⚠️ ¿Borrar Torneo?")) return;
      const updatedList = tournaments.filter(t => t.id !== targetId);
      if (activeTournamentId === targetId) {
          setActiveTournamentId(null);
          setCurrentView('lobby');
      }
      setTournaments(updatedList);
      await pushData('tournaments', updatedList);
  };

  const updateActiveTournament = (updates: Partial<Tournament>) => {
      if (!activeTournamentId) return;
      updateTournaments(tournaments.map(t => t.id === activeTournamentId ? { ...t, ...updates } : t));
  };

  // --- MATCH CONTROL HANDLERS ---

  const handleInitiateMatch = (fixtureId: string, mode: 'control' | 'preview') => {
      if (liveMatch && liveMatch.matchId === fixtureId) {
          if (mode === 'preview') setTvMode(true);
          setCurrentView('match'); 
          return; 
      }
      if (canControlMatch || currentUser?.role.includes('COACH') || currentUser?.role === 'REFEREE') {
          // Referee enters directly without config modal if match is already live, or waits if not
          if (currentUser.role === 'REFEREE') {
              // If match is not live, referee cannot start it (only ADMIN/COACH starts via config)
              // But for simplicity in this demo, we can let them enter 'match' view which will show "Waiting for start"
              setCurrentView('match');
              return;
          }

          setShowMatchConfigModal(fixtureId);
          setMatchConfigMode(mode);
          setIsEditingRules(false);
          setMatchConfig({ maxSets: 3, pointsPerSet: 25, tieBreakPoints: 15 });
      } else {
          setCurrentView('match');
      }
  };

  const openEditRules = () => {
      if (!liveMatch) return;
      setMatchConfig(liveMatch.config);
      setIsEditingRules(true);
      setShowMatchConfigModal('LIVE_EDIT');
  };

  const handleSaveConfig = () => {
      if (isEditingRules) {
          updateLiveMatch(prev => prev ? {...prev, config: matchConfig} : null);
          setShowMatchConfigModal(null);
          setIsEditingRules(false);
      } else {
          confirmStartMatch();
      }
  };

  const confirmStartMatch = () => {
    if (!activeTournament || !showMatchConfigModal || showMatchConfigModal === 'LIVE_EDIT') return;
    const fixtureId = showMatchConfigModal;

    const fixture = activeTournament.fixtures?.find(f => f.id === fixtureId);
    if (!fixture) return;

    const updatedFixtures = activeTournament.fixtures?.map(f => f.id === fixtureId ? {...f, status: 'live' as const} : f);
    updateActiveTournament({ fixtures: updatedFixtures });

    const teamA = activeTournament.teams?.find(t => t.id === fixture.teamAId);
    const teamB = activeTournament.teams?.find(t => t.id === fixture.teamBId);
    if (!teamA || !teamB) {
        alert("No se pudieron encontrar los equipos del partido seleccionado.");
        return;
    }
    const initialSet: MatchSet = { scoreA: 0, scoreB: 0, history: [], durationMinutes: 0 };
    const rotationA = teamA.players.slice(0, 6);
    const rotationB = teamB.players.slice(0, 6);
    
    updateLiveMatch({
      matchId: fixtureId, 
      config: matchConfig,
      status: 'warmup', // Initialize in Warmup mode
      currentSet: 1, 
      sets: [initialSet],
      rotationA, rotationB, 
      benchA: teamA.players.filter(p => !rotationA.find(r => r.id === p.id)), 
      benchB: teamB.players.filter(p => !rotationB.find(r => r.id === p.id)),
      servingTeamId: teamA.id, 
      scoreA: 0, scoreB: 0, 
      timeoutsA: 0, timeoutsB: 0, 
      substitutionsA: 0, substitutionsB: 0, 
      requests: []
    });
    
    setShowMatchConfigModal(null);
    setCurrentView('match');
    
    if (matchConfigMode === 'preview') {
        setTvMode(true);
    }
  };

  const handleStartGame = () => {
      updateLiveMatch(prev => prev ? { ...prev, status: 'playing' } : null);
  };

  const handleSetServe = (teamId: string) => {
      if (!liveMatch) return;
      updateLiveMatch({ ...liveMatch, servingTeamId: teamId });
  };

  // --- NEW SET MANAGEMENT SYSTEM ---
  
  const handleSetOperation = (action: 'START' | 'FINISH' | 'REOPEN', setIndex: number) => {
      if (!activeTournament || !liveMatch) return;

      updateLiveMatch(prev => {
          if (!prev) return null;
          
          let updatedSets = [...prev.sets];
          let updatedStatus = prev.status;
          let updatedCurrentSet = prev.currentSet;
          let updatedScoreA = prev.scoreA;
          let updatedScoreB = prev.scoreB;
          let updatedServingTeam = prev.servingTeamId;

          while (updatedSets.length <= setIndex) {
              updatedSets.push({ scoreA: 0, scoreB: 0, history: [], durationMinutes: 0 });
          }

          if (action === 'START') {
              updatedCurrentSet = setIndex + 1;
              updatedStatus = 'playing';
              updatedScoreA = updatedSets[setIndex].scoreA;
              updatedScoreB = updatedSets[setIndex].scoreB;

              const fixture = activeTournament.fixtures?.find(f => f.id === prev.matchId);
              if (fixture) {
                  updatedServingTeam = ((setIndex + 1) % 2 !== 0) ? fixture.teamAId : fixture.teamBId;
              }
              
              return {
                  ...prev,
                  status: updatedStatus,
                  currentSet: updatedCurrentSet,
                  scoreA: updatedScoreA,
                  scoreB: updatedScoreB,
                  sets: updatedSets,
                  servingTeamId: updatedServingTeam,
                  timeoutsA: 0,
                  timeoutsB: 0,
                  substitutionsA: 0,
                  substitutionsB: 0
              };
          } 
          
          if (action === 'FINISH') {
             const winsA = updatedSets.filter(s => s.scoreA > s.scoreB).length;
             const winsB = updatedSets.filter(s => s.scoreB > s.scoreA).length;
             const requiredWins = Math.ceil(prev.config.maxSets / 2);

             if (winsA >= requiredWins || winsB >= requiredWins) {
                 return { ...prev, status: 'finished', sets: updatedSets };
             }

             // Auto-increment set number if we are finishing the current set
             if (prev.currentSet === setIndex + 1) {
                 const nextSetNum = prev.currentSet + 1;
                 
                 if (updatedSets.length < nextSetNum) {
                     updatedSets.push({ scoreA: 0, scoreB: 0, history: [], durationMinutes: 0 });
                 }
                 
                 const fixture = activeTournament.fixtures?.find(f => f.id === prev.matchId);
                 // Determine next server: Odd sets Team A, Even sets Team B (simplified rule)
                 const nextServingTeam = fixture ? ((nextSetNum % 2 !== 0) ? fixture.teamAId : fixture.teamBId) : prev.servingTeamId;

                 return {
                     ...prev,
                     status: 'playing', // Set to playing to start next set
                     currentSet: nextSetNum,
                     scoreA: 0,
                     scoreB: 0,
                     sets: updatedSets,
                     servingTeamId: nextServingTeam,
                     timeoutsA: 0,
                     timeoutsB: 0,
                     substitutionsA: 0,
                     substitutionsB: 0
                 };
             }
             return { ...prev, sets: updatedSets };
          }

          if (action === 'REOPEN') {
              updatedCurrentSet = setIndex + 1;
              updatedStatus = 'paused'; 
              updatedScoreA = updatedSets[setIndex].scoreA;
              updatedScoreB = updatedSets[setIndex].scoreB;
              
              return {
                  ...prev,
                  status: updatedStatus,
                  currentSet: updatedCurrentSet,
                  scoreA: updatedScoreA,
                  scoreB: updatedScoreB,
                  sets: updatedSets
              };
          }

          return prev;
      });
  };

  const handleStartNextSet = () => {
      if (!liveMatch) return;
      handleSetOperation('FINISH', liveMatch.currentSet - 1); 
  };

  // ... (ResetMatch, EndBroadcast, etc.)
  const handleResetMatch = (fixtureId: string) => {
      if (!activeTournament || currentUser?.role !== 'ADMIN') return;
      if (!confirm("⚠️ ¿REINICIAR PARTIDO?\n\nSe borrará el resultado y el estado volverá a 'Programado'. Si hay un partido en vivo con este ID, se detendrá.")) return;

      const updatedFixtures = activeTournament.fixtures?.map(f => 
          f.id === fixtureId ? { ...f, status: 'scheduled' as const, winnerId: undefined, resultString: undefined } : f
      );
      updateActiveTournament({ fixtures: updatedFixtures });

      if (liveMatch && liveMatch.matchId === fixtureId) {
          updateLiveMatch(null);
      }
  };

  const handleOpenMvpSelection = () => {
      if (!liveMatch || !activeTournament || !canControlMatch) return;
      if (!confirm("¿Confirmar y Guardar Resultado Final?")) return;
      setShowMvpModal(true);
  };

  const handleConfirmMatchEnd = (mvpPlayerId: string | null) => {
      if (!liveMatch || !activeTournament) return;
      
      const sets = liveMatch.sets || [];
      const winsA = sets.filter(s => s.scoreA > s.scoreB).length;
      const winsB = sets.filter(s => s.scoreB > s.scoreA).length;
      const fixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
      
      let updatedFixtures = activeTournament.fixtures || [];

      if (fixture) {
          const winnerId = winsA > winsB ? fixture.teamAId : (winsB > winsA ? fixture.teamBId : undefined);
          // Update local fixture variable
          updatedFixtures = activeTournament.fixtures?.map(f => f.id === liveMatch.matchId ? { ...f, status: 'finished' as const, winnerId, resultString: `${winsA}-${winsB}` } : f) || [];
      }

      const allHistory = sets.flatMap(s => s.history || []);
      const updatedTeams = registeredTeams.map(team => {
          const updatedPlayers = (team.players || []).map(player => {
              const playerActions = allHistory.filter(h => h.playerId === player.id);
              const points = playerActions.filter(h => h.type === 'attack' || h.type === 'block' || h.type === 'ace').length;
              const aces = playerActions.filter(h => h.type === 'ace').length;
              const blocks = playerActions.filter(h => h.type === 'block').length;
              const yellowCards = playerActions.filter(h => h.type === 'yellow_card').length;
              const redCards = playerActions.filter(h => h.type === 'red_card').length;
              
              const isMvp = player.id === mvpPlayerId;

              if (points > 0 || playerActions.length > 0 || isMvp) {
                  return {
                      ...player,
                      stats: {
                          ...player.stats,
                          matchesPlayed: player.stats.matchesPlayed + 1,
                          points: player.stats.points + points,
                          aces: player.stats.aces + aces,
                          blocks: player.stats.blocks + blocks,
                          mvps: player.stats.mvps + (isMvp ? 1 : 0),
                          yellowCards: (player.stats.yellowCards || 0) + yellowCards,
                          redCards: (player.stats.redCards || 0) + redCards
                      }
                  };
              }
              return player;
          });
          return { ...team, players: updatedPlayers };
      });
      
      // Update global teams pool
      updateTeams(updatedTeams);

      // Perform ATOMIC update to tournament: Fixtures AND Teams (to prevent race conditions)
      updateActiveTournament({ 
          fixtures: updatedFixtures,
          teams: updatedTeams // Important: Sync team stats to the tournament instance as well
      });

      updateLiveMatch(null);
      setTvMode(false);
      setShowMvpModal(false);
      setCurrentView('fixture');
  };

  const rotateTeam = (players: Player[]) => {
    const newRotation = [...players];
    const first = newRotation.shift();
    if (first) newRotation.push(first);
    return newRotation;
  };

  const handlePoint = (teamId: string, type: 'attack' | 'block' | 'ace' | 'opponent_error' | 'yellow_card' | 'red_card', playerId?: string) => {
    if (!liveMatch || !activeTournament) return;
    const fixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
    if (!fixture) return;
    const teamAId = fixture.teamAId;
    const isTeamAScoring = teamId === teamAId;

    updateLiveMatch(prev => {
      if (!prev) return null;
      if (prev.status === 'finished') return prev;

      let newScoreA = prev.scoreA;
      let newScoreB = prev.scoreB;
      let newRotationA = [...prev.rotationA];
      let newRotationB = [...prev.rotationB];
      let newServingTeam = prev.servingTeamId;
      let newStatus = prev.status;

      if (newStatus === 'warmup' || newStatus === 'paused') {
          newStatus = 'playing';
      }

      let pointAwarded = true;

      if (type === 'yellow_card') {
          pointAwarded = false;
      } else if (type === 'red_card') {
          if (teamId === teamAId) {
              newScoreB++;
              if (prev.servingTeamId !== fixture.teamBId) {
                  newRotationB = rotateTeam(prev.rotationB);
                  newServingTeam = fixture.teamBId;
              }
          } else {
              newScoreA++;
              if (prev.servingTeamId !== teamAId) {
                  newRotationA = rotateTeam(prev.rotationA);
                  newServingTeam = teamAId;
              }
          }
          pointAwarded = true; 
      } else {
          if (isTeamAScoring) {
            newScoreA++;
            if (prev.servingTeamId !== teamAId) {
              newRotationA = rotateTeam(prev.rotationA);
              newServingTeam = teamAId;
            }
          } else {
            newScoreB++;
            if (prev.servingTeamId !== fixture.teamBId) {
                newRotationB = rotateTeam(prev.rotationB);
                newServingTeam = fixture.teamBId;
            }
          }
      }

      const isTieBreak = prev.currentSet === prev.config.maxSets;
      const pointsToWin = isTieBreak ? prev.config.tieBreakPoints : prev.config.pointsPerSet;
      
      const setFinished = (newScoreA >= pointsToWin || newScoreB >= pointsToWin) && Math.abs(newScoreA - newScoreB) >= 2;
      
      let finishedSets = [...prev.sets];
      
      const setIndex = prev.currentSet - 1;
      const currentSetData = finishedSets[setIndex] || { scoreA: 0, scoreB: 0, history: [], durationMinutes: 0 };
      const currentHistory = currentSetData.history || [];

      finishedSets[setIndex] = {
          ...currentSetData, 
          scoreA: newScoreA, 
          scoreB: newScoreB,
          history: [...currentHistory, { teamId, playerId, type, scoreSnapshot: `${newScoreA}-${newScoreB}` }]
      };

      if (setFinished && pointAwarded) {
          const winsA = finishedSets.filter(s => s.scoreA > s.scoreB).length;
          const winsB = finishedSets.filter(s => s.scoreB > s.scoreA).length;
          const requiredWins = Math.ceil(prev.config.maxSets / 2);

          if (winsA === requiredWins || winsB === requiredWins) {
               return { 
                   ...prev, 
                   status: 'finished', 
                   scoreA: newScoreA, 
                   scoreB: newScoreB, 
                   sets: finishedSets, 
                   servingTeamId: newServingTeam, 
                   rotationA: newRotationA, 
                   rotationB: newRotationB 
                };
          } else {
            return {
                ...prev, 
                status: 'finished_set', 
                scoreA: newScoreA, 
                scoreB: newScoreB, 
                sets: finishedSets, 
                servingTeamId: newServingTeam, 
                rotationA: newRotationA, 
                rotationB: newRotationB, 
            };
          }
      }
      return { ...prev, status: newStatus, scoreA: newScoreA, scoreB: newScoreB, sets: finishedSets, servingTeamId: newServingTeam, rotationA: newRotationA, rotationB: newRotationB };
    });
  };

  const handleSubtractPoint = (teamId: string) => {
    if (!liveMatch || !activeTournament || !canControlMatch) return;
    const fixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
    if (!fixture) return;
    const isTeamA = teamId === fixture.teamAId;

    updateLiveMatch(prev => {
        if (!prev) return null;
        let newScoreA = prev.scoreA;
        let newScoreB = prev.scoreB;
        
        if (isTeamA && newScoreA > 0) newScoreA--;
        else if (!isTeamA && newScoreB > 0) newScoreB--;
        else return prev; 

        let finishedSets = [...prev.sets];
        const setIndex = prev.currentSet - 1;
        const currentSetData = finishedSets[setIndex] || { scoreA: 0, scoreB: 0, history: [], durationMinutes: 0 };
        const currentHistory = [...(currentSetData.history || [])];

        if (currentHistory.length > 0) {
            currentHistory.pop();
        }

        finishedSets[setIndex] = {
            ...currentSetData, 
            scoreA: newScoreA, 
            scoreB: newScoreB,
            history: currentHistory
        };

        return { ...prev, status: 'playing', scoreA: newScoreA, scoreB: newScoreB, sets: finishedSets };
    });
  };

  const handleRequestTimeout = (teamId: string) => {
    if (!liveMatch) return;
    if (canControlMatch) {
       updateLiveMatch(prev => {
           if (!prev) return null;
           const fixture = activeTournament?.fixtures?.find(f => f.id === prev.matchId);
           const isTeamA = teamId === fixture?.teamAId;
           return { ...prev, timeoutsA: isTeamA ? prev.timeoutsA + 1 : prev.timeoutsA, timeoutsB: !isTeamA ? prev.timeoutsB + 1 : prev.timeoutsB }
       });
       return;
    }
    const newReq: RequestItem = { id: Date.now().toString(), teamId, type: 'timeout', status: 'pending' };
    updateLiveMatch(prev => prev ? { ...prev, requests: [...prev.requests, newReq] } : null);
  };

  const initiateSubRequest = (teamId: string) => {
      setSubPlayerInNum('');
      setSubPlayerOutNum('');
      setShowSubModal({ teamId });
  };

  const handleConfirmSub = () => {
      if (!liveMatch || !showSubModal || !activeTournament) return;
      const { teamId } = showSubModal;
      const fixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
      const isTeamA = teamId === fixture?.teamAId;

      const outNum = parseInt(subPlayerOutNum);
      const inNum = parseInt(subPlayerInNum);

      if (isNaN(outNum) || isNaN(inNum)) return;

      updateLiveMatch(prev => {
          if (!prev) return null;
          
          const currentRotation = isTeamA ? prev.rotationA : prev.rotationB;
          const currentBench = isTeamA ? prev.benchA : prev.benchB;

          const playerOutIndex = currentRotation.findIndex(p => p.number === outNum);
          const playerInIndex = currentBench.findIndex(p => p.number === inNum);

          if (playerOutIndex === -1 || playerInIndex === -1) {
              alert("Jugadores no encontrados en rotación/banca.");
              return prev;
          }

          const playerOut = currentRotation[playerOutIndex];
          const playerIn = currentBench[playerInIndex];

          const newRotation = [...currentRotation];
          newRotation[playerOutIndex] = playerIn;

          const newBench = [...currentBench];
          newBench[playerInIndex] = playerOut;

          return {
              ...prev,
              rotationA: isTeamA ? newRotation : prev.rotationA,
              rotationB: !isTeamA ? newRotation : prev.rotationB,
              benchA: isTeamA ? newBench : prev.benchA,
              benchB: !isTeamA ? newBench : prev.benchB,
              substitutionsA: isTeamA ? prev.substitutionsA + 1 : prev.substitutionsA,
              substitutionsB: !isTeamA ? prev.substitutionsB + 1 : prev.substitutionsB,
          };
      });
      setShowSubModal(null);
  };

  const initiateRotationCheck = (teamId: string) => {
      if (!liveMatch) return;
      // Identify current rotation to pre-fill
      const fixture = activeTournament?.fixtures?.find(f => f.id === liveMatch.matchId);
      const isTeamA = teamId === fixture?.teamAId;
      const currentRot = isTeamA ? liveMatch.rotationA : liveMatch.rotationB;
      
      setRotationInput(currentRot.map(p => p.number.toString()));
      setShowRotationModal({ teamId });
  };

  const handleUpdateRotation = () => {
      if (!liveMatch || !showRotationModal || !activeTournament) return;
      const { teamId } = showRotationModal;
      const fixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
      const isTeamA = teamId === fixture?.teamAId;
      
      const team = activeTournament.teams.find(t => t.id === teamId);
      if (!team) return;

      const newRotation: Player[] = [];
      for (const numStr of rotationInput) {
          const num = parseInt(numStr);
          const p = team.players.find(pl => pl.number === num);
          if (p) newRotation.push(p);
      }

      if (newRotation.length !== 6) {
          alert("Debes especificar 6 jugadores válidos.");
          return;
      }

      // Remaining players go to bench
      const newBench = team.players.filter(p => !newRotation.find(r => r.id === p.id));

      updateLiveMatch(prev => prev ? {
          ...prev,
          rotationA: isTeamA ? newRotation : prev.rotationA,
          rotationB: !isTeamA ? newRotation : prev.rotationB,
          benchA: isTeamA ? newBench : prev.benchA,
          benchB: !isTeamA ? newBench : prev.benchB
      } : null);
      
      setShowRotationModal(null);
  };

  const handleToggleRotationView = (targetMode?: 'both' | 'teamA' | 'teamB' | 'off' | unknown) => {
      if (!liveMatch) return;
      const isCurrentlyActive = Boolean(liveMatch.showRotation || liveMatch.tvSettings?.showRotationMode);
      const currentMode = liveMatch.tvSettings?.showRotationMode || 'both';
      
      let nextState: boolean;
      let nextMode: 'both' | 'teamA' | 'teamB' | null;

      if (targetMode === 'off') {
          nextState = false;
          nextMode = null;
      } else if (typeof targetMode === 'string' && ['both', 'teamA', 'teamB'].includes(targetMode)) {
          // If already active with the same mode, clicking it again deactivates it on TV!
          if (isCurrentlyActive && currentMode === targetMode) {
              nextState = false;
              nextMode = null;
          } else {
              nextState = true;
              nextMode = targetMode as 'both' | 'teamA' | 'teamB';
          }
      } else {
          // Default toggle behavior (handles empty or click event)
          nextState = !isCurrentlyActive;
          nextMode = nextState ? (liveMatch.tvSettings?.showRotationMode || 'both') : null;
      }

      const updated = { 
        ...liveMatch, 
        showRotation: nextState,
        tvSettings: {
          ...(liveMatch.tvSettings || { style: 'horizontal' }),
          showRotationMode: nextMode,
          showFormations: nextState
        }
      };
      setLiveMatch(updated);
      pushData('liveMatch', updated);
  };


  // Helper to resolve team or placeholder
  const resolveTeam = (teamId: string, teams: Team[]): Team | { name: string, logoUrl?: string, id: string } | undefined => {
      const realTeam = (teams || []).find(t => t.id === teamId);
      if (realTeam) return realTeam;

      // Placeholder Logic
      if (teamId === 'PLACEHOLDER_SF1_A') return { name: '1º Grupo A', id: teamId, logoUrl: '' };
      if (teamId === 'PLACEHOLDER_SF1_B') return { name: '2º Grupo B', id: teamId, logoUrl: '' };
      if (teamId === 'PLACEHOLDER_SF2_A') return { name: '1º Grupo B', id: teamId, logoUrl: '' };
      if (teamId === 'PLACEHOLDER_SF2_B') return { name: '2º Grupo A', id: teamId, logoUrl: '' };
      if (teamId === 'PLACEHOLDER_FINAL_A') return { name: 'Ganador SF1', id: teamId, logoUrl: '' };
      if (teamId === 'PLACEHOLDER_FINAL_B') return { name: 'Ganador SF2', id: teamId, logoUrl: '' };
      
      // Generic fallback for unknown placeholders
      if (teamId.startsWith('PLACEHOLDER')) return { name: 'TBD', id: teamId, logoUrl: '' };

      return undefined;
  };

  // Edit Tournament Modal State
  const [showEditTourneyModal, setShowEditTourneyModal] = useState(false);
  const [showMvpModal, setShowMvpModal] = useState(false);
  const [editTourneyData, setEditTourneyData] = useState({
      id: '',
      name: '',
      startDate: '',
      endDate: '',
      logoUrl: '',
      matchDays: [] as string[],
      format: 'LEAGUE' as 'LEAGUE' | 'GROUPS',
      knockout: 'SEMIS' as 'SEMIS' | 'FINAL' | 'NONE'
  });

  const handleOpenEditTournament = () => {
      if (!activeTournament) return;
      setEditTourneyData({
          id: activeTournament.id,
          name: activeTournament.name,
          startDate: activeTournament.startDate,
          endDate: activeTournament.endDate,
          logoUrl: activeTournament.logoUrl || '',
          matchDays: [], // We don't store matchDays in Tournament yet, so we reset or need to persist it if we want to edit. For now, reset.
          format: activeTournament.format || 'LEAGUE',
          knockout: activeTournament.knockout || 'SEMIS'
      });
      setShowEditTourneyModal(true);
  };

  const handleUpdateTournament = async () => {
      if (!activeTournament || !editTourneyData.name) return;
      
      const oldFormat = activeTournament.format || 'LEAGUE';
      const oldKnockout = activeTournament.knockout || 'SEMIS';
      
      // Check if critical structure changed (Format or Knockout type)
      const structureChanged = editTourneyData.format !== oldFormat || editTourneyData.knockout !== oldKnockout;
      
      if (structureChanged) {
          const confirmMsg = "⚠️ ATENCIÓN: Has cambiado el FORMATO del torneo. Esto REGENERARÁ EL FIXTURE y se perderán los resultados actuales. ¿Deseas continuar?";
          if (!window.confirm(confirmMsg)) return;
      }

      setLoading(true);

      let newFixtureData = { groups: activeTournament.groups, fixtures: activeTournament.fixtures };
      
      if (structureChanged) {
          try {
            newFixtureData = await generateSmartFixture(
                activeTournament.teams,
                editTourneyData.startDate,
                editTourneyData.endDate,
                editTourneyData.matchDays,
                { format: editTourneyData.format, knockout: editTourneyData.knockout }
            );
          } catch (e) {
             console.error("Failed to regenerate fixture", e);
             newFixtureData = generateBasicFixture(
                activeTournament.teams,
                editTourneyData.startDate,
                editTourneyData.endDate,
                editTourneyData.matchDays,
                { format: editTourneyData.format, knockout: editTourneyData.knockout }
             );
          }
      }

      const updatedTournament: Tournament = {
          ...activeTournament,
          name: editTourneyData.name,
          startDate: editTourneyData.startDate,
          endDate: editTourneyData.endDate,
          logoUrl: editTourneyData.logoUrl,
          format: editTourneyData.format,
          knockout: editTourneyData.knockout,
          // Only update groups/fixtures if structure changed, otherwise keep existing
          groups: structureChanged ? newFixtureData.groups : activeTournament.groups,
          fixtures: structureChanged ? newFixtureData.fixtures.map((f, i) => ({
              ...f,
              id: `${activeTournament.id}_fix_${Date.now()}_${i}`,
              status: 'scheduled'
          })) : activeTournament.fixtures
      };

      const updatedList = tournaments.map(t => t.id === updatedTournament.id ? updatedTournament : t);
      setTournaments(updatedList);
      setActiveTournamentId(updatedTournament.id); // Refresh active
      pushData('tournaments', updatedList);
      
      setShowEditTourneyModal(false);
      setLoading(false);
  };

  // --- RENDER HELPERS ---

  if (isTransmitterMode) {
      return (
          <VARTransmitter 
            onExit={() => setIsTransmitterMode(false)}
          />
      );
  }

  // --- STANDALONE SYNCHRONIZED SCOREBOARD VIEW (SOLO EL MARCADOR NADA MÁS) ---
  if (syncedScoreViewCode) {
      const s = syncedScorePayload;
      const exitSyncedView = () => {
          setSyncedScoreViewCode(null);
          if (
              window.location.search.includes('syncScore') ||
              window.location.search.includes('scoreCode') ||
              window.location.search.includes('marcador') ||
              window.location.search.includes('sync') ||
              window.location.search.includes('code')
          ) {
              window.history.replaceState({}, '', window.location.pathname);
          }
      };

      const openedViaUrl =
          typeof window !== 'undefined' &&
          (window.location.search.includes('syncScore') ||
              window.location.search.includes('scoreCode') ||
              window.location.search.includes('marcador'));

      if (!s) {
          return (
              <div className="min-h-screen w-full bg-[#060913] text-white flex items-center justify-center p-4 relative select-none">
                  {!openedViaUrl && (
                      <button
                          type="button"
                          onClick={exitSyncedView}
                          className="fixed top-3 right-3 z-20 w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center justify-center"
                          title="Cerrar"
                      >
                          ✕
                      </button>
                  )}
                  <div className="bg-slate-900/80 border border-cyan-500/30 rounded-2xl px-8 py-6 text-center space-y-2 max-w-md w-full">
                      <div className="text-2xl font-mono font-black text-cyan-400 tracking-widest">{syncedScoreViewCode}</div>
                      <p className="text-xs text-slate-400 font-bold uppercase tracking-wider">Conectando marcador...</p>
                  </div>
              </div>
          );
      }

      const leftTeam = s.swapSides ? s.teamB : s.teamA;
      const rightTeam = s.swapSides ? s.teamA : s.teamB;
      const leftScore = s.swapSides ? s.scoreB : s.scoreA;
      const rightScore = s.swapSides ? s.scoreA : s.scoreB;
      const leftSets = s.swapSides ? s.setsWonB : s.setsWonA;
      const rightSets = s.swapSides ? s.setsWonA : s.setsWonB;
      const leftTimeouts = s.swapSides ? s.timeoutsB : s.timeoutsA;
      const rightTimeouts = s.swapSides ? s.timeoutsA : s.timeoutsB;
      const leftSubs = s.swapSides ? s.substitutionsB : s.substitutionsA;
      const rightSubs = s.swapSides ? s.substitutionsA : s.substitutionsB;
      const isServingLeft = s.servingTeamId === leftTeam.id;
      const isServingRight = s.servingTeamId === rightTeam.id;

      return (
          <div className="min-h-screen w-full bg-[#060913] text-white flex items-center justify-center p-3 sm:p-6 relative select-none overflow-hidden">
              {!openedViaUrl && (
                  <button
                      type="button"
                      onClick={exitSyncedView}
                      className="fixed top-3 right-3 z-20 w-9 h-9 rounded-full bg-white/10 hover:bg-white/25 text-white text-xs font-bold flex items-center justify-center"
                      title="Cerrar"
                  >
                      ✕
                  </button>
              )}

              <div className="w-full max-w-5xl bg-[#0b1222] border border-white/15 rounded-3xl shadow-2xl overflow-hidden">
                  <div className="grid grid-cols-1 md:grid-cols-11 items-stretch">
                      {/* Equipo Izquierdo */}
                      <div className="md:col-span-4 p-5 sm:p-7 flex flex-col justify-between relative bg-slate-900/60">
                          <div className="h-1.5 w-full absolute top-0 left-0 right-0" style={{ backgroundColor: leftTeam.color || '#06b6d4' }} />
                          <div className="flex items-center gap-3 pt-1">
                              {leftTeam.logoUrl ? (
                                  <img
                                      src={leftTeam.logoUrl}
                                      alt={leftTeam.name}
                                      referrerPolicy="no-referrer"
                                      className="w-12 h-12 sm:w-16 sm:h-16 object-contain shrink-0"
                                  />
                              ) : (
                                  <div
                                      className="w-12 h-12 sm:w-16 sm:h-16 rounded-xl flex items-center justify-center text-xl font-black shrink-0 border border-white/15"
                                      style={{ backgroundColor: leftTeam.color || '#06b6d4' }}
                                  >
                                      {(leftTeam.name || 'A').slice(0, 2).toUpperCase()}
                                  </div>
                              )}
                              <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2">
                                      <h2 className="text-lg sm:text-2xl font-black uppercase tracking-tight truncate">{leftTeam.name}</h2>
                                      {isServingLeft && <span className="w-3 h-3 rounded-full bg-amber-400 shrink-0 shadow-[0_0_10px_rgba(251,191,36,0.9)]" />}
                                  </div>
                                  <div className="text-[11px] text-slate-400 font-bold uppercase tracking-wider mt-0.5">
                                      Sets: <span className="text-white">{leftSets}</span> · T: {leftTimeouts}/2 · C: {leftSubs}/6
                                  </div>
                              </div>
                          </div>
                          <div className="text-center my-4">
                              <span className="text-7xl sm:text-8xl md:text-9xl font-black tabular-nums leading-none tracking-tight">
                                  {leftScore}
                              </span>
                          </div>
                      </div>

                      {/* Centro: Set & Marcador de Sets */}
                      <div className="md:col-span-3 px-4 py-5 bg-black/50 border-y md:border-y-0 md:border-x border-white/10 flex flex-col items-center justify-center gap-3 text-center">
                          <div className="text-xs font-black uppercase tracking-widest text-cyan-300">
                              SET {s.currentSet}
                          </div>
                          <div className="flex items-center gap-4">
                              <span className="text-4xl sm:text-5xl font-black tabular-nums text-white">{leftSets}</span>
                              <span className="text-xl font-black text-slate-500">-</span>
                              <span className="text-4xl sm:text-5xl font-black tabular-nums text-white">{rightSets}</span>
                          </div>
                          {Array.isArray(s.sets) && s.sets.length > 0 && (
                              <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                                  {s.sets.map((st, idx) => (
                                      <span
                                          key={idx}
                                          className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold border ${
                                              idx + 1 === s.currentSet
                                                  ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                                                  : 'bg-white/5 border-white/10 text-slate-300'
                                          }`}
                                      >
                                          {s.swapSides ? `${st.scoreB}-${st.scoreA}` : `${st.scoreA}-${st.scoreB}`}
                                      </span>
                                  ))}
                              </div>
                          )}
                      </div>

                      {/* Equipo Derecho */}
                      <div className="md:col-span-4 p-5 sm:p-7 flex flex-col justify-between relative bg-slate-900/60">
                          <div className="h-1.5 w-full absolute top-0 left-0 right-0" style={{ backgroundColor: rightTeam.color || '#f43f5e' }} />
                          <div className="flex items-center justify-end gap-3 pt-1 text-right">
                              <div className="min-w-0 flex-1">
                                  <div className="flex items-center justify-end gap-2">
                                      {isServingRight && <span className="w-3 h-3 rounded-full bg-amber-400 shrink-0 shadow-[0_0_10px_rgba(251,191,36,0.9)]" />}
                                      <h2 className="text-lg sm:text-2xl font-black uppercase tracking-tight truncate">{rightTeam.name}</h2>
                                  </div>
                                  <div className="text-[11px] text-slate-400 font-bold uppercase tracking-wider mt-0.5">
                                      Sets: <span className="text-white">{rightSets}</span> · T: {rightTimeouts}/2 · C: {rightSubs}/6
                                  </div>
                              </div>
                              {rightTeam.logoUrl ? (
                                  <img
                                      src={rightTeam.logoUrl}
                                      alt={rightTeam.name}
                                      referrerPolicy="no-referrer"
                                      className="w-12 h-12 sm:w-16 sm:h-16 object-contain shrink-0"
                                  />
                              ) : (
                                  <div
                                      className="w-12 h-12 sm:w-16 sm:h-16 rounded-xl flex items-center justify-center text-xl font-black shrink-0 border border-white/15"
                                      style={{ backgroundColor: rightTeam.color || '#f43f5e' }}
                                  >
                                      {(rightTeam.name || 'B').slice(0, 2).toUpperCase()}
                                  </div>
                              )}
                          </div>
                          <div className="text-center my-4">
                              <span className="text-7xl sm:text-8xl md:text-9xl font-black tabular-nums leading-none tracking-tight">
                                  {rightScore}
                              </span>
                          </div>
                      </div>
                  </div>
              </div>
          </div>
      );
  }

  // --- STANDALONE SYNCHRONIZED ROULETTE RECEIVER VIEW (SOLO RULETA + ELEGIDO EN ÉNFASIS) ---
  if (syncedRouletteViewCode) {
      const r = syncedRoulettePayload;
      const eliminated = Array.isArray(r?.eliminated) ? r.eliminated.filter(Boolean) : [];
      const chosenPerson = r?.selectedPerson || r?.winner || null;
      const chosenStatus: 'eliminado' | 'ganador' | null =
          r?.selectedStatus || (r?.winner ? 'ganador' : null);
      const isEliminated = chosenStatus === 'eliminado';
      const bannerPosition = r?.bannerPosition || 'bottom';
      const cropTop = Math.max(0, Math.min(45, Number(r?.cropTop || 0)));
      const cropBottom = Math.max(0, Math.min(45, Number(r?.cropBottom || 0)));
      const zoom = Math.max(1, Math.min(2.4, Number(r?.zoom || 1)));

      const StandaloneBanner = (chosenPerson || eliminated.length > 0) ? (
          <div className={`w-full px-4 sm:px-6 py-3.5 ${
              isEliminated
                  ? 'bg-gradient-to-r from-rose-950/95 via-[#2a0912]/95 to-rose-950/95'
                  : 'bg-gradient-to-r from-[#1a1304]/95 via-[#0e172a]/95 to-[#1a1304]/95'
          } ${bannerPosition === 'top' ? 'border-b-2 border-amber-400/70' : 'border-t-2 border-amber-400/70'}`}>
              {chosenPerson && (
                  <div className={`rounded-2xl px-4 py-3 border-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 shadow-2xl ${
                      isEliminated
                          ? 'bg-rose-600/20 border-rose-400 shadow-[0_0_24px_rgba(244,63,94,0.4)]'
                          : 'bg-amber-400/20 border-amber-300 shadow-[0_0_28px_rgba(251,191,36,0.5)]'
                  }`}>
                      <div className="flex flex-col sm:flex-row items-center justify-center sm:justify-start gap-2.5 min-w-0">
                          <span className={`px-3 py-1 rounded-lg text-xs font-black uppercase tracking-widest shrink-0 ${
                              isEliminated ? 'bg-rose-600 text-white' : 'bg-amber-400 text-slate-950'
                          }`}>
                              {isEliminated ? '✨ ELEGIDO • ❌ ELIMINADO' : '✨ ELEGIDO • 🏆 GANADOR'}
                          </span>
                          <span className={`text-2xl sm:text-4xl font-black uppercase tracking-wide truncate ${
                              isEliminated ? 'text-rose-100' : 'text-amber-200'
                          }`}>
                              {chosenPerson}
                          </span>
                      </div>
                      {r?.winner && isEliminated && (
                          <div className="inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-xl bg-amber-400 text-slate-950 shrink-0">
                              <span className="text-[10px] font-black uppercase">🏆 Ganador:</span>
                              <span className="text-xs font-black uppercase">{r.winner}</span>
                          </div>
                      )}
                  </div>
              )}
              {eliminated.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-white/10 flex flex-wrap items-center justify-center sm:justify-start gap-1.5">
                      <span className="text-[10px] font-black uppercase tracking-wider text-rose-300 mr-1">
                          Eliminados ({eliminated.length}):
                      </span>
                      {eliminated.map((person, idx) => (
                          <span key={`${person}-${idx}`} className="px-2 py-0.5 rounded bg-rose-950/80 border border-rose-500/40 text-[11px] font-bold text-rose-200 line-through">
                              {idx + 1}. {person}
                          </span>
                      ))}
                  </div>
              )}
          </div>
      ) : null;

      return (
          <div className="min-h-screen bg-[#060913] text-white flex flex-col items-center justify-center p-3 sm:p-6 relative overflow-hidden">
              <button
                  onClick={() => {
                      setSyncedRouletteViewCode(null);
                      if (window.location.search.includes('ruleta') || window.location.search.includes('roulette')) {
                          window.history.replaceState({}, '', window.location.pathname);
                      }
                  }}
                  className="fixed top-3 right-3 z-20 w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold flex items-center justify-center"
                  title="Salir"
              >
                  ✕
              </button>

              <div className="w-full max-w-3xl bg-[#0a1324]/95 border-2 border-amber-400/75 rounded-3xl overflow-hidden shadow-2xl flex flex-col">
                  {bannerPosition === 'top' && StandaloneBanner}

                  <div className="flex-1 min-h-[380px] flex items-center justify-center bg-slate-950 relative overflow-hidden">
                      {!r ? (
                          <div className="p-10 text-center">
                              <div className="text-4xl animate-pulse">🎡</div>
                          </div>
                      ) : r.displayMode === 'embed' && r.externalUrl ? (
                          <div className="relative w-full h-[500px] overflow-hidden">
                              <iframe
                                  src={r.externalUrl}
                                  title="Ruleta"
                                  className="w-full bg-slate-950 border-0 absolute left-0 right-0"
                                  style={{
                                      height: `${100 + cropTop + cropBottom}%`,
                                      top: `-${cropTop}%`,
                                      transform: zoom > 1 ? `scale(${zoom})` : undefined,
                                      transformOrigin: 'center center',
                                  }}
                                  allow="autoplay; fullscreen; clipboard-read; clipboard-write"
                              />
                          </div>
                      ) : r.imageUrl ? (
                          <img
                              src={r.imageUrl}
                              alt="Ruleta"
                              className="max-h-[460px] w-auto object-contain p-2"
                              style={zoom > 1 ? { transform: `scale(${zoom})` } : undefined}
                          />
                      ) : (
                          <div className="p-10 text-center">
                              <div className="text-5xl">🎡</div>
                          </div>
                      )}
                  </div>

                  {bannerPosition !== 'top' && StandaloneBanner}
              </div>
          </div>
      );
  }

  if (!currentUser) {
      return (
          <Login 
            onLogin={(u) => { 
                setCurrentUser(u); 
                // Fix: Always attempt to init cloud if config exists
                // This allows Viewers to see live data immediately
                const saved = loadConfig();
                if (saved?.config) {
                    initCloud(saved.config, saved.organizationId || '');
                }
            }}
            users={users}
            isCloudConnected={isCloudConnected}
            onOpenCloudConfig={() => setShowCloudConfig(true)}
            onEnterTransmitter={() => setIsTransmitterMode(true)}
          />
      );
  }


  // --- NEW: Render TV Overlay directly (Full Screen, No Layout) if in TV Mode ---
  if (tvMode && liveMatch && activeTournament) {
      return (
        <>
          <TVOverlay 
            match={liveMatch}
            teamA={activeTournament.teams.find(t => t.id === activeTournament?.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId) || { id: 'A', name: 'Equipo A', players: [], coachName: '', color: '#ef4444' }}
            teamB={activeTournament.teams.find(t => t.id === activeTournament?.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId) || { id: 'B', name: 'Equipo B', players: [], coachName: '', color: '#3b82f6' }}
            swapSides={swapSides}
            tournament={activeTournament}
            currentUser={currentUser}
            onExit={() => setTvMode(false)}
            onLogout={currentUser.role === 'VIEWER' ? () => { setCurrentUser(null); setLiveMatch(null); setCurrentView('home'); } : undefined}
            onBack={currentUser.role === 'VIEWER' ? () => { setCurrentView('dashboard'); setTvMode(false); } : undefined}
            onNextSet={handleStartNextSet}
            nextSetCountdown={nextSetCountdown}
            // PASS CLOUD STATE TO OVERLAY
            showStatsOverlay={liveMatch.showStats}
            showScoreboard={liveMatch.showScoreboard}
            isCloudConnected={isCloudConnected}
            onUpdateMatch={(updates: Partial<LiveMatchState>) => {
                if (!liveMatch) return;
                const updatedMatch = { ...liveMatch, ...updates };
                setLiveMatch(updatedMatch);
                pushData('liveMatch', updatedMatch);
            }}
            // Control Handlers
            onPoint={handlePoint}
            onSubtractPoint={handleSubtractPoint}
            onRequestTimeout={handleRequestTimeout}
            onRequestSub={initiateSubRequest}
            onModifyRotation={initiateRotationCheck}
            onSetServe={handleSetServe}
          />
          
          {/* Substitution Modal (TV Mode) */}
          {showSubModal && liveMatch && activeTournament && (
              <div className="fixed inset-0 bg-black/80 z-[110] flex items-center justify-center p-4 backdrop-blur-sm">
                  <div className="bg-vnl-panel border border-white/20 p-6 w-full max-w-sm shadow-2xl">
                      <h3 className="text-lg font-black text-white uppercase italic tracking-tighter mb-4 text-center">Realizar Cambio</h3>
                      <div className="flex items-center justify-center gap-4 mb-6">
                           <div className="text-center">
                               <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Sale (#)</label>
                               <input 
                                 type="number" 
                                 value={subPlayerOutNum} 
                                 onChange={e => setSubPlayerOutNum(e.target.value)} 
                                 className="w-16 h-16 bg-red-900/20 border border-red-500/50 text-white font-black text-2xl text-center rounded focus:outline-none focus:border-red-500"
                                 placeholder="OUT"
                               />
                           </div>
                           <span className="text-2xl text-slate-500">→</span>
                           <div className="text-center">
                               <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Entra (#)</label>
                               <input 
                                 type="number" 
                                 value={subPlayerInNum} 
                                 onChange={e => setSubPlayerInNum(e.target.value)} 
                                 className="w-16 h-16 bg-green-900/20 border border-green-500/50 text-white font-black text-2xl text-center rounded focus:outline-none focus:border-green-500"
                                 placeholder="IN"
                               />
                           </div>
                      </div>
                      <div className="flex gap-2">
                          <button onClick={() => setShowSubModal(null)} className="flex-1 bg-white/10 hover:bg-white/20 text-white py-3 rounded text-xs font-bold uppercase">Cancelar</button>
                          <button onClick={handleConfirmSub} className="flex-1 bg-vnl-accent hover:bg-cyan-400 text-black py-3 rounded text-xs font-black uppercase shadow-[0_0_15px_rgba(6,182,212,0.3)]">Confirmar</button>
                      </div>
                  </div>
              </div>
          )}
          </>
      );
  }
  
  // Render Main App (Standard Layout)
  return (
    <Layout 
      currentUser={currentUser} 
      onLogout={() => { setCurrentUser(null); setLiveMatch(null); setCurrentView('home'); }} 
      onNavigate={setCurrentView}
      currentView={currentView}
      isCloudConnected={isCloudConnected}
      onOpenCloudConfig={() => setShowCloudConfig(true)}
    >
      {/* CLOUD CONFIG MODAL */}
      {showCloudConfig && (
          <CloudConfig 
            onClose={() => setShowCloudConfig(false)}
            onConnected={() => setIsCloudConnected(true)}
            currentUser={currentUser}
          />
      )}

      {/* VIEWS */}
      
      {/* 1. HOME VIEW */}
      {currentView === 'home' && (
         <div className="flex flex-col items-center justify-center min-h-[60vh] text-center space-y-8 animate-in fade-in zoom-in-95 duration-500">
             <div className="relative">
                 <div className="absolute -inset-4 bg-gradient-to-r from-blue-600 to-vnl-accent opacity-20 blur-xl rounded-full"></div>
                 <h1 className="relative text-5xl md:text-7xl font-black text-white italic tracking-tighter">
                     JSPORT <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-cyan-300">MANAGER</span>
                 </h1>
             </div>
             
             <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full max-w-2xl">
                 <button onClick={() => setCurrentView('lobby')} className="bg-corp-panel hover:bg-white/5 border border-white/10 p-6 rounded-xl group transition duration-300">
                     <span className="text-4xl mb-2 block group-hover:scale-110 transition">🏆</span>
                     <h3 className="text-xl font-bold text-white uppercase italic">Torneos</h3>
                     <p className="text-sm text-slate-500 mt-1">Gestionar campeonatos y fixtures</p>
                 </button>
                 <button onClick={() => setCurrentView('teams')} className="bg-corp-panel hover:bg-white/5 border border-white/10 p-6 rounded-xl group transition duration-300">
                     <span className="text-4xl mb-2 block group-hover:scale-110 transition">👥</span>
                     <h3 className="text-xl font-bold text-white uppercase italic">Equipos</h3>
                     <p className="text-sm text-slate-500 mt-1">Administrar plantillas y jugadores</p>
                 </button>
                 {isAdmin && (
                    <button onClick={() => setCurrentView('users')} className="bg-corp-panel hover:bg-white/5 border border-white/10 p-6 rounded-xl group transition duration-300 md:col-span-2">
                        <span className="text-4xl mb-2 block group-hover:scale-110 transition">⚙️</span>
                        <h3 className="text-xl font-bold text-white uppercase italic">Administración</h3>
                        <p className="text-sm text-slate-500 mt-1">Usuarios y Configuración del Sistema</p>
                    </button>
                 )}
             </div>
         </div>
      )}

      {/* 2. LOBBY VIEW (Tournaments List) */}
      {currentView === 'lobby' && (
          <div className="space-y-6 animate-in slide-in-from-right-4">
              <div className="flex justify-between items-center">
                  <h2 className="text-3xl font-black text-white uppercase italic tracking-tighter">Torneos <span className="text-vnl-accent">Activos</span></h2>
                  {isAdmin && (
                      <button onClick={() => setShowCreateTourneyModal(true)} className="bg-vnl-accent hover:bg-cyan-400 text-black font-black px-6 py-3 rounded shadow-[0_0_15px_rgba(6,182,212,0.3)] transition uppercase text-xs tracking-widest">
                          + Nuevo Torneo
                      </button>
                  )}
              </div>
              
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {tournaments.map(t => (
                      <div key={t.id} className="relative group">
                          <div onClick={() => { setActiveTournamentId(t.id); setCurrentView('dashboard'); }} className="bg-corp-panel border border-white/10 rounded-xl overflow-hidden hover:border-vnl-accent/50 transition cursor-pointer h-full">
                              <div className="h-32 bg-gradient-to-br from-blue-900/40 to-black relative flex items-center justify-center p-4">
                                  {t.logoUrl ? <img src={t.logoUrl} className="h-full w-full object-contain drop-shadow-lg group-hover:scale-110 transition duration-500" /> : <span className="text-6xl group-hover:scale-110 transition duration-500">🏆</span>}
                              </div>
                              <div className="p-4">
                                  <h3 className="text-xl font-black text-white uppercase italic tracking-tight">{t.name}</h3>
                                  <p className="text-xs text-slate-400 font-bold uppercase mt-1">{t.teams.length} Equipos • {t.fixtures?.length || 0} Partidos</p>
                                  <div className="mt-4 flex justify-between items-center">
                                      <span className="text-[10px] bg-white/10 px-2 py-1 rounded text-slate-300">{new Date(t.startDate).toLocaleDateString()}</span>
                                      <span className="text-vnl-accent text-xs font-bold uppercase tracking-widest group-hover:translate-x-1 transition">Ver Panel →</span>
                                  </div>
                              </div>
                          </div>
                          {isAdmin && (
                              <button onClick={(e) => { e.stopPropagation(); handleDeleteTournament(t.id); }} className="absolute top-2 right-2 bg-red-600/80 hover:bg-red-500 text-white w-8 h-8 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition z-10 shadow-lg" title="Eliminar torneo">
                                  🗑️
                              </button>
                          )}
                      </div>
                  ))}
                  {tournaments.length === 0 && (
                      <div className="col-span-full py-20 text-center text-slate-600 font-bold uppercase tracking-widest">No hay torneos creados</div>
                  )}
              </div>
          </div>
      )}

      {/* 3. DASHBOARD VIEW (Single Tournament) */}
      {currentView === 'dashboard' && activeTournament && (
          <div className="space-y-8 animate-in slide-in-from-right-4">
               {/* Tournament Header */}
               <div className="flex flex-col md:flex-row justify-between items-start md:items-end border-b border-white/10 pb-4 gap-4">
                   <div className="flex items-center gap-4">
                       <button onClick={() => setCurrentView('lobby')} className="text-slate-500 hover:text-white transition">← Volver</button>
                       {activeTournament.logoUrl && <img src={activeTournament.logoUrl} className="w-16 h-16 object-contain" />}
                       <div>
                           <h1 className="text-4xl font-black text-white uppercase italic tracking-tighter leading-none">{activeTournament.name}</h1>
                           <div className="flex gap-4 mt-2 text-xs font-bold text-slate-400 uppercase tracking-widest">
                               <span>📅 {new Date(activeTournament.startDate).toLocaleDateString()}</span>
                               <span>👥 {activeTournament.teams.length} Teams</span>
                           </div>
                       </div>
                   </div>
                   
                   <div className="flex flex-wrap gap-2 w-full md:w-auto">
                       <button onClick={() => setCurrentView('fixture')} className="bg-white/10 hover:bg-white/20 text-white px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition min-h-[40px]">Fixture</button>
                       <button onClick={() => setCurrentView('standings')} className="bg-white/10 hover:bg-white/20 text-white px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition min-h-[40px]">Tabla</button>
                       <button onClick={() => setCurrentView('stats')} className="bg-white/10 hover:bg-white/20 text-white px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition min-h-[40px]">Estadísticas</button>
                       {isAdmin && (
                           <>
                               <button onClick={handleOpenEditTournament} className="bg-blue-900/30 hover:bg-blue-900/50 text-blue-400 border border-blue-500/30 px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition min-h-[40px]">Editar</button>
                               <button onClick={() => handleDeleteTournament()} className="bg-red-900/30 hover:bg-red-900/50 text-red-400 border border-red-500/30 px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition min-h-[40px]">Eliminar</button>
                           </>
                       )}
                   </div>
               </div>

               {/* Fixture / Matches List */}
               <div className="grid gap-4">
                   {activeTournament.fixtures?.map((fix) => {
                       const teamA = resolveTeam(fix.teamAId, activeTournament.teams);
                       const teamB = resolveTeam(fix.teamBId, activeTournament.teams);
                       if (!teamA || !teamB) return null;

                       const isLive = fix.status === 'live';
                       const isFinished = fix.status === 'finished';
                       const isPlaceholder = fix.teamAId.startsWith('PLACEHOLDER') || fix.teamBId.startsWith('PLACEHOLDER');

                       return (
                           <div key={fix.id} className={`bg-corp-panel border ${isLive ? 'border-red-500/50 shadow-[0_0_20px_rgba(239,68,68,0.2)]' : 'border-white/10'} rounded-lg p-4 flex flex-col md:flex-row items-center justify-between gap-4 group transition hover:bg-white/5`}>
                               <div className="flex items-center gap-4 w-full md:w-1/3">
                                   <div className="text-center w-12 shrink-0">
                                       <div className="text-xs font-bold text-slate-500 uppercase">{new Date(fix.date).getDate()}</div>
                                       <div className="text-[10px] font-black text-slate-600 uppercase">{new Date(fix.date).toLocaleString('es-ES', { month: 'short' })}</div>
                                   </div>
                                   <div className="flex flex-col">
                                       <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">{fix.group}</span>
                                       <div className="flex items-center gap-2">
                                           {isLive && <span className="bg-red-600 text-white text-[9px] px-1.5 py-0.5 rounded font-black uppercase animate-pulse">EN VIVO</span>}
                                           {isFinished && <span className="bg-slate-700 text-white text-[9px] px-1.5 py-0.5 rounded font-black uppercase">FINAL</span>}
                                       </div>
                                   </div>
                               </div>

                               <div className="flex items-center justify-center gap-4 w-full md:w-1/3">
                                   <div className={`flex items-center gap-2 ${fix.winnerId === teamA.id ? 'text-yellow-400' : 'text-white'}`}>
                                       <span className="font-bold uppercase text-sm md:text-base text-right">{teamA.name}</span>
                                       {teamA.logoUrl && <img src={teamA.logoUrl} className="w-8 h-8 object-contain" />}
                                   </div>
                                   <div className="bg-black/40 px-3 py-1 rounded text-xl font-black text-white font-mono tracking-widest">
                                       {isFinished ? fix.resultString : isLive ? 'VS' : '-'}
                                   </div>
                                   <div className={`flex items-center gap-2 ${fix.winnerId === teamB.id ? 'text-yellow-400' : 'text-white'}`}>
                                       {teamB.logoUrl && <img src={teamB.logoUrl} className="w-8 h-8 object-contain" />}
                                       <span className="font-bold uppercase text-sm md:text-base">{teamB.name}</span>
                                   </div>
                               </div>

                                <div className="w-full md:w-1/3 flex justify-end gap-2">
                                   {canControlMatch && (
                                       <>
                                         {isLive ? (
                                             <button onClick={() => handleInitiateMatch(fix.id, 'control')} className="bg-green-600 hover:bg-green-500 text-white px-4 py-2 rounded text-xs font-black uppercase tracking-widest shadow-lg transition animate-pulse">
                                                 Continuar
                                             </button>
                                         ) : isFinished ? (
                                              <button onClick={() => handleResetMatch(fix.id)} className="text-xs font-bold text-slate-500 hover:text-red-400 uppercase tracking-wider px-3 py-2 border border-transparent hover:border-red-500/30 rounded transition">
                                                 Reiniciar
                                              </button>
                                         ) : (
                                              <button 
                                                onClick={() => handleInitiateMatch(fix.id, 'control')} 
                                                disabled={isPlaceholder}
                                                className={`px-4 py-2 rounded text-xs font-black uppercase tracking-widest shadow transition ${isPlaceholder ? 'bg-slate-700 text-slate-500 cursor-not-allowed' : 'bg-vnl-accent hover:bg-cyan-400 text-black'}`}
                                                title={isPlaceholder ? "Esperando clasificación de equipos" : "Iniciar Partido"}
                                              >
                                                  {isPlaceholder ? 'Por Definir' : 'Iniciar'}
                                              </button>
                                         )}
                                       </>
                                   )}
                                   
                                   {/* Referee Specific Button */}
                                   {currentUser?.role === 'REFEREE' && !isPlaceholder && (
                                       <button 
                                            onClick={() => {
                                                setRefereeRotationTab('both');
                                                if (liveMatch && liveMatch.matchId === fix.id) {
                                                    setRefereePreviewMatch(null);
                                                    setCurrentView('match'); 
                                                    setTvMode(false);
                                                    setShowRefereeRotationModal(true);
                                                } else {
                                                    setRefereePreviewMatch({
                                                        teamA: teamA as Team,
                                                        teamB: teamB as Team,
                                                        rotationA: ('players' in teamA && Array.isArray(teamA.players) ? teamA.players : []).slice(0, 6),
                                                        rotationB: ('players' in teamB && Array.isArray(teamB.players) ? teamB.players : []).slice(0, 6),
                                                        servingTeamId: teamA.id,
                                                    });
                                                    setShowRefereeRotationModal(true);
                                                }
                                            }}
                                            className="bg-yellow-500 hover:bg-yellow-400 text-black px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-widest shadow-lg transition flex items-center gap-2 min-h-[42px]"
                                       >
                                           <span>⚖️</span> Ver Rotación
                                       </button>
                                   )}

                                   {/* Viewers/Others can watch live */}
                                   {(isLive || isFinished) && !canControlMatch && currentUser?.role !== 'REFEREE' && (
                                        <button onClick={() => { setLiveMatch(liveMatch); setCurrentView('match'); setTvMode(true); }} className="bg-white/10 hover:bg-white/20 text-white px-4 py-2 rounded text-xs font-black uppercase tracking-widest border border-white/10 transition">
                                            {isLive ? '🔴 Ver en Vivo' : 'Ver Resultado'}
                                        </button>
                                   )}
                               </div>
                           </div>
                       );
                   })}
               </div>
          </div>
      )}

      {/* MATCH VIEW - FALLBACK WHEN NOT STARTED YET */}
      {currentView === 'match' && (!liveMatch || !activeTournament) && (
          <div className="min-h-[60vh] flex flex-col items-center justify-center p-6 text-center space-y-4">
              <div className="w-16 h-16 rounded-2xl bg-slate-800/80 border border-white/10 flex items-center justify-center text-3xl">🏐</div>
              <h2 className="text-xl sm:text-2xl font-black uppercase italic text-white">Esperando inicio del partido en vivo</h2>
              <p className="text-xs sm:text-sm text-slate-400 max-w-md">
                  El administrador o mesa principal aún no ha iniciado este partido en tiempo real. Puedes volver al panel para revisar rotaciones previas.
              </p>
              <button
                  onClick={() => setCurrentView(activeTournament ? 'dashboard' : 'lobby')}
                  className="px-5 py-3 rounded-xl bg-vnl-accent text-black font-black text-xs uppercase tracking-widest min-h-[44px]"
              >
                  ← Volver al Panel
              </button>
          </div>
      )}

      {/* MATCH VIEW - CONTROL PANEL */}
      {currentView === 'match' && liveMatch && activeTournament && (
          <div className="relative min-h-[85vh]">
                <div className="space-y-3 sm:space-y-4 pb-20">
                     {/* Control Bar */}
                     <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2.5 bg-slate-900/95 p-2.5 sm:p-4 border-b border-white/10 rounded-xl backdrop-blur-md sticky top-14 md:top-16 z-30 shadow-lg">
                         <div className="flex items-center justify-between sm:justify-start gap-2.5 min-w-0">
                             <div className="flex items-center gap-2 min-w-0">
                                 <button onClick={() => setCurrentView('dashboard')} className="text-slate-300 hover:text-white bg-white/5 px-2.5 py-1.5 rounded-lg font-bold text-xs uppercase tracking-wider shrink-0 min-h-[38px]">← Panel</button>
                                 <span className="text-white font-bold uppercase tracking-tight text-sm sm:text-lg truncate">{activeTournament.name}</span>
                             </div>
                             <span className={`px-2 py-1 rounded text-[10px] font-bold uppercase tracking-widest shrink-0 ${liveMatch.status === 'playing' ? 'bg-red-600 text-white animate-pulse' : 'bg-slate-700 text-slate-300'}`}>
                                 {liveMatch.status === 'warmup' ? 'Calent.' : liveMatch.status === 'finished_set' ? 'Set Fin' : liveMatch.status === 'finished' ? 'Finalizado' : 'En Vivo'}
                             </span>
                         </div>
                         <div className="flex gap-1.5 sm:gap-2 overflow-x-auto pb-0.5 sm:pb-0 sm:flex-wrap sm:justify-end items-center no-scrollbar">
                             <button onClick={toggleFullScreen} className="bg-white/5 hover:bg-white/10 text-slate-300 px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider border border-white/10 focus:ring-2 focus:ring-vnl-accent/50 outline-none hidden md:block shrink-0">Pantalla Completa</button>
                             <button onClick={() => setSwapSides(!swapSides)} className="bg-white/5 hover:bg-white/10 text-slate-300 px-3 py-2 rounded-lg text-[11px] font-bold uppercase tracking-wider border border-white/10 focus:ring-2 focus:ring-vnl-accent/50 outline-none shrink-0 min-h-[38px]">⇄ Lado</button>
                             
                             {/* Botón Consola VAR / Challenger en la ventana de marcación */}
                             <button 
                                 onClick={() => setShowVarConsole(prev => !prev)} 
                                 className={`px-3 py-2 rounded-lg text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow transition-all shrink-0 min-h-[38px] ${
                                     showVarConsole || liveMatch.varChallenge?.isActive
                                         ? 'bg-red-600 text-white shadow-[0_0_15px_rgba(239,68,68,0.5)] border border-red-400 animate-pulse' 
                                         : 'bg-slate-800 text-red-400 hover:bg-slate-700 border border-red-500/30'
                                 }`}
                                 title="Consola VAR, Grabación de 5 Minutos y Desafíos Challenger"
                             >
                                 <span>📹</span>
                                 <span className="hidden sm:inline">Desafío VAR</span>
                                 <span className="sm:hidden">VAR</span>
                                 {liveMatch.varChallenge?.isActive && (
                                     <span className="w-2 h-2 rounded-full bg-white animate-ping ml-0.5"></span>
                                 )}
                             </button>

                             {canControlMatch && (
                                 <>
                                    <div className="inline-flex items-center shrink-0">
                                        <button
                                            onClick={() => setShowRouletteModal(true)}
                                            className={`px-3 py-2 text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow transition min-h-[38px] ${
                                                liveMatch.tvSettings?.roulette?.isVisibleOnTV
                                                    ? 'rounded-l-lg bg-amber-400 text-slate-950 shadow-[0_0_15px_rgba(251,191,36,0.45)]'
                                                    : 'rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-white/10'
                                            }`}
                                            title={liveMatch.tvSettings?.roulette?.isVisibleOnTV ? 'Ruleta activa en vivo (clic para abrir)' : 'Ruleta desactivada (clic para configurar y activar cuando sea necesario)'}
                                        >
                                            <span>🎡</span>
                                            <span>{liveMatch.tvSettings?.roulette?.isVisibleOnTV ? 'Ruleta ON' : 'Ruleta'}</span>
                                        </button>
                                        {liveMatch.tvSettings?.roulette?.isVisibleOnTV && (
                                            <button
                                                onClick={() => setRouletteVisibilityOnTV(false)}
                                                className="px-2 py-2 rounded-r-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-black min-h-[38px] border-l border-black/20"
                                                title="Desactivar Ruleta en Vivo"
                                            >
                                                ✕
                                            </button>
                                        )}
                                    </div>
                                    <button
                                        onClick={() => setShowScoreSyncModal(true)}
                                        className={`px-3 py-2 rounded-lg text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow transition shrink-0 min-h-[38px] ${
                                            liveMatch.tvSettings?.scoreSyncActive
                                                ? 'bg-emerald-500 text-slate-950 shadow-[0_0_14px_rgba(16,185,129,0.45)]'
                                                : 'bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-400/30'
                                        }`}
                                        title="Generar código para compartir marcación en vivo"
                                    >
                                        <span>🔗</span>
                                        <span className="hidden sm:inline">Sincronizar</span>
                                        <span className="sm:hidden">Sync</span>
                                    </button>
                                    <button onClick={() => setTvMode(true)} className="bg-blue-600 hover:bg-blue-500 text-white px-3 py-2 rounded-lg text-[11px] font-bold uppercase tracking-wider shadow focus:ring-2 focus:ring-blue-400 outline-none shrink-0 min-h-[38px]">TV 📺</button>
                                    <button onClick={openEditRules} className="bg-white/5 hover:bg-white/10 text-slate-300 px-3 py-2 rounded-lg text-[11px] font-bold uppercase tracking-wider border border-white/10 focus:ring-2 focus:ring-vnl-accent/50 outline-none shrink-0 min-h-[38px]">Reglas</button>
                                    {liveMatch.status === 'playing' && <button onClick={() => {if(confirm('¿Terminar Set actual manualmente?')) handleSetOperation('FINISH', liveMatch.currentSet - 1)}} className="bg-orange-900/30 hover:bg-orange-900/50 text-orange-300 border border-orange-500/30 px-3 py-2 rounded-lg text-[11px] font-bold uppercase tracking-wider shrink-0 min-h-[38px]">Fin Set</button>}
                                    <button onClick={handleOpenMvpSelection} className="bg-red-900/30 hover:bg-red-900/50 text-red-300 border border-red-500/30 px-3 py-2 rounded-lg text-[11px] font-bold uppercase tracking-wider shrink-0 min-h-[38px]">Fin Partido</button>
                                 </>
                             )}
                             {currentUser.role === 'REFEREE' && (
                                 <button 
                                     onClick={() => { setRefereePreviewMatch(null); setRefereeRotationTab('both'); setShowRefereeRotationModal(true); }}
                                     className="bg-yellow-400 hover:bg-yellow-300 text-slate-950 px-3.5 py-2 rounded-lg text-xs font-black uppercase tracking-wider flex items-center gap-1.5 shadow shrink-0 min-h-[40px]"
                                     title="Abrir Rotación Táctica de Ambos Equipos"
                                 >
                                     <span>📋</span> Ver Rotación Completa
                                 </button>
                             )}
                         </div>
                     </div>
                     
                     {/* SECCIÓN DE DESAFÍO VAR / CHALLENGER CON BÚFER DE 5 MINUTOS */}
                     {showVarConsole && (() => {
                         const fixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
                         const tA = activeTournament.teams.find(t => t.id === fixture?.teamAId);
                         const tB = activeTournament.teams.find(t => t.id === fixture?.teamBId);
                         if (!tA || !tB) return null;

                         return (
                             <div className="mb-4">
                                 <VARConsole 
                                     match={liveMatch}
                                     teamA={tA}
                                     teamB={tB}
                                     tournament={activeTournament}
                                     onUpdateMatch={(updates) => updateLiveMatch(prev => prev ? { ...prev, ...updates } : null)}
                                     onClose={() => setShowVarConsole(false)}
                                 />
                             </div>
                         );
                     })()}

                     {/* Game Area */}
                     <div className="flex flex-col lg:grid lg:grid-cols-12 gap-6">
                        
                        {/* 1. Scoreboard (Top on Mobile, Center Top on Desktop via Flex Column) */}
                        <div className="order-1 lg:col-span-6 lg:order-2 flex flex-col gap-4">
                            {/* Scoreboard Display */}
                            <div className={`bg-black/60 rounded-xl border border-white/10 p-4 flex justify-between items-center shadow-2xl relative overflow-hidden ${swapSides ? 'flex-row-reverse' : 'flex-row'}`}>
                                <div className={`text-4xl lg:text-6xl font-black text-white tabular-nums w-1/3 ${swapSides ? 'text-right' : 'text-left'}`}>{liveMatch.scoreA}</div>
                                <div className="flex flex-col items-center z-10 w-1/3">
                                    <div className="text-[10px] md:text-xs font-bold text-slate-500 uppercase tracking-widest text-center truncate w-full">Set {liveMatch.currentSet}</div>
                                    <div className="text-xl md:text-2xl font-black text-white italic">VS</div>
                                    {liveMatch.status === 'finished_set' && (
                                        <button onClick={handleStartNextSet} className="mt-2 bg-green-600 hover:bg-green-500 text-white px-4 py-1 rounded-full text-xs font-bold uppercase animate-pulse shadow-lg whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-green-400">
                                            Siguiente Set
                                        </button>
                                    )}
                                    {liveMatch.status === 'warmup' && isAdmin && (
                                        <button onClick={handleStartGame} className="mt-2 bg-green-600 hover:bg-green-500 text-white px-4 py-1 rounded-full text-xs font-bold uppercase animate-pulse shadow-lg whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-green-400">
                                            Iniciar Partido
                                        </button>
                                    )}
                                </div>
                                <div className={`text-4xl lg:text-6xl font-black text-white tabular-nums w-1/3 ${swapSides ? 'text-left' : 'text-right'}`}>{liveMatch.scoreB}</div>
                            </div>

                            {/* Mobile Section Switcher (Keeps Scoring Buttons Directly Below Scoreboard on Mobile) */}
                            <div className="lg:hidden grid grid-cols-3 gap-1.5 bg-slate-900/90 p-1.5 rounded-xl border border-white/10 shadow">
                                <button
                                    onClick={() => setMobileMatchTab('scoring')}
                                    className={`py-2.5 px-2 rounded-lg text-[11px] font-black uppercase tracking-wider transition min-h-[42px] ${
                                        mobileMatchTab === 'scoring' ? 'bg-cyan-500 text-slate-950 shadow' : 'text-slate-400 hover:text-white'
                                    }`}
                                >
                                    ⚡ Marcación
                                </button>
                                <button
                                    onClick={() => setMobileMatchTab('tv')}
                                    className={`py-2.5 px-2 rounded-lg text-[11px] font-black uppercase tracking-wider transition min-h-[42px] ${
                                        mobileMatchTab === 'tv' ? 'bg-indigo-500 text-white shadow' : 'text-slate-400 hover:text-white'
                                    }`}
                                >
                                    📺 TV & Sync
                                </button>
                                <button
                                    onClick={() => setMobileMatchTab('courts')}
                                    className={`py-2.5 px-2 rounded-lg text-[11px] font-black uppercase tracking-wider transition min-h-[42px] ${
                                        mobileMatchTab === 'courts' ? 'bg-emerald-500 text-slate-950 shadow' : 'text-slate-400 hover:text-white'
                                    }`}
                                >
                                    🏐 Canchas
                                </button>
                            </div>
                            
                            {/* TV Transmission Controls (Center Panel) */}
                            {canControlMatch && (
                                <div className={`${mobileMatchTab === 'tv' ? 'block' : 'hidden lg:block'} bg-black/40 rounded-xl border border-white/10 p-3.5 sm:p-4 shadow-xl`}>
                                    <h4 className="text-sm font-black text-white uppercase italic tracking-widest border-b border-white/10 pb-2 mb-4 text-center">Controles de Transmisión</h4>
                                    
                                    <div className="flex w-full justify-between items-center bg-black/30 rounded p-2 mb-2 border border-white/5">
                                        <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">Marcador TV</span>
                                        <button 
                                            onClick={() => updateLiveMatch(prev => prev ? {...prev, showScoreboard: !prev.showScoreboard} : null)} 
                                            className={`px-4 py-1.5 rounded text-xs font-bold uppercase tracking-widest transition ${liveMatch.showScoreboard ? 'bg-green-600 text-white' : 'bg-slate-700 text-slate-400'}`}
                                        >
                                            {liveMatch.showScoreboard ? 'Visible' : 'Oculto'}
                                        </button>
                                    </div>

                                    {/* Rotación Táctica en TV (Detallada con Cancha de Simulación) */}
                                    <div className="flex flex-col w-full bg-black/40 rounded-xl p-2.5 mb-2 border border-white/10 shadow-md">
                                        <div className="flex justify-between items-center mb-1.5">
                                            <span className="text-[11px] font-black text-cyan-300 uppercase tracking-wider flex items-center gap-1.5">
                                                <span>📋</span> Rotación TV
                                            </span>
                                            {/* Botón principal: presione para activar en TV, presione de nuevo para desactivar */}
                                            <button
                                                onClick={() => handleToggleRotationView()}
                                                className={`px-3 py-1 rounded-lg text-xs font-black uppercase tracking-widest transition shadow-md ${
                                                    (liveMatch.showRotation || liveMatch.tvSettings?.showRotationMode)
                                                        ? 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-[0_0_15px_rgba(6,182,212,0.5)] animate-pulse'
                                                        : 'bg-slate-700 hover:bg-slate-600 text-slate-300'
                                                }`}
                                                title="Presione para activar o desactivar la rotación en la transmisión TV"
                                            >
                                                {(liveMatch.showRotation || liveMatch.tvSettings?.showRotationMode) ? 'Activo (En TV)' : 'Inactivo'}
                                            </button>
                                        </div>
                                        <div className="grid grid-cols-3 gap-1.5 w-full">
                                            <button
                                                onClick={() => handleToggleRotationView("both")}
                                                className={`py-1.5 px-1 rounded-lg text-[10px] font-black uppercase transition-all flex items-center justify-center gap-1 ${
                                                    (liveMatch.showRotation || liveMatch.tvSettings?.showRotationMode) && (liveMatch.tvSettings?.showRotationMode === "both" || !liveMatch.tvSettings?.showRotationMode)
                                                        ? "bg-cyan-500 text-slate-950 shadow-[0_0_12px_rgba(6,182,212,0.4)]"
                                                        : "bg-white/10 hover:bg-white/20 text-slate-300 border border-white/5"
                                                }`}
                                                title="Ambos equipos en TV (clic para activar, clic de nuevo para desactivar)"
                                            >
                                                👥 Ambos
                                            </button>
                                            <button
                                                onClick={() => handleToggleRotationView("teamA")}
                                                className={`py-1.5 px-1 rounded-lg text-[10px] font-black uppercase transition-all flex items-center justify-center gap-1 ${
                                                    (liveMatch.showRotation || liveMatch.tvSettings?.showRotationMode) && liveMatch.tvSettings?.showRotationMode === "teamA"
                                                        ? "bg-cyan-600 text-white shadow-[0_0_12px_rgba(6,182,212,0.5)] border border-cyan-400"
                                                        : "bg-white/10 hover:bg-white/20 text-slate-300 border border-white/5"
                                                }`}
                                                title="Solo Equipo A en TV (clic para activar, clic de nuevo para desactivar)"
                                            >
                                                🔵 EQ. A
                                            </button>
                                            <button
                                                onClick={() => handleToggleRotationView("teamB")}
                                                className={`py-1.5 px-1 rounded-lg text-[10px] font-black uppercase transition-all flex items-center justify-center gap-1 ${
                                                    (liveMatch.showRotation || liveMatch.tvSettings?.showRotationMode) && liveMatch.tvSettings?.showRotationMode === "teamB"
                                                        ? "bg-rose-600 text-white shadow-[0_0_12px_rgba(244,63,94,0.5)] border border-rose-400"
                                                        : "bg-white/10 hover:bg-white/20 text-slate-300 border border-white/5"
                                                }`}
                                                title="Solo Equipo B en TV (clic para activar, clic de nuevo para desactivar)"
                                            >
                                                🔴 EQ. B
                                            </button>
                                        </div>
                                    </div>

                                    {(() => {
                                        const curFixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
                                        const curTeamA = activeTournament.teams?.find(t => t.id === curFixture?.teamAId);
                                        const curTeamB = activeTournament.teams?.find(t => t.id === curFixture?.teamBId);
                                        const isServingA = liveMatch.servingTeamId === curTeamA?.id;
                                        const serverPlayer = isServingA ? liveMatch.rotationA[0] : liveMatch.rotationB[0];
                                        const serverPlayerId = serverPlayer?.id || "";
                                        const servingTeamObj = isServingA ? curTeamA : curTeamB;
                                        const serverPlayerObj = serverPlayer || servingTeamObj?.players?.find(p => p.id === serverPlayerId);

                                        return (
                                            <div className="flex flex-col w-full bg-black/40 rounded-xl p-3 mb-4 border border-white/10 space-y-3">
                                                {/* Encabezado */}
                                                <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
                                                    <span className="text-xs font-black text-cyan-300 uppercase tracking-widest flex items-center gap-1.5">
                                                        <span>📊</span> Gráficos & Estadísticas en TV
                                                    </span>
                                                    <span className="text-[9px] text-slate-400 font-mono">Control de Superposiciones</span>
                                                </div>

                                                {/* 1. Estadísticas Numéricas */}
                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                    <span className="text-[10px] font-bold text-slate-400 uppercase w-full">Estadísticas Numéricas:</span>
                                                    <button 
                                                        onClick={() => updateLiveMatch(prev => prev ? {...prev, tvSettings: {...(prev.tvSettings || {style:'horizontal'}), showSetStatsExt: !(prev.tvSettings?.showSetStatsExt)}} : null)} 
                                                        className={`px-3 py-1 rounded text-[10px] font-black uppercase tracking-wider transition ${liveMatch.tvSettings?.showSetStatsExt ? 'bg-purple-600 text-white shadow-[0_0_10px_rgba(168,85,247,0.5)]' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'}`}
                                                    >
                                                        Stats Set (%)
                                                    </button>
                                                    <button 
                                                        onClick={() => updateLiveMatch(prev => prev ? {...prev, showStats: !(prev.showStats && prev.statsSetIndex === undefined), statsSetIndex: undefined} : null)} 
                                                        className={`px-3 py-1 rounded text-[10px] font-black uppercase tracking-wider transition ${liveMatch.showStats && liveMatch.statsSetIndex === undefined ? 'bg-indigo-600 text-white shadow-[0_0_10px_rgba(99,102,241,0.5)]' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'}`}
                                                    >
                                                        Stats General
                                                    </button>
                                                </div>

                                                {/* 2. Evolución de Puntos (Opción 1: General / Opción 2: Tiempo Técnico por Equipo con Cámara) */}
                                                <div className="flex flex-col gap-1.5 pt-1 border-t border-white/5">
                                                    <span className="text-[10px] font-bold text-slate-400 uppercase flex items-center justify-between">
                                                        <span>📈 Evolución de Puntos / Tiempo Técnico:</span>
                                                        {liveMatch.tvSettings?.showPointEvolution && (
                                                            <span className="text-[9px] text-orange-400 font-mono font-bold animate-pulse">ACTIVO EN TV</span>
                                                        )}
                                                    </span>
                                                    <div className="grid grid-cols-3 gap-1 w-full">
                                                        <button 
                                                            onClick={() => {
                                                                updateLiveMatch(prev => {
                                                                    if (!prev) return null;
                                                                    const isCurrentlyActive = prev.tvSettings?.showPointEvolution && (prev.tvSettings?.pointEvolutionMode === 'general' || !prev.tvSettings?.pointEvolutionMode);
                                                                    return {
                                                                        ...prev,
                                                                        tvSettings: {
                                                                            ...(prev.tvSettings || {style:'horizontal'}),
                                                                            showPointEvolution: !isCurrentlyActive,
                                                                            pointEvolutionMode: 'general'
                                                                        }
                                                                    };
                                                                });
                                                            }} 
                                                            className={`px-2 py-1.5 rounded text-[9px] font-black uppercase tracking-wider transition text-center ${liveMatch.tvSettings?.showPointEvolution && (liveMatch.tvSettings?.pointEvolutionMode === 'general' || !liveMatch.tvSettings?.pointEvolutionMode) ? 'bg-orange-500 text-white shadow-[0_0_10px_rgba(249,115,22,0.5)]' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'}`}
                                                            title="Opción 1: Evolución general durante el partido para ambos equipos"
                                                        >
                                                            Evol. General
                                                        </button>
                                                        <button 
                                                            onClick={() => {
                                                                updateLiveMatch(prev => {
                                                                    if (!prev) return null;
                                                                    const isCurrentlyActive = prev.tvSettings?.showPointEvolution && prev.tvSettings?.pointEvolutionMode === 'teamA';
                                                                    return {
                                                                        ...prev,
                                                                        tvSettings: {
                                                                            ...(prev.tvSettings || {style:'horizontal'}),
                                                                            showPointEvolution: !isCurrentlyActive,
                                                                            pointEvolutionMode: 'teamA'
                                                                        }
                                                                    };
                                                                });
                                                            }} 
                                                            className={`px-2 py-1.5 rounded text-[9px] font-black uppercase tracking-wider transition text-center ${liveMatch.tvSettings?.showPointEvolution && liveMatch.tvSettings?.pointEvolutionMode === 'teamA' ? 'bg-cyan-500 text-slate-950 shadow-[0_0_10px_rgba(34,211,238,0.5)] font-black' : 'bg-slate-800 text-cyan-400 hover:bg-slate-700'}`}
                                                            title="Opción 2: Pantalla de Tiempo Técnico para Equipo Izquierdo con Cámara y desglose"
                                                        >
                                                            ⏱️ T.T. Eq. Izq (A)
                                                        </button>
                                                        <button 
                                                            onClick={() => {
                                                                updateLiveMatch(prev => {
                                                                    if (!prev) return null;
                                                                    const isCurrentlyActive = prev.tvSettings?.showPointEvolution && prev.tvSettings?.pointEvolutionMode === 'teamB';
                                                                    return {
                                                                        ...prev,
                                                                        tvSettings: {
                                                                            ...(prev.tvSettings || {style:'horizontal'}),
                                                                            showPointEvolution: !isCurrentlyActive,
                                                                            pointEvolutionMode: 'teamB'
                                                                        }
                                                                    };
                                                                });
                                                            }} 
                                                            className={`px-2 py-1.5 rounded text-[9px] font-black uppercase tracking-wider transition text-center ${liveMatch.tvSettings?.showPointEvolution && liveMatch.tvSettings?.pointEvolutionMode === 'teamB' ? 'bg-rose-500 text-white shadow-[0_0_10px_rgba(244,63,94,0.5)] font-black' : 'bg-slate-800 text-rose-400 hover:bg-slate-700'}`}
                                                            title="Opción 2: Pantalla de Tiempo Técnico para Equipo Derecho con Cámara y desglose"
                                                        >
                                                            ⏱️ T.T. Eq. Der (B)
                                                        </button>
                                                    </div>
                                                </div>

                                                {/* 3. Predicción del Set (Por Equipo o Ambos) */}
                                                <div className="flex flex-col gap-1.5 pt-1 border-t border-white/5">
                                                    <span className="text-[10px] font-bold text-slate-400 uppercase flex items-center justify-between">
                                                        <span>🎯 Predicción del Set:</span>
                                                        {liveMatch.tvSettings?.showWinPrediction && (
                                                            <span className="text-[9px] text-emerald-400 font-mono font-bold animate-pulse">ACTIVO EN TV</span>
                                                        )}
                                                    </span>
                                                    <div className="grid grid-cols-3 gap-1 w-full">
                                                        <button 
                                                            onClick={() => {
                                                                updateLiveMatch(prev => {
                                                                    if (!prev) return null;
                                                                    const isCurrentlyActive = prev.tvSettings?.showWinPrediction && prev.tvSettings?.winPredictionTeam === 'teamA';
                                                                    return {
                                                                        ...prev,
                                                                        tvSettings: {
                                                                            ...(prev.tvSettings || {style:'horizontal'}),
                                                                            showWinPrediction: !isCurrentlyActive,
                                                                            winPredictionTeam: 'teamA'
                                                                        }
                                                                    };
                                                                });
                                                            }} 
                                                            className={`px-2 py-1.5 rounded text-[9px] font-black uppercase tracking-wider transition text-center ${liveMatch.tvSettings?.showWinPrediction && liveMatch.tvSettings?.winPredictionTeam === 'teamA' ? 'bg-cyan-500 text-slate-950 shadow-[0_0_10px_rgba(34,211,238,0.5)]' : 'bg-slate-800 text-cyan-400 hover:bg-slate-700'}`}
                                                            title="Predicción enfocada exclusivamente en el Equipo A"
                                                        >
                                                            🔵 Pred. Eq. A
                                                        </button>
                                                        <button 
                                                            onClick={() => {
                                                                updateLiveMatch(prev => {
                                                                    if (!prev) return null;
                                                                    const isCurrentlyActive = prev.tvSettings?.showWinPrediction && prev.tvSettings?.winPredictionTeam === 'teamB';
                                                                    return {
                                                                        ...prev,
                                                                        tvSettings: {
                                                                            ...(prev.tvSettings || {style:'horizontal'}),
                                                                            showWinPrediction: !isCurrentlyActive,
                                                                            winPredictionTeam: 'teamB'
                                                                        }
                                                                    };
                                                                });
                                                            }} 
                                                            className={`px-2 py-1.5 rounded text-[9px] font-black uppercase tracking-wider transition text-center ${liveMatch.tvSettings?.showWinPrediction && liveMatch.tvSettings?.winPredictionTeam === 'teamB' ? 'bg-rose-500 text-white shadow-[0_0_10px_rgba(244,63,94,0.5)]' : 'bg-slate-800 text-rose-400 hover:bg-slate-700'}`}
                                                            title="Predicción enfocada exclusivamente en el Equipo B"
                                                        >
                                                            🔴 Pred. Eq. B
                                                        </button>
                                                        <button 
                                                            onClick={() => {
                                                                updateLiveMatch(prev => {
                                                                    if (!prev) return null;
                                                                    const isCurrentlyActive = prev.tvSettings?.showWinPrediction && (prev.tvSettings?.winPredictionTeam === 'both' || !prev.tvSettings?.winPredictionTeam);
                                                                    return {
                                                                        ...prev,
                                                                        tvSettings: {
                                                                            ...(prev.tvSettings || {style:'horizontal'}),
                                                                            showWinPrediction: !isCurrentlyActive,
                                                                            winPredictionTeam: 'both'
                                                                        }
                                                                    };
                                                                });
                                                            }} 
                                                            className={`px-2 py-1.5 rounded text-[9px] font-black uppercase tracking-wider transition text-center ${liveMatch.tvSettings?.showWinPrediction && (liveMatch.tvSettings?.winPredictionTeam === 'both' || !liveMatch.tvSettings?.winPredictionTeam) ? 'bg-emerald-500 text-slate-950 shadow-[0_0_10px_rgba(16,185,129,0.5)]' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
                                                            title="Predicción comparativa general de ambos equipos"
                                                        >
                                                            👥 Ambos
                                                        </button>
                                                    </div>
                                                </div>

                                                {/* 4. Radar de Saque Dinámico (Jugador en Rotación Zona 1 & Trayectoria Balón) */}
                                                <div className="flex flex-col gap-1.5 pt-1 border-t border-white/5">
                                                    <div className="flex items-center justify-between">
                                                        <span className="text-[10px] font-bold text-slate-400 uppercase">⚡ Radar de Saque (Zona 1):</span>
                                                        <span className="text-[9px] text-emerald-400 font-mono font-bold bg-emerald-950/60 px-1.5 py-0.5 rounded border border-emerald-500/30">
                                                            {servingTeamObj?.name?.substring(0,3)} • Z1: #{serverPlayerObj?.number || '1'}
                                                        </span>
                                                    </div>
                                                    <button 
                                                        onClick={() => {
                                                            const isJump = Math.random() > 0.45;
                                                            const distanceMeters = +(15.2 + Math.random() * 1.5).toFixed(1);
                                                            const flightTimeSec = +(isJump ? (0.45 + Math.random() * 0.09) : (0.58 + Math.random() * 0.12)).toFixed(2);
                                                            const speedKmh = Math.round((distanceMeters / flightTimeSec) * 3.6);

                                                            updateLiveMatch(prev => {
                                                                if (!prev) return null;
                                                                const isCurrentlyActive = prev.tvSettings?.showServeSpeed;
                                                                return {
                                                                    ...prev,
                                                                    tvSettings: {
                                                                        ...(prev.tvSettings || {style:'horizontal'}),
                                                                        showServeSpeed: !isCurrentlyActive,
                                                                        serveSpeedData: {
                                                                            speedKmh: speedKmh,
                                                                            speed: speedKmh,
                                                                            distanceMeters: distanceMeters,
                                                                            distance: distanceMeters,
                                                                            flightTimeSec: flightTimeSec,
                                                                            flightTime: flightTimeSec,
                                                                            trajectoryType: isJump ? 'jump' : 'float',
                                                                            serveType: isJump ? 'jump' : 'tactical',
                                                                            serverPlayerId: serverPlayerId
                                                                        }
                                                                    }
                                                                };
                                                            });
                                                        }} 
                                                        className={`w-full py-2 px-3 rounded-lg text-xs font-black uppercase tracking-wider flex items-center justify-between transition ${liveMatch.tvSettings?.showServeSpeed ? 'bg-emerald-500 text-slate-950 shadow-[0_0_15px_rgba(16,185,129,0.5)]' : 'bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-emerald-500/20'}`}
                                                    >
                                                        <span className="flex items-center gap-1.5">
                                                            <span>🏐</span>
                                                            <span>{serverPlayerObj ? `#${serverPlayerObj.number} ${serverPlayerObj.name}` : 'Sacador en Rotación'}</span>
                                                        </span>
                                                        <span className="font-mono text-[10px] bg-black/40 px-2 py-0.5 rounded">
                                                            {liveMatch.tvSettings?.showServeSpeed ? 'VISIBLE EN TV (Desactivar)' : 'Lanzar Radar Saque TV'}
                                                        </span>
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    })()}

                                    {/* SECCIÓN 1: ESTADÍSTICAS EQ (ALAS LATERALES TV) CON SELECCIÓN DE JUGADOR */}
                                    <div className="border border-white/10 rounded overflow-hidden mb-3">
                                        <div className="bg-white/5 px-3 py-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                            <span>Estadísticas en Marcador TV (Alas EQ)</span>
                                            <span className="text-[9px] text-slate-500 font-mono">Seleccionar jugador</span>
                                        </div>
                                        <div className="p-2 space-y-2 bg-black/30">
                                            {/* Fila Eq. A */}
                                            <div className="flex items-center gap-2">
                                                <button 
                                                    onClick={() => {
                                                        updateLiveMatch(prev => {
                                                            if (!prev) return null;
                                                            const fix = activeTournament.fixtures?.find(f => f.id === prev.matchId);
                                                            const teamAId = fix?.teamAId || '';
                                                            const isA = prev.tvSettings?.showTeamStats === teamAId || prev.tvSettings?.showTeamStats === true;
                                                            return {...prev, tvSettings: {...(prev.tvSettings || {style:'horizontal'}), showTeamStats: isA ? false : teamAId}};
                                                        });
                                                    }} 
                                                    className={`px-3 py-2 rounded text-xs font-black uppercase tracking-wider shrink-0 transition ${liveMatch.tvSettings?.showTeamStats === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId || liveMatch.tvSettings?.showTeamStats === true ? 'bg-cyan-500 text-slate-950 shadow-[0_0_12px_rgba(34,211,238,0.5)]' : 'bg-slate-800 text-cyan-400 hover:bg-slate-700'}`}
                                                >
                                                    Ala EQ. A
                                                </button>
                                                <select
                                                    value={liveMatch.tvSettings?.featuredPlayerAId || ''}
                                                    onChange={e => {
                                                        const val = e.target.value;
                                                        updateLiveMatch(prev => prev ? {...prev, tvSettings: {...(prev.tvSettings || {style:'horizontal'}), featuredPlayerAId: val || undefined}} : null);
                                                    }}
                                                    className="flex-1 p-2 bg-black/50 border border-cyan-500/30 text-white text-[11px] font-bold outline-none rounded uppercase focus:border-cyan-400"
                                                >
                                                    <option value="">-- Jugador EQ. A (Auto / Top Anotador) --</option>
                                                    {[...liveMatch.rotationA, ...liveMatch.benchA].sort((p1, p2) => p1.number - p2.number).map(p => (
                                                        <option key={p.id} value={p.id}>#{p.number} {p.name} ({p.role})</option>
                                                    ))}
                                                </select>
                                            </div>

                                            {/* Fila Eq. B */}
                                            <div className="flex items-center gap-2">
                                                <button 
                                                    onClick={() => {
                                                        updateLiveMatch(prev => {
                                                            if (!prev) return null;
                                                            const fix = activeTournament.fixtures?.find(f => f.id === prev.matchId);
                                                            const teamBId = fix?.teamBId || '';
                                                            const isB = prev.tvSettings?.showTeamStats === teamBId || prev.tvSettings?.showTeamStats === true;
                                                            return {...prev, tvSettings: {...(prev.tvSettings || {style:'horizontal'}), showTeamStats: isB ? false : teamBId}};
                                                        });
                                                    }} 
                                                    className={`px-3 py-2 rounded text-xs font-black uppercase tracking-wider shrink-0 transition ${liveMatch.tvSettings?.showTeamStats === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId || liveMatch.tvSettings?.showTeamStats === true ? 'bg-rose-500 text-white shadow-[0_0_12px_rgba(244,63,94,0.5)]' : 'bg-slate-800 text-rose-400 hover:bg-slate-700'}`}
                                                >
                                                    Ala EQ. B
                                                </button>
                                                <select
                                                    value={liveMatch.tvSettings?.featuredPlayerBId || ''}
                                                    onChange={e => {
                                                        const val = e.target.value;
                                                        updateLiveMatch(prev => prev ? {...prev, tvSettings: {...(prev.tvSettings || {style:'horizontal'}), featuredPlayerBId: val || undefined}} : null);
                                                    }}
                                                    className="flex-1 p-2 bg-black/50 border border-rose-500/30 text-white text-[11px] font-bold outline-none rounded uppercase focus:border-rose-400"
                                                >
                                                    <option value="">-- Jugador EQ. B (Auto / Top Anotador) --</option>
                                                    {[...liveMatch.rotationB, ...liveMatch.benchB].sort((p1, p2) => p1.number - p2.number).map(p => (
                                                        <option key={p.id} value={p.id}>#{p.number} {p.name} ({p.role})</option>
                                                    ))}
                                                </select>
                                            </div>
                                        </div>
                                    </div>

                                    {/* HAWK-EYE */}
                                    <div className="border border-white/10 rounded overflow-hidden mb-3">
                                        <div className="bg-white/5 px-3 py-1.5 text-center text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                            Hawk-Eye Challenge
                                        </div>
                                        <div className="flex gap-2 p-2">
                                            <button 
                                                onClick={() => updateLiveMatch(prev => prev ? {...prev, tvSettings: {...(prev.tvSettings || {style:'horizontal'}), hawkEyeStatus: prev.tvSettings?.hawkEyeStatus === 'in' ? null : 'in'}} : null)} 
                                                className={`flex-1 py-2 rounded text-xs font-black uppercase transition ${liveMatch.tvSettings?.hawkEyeStatus === 'in' ? 'bg-green-500 text-black shadow-[0_0_15px_rgba(34,197,94,0.5)]' : 'bg-green-900/30 text-green-500 border border-green-500/30'}`}
                                            >
                                                IN (Dentro)
                                            </button>
                                            <button 
                                                onClick={() => updateLiveMatch(prev => prev ? {...prev, tvSettings: {...(prev.tvSettings || {style:'horizontal'}), hawkEyeStatus: prev.tvSettings?.hawkEyeStatus === 'out' ? null : 'out'}} : null)} 
                                                className={`flex-1 py-2 rounded text-xs font-black uppercase transition ${liveMatch.tvSettings?.hawkEyeStatus === 'out' ? 'bg-red-600 text-white shadow-[0_0_15px_rgba(220,38,38,0.5)]' : 'bg-red-900/30 text-red-500 border border-red-500/30'}`}
                                            >
                                                OUT (Fuera)
                                            </button>
                                        </div>
                                    </div>

                                    {/* SECCIÓN 2: VERSUS CARA A CARA POR POSICIÓN Y JUGADOR + LANZAR FOTO */}
                                    <div className="border border-white/10 rounded overflow-hidden">
                                        <div className="bg-purple-950/40 px-3 py-2 flex items-center justify-between text-[10px] font-bold uppercase tracking-widest text-purple-300 border-b border-purple-500/20">
                                            <span className="flex items-center gap-1.5"><span>⚔️</span> Cuadro Comparativo (TV)</span>
                                            {liveMatch.tvSettings?.showVersus && (
                                                <span className="bg-purple-600 text-white px-2 py-0.5 rounded text-[8px] font-black animate-pulse">EN VIVO EN TV</span>
                                            )}
                                        </div>
                                        <div className="p-2.5 flex flex-col gap-2.5 bg-black/40">
                                            {/* 1. Selector de Posición / Filtro */}
                                            <div className="flex flex-col gap-1">
                                                <label className="text-[9px] font-black text-slate-400 uppercase tracking-wider flex items-center justify-between">
                                                    <span>1. Filtrar por Posición o Rol:</span>
                                                    <span className="text-[8px] text-purple-400 font-mono">Toda la plantilla</span>
                                                </label>
                                                <select
                                                    value={liveMatch.tvSettings?.versusPositionFilter || (typeof liveMatch.tvSettings?.showVersus === 'string' && liveMatch.tvSettings.showVersus !== 'auto' ? liveMatch.tvSettings.showVersus : '')}
                                                    onChange={(e) => {
                                                        const val = e.target.value;
                                                        updateLiveMatch(prev => {
                                                            if (!prev) return null;
                                                            let newA = prev.tvSettings?.versusPlayerAId;
                                                            let newB = prev.tvSettings?.versusPlayerBId;
                                                            if (val.startsWith('pos_')) {
                                                                const pIdx = parseInt(val.replace('pos_', '')) - 1;
                                                                newA = prev.rotationA[pIdx]?.id || newA;
                                                                newB = prev.rotationB[pIdx]?.id || newB;
                                                            } else if (val) {
                                                                const normalize = (r?: string) => (r || '').toLowerCase();
                                                                const candA = [...prev.rotationA, ...prev.benchA].find(p => normalize(p.role).includes(val.toLowerCase()));
                                                                const candB = [...prev.rotationB, ...prev.benchB].find(p => normalize(p.role).includes(val.toLowerCase()));
                                                                if (candA) newA = candA.id;
                                                                if (candB) newB = candB.id;
                                                            }
                                                            return {
                                                                ...prev,
                                                                tvSettings: {
                                                                    ...(prev.tvSettings || {style:'horizontal'}),
                                                                    versusPositionFilter: val,
                                                                    versusPlayerAId: newA,
                                                                    versusPlayerBId: newB,
                                                                    showVersus: prev.tvSettings?.showVersus ? (val || true) : false
                                                                }
                                                            };
                                                        });
                                                    }}
                                                    className="p-2 bg-slate-900 border border-white/10 text-white text-xs font-bold outline-none rounded uppercase focus:border-purple-400 cursor-pointer"
                                                >
                                                    <option value="">-- Todos los Jugadores (Manual) --</option>
                                                    <option value="Armador">Armadores (Setters)</option>
                                                    <option value="Opuesto">Opuestos (Opposites)</option>
                                                    <option value="Punta">Puntas Receptores (Outside Hitters)</option>
                                                    <option value="Central">Centrales (Middle Blockers)</option>
                                                    <option value="Libero">Líberos</option>
                                                    <option value="pos_1">Posición 1 (P1 Saque / Zaguero)</option>
                                                    <option value="pos_2">Posición 2 (P2 Delantero Der)</option>
                                                    <option value="pos_3">Posición 3 (P3 Central Delantero)</option>
                                                    <option value="pos_4">Posición 4 (P4 Delantero Izq)</option>
                                                    <option value="pos_5">Posición 5 (P5 Zaguero Izq)</option>
                                                    <option value="pos_6">Posición 6 (P6 Zaguero Centro)</option>
                                                </select>
                                            </div>

                                            {/* 2. Selección de Jugadores A y B */}
                                            <div className="grid grid-cols-2 gap-2">
                                                {/* Jugador EQ A */}
                                                <div className="flex flex-col gap-1">
                                                    <label className="text-[9px] font-black text-cyan-400 uppercase tracking-wider flex items-center justify-between">
                                                        <span>Jugador EQ. A</span>
                                                    </label>
                                                    <select
                                                        value={liveMatch.tvSettings?.versusPlayerAId || ''}
                                                        onChange={e => {
                                                            const val = e.target.value;
                                                            updateLiveMatch(prev => prev ? {...prev, tvSettings: {...(prev.tvSettings || {style:'horizontal'}), versusPlayerAId: val || undefined}} : null);
                                                        }}
                                                        className="p-2 bg-slate-900 border border-cyan-500/30 text-white text-[11px] font-bold outline-none rounded uppercase focus:border-cyan-400"
                                                    >
                                                        <option value="">-- Auto (Por Posición) --</option>
                                                        {[...liveMatch.rotationA, ...liveMatch.benchA].sort((p1, p2) => p1.number - p2.number).map(p => (
                                                            <option key={p.id} value={p.id}>#{p.number} {p.name} ({p.role})</option>
                                                        ))}
                                                    </select>
                                                    <button
                                                        onClick={() => {
                                                            const targetId = liveMatch.tvSettings?.versusPlayerAId || liveMatch.rotationA[0]?.id;
                                                            if (!targetId) return;
                                                            const isCurrent = liveMatch.tvSettings?.featuredPlayerId === targetId && liveMatch.tvSettings?.featuredPlayerMode === 'presentation';
                                                            updateLiveMatch(prev => prev ? {
                                                                ...prev, 
                                                                tvSettings: {
                                                                    ...(prev.tvSettings || {style:'horizontal'}), 
                                                                    featuredPlayerId: targetId, 
                                                                    featuredPlayerMode: isCurrent ? null : 'presentation'
                                                                }
                                                            } : null);
                                                        }}
                                                        className={`py-1.5 px-2 rounded text-[9px] font-black uppercase transition flex items-center justify-center gap-1 ${
                                                            liveMatch.tvSettings?.featuredPlayerId === (liveMatch.tvSettings?.versusPlayerAId || liveMatch.rotationA[0]?.id) && liveMatch.tvSettings?.featuredPlayerMode === 'presentation'
                                                                ? 'bg-cyan-500 text-slate-950 shadow-[0_0_10px_rgba(34,211,238,0.5)]'
                                                                : 'bg-slate-800 text-cyan-300 hover:bg-slate-700'
                                                        }`}
                                                    >
                                                        <span>📸</span> Lanzar Foto A
                                                    </button>
                                                </div>

                                                {/* Jugador EQ B */}
                                                <div className="flex flex-col gap-1">
                                                    <label className="text-[9px] font-black text-rose-400 uppercase tracking-wider flex items-center justify-between">
                                                        <span>Jugador EQ. B</span>
                                                    </label>
                                                    <select
                                                        value={liveMatch.tvSettings?.versusPlayerBId || ''}
                                                        onChange={e => {
                                                            const val = e.target.value;
                                                            updateLiveMatch(prev => prev ? {...prev, tvSettings: {...(prev.tvSettings || {style:'horizontal'}), versusPlayerBId: val || undefined}} : null);
                                                        }}
                                                        className="p-2 bg-slate-900 border border-rose-500/30 text-white text-[11px] font-bold outline-none rounded uppercase focus:border-rose-400"
                                                    >
                                                        <option value="">-- Auto (Por Posición) --</option>
                                                        {[...liveMatch.rotationB, ...liveMatch.benchB].sort((p1, p2) => p1.number - p2.number).map(p => (
                                                            <option key={p.id} value={p.id}>#{p.number} {p.name} ({p.role})</option>
                                                        ))}
                                                    </select>
                                                    <button
                                                        onClick={() => {
                                                            const targetId = liveMatch.tvSettings?.versusPlayerBId || liveMatch.rotationB[0]?.id;
                                                            if (!targetId) return;
                                                            const isCurrent = liveMatch.tvSettings?.featuredPlayerId === targetId && liveMatch.tvSettings?.featuredPlayerMode === 'presentation';
                                                            updateLiveMatch(prev => prev ? {
                                                                ...prev, 
                                                                tvSettings: {
                                                                    ...(prev.tvSettings || {style:'horizontal'}), 
                                                                    featuredPlayerId: targetId, 
                                                                    featuredPlayerMode: isCurrent ? null : 'presentation'
                                                                }
                                                            } : null);
                                                        }}
                                                        className={`py-1.5 px-2 rounded text-[9px] font-black uppercase transition flex items-center justify-center gap-1 ${
                                                            liveMatch.tvSettings?.featuredPlayerId === (liveMatch.tvSettings?.versusPlayerBId || liveMatch.rotationB[0]?.id) && liveMatch.tvSettings?.featuredPlayerMode === 'presentation'
                                                                ? 'bg-rose-500 text-white shadow-[0_0_10px_rgba(244,63,94,0.5)]'
                                                                : 'bg-slate-800 text-rose-300 hover:bg-slate-700'
                                                        }`}
                                                    >
                                                        <span>📸</span> Lanzar Foto B
                                                    </button>
                                                </div>
                                            </div>

                                            {/* Botón Principal para Activar / Desactivar Versus en TV */}
                                            <button
                                                onClick={() => {
                                                    updateLiveMatch(prev => {
                                                        if (!prev) return null;
                                                        const isVs = !!prev.tvSettings?.showVersus;
                                                        const filterVal = prev.tvSettings?.versusPositionFilter || 'auto';
                                                        return {
                                                            ...prev,
                                                            tvSettings: {
                                                                ...(prev.tvSettings || {style:'horizontal'}),
                                                                showVersus: isVs ? false : (filterVal || true)
                                                            }
                                                        };
                                                    });
                                                }}
                                                className={`w-full py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition flex items-center justify-center gap-2 shadow-lg ${
                                                    liveMatch.tvSettings?.showVersus
                                                        ? 'bg-purple-600 hover:bg-purple-500 text-white shadow-[0_0_20px_rgba(147,51,234,0.6)] animate-pulse'
                                                        : 'bg-slate-800 hover:bg-slate-700 text-purple-300 border border-purple-500/30'
                                                }`}
                                            >
                                                <span>⚔️</span> {liveMatch.tvSettings?.showVersus ? 'Quitar Cuadro Comparativo de TV (Activo)' : 'Lanzar Cuadro Comparativo en TV'}
                                            </button>
                                        </div>
                                    </div>

                                    {/* SECCIÓN 3: RULETA EN TV Y SINCRONIZACIÓN DE MARCADOR */}
                                    <div className="border border-amber-500/25 rounded-xl overflow-hidden mt-3 bg-black/40">
                                        <div className="bg-amber-950/30 px-3 py-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-widest text-amber-300 border-b border-amber-500/20">
                                            <span>🎡 Ruleta TV & Sincronizar Marcador</span>
                                            {liveMatch.tvSettings?.scoreSyncActive && liveMatch.tvSettings?.scoreSyncCode && (
                                                <span className="font-mono text-[9px] text-emerald-400 bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-500/30">
                                                    {liveMatch.tvSettings.scoreSyncCode}
                                                </span>
                                            )}
                                        </div>
                                        <div className="p-2.5 space-y-2">
                                            <div className="grid grid-cols-2 gap-2">
                                                <button
                                                    onClick={() => setShowRouletteModal(true)}
                                                    className="py-2.5 px-3 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition min-h-[42px] bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30"
                                                >
                                                    <span>🎡</span>
                                                    <span>Configurar Ruleta</span>
                                                </button>
                                                <button
                                                    onClick={() => setRouletteVisibilityOnTV(!liveMatch.tvSettings?.roulette?.isVisibleOnTV)}
                                                    className={`py-2.5 px-3 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition min-h-[42px] ${
                                                        liveMatch.tvSettings?.roulette?.isVisibleOnTV
                                                            ? 'bg-amber-400 text-slate-950 shadow-[0_0_16px_rgba(251,191,36,0.5)]'
                                                            : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border border-white/10'
                                                    }`}
                                                >
                                                    <span>{liveMatch.tvSettings?.roulette?.isVisibleOnTV ? '⏹️ Desactivar Ruleta' : '📺 Activar Ruleta TV'}</span>
                                                </button>
                                            </div>
                                            <button
                                                onClick={() => setShowScoreSyncModal(true)}
                                                className={`w-full py-2.5 px-3 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition min-h-[42px] ${
                                                    liveMatch.tvSettings?.scoreSyncActive
                                                        ? 'bg-emerald-500 text-slate-950 shadow-[0_0_16px_rgba(16,185,129,0.4)]'
                                                        : 'bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30'
                                                }`}
                                            >
                                                <span>🔗</span>
                                                <span>{liveMatch.tvSettings?.scoreSyncActive ? 'Sincronizar Marcador (Activo)' : 'Sincronizar Marcador'}</span>
                                            </button>
                                        </div>
                                    </div>

                                </div>
                            )}
                            
                            {/* Courts - Desktop Only here, hidden on mobile */}
                            <div className={`hidden lg:flex ${isVertical ? 'flex-row' : 'flex-col'} gap-1`}>
                                <Court 
                                    players={liveMatch.rotationA} 
                                    serving={liveMatch.servingTeamId === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId}
                                    teamName={activeTournament.teams.find(t => t.id === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId)?.name!}
                                    variant={(currentUser.role === 'REFEREE' || currentUser.role === 'MAIN_REFEREE') ? 'referee' : 'default'}
                                    isVertical={isVertical}
                                />
                                <div className={`${isVertical ? 'w-1 h-full' : 'h-1 w-full'} bg-white/20 rounded-full`}></div>
                                <Court 
                                    players={liveMatch.rotationB} 
                                    serving={liveMatch.servingTeamId === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId}
                                    teamName={activeTournament.teams.find(t => t.id === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId)?.name!}
                                    variant={(currentUser.role === 'REFEREE' || currentUser.role === 'MAIN_REFEREE') ? 'referee' : 'default'}
                                    isVertical={isVertical}
                                />
                            </div>
                        </div>

                        {/* 2. Team A Control (Middle Left on Desktop) */}
                        <div className={`${mobileMatchTab === 'scoring' ? 'block' : 'hidden lg:block'} order-2 lg:col-span-3 ${swapSides ? 'lg:order-3' : 'lg:order-1'} space-y-4`}>
                            <ScoreControl 
                                role={currentUser.role}
                                linkedTeamId={currentUser.linkedTeamId}
                                onPoint={handlePoint}
                                onSubtractPoint={handleSubtractPoint}
                                onRequestTimeout={handleRequestTimeout}
                                onRequestSub={initiateSubRequest}
                                onModifyRotation={initiateRotationCheck}
                                onSetServe={handleSetServe}
                                onToggleRotationView={() => {
                                    if (currentUser.role === 'REFEREE') {
                                        setRefereePreviewMatch(null);
                                        setRefereeRotationTab('teamA');
                                        setShowRefereeRotationModal(true);
                                    } else {
                                        handleToggleRotationView((liveMatch.showRotation && liveMatch.tvSettings?.showRotationMode === 'teamA') ? 'off' : 'teamA');
                                    }
                                }}
                                showRotationView={currentUser.role === 'REFEREE'
                                    ? showRefereeRotationModal && (refereeRotationTab === 'teamA' || refereeRotationTab === 'both')
                                    : Boolean(liveMatch.showRotation && (liveMatch.tvSettings?.showRotationMode === 'teamA' || liveMatch.tvSettings?.showRotationMode === 'both' || !liveMatch.tvSettings?.showRotationMode))}
                                teamId={activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId!}
                                teamName={activeTournament.teams.find(t => t.id === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId)?.name!}
                                players={activeTournament.teams.find(t => t.id === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId)?.players || []}
                                rotation={liveMatch.rotationA}
                                disabled={liveMatch.status === 'finished'}
                                timeoutsUsed={liveMatch.timeoutsA}
                                subsUsed={liveMatch.substitutionsA}
                                isServing={liveMatch.servingTeamId === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId}
                            />
                             {/* Bench A */}
                             <div className="bg-black/20 p-3 rounded border border-white/5">
                                 <h4 className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-2">Banca</h4>
                                 <div className="flex flex-wrap gap-2">
                                     {liveMatch.benchA.map(p => (
                                         <span key={p.id} className="bg-white/5 text-slate-300 text-xs px-2 py-1 rounded font-bold">#{p.number}</span>
                                     ))}
                                 </div>
                             </div>
                        </div>
                        
                        {/* 3. Team B Control (Middle Right on Desktop) */}
                        <div className={`${mobileMatchTab === 'scoring' ? 'block' : 'hidden lg:block'} order-3 lg:col-span-3 ${swapSides ? 'lg:order-1' : 'lg:order-3'} space-y-4`}>
                            <ScoreControl 
                                role={currentUser.role}
                                linkedTeamId={currentUser.linkedTeamId}
                                onPoint={handlePoint}
                                onSubtractPoint={handleSubtractPoint}
                                onRequestTimeout={handleRequestTimeout}
                                onRequestSub={initiateSubRequest}
                                onModifyRotation={initiateRotationCheck}
                                onSetServe={handleSetServe}
                                onToggleRotationView={() => {
                                    if (currentUser.role === 'REFEREE') {
                                        setRefereePreviewMatch(null);
                                        setRefereeRotationTab('teamB');
                                        setShowRefereeRotationModal(true);
                                    } else {
                                        handleToggleRotationView((liveMatch.showRotation && liveMatch.tvSettings?.showRotationMode === 'teamB') ? 'off' : 'teamB');
                                    }
                                }}
                                showRotationView={currentUser.role === 'REFEREE'
                                    ? showRefereeRotationModal && (refereeRotationTab === 'teamB' || refereeRotationTab === 'both')
                                    : Boolean(liveMatch.showRotation && (liveMatch.tvSettings?.showRotationMode === 'teamB' || liveMatch.tvSettings?.showRotationMode === 'both' || !liveMatch.tvSettings?.showRotationMode))}
                                teamId={activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId!}
                                teamName={activeTournament.teams.find(t => t.id === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId)?.name!}
                                players={activeTournament.teams.find(t => t.id === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId)?.players || []}
                                rotation={liveMatch.rotationB}
                                disabled={liveMatch.status === 'finished'}
                                timeoutsUsed={liveMatch.timeoutsB}
                                subsUsed={liveMatch.substitutionsB}
                                isServing={liveMatch.servingTeamId === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId}
                            />
                             {/* Bench B */}
                             <div className="bg-black/20 p-3 rounded border border-white/5">
                                 <h4 className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-2">Banca</h4>
                                 <div className="flex flex-wrap gap-2">
                                     {liveMatch.benchB.map(p => (
                                         <span key={p.id} className="bg-white/5 text-slate-300 text-xs px-2 py-1 rounded font-bold">#{p.number}</span>
                                     ))}
                                 </div>
                             </div>
                        </div>

                        {/* 4. Action Log and Courts - Mobile Only here */}
                        <div className={`order-4 lg:hidden ${mobileMatchTab === 'courts' ? 'flex' : 'hidden'} flex-col gap-4`}>
                            {/* Courts */}
                            <div className="flex flex-col gap-1">
                                <Court 
                                    players={liveMatch.rotationA} 
                                    serving={liveMatch.servingTeamId === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId}
                                    teamName={activeTournament.teams.find(t => t.id === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId)?.name!}
                                    variant={(currentUser.role === 'REFEREE' || currentUser.role === 'MAIN_REFEREE') ? 'referee' : 'default'}
                                    isVertical={isVertical}
                                />
                                <div className={`${isVertical ? 'w-1 h-full' : 'h-1 w-full'} bg-white/20 rounded-full`}></div>
                                <Court 
                                    players={liveMatch.rotationB} 
                                    serving={liveMatch.servingTeamId === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId}
                                    teamName={activeTournament.teams.find(t => t.id === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId)?.name!}
                                    variant={(currentUser.role === 'REFEREE' || currentUser.role === 'MAIN_REFEREE') ? 'referee' : 'default'}
                                    isVertical={isVertical}
                                />
                            </div>
                        </div>
                     </div>
                </div>
          </div>
      )}
      
      {/* 4. TEAMS MANAGEMENT VIEW */}
      {currentView === 'teams' && (
          <div className="space-y-8 animate-in slide-in-from-right-4">
               <div className="flex justify-between items-center border-b border-white/10 pb-4">
                   <h2 className="text-3xl font-black text-white uppercase italic tracking-tighter">Gestión de <span className="text-vnl-accent">Equipos</span></h2>
               </div>
               
               {/* Team Form (Add or Edit) */}
               {isAdmin && (
                   <div className={`p-4 sm:p-6 border rounded-2xl relative overflow-hidden transition-all duration-300 shadow-xl ${
                       editingTeamId 
                           ? 'bg-gradient-to-br from-yellow-950/20 via-corp-panel to-corp-panel border-yellow-500/50 shadow-yellow-500/10' 
                           : 'bg-corp-panel border-white/10'
                   }`}>
                       {editingTeamId ? (
                           <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 mb-4 pb-3 border-b border-yellow-500/30">
                               <div className="flex items-center gap-2">
                                   <span className="w-7 h-7 rounded-lg bg-yellow-500/20 text-yellow-400 flex items-center justify-center font-bold text-sm">
                                       ✏️
                                   </span>
                                   <div>
                                       <h3 className="text-sm font-black text-yellow-400 uppercase tracking-widest">
                                           Modificando Equipo: <span className="text-white">{registeredTeams.find(t => t.id === editingTeamId)?.name || newTeamName}</span>
                                       </h3>
                                       <p className="text-[11px] text-slate-400">Edita el nombre, coach, escudo o color y guarda los cambios.</p>
                                   </div>
                               </div>
                               <button
                                   type="button"
                                   onClick={cancelEditTeam}
                                   className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white text-xs font-bold uppercase tracking-wider transition"
                               >
                                   ✕ Cancelar edición
                               </button>
                           </div>
                       ) : (
                           <div className="flex items-center gap-2 mb-4 pb-3 border-b border-white/5">
                               <span className="w-7 h-7 rounded-lg bg-vnl-accent/20 text-vnl-accent flex items-center justify-center font-bold text-sm">
                                   +
                               </span>
                               <div>
                                   <h3 className="text-sm font-black text-vnl-accent uppercase tracking-widest">Registrar Nuevo Equipo</h3>
                                   <p className="text-[11px] text-slate-400">Agrega clubes o selecciones con su escudo y plantilla oficial de 12 jugadores.</p>
                               </div>
                           </div>
                       )}

                       <form onSubmit={handleAddTeam} className="space-y-4">
                           <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                               
                               {/* Team Name */}
                               <div className="md:col-span-4">
                                   <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                                       Nombre del Equipo *
                                   </label>
                                   <input 
                                       type="text"
                                       value={newTeamName} 
                                       onChange={e => setNewTeamName(e.target.value)} 
                                       className="w-full p-3 bg-black/40 border border-white/15 rounded-xl text-sm text-white font-bold focus:border-vnl-accent outline-none min-h-[46px]" 
                                       placeholder="Ej: Águilas del Vóley" 
                                       required 
                                   />
                               </div>

                               {/* Coach Name */}
                               <div className="md:col-span-3">
                                   <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                                       Director Técnico / Coach
                                   </label>
                                   <input 
                                       type="text"
                                       value={newTeamCoach} 
                                       onChange={e => setNewTeamCoach(e.target.value)} 
                                       className="w-full p-3 bg-black/40 border border-white/15 rounded-xl text-sm text-white font-bold focus:border-vnl-accent outline-none min-h-[46px]" 
                                       placeholder="Ej: Marcelo Méndez" 
                                   />
                               </div>

                               {/* Logo / Image Picker Button */}
                               <div className="md:col-span-3">
                                   <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                                       Escudo / Logo del Club
                                   </label>
                                   <div className="flex items-center gap-2">
                                       <button
                                           type="button"
                                           onClick={() => setShowTeamLogoModal(true)}
                                           className="flex-grow p-2.5 bg-white/5 hover:bg-white/10 border border-white/15 hover:border-vnl-accent rounded-xl text-left flex items-center gap-3 transition min-h-[46px] group"
                                       >
                                           <div className="w-8 h-8 rounded-lg bg-black/40 border border-white/10 flex items-center justify-center shrink-0 overflow-hidden">
                                               {newTeamLogo ? (
                                                   <img src={newTeamLogo} alt="Logo" className="w-full h-full object-contain" />
                                               ) : (
                                                   <span className="text-base">🛡️</span>
                                               )}
                                           </div>
                                           <div className="min-w-0 flex-grow">
                                               <span className="text-xs font-bold text-white block truncate">
                                                   {newTeamLogo ? 'Cambiar Escudo' : 'Elegir Escudo'}
                                               </span>
                                               <span className="text-[10px] text-vnl-accent font-semibold block">Galería / Subir</span>
                                           </div>
                                       </button>
                                       {newTeamLogo && (
                                           <button
                                               type="button"
                                               onClick={() => setNewTeamLogo('')}
                                               className="w-9 h-9 rounded-xl bg-red-500/20 text-red-400 hover:text-white hover:bg-red-500/40 flex items-center justify-center shrink-0 text-sm font-bold transition"
                                               title="Quitar escudo"
                                           >
                                               ✕
                                           </button>
                                       )}
                                   </div>
                               </div>

                               {/* Action Buttons */}
                               <div className="md:col-span-2 flex flex-col sm:flex-row md:flex-col gap-2">
                                   <button 
                                       type="submit" 
                                       className={`w-full py-3 px-5 rounded-xl font-black text-xs uppercase tracking-wider transition min-h-[46px] shadow-lg flex items-center justify-center gap-2 active:scale-95 ${
                                           editingTeamId
                                               ? 'bg-yellow-400 hover:bg-yellow-300 text-black shadow-yellow-400/20'
                                               : 'bg-vnl-accent hover:bg-cyan-400 text-black shadow-cyan-400/20'
                                       }`}
                                   >
                                       <span>{editingTeamId ? '✓' : '+'}</span>
                                       <span>{editingTeamId ? 'Guardar' : 'Agregar'}</span>
                                   </button>
                                   {editingTeamId && (
                                       <button 
                                           type="button" 
                                           onClick={cancelEditTeam} 
                                           className="w-full py-3 px-4 rounded-xl bg-slate-700 hover:bg-slate-600 text-white font-bold text-xs uppercase tracking-wider transition min-h-[46px] flex items-center justify-center"
                                       >
                                           Cancelar
                                       </button>
                                   )}
                               </div>

                           </div>
                       </form>
                   </div>
               )}

               {/* Teams List */}
               <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                   {registeredTeams.map(team => (
                       <div key={team.id} className="bg-corp-panel border border-white/10 rounded-2xl overflow-hidden group hover:border-vnl-accent/40 transition-all duration-200 shadow-lg flex flex-col">
                           {/* Team Header */}
                           <div className="p-4 sm:p-5 bg-gradient-to-r from-blue-950/40 via-corp-panel to-transparent flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/5">
                               <div className="flex items-center gap-3.5 min-w-0">
                                   <div className="w-12 h-12 rounded-xl bg-black/40 border border-white/10 flex items-center justify-center overflow-hidden shrink-0 shadow-md">
                                       {team.logoUrl ? (
                                           <img src={team.logoUrl} alt={team.name} className="w-full h-full object-contain p-1 drop-shadow" />
                                       ) : (
                                           <div className="w-full h-full flex items-center justify-center font-black text-white text-lg bg-gradient-to-br from-blue-600 to-indigo-800">
                                               {team.name?.[0] || 'E'}
                                           </div>
                                       )}
                                   </div>
                                   <div className="min-w-0 flex-grow">
                                       <h3 className="font-black text-white text-lg sm:text-xl uppercase italic tracking-tight truncate">
                                           {team.name || 'Sin nombre'}
                                       </h3>
                                       <div className="flex items-center gap-2 mt-0.5">
                                           <span className="text-[11px] font-bold text-slate-400 tracking-wider">
                                               DT: {team.coachName || 'Sin entrenador'}
                                           </span>
                                           <span className="text-slate-600">·</span>
                                           <span className="text-[11px] font-mono text-cyan-400 font-semibold">
                                               {(team.players || []).length} Jugadores
                                           </span>
                                       </div>
                                   </div>
                               </div>

                               {isAdmin && (
                                   <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                                       <button 
                                           onClick={() => handleEditTeam(team)} 
                                           className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-yellow-500/15 hover:bg-yellow-500/30 border border-yellow-500/40 text-yellow-300 hover:text-yellow-200 font-bold text-xs uppercase tracking-wider transition active:scale-95 min-h-[40px]"
                                           title="Modificar nombre, DT o escudo"
                                       >
                                           <span>✏️</span>
                                           <span>Modificar</span>
                                       </button>
                                       <button 
                                           onClick={() => handleDeleteTeam(team.id)} 
                                           className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/30 border border-red-500/40 text-red-300 hover:text-red-200 font-bold text-xs uppercase tracking-wider transition active:scale-95 min-h-[40px]"
                                           title="Eliminar equipo"
                                       >
                                           <span>🗑️</span>
                                           <span>Eliminar</span>
                                       </button>
                                   </div>
                               )}
                           </div>
                           
                           {/* Players Grid */}
                           <div className="p-4 sm:p-5 flex-grow space-y-3">
                               <div className="flex items-center justify-between text-[11px] text-slate-400 font-semibold uppercase tracking-wider">
                                   <span>Plantilla Oficial</span>
                                   <span className="text-vnl-accent text-[10px]">Toca un jugador para editar</span>
                               </div>
                               <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                                   {(team.players || []).map(p => (
                                       <div 
                                         key={p.id} 
                                         onClick={() => setEditingPlayer(p)}
                                         className="bg-black/30 hover:bg-white/10 p-2.5 rounded-xl border border-white/5 hover:border-vnl-accent/50 flex flex-col items-center cursor-pointer transition-all duration-150 group/player relative"
                                         title={`Toca para editar ficha de ${p.name}`}
                                       >
                                           <div className="w-9 h-9 rounded-full bg-slate-800 flex items-center justify-center text-xs font-black text-white mb-1.5 overflow-hidden border border-white/10 group-hover/player:border-vnl-accent">
                                               {p.profile?.photoUrl ? (
                                                   <img src={p.profile.photoUrl} alt={p.name} className="w-full h-full object-cover" />
                                               ) : (
                                                   `#${p.number}`
                                               )}
                                           </div>
                                           <span className="text-[10px] font-bold text-slate-300 uppercase truncate w-full text-center group-hover/player:text-white">
                                               {(p.name || `Jugador ${p.number}`).split(' ')[0]}
                                           </span>
                                           <span className="text-[9px] font-semibold text-slate-500 truncate w-full text-center">
                                               {p.role || 'Jugador'}
                                           </span>
                                           {p.isCaptain && (
                                               <span className="absolute top-1 right-1 text-[10px]" title="Capitán">⭐</span>
                                           )}
                                       </div>
                                   ))}
                               </div>
                           </div>
                       </div>
                   ))}
               </div>
          </div>
      )}

      {/* 5. USERS VIEW */}
      {currentView === 'users' && (
          <UserManagement 
            users={users} 
            teams={registeredTeams}
            currentUser={currentUser}
            onAddUser={handleAddUser}
            onDeleteUser={handleDeleteUser}
            onUpdateUser={handleUpdateUser}
            onSystemReset={isAdmin ? handleSystemReset : undefined}
          />
      )}

      {/* 5. FIXTURE VIEW */}
      {currentView === 'fixture' && activeTournament && (
          <div className="space-y-6">
              <div className="flex items-center gap-4 border-b border-white/10 pb-4">
                  <button onClick={() => setCurrentView('dashboard')} className="text-slate-500 hover:text-white transition">← Volver</button>
                  <h2 className="text-3xl font-black text-white uppercase italic tracking-tighter">
                      Filtrar <span className="text-vnl-accent">Fixture</span>
                  </h2>
              </div>
              <div className="bg-corp-panel border border-white/10 rounded-xl p-4 flex flex-col gap-6">
                 {/* Top Actions */}
                 <div className="flex items-center gap-4 border-b border-white/10 pb-4">
                     <button onClick={() => setShowBracket(!showBracket)} className={`px-4 py-2 rounded text-xs font-bold uppercase tracking-widest transition ${!showBracket ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-400 border border-slate-700'}`}>
                         {!showBracket ? '✓ Modo Lista' : 'Modo Lista'}
                     </button>
                      <button onClick={() => setShowBracket(!showBracket)} className={`px-4 py-2 rounded text-xs font-bold uppercase tracking-widest transition ${showBracket ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-400 border border-slate-700'}`}>
                         {showBracket ? '✓ Bracket / Llaves' : 'Bracket / Llaves'}
                     </button>
                 </div>
                 
                 {showBracket ? (
                     <TournamentBracket tournament={activeTournament} resolveTeam={resolveTeam} />
                 ) : (
                     <div className="grid gap-4">
                       {activeTournament.fixtures?.map((fix) => {
                           const teamA = resolveTeam(fix.teamAId, activeTournament.teams);
                           const teamB = resolveTeam(fix.teamBId, activeTournament.teams);
                           if (!teamA || !teamB) return null;

                           const isLive = fix.status === 'live';
                           const isFinished = fix.status === 'finished';

                           return (
                               <div key={fix.id} className={`bg-black/30 border ${isLive ? 'border-red-500/50 shadow-[0_0_20px_rgba(239,68,68,0.2)]' : 'border-white/10'} rounded-lg p-4 flex flex-col md:flex-row items-center justify-between gap-4 group transition hover:bg-white/5`}>
                                   <div className="flex items-center gap-4 w-full md:w-1/3">
                                       <div className="text-center w-12 shrink-0">
                                           <div className="text-xs font-bold text-slate-500 uppercase">{new Date(fix.date).getDate()}</div>
                                           <div className="text-[10px] font-black text-slate-600 uppercase">{new Date(fix.date).toLocaleString('es-ES', { month: 'short' })}</div>
                                       </div>
                                       <div className="flex flex-col">
                                           <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">{fix.group}</span>
                                           <div className="flex items-center gap-2">
                                               {isLive && <span className="bg-red-600 text-white text-[9px] px-1.5 py-0.5 rounded font-black uppercase inline-block animate-pulse mt-1">EN VIVO</span>}
                                               {isFinished && <span className="bg-slate-700 text-white text-[9px] px-1.5 py-0.5 rounded font-black uppercase inline-block mt-1">FINAL</span>}
                                           </div>
                                       </div>
                                   </div>

                                   <div className="flex items-center justify-center gap-4 w-full md:w-1/3">
                                       <div className={`flex items-center justify-end w-1/3 gap-2 ${fix.winnerId === teamA.id ? 'text-yellow-400' : 'text-white'}`}>
                                           <span className="font-bold uppercase text-sm md:text-base text-right max-w-[100px] truncate">{teamA.name}</span>
                                           {teamA.logoUrl && <img src={teamA.logoUrl} className="w-8 h-8 object-contain shrink-0" />}
                                       </div>
                                       <span className="text-white/50 font-black italic">VS</span>
                                       <div className={`flex items-center justify-start w-1/3 gap-2 ${fix.winnerId === teamB.id ? 'text-yellow-400' : 'text-white'}`}>
                                           {teamB.logoUrl && <img src={teamB.logoUrl} className="w-8 h-8 object-contain shrink-0" />}
                                           <span className="font-bold uppercase text-sm md:text-base max-w-[100px] truncate">{teamB.name}</span>
                                       </div>
                                   </div>
                                    <div className="w-full md:w-1/3 flex justify-end gap-2 text-right">
                                        <span className="text-xl font-black font-mono">{isLive || isFinished ? fix.resultString || '0-0' : '-'}</span>
                                    </div>
                               </div>
                           );
                       })}
                     </div>
                 )}
              </div>
          </div>
      )}

      {/* 6. STANDINGS VIEW */}
      {currentView === 'standings' && activeTournament && (
         <div className="space-y-6">
             <div className="flex items-center gap-4 border-b border-white/10 pb-4">
                 <button onClick={() => setCurrentView('dashboard')} className="text-slate-500 hover:text-white transition">← Volver</button>
                 <h2 className="text-3xl font-black text-white uppercase italic tracking-tighter">Tabla de <span className="text-vnl-accent">Posiciones</span></h2>
             </div>
             <StandingsTable tournament={activeTournament} />
         </div>
      )}

      {/* 7. STATS VIEW */}
      {currentView === 'stats' && activeTournament && (
          <div className="space-y-6">
             <div className="flex items-center gap-4 border-b border-white/10 pb-4">
                 <button onClick={() => setCurrentView('dashboard')} className="text-slate-500 hover:text-white transition">← Volver</button>
                 <h2 className="text-3xl font-black text-white uppercase italic tracking-tighter">Top <span className="text-vnl-accent">Players</span></h2>
             </div>
             <TopPlayers tournament={activeTournament} />
          </div>
      )}

      {/* MODALS */}
      
      {/* Set Stats Modal (Auto or Manual) */}
      {viewingSetStats && activeTournament && activeTournament.fixtures?.find(f => f.id === liveMatch?.matchId) && (
          (() => {
              const fix = activeTournament.fixtures.find(f => f.id === liveMatch?.matchId);
              const tA = activeTournament.teams.find(t => t.id === fix?.teamAId);
              const tB = activeTournament.teams.find(t => t.id === fix?.teamBId);
              if (!tA || !tB) return null;
              
              return (
                  <SetStatsModal 
                      setNumber={viewingSetStats.setNum}
                      setData={viewingSetStats.data}
                      teamA={tA}
                      teamB={tB}
                      onClose={() => setViewingSetStats(null)}
                      onNextSet={() => { handleStartNextSet(); setViewingSetStats(null); }}
                      showNextButton={canControlMatch && liveMatch?.status === 'finished_set'}
                      onShowOnTV={() => {
                          if (canControlMatch) {
                              updateLiveMatch(prev => prev ? { ...prev, showStats: true, showScoreboard: false, statsSetIndex: viewingSetStats.setNum - 1 } : null);
                          }
                      }}
                      onHideFromTV={() => {
                          if (canControlMatch) {
                              updateLiveMatch(prev => prev ? { ...prev, showStats: false, showScoreboard: true } : null);
                          }
                      }}
                  />
              );
          })()
      )}
      
      {/* MVP Selection Modal */}
      {showMvpModal && liveMatch && activeTournament && (
          <div className="fixed inset-0 bg-black/95 z-[120] flex items-center justify-center p-3 sm:p-6 backdrop-blur-md overflow-y-auto">
              <div className="bg-vnl-panel border border-white/20 p-5 sm:p-6 w-full max-w-4xl shadow-[0_0_50px_rgba(255,215,0,0.2)] rounded-2xl max-h-[92vh] overflow-y-auto">
                  <h3 className="text-3xl font-black text-yellow-400 uppercase italic tracking-tighter mb-2 text-center">🌟 Elegir MVP del Partido 🌟</h3>
                  <p className="text-center text-slate-400 text-sm mb-8 uppercase tracking-widest">Selecciona al jugador más valioso para finalizar el encuentro</p>
                  
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                      {/* Team A */}
                      <div>
                          <h4 className="text-xl font-bold text-white uppercase border-b border-white/10 pb-2 mb-4 text-center">
                              {activeTournament.teams.find(t => t.id === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId)?.name}
                          </h4>
                          <div className="grid grid-cols-2 gap-2">
                              {activeTournament.teams.find(t => t.id === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId)?.players.map(p => {
                                   const matchPoints = liveMatch.sets.flatMap(s => s.history).filter(h => h.playerId === p.id && (h.type === 'attack' || h.type === 'block' || h.type === 'ace')).length;
                                   return (
                                      <button 
                                          key={p.id}
                                          onClick={() => handleConfirmMatchEnd(p.id)}
                                          className="bg-white/5 hover:bg-yellow-500/20 hover:border-yellow-500/50 border border-white/10 p-3 rounded flex flex-col items-center gap-1 transition group"
                                      >
                                          <span className="text-2xl font-black text-slate-700 group-hover:text-yellow-400 transition">#{p.number}</span>
                                          <span className="text-xs font-bold text-white uppercase truncate w-full text-center">{p.name}</span>
                                          <span className="text-[10px] bg-white/10 px-2 py-0.5 rounded text-slate-300 group-hover:bg-yellow-500 group-hover:text-black transition">{matchPoints} Pts</span>
                                      </button>
                                   );
                              })}
                          </div>
                      </div>

                      {/* Team B */}
                      <div>
                          <h4 className="text-xl font-bold text-white uppercase border-b border-white/10 pb-2 mb-4 text-center">
                              {activeTournament.teams.find(t => t.id === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId)?.name}
                          </h4>
                          <div className="grid grid-cols-2 gap-2">
                              {activeTournament.teams.find(t => t.id === activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId)?.players.map(p => {
                                   const matchPoints = liveMatch.sets.flatMap(s => s.history).filter(h => h.playerId === p.id && (h.type === 'attack' || h.type === 'block' || h.type === 'ace')).length;
                                   return (
                                      <button 
                                          key={p.id}
                                          onClick={() => handleConfirmMatchEnd(p.id)}
                                          className="bg-white/5 hover:bg-yellow-500/20 hover:border-yellow-500/50 border border-white/10 p-3 rounded flex flex-col items-center gap-1 transition group"
                                      >
                                          <span className="text-2xl font-black text-slate-700 group-hover:text-yellow-400 transition">#{p.number}</span>
                                          <span className="text-xs font-bold text-white uppercase truncate w-full text-center">{p.name}</span>
                                          <span className="text-[10px] bg-white/10 px-2 py-0.5 rounded text-slate-300 group-hover:bg-yellow-500 group-hover:text-black transition">{matchPoints} Pts</span>
                                      </button>
                                   );
                              })}
                          </div>
                      </div>
                  </div>

                  <div className="mt-8 flex justify-center gap-8">
                      <button onClick={() => handleConfirmMatchEnd(null)} className="text-slate-500 text-xs font-bold uppercase tracking-widest hover:text-white transition">
                          Finalizar sin MVP
                      </button>
                      <button onClick={() => setShowMvpModal(false)} className="text-red-500 text-xs font-bold uppercase tracking-widest hover:text-red-400 transition">
                          Cancelar
                      </button>
                  </div>
              </div>
          </div>
      )}

      {/* Edit Tournament Modal */}
      {showEditTourneyModal && (
          <div className="fixed inset-0 bg-black/90 z-[120] flex items-center justify-center p-3 sm:p-6 backdrop-blur-md overflow-y-auto">
              <div className="bg-vnl-panel border border-white/20 p-5 sm:p-6 w-full max-w-lg shadow-[0_0_50px_rgba(6,182,212,0.2)] rounded-2xl max-h-[92vh] overflow-y-auto">
                  <h3 className="text-xl font-black text-white uppercase italic tracking-tighter mb-6 border-b border-white/10 pb-2">Editar Torneo</h3>
                  <div className="space-y-4">
                      <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Nombre</label>
                          <input value={editTourneyData.name} onChange={e => setEditTourneyData({...editTourneyData, name: e.target.value})} className="w-full p-3 bg-black/40 border border-white/10 text-white font-bold focus:border-vnl-accent outline-none" />
                      </div>
                      
                      <div className="grid grid-cols-2 gap-4">
                          <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Formato</label>
                              <select 
                                value={editTourneyData.format} 
                                onChange={e => setEditTourneyData({...editTourneyData, format: e.target.value as any})} 
                                className="w-full p-3 bg-black/40 border border-white/10 text-white font-bold focus:border-vnl-accent outline-none"
                              >
                                  <option value="LEAGUE">Liga (Todos contra Todos)</option>
                                  <option value="GROUPS">Fase de Grupos</option>
                              </select>
                          </div>
                          <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Fase Final</label>
                              <select 
                                value={editTourneyData.knockout} 
                                onChange={e => setEditTourneyData({...editTourneyData, knockout: e.target.value as any})} 
                                className="w-full p-3 bg-black/40 border border-white/10 text-white font-bold focus:border-vnl-accent outline-none"
                              >
                                  <option value="SEMIS">Semifinal + Final (Top 4)</option>
                                  <option value="FINAL">Solo Final (Top 2)</option>
                                  <option value="NONE">Sin Fase Final</option>
                              </select>
                          </div>
                      </div>

                      <div className="grid grid-cols-2 gap-4">
                          <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Inicio</label>
                              <input type="date" value={editTourneyData.startDate} onChange={e => setEditTourneyData({...editTourneyData, startDate: e.target.value})} className="w-full p-3 bg-black/40 border border-white/10 text-white font-bold focus:border-vnl-accent outline-none" />
                          </div>
                          <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Fin</label>
                              <input type="date" value={editTourneyData.endDate} onChange={e => setEditTourneyData({...editTourneyData, endDate: e.target.value})} className="w-full p-3 bg-black/40 border border-white/10 text-white font-bold focus:border-vnl-accent outline-none" />
                          </div>
                      </div>
                      
                      <div className="bg-red-900/20 border border-red-500/30 p-3 rounded text-xs text-red-300 font-bold">
                          ⚠️ Advertencia: Cambiar el formato o las fechas regenerará todo el fixture y borrará los resultados existentes.
                      </div>

                      <button onClick={handleUpdateTournament} disabled={loading} className="w-full bg-vnl-accent hover:bg-cyan-400 text-black font-black py-3.5 rounded-xl uppercase tracking-widest text-xs shadow-lg transition mt-4 flex items-center justify-center gap-2 min-h-[44px]">
                          {loading ? 'Actualizando...' : 'Guardar Cambios'}
                      </button>
                      <button onClick={() => setShowEditTourneyModal(false)} className="w-full text-slate-400 text-xs font-bold uppercase tracking-widest hover:text-white transition py-2.5">Cancelar</button>
                  </div>
              </div>
          </div>
      )}

      {/* Create Tournament Modal */}
      {showCreateTourneyModal && (
          <div className="fixed inset-0 bg-black/90 z-[120] flex items-center justify-center p-3 sm:p-6 backdrop-blur-md overflow-y-auto">
              <div className="bg-vnl-panel border border-white/20 p-5 sm:p-6 w-full max-w-lg shadow-[0_0_50px_rgba(6,182,212,0.2)] rounded-2xl max-h-[92vh] overflow-y-auto">
                  <h3 className="text-xl font-black text-white uppercase italic tracking-tighter mb-6 border-b border-white/10 pb-2">Nuevo Torneo</h3>
                  <div className="space-y-4">
                      <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Nombre</label>
                          <input value={newTourneyData.name} onChange={e => setNewTourneyData({...newTourneyData, name: e.target.value})} className="w-full p-3 bg-black/40 border border-white/10 text-white font-bold focus:border-vnl-accent outline-none" placeholder="Ej: Copa Verano 2024" />
                      </div>
                      
                      {/* LOGO UPLOAD SECTION */}
                      <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Logo del Torneo (Opcional)</label>
                          <div className="flex gap-2 items-center">
                              <button
                                  type="button"
                                  onClick={() => setShowTourneyLogoModal(true)}
                                  className="flex-1 bg-black/40 hover:bg-white/5 border border-white/15 hover:border-vnl-accent rounded-xl p-3 flex items-center justify-center gap-2 transition group min-h-[46px]"
                              >
                                  <span className="text-xl">🏆</span>
                                  <span className="text-xs font-bold text-slate-300 group-hover:text-white uppercase tracking-wider">
                                      {newTourneyData.logoUrl ? 'Cambiar Logo' : 'Galería / Subir Logo'}
                                  </span>
                              </button>
                              
                              {newTourneyData.logoUrl && (
                                  <div className="w-14 h-14 bg-black/40 rounded-xl border border-white/10 flex items-center justify-center p-1 relative shrink-0">
                                      <img src={newTourneyData.logoUrl} className="max-w-full max-h-full object-contain" />
                                      <button 
                                          onClick={() => setNewTourneyData(prev => ({...prev, logoUrl: ''}))}
                                          className="absolute -top-1 -right-1 bg-red-600 text-white rounded-full w-5 h-5 flex items-center justify-center text-xs font-bold shadow-sm"
                                          title="Quitar logo"
                                      >
                                          ✕
                                      </button>
                                  </div>
                              )}
                          </div>
                      </div>

                      <div className="grid grid-cols-2 gap-4">
                          <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Formato</label>
                              <select 
                                value={newTourneyData.format} 
                                onChange={e => setNewTourneyData({...newTourneyData, format: e.target.value as 'LEAGUE' | 'GROUPS' | 'KNOCKOUT_4'})} 
                                className="w-full p-3 bg-black/40 border border-white/10 text-white font-bold focus:border-vnl-accent outline-none"
                              >
                                  <option value="LEAGUE">Liga (Todos contra Todos)</option>
                                  <option value="GROUPS">Fase de Grupos</option>
                                  <option value="KNOCKOUT_4">Eliminatoria (4 Equipos)</option>
                              </select>
                          </div>
                          <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Fase Final</label>
                              <select 
                                value={newTourneyData.knockout} 
                                onChange={e => setNewTourneyData({...newTourneyData, knockout: e.target.value as 'SEMIS' | 'FINAL' | 'NONE'})} 
                                className="w-full p-3 bg-black/40 border border-white/10 text-white font-bold focus:border-vnl-accent outline-none"
                              >
                                  <option value="SEMIS">Semifinal + Final (Top 4)</option>
                                  <option value="FINAL">Solo Final (Top 2)</option>
                                  <option value="NONE">Sin Fase Final</option>
                              </select>
                          </div>
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                          <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Inicio</label>
                              <input type="date" value={newTourneyData.startDate} onChange={e => setNewTourneyData({...newTourneyData, startDate: e.target.value})} className="w-full p-3 bg-black/40 border border-white/10 text-white font-bold focus:border-vnl-accent outline-none" />
                          </div>
                          <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Fin</label>
                              <input type="date" value={newTourneyData.endDate} onChange={e => setNewTourneyData({...newTourneyData, endDate: e.target.value})} className="w-full p-3 bg-black/40 border border-white/10 text-white font-bold focus:border-vnl-accent outline-none" />
                          </div>
                      </div>
                      <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Días de Partido (IA)</label>
                          <div className="flex flex-wrap gap-2">
                              {DAYS_OF_WEEK.map(day => (
                                  <button 
                                    key={day} 
                                    onClick={() => toggleDaySelection(day)}
                                    className={`px-3 py-1 rounded text-[10px] font-bold uppercase transition border ${newTourneyData.matchDays.includes(day) ? 'bg-vnl-accent text-black border-vnl-accent' : 'bg-black/40 text-slate-500 border-white/10 hover:border-white'}`}
                                  >
                                      {day.substring(0,3)}
                                  </button>
                              ))}
                          </div>
                      </div>
                      
                      {/* TEAM SELECTION */}
                      <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Equipos Participantes ({selectedTeamIds.length})</label>
                          <div className="grid grid-cols-2 gap-2 max-h-40 overflow-y-auto p-2 bg-black/20 rounded border border-white/5">
                              {registeredTeams.map(team => (
                                  <button
                                      key={team.id}
                                      onClick={() => toggleTeamSelection(team.id)}
                                      className={`flex items-center gap-2 p-2 rounded text-xs font-bold uppercase transition border ${selectedTeamIds.includes(team.id) ? 'bg-vnl-accent/20 text-vnl-accent border-vnl-accent' : 'bg-black/40 text-slate-500 border-white/10 hover:border-white/30'}`}
                                  >
                                      <div className={`w-3 h-3 rounded-full border ${selectedTeamIds.includes(team.id) ? 'bg-vnl-accent border-vnl-accent' : 'border-slate-500'}`}></div>
                                      <span className="truncate">{team.name}</span>
                                  </button>
                              ))}
                          </div>
                          {registeredTeams.length === 0 && <p className="text-xs text-red-400 mt-1">No hay equipos registrados.</p>}
                      </div>
                      <button onClick={handleCreateTournament} disabled={loading} className="w-full bg-vnl-accent hover:bg-cyan-400 text-black font-black py-4 uppercase tracking-widest text-sm shadow-lg transition mt-4 flex items-center justify-center gap-2">
                          {loading ? 'Generando Fixture...' : 'Crear & Generar Fixture'}
                      </button>
                      <button onClick={() => setShowCreateTourneyModal(false)} className="w-full text-slate-500 text-xs font-bold uppercase tracking-widest hover:text-white transition">Cancelar</button>
                  </div>
              </div>
          </div>
      )}

      {/* Match Config Modal (Pre-Match or Edit Rules) */}
      {showMatchConfigModal && activeTournament && (
          <div className="fixed inset-0 bg-black/90 z-[120] flex items-center justify-center p-3 sm:p-6 backdrop-blur-md overflow-y-auto">
              <div className="bg-vnl-panel border border-white/20 p-5 sm:p-6 w-full max-w-md shadow-2xl rounded-2xl max-h-[92vh] overflow-y-auto">
                  <h3 className="text-xl font-black text-white uppercase italic tracking-tighter mb-4">{isEditingRules ? 'Editar Reglas' : 'Configurar Partido'}</h3>
                  <div className="space-y-4">
                      <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Sets Máximos</label>
                          <div className="flex gap-2 bg-black/40 p-1 rounded-xl border border-white/10">
                              {[1, 3, 5].map(n => (
                                  <button key={n} onClick={() => setMatchConfig({...matchConfig, maxSets: n})} className={`flex-1 py-2.5 text-xs font-bold uppercase rounded-lg transition min-h-[40px] ${matchConfig.maxSets === n ? 'bg-vnl-accent text-black shadow' : 'text-slate-400 hover:text-white'}`}>{n} Sets</button>
                              ))}
                          </div>
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                          <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Puntos por Set</label>
                              <input type="number" value={matchConfig.pointsPerSet} onChange={e => setMatchConfig({...matchConfig, pointsPerSet: parseInt(e.target.value)})} className="w-full p-3 bg-black/40 border border-white/10 rounded-xl text-white font-bold text-center" />
                          </div>
                          <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Tie Break</label>
                              <input type="number" value={matchConfig.tieBreakPoints} onChange={e => setMatchConfig({...matchConfig, tieBreakPoints: parseInt(e.target.value)})} className="w-full p-3 bg-black/40 border border-white/10 rounded-xl text-white font-bold text-center" />
                          </div>
                      </div>
                      <button onClick={handleSaveConfig} className="w-full bg-green-600 hover:bg-green-500 text-white font-black py-3.5 rounded-xl uppercase tracking-widest text-xs shadow-lg transition mt-2 min-h-[44px]">
                          {isEditingRules ? 'Guardar Cambios' : 'CONFIRMAR INICIO'}
                      </button>
                      <button onClick={() => setShowMatchConfigModal(null)} className="w-full text-slate-400 text-xs font-bold uppercase tracking-widest hover:text-white transition py-2.5">Cancelar</button>
                  </div>
              </div>
          </div>
      )}

      {/* Substitution Modal */}
      {showSubModal && liveMatch && activeTournament && (
          <div className="fixed inset-0 bg-black/80 z-[120] flex items-center justify-center p-3 sm:p-6 backdrop-blur-sm overflow-y-auto">
              <div className="bg-vnl-panel border border-white/20 p-5 sm:p-6 w-full max-w-sm shadow-2xl rounded-2xl max-h-[92vh] overflow-y-auto">
                  <h3 className="text-lg font-black text-white uppercase italic tracking-tighter mb-4 text-center">Realizar Cambio</h3>
                  <div className="flex items-center justify-center gap-4 mb-6">
                       <div className="text-center">
                           <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Sale (#)</label>
                           <input 
                             type="number" 
                             value={subPlayerOutNum} 
                             onChange={e => setSubPlayerOutNum(e.target.value)} 
                             className="w-16 h-16 bg-red-900/20 border border-red-500/50 text-white font-black text-2xl text-center rounded focus:outline-none focus:border-red-500"
                             placeholder="OUT"
                           />
                       </div>
                       <span className="text-2xl text-slate-500">→</span>
                       <div className="text-center">
                           <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Entra (#)</label>
                           <input 
                             type="number" 
                             value={subPlayerInNum} 
                             onChange={e => setSubPlayerInNum(e.target.value)} 
                             className="w-16 h-16 bg-green-900/20 border border-green-500/50 text-white font-black text-2xl text-center rounded focus:outline-none focus:border-green-500"
                             placeholder="IN"
                           />
                       </div>
                  </div>
                  <div className="flex gap-2">
                      <button onClick={() => setShowSubModal(null)} className="flex-1 bg-white/10 hover:bg-white/20 text-white py-3 rounded text-xs font-bold uppercase">Cancelar</button>
                      <button onClick={handleConfirmSub} className="flex-1 bg-vnl-accent hover:bg-cyan-400 text-black py-3 rounded text-xs font-black uppercase shadow-[0_0_15px_rgba(6,182,212,0.3)]">Confirmar</button>
                  </div>
              </div>
          </div>
      )}
      
      {/* Rotation Editor Modal */}
      {showRotationModal && liveMatch && (
          <div className="fixed inset-0 bg-black/85 z-[120] flex items-center justify-center p-3 sm:p-6 backdrop-blur-md overflow-y-auto">
              <div className="bg-vnl-panel border border-white/20 p-5 sm:p-6 w-full max-w-md shadow-2xl rounded-2xl max-h-[92vh] overflow-y-auto">
                   <h3 className="text-lg font-black text-white uppercase italic tracking-tighter mb-4 text-center">Editar Rotación (P1 - P6)</h3>
                   <div className="grid grid-cols-3 gap-2.5 mb-6">
                       {[0, 1, 2, 3, 4, 5].map(i => (
                           <div key={i} className="text-center">
                               <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Pos {i+1}</label>
                               <input 
                                 type="number"
                                 value={rotationInput[i] || ''}
                                 onChange={e => {
                                     const newRot = [...rotationInput];
                                     newRot[i] = e.target.value;
                                     setRotationInput(newRot);
                                 }}
                                 className="w-full p-2.5 bg-black/40 border border-white/15 rounded-xl text-white font-bold text-center focus:border-vnl-accent outline-none text-base"
                               />
                           </div>
                       ))}
                   </div>
                   <div className="flex gap-2">
                      <button onClick={() => setShowRotationModal(null)} className="flex-1 bg-white/10 hover:bg-white/20 text-white py-3 rounded-xl text-xs font-bold uppercase min-h-[44px]">Cancelar</button>
                      <button onClick={handleUpdateRotation} className="flex-1 bg-vnl-accent hover:bg-cyan-400 text-black py-3 rounded-xl text-xs font-black uppercase shadow-[0_0_15px_rgba(6,182,212,0.3)] min-h-[44px]">Actualizar</button>
                   </div>
              </div>
          </div>
      )}

      {/* Player Profile Editor */}
      {editingPlayer && currentUser && (
          <ProfileEditor 
            player={editingPlayer} 
            currentUser={currentUser}
            onClose={() => setEditingPlayer(null)}
            onSave={(updated) => {
                updateTeams(prev => prev.map(t => {
                    const pIndex = (t.players || []).findIndex(p => p.id === updated.id);
                    if (pIndex !== -1) {
                        const newPlayers = [...t.players];
                        newPlayers[pIndex] = updated;
                        return { ...t, players: newPlayers };
                    }
                    return t;
                }));
                setEditingPlayer(null);
            }}
          />
      )}

      {/* LOCAL REFEREE ROTATION MODAL ONLY (Works even before match goes live, NEVER mutates TV broadcast) */}
      {showRefereeRotationModal && currentUser?.role === 'REFEREE' && (() => {
          let tA: Team | undefined;
          let tB: Team | undefined;
          let rotA: Player[] = [];
          let rotB: Player[] = [];
          let srvId: string | undefined;

          if (refereePreviewMatch) {
              tA = refereePreviewMatch.teamA;
              tB = refereePreviewMatch.teamB;
              rotA = refereePreviewMatch.rotationA;
              rotB = refereePreviewMatch.rotationB;
              srvId = refereePreviewMatch.servingTeamId;
          } else if (activeTournament && liveMatch) {
              const fixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
              tA = activeTournament.teams.find(t => t.id === fixture?.teamAId);
              tB = activeTournament.teams.find(t => t.id === fixture?.teamBId);
              rotA = Array.isArray(liveMatch.rotationA) ? liveMatch.rotationA : Object.values(liveMatch.rotationA || {});
              rotB = Array.isArray(liveMatch.rotationB) ? liveMatch.rotationB : Object.values(liveMatch.rotationB || {});
              srvId = liveMatch.servingTeamId;
          }

          if (!tA || !tB) return null;

          return (
            <RotationView 
              teamA={tA}
              teamB={tB}
              rotationA={rotA}
              rotationB={rotB}
              servingTeamId={srvId}
              initialTab={refereeRotationTab}
              onTabChange={setRefereeRotationTab}
              onClose={() => { setShowRefereeRotationModal(false); setRefereePreviewMatch(null); }}
            />
          );
      })()}

      {/* SCOREBOARD CONNECTION CODE MODAL (SOLO MARCADOR + SINCRONIZACIÓN CROSS-WEB) */}
      {showScoreSyncModal && liveMatch && (() => {
          const activeCode = liveMatch.tvSettings?.scoreSyncCode || '';
          const isSyncOn = Boolean(liveMatch.tvSettings?.scoreSyncActive && activeCode);
          const { currentOrigin, sharedOrigin, isDevPreview } = getShareableOrigins();
          const resolvedHost = scoreHostPeerId || (activeCode ? getActiveScoreHostPeerId(activeCode) : '');
          const hostQuery = resolvedHost ? `&host=${encodeURIComponent(resolvedHost)}` : '';
          const scoreShareUrl = activeCode ? `${sharedOrigin}/?syncScore=${encodeURIComponent(activeCode)}${hostQuery}` : '';
          const localScoreUrl = activeCode ? `${currentOrigin}/?syncScore=${encodeURIComponent(activeCode)}${hostQuery}` : '';
          const apiJsonUrl = activeCode ? `${sharedOrigin}/api/sync/score/${encodeURIComponent(activeCode)}` : '';
          const iframeCode = activeCode
              ? `<iframe src="${scoreShareUrl}" style="width:100%;height:340px;border:0;background:#060913;" allow="autoplay"></iframe>`
              : '';

          const publishNow = (codeToUse: string, matchObj: LiveMatchState, webhookOverride?: string) => {
              const payload = buildScoreSyncPayload(matchObj, codeToUse);
              publishScoreSync(codeToUse, payload, webhookOverride ?? matchObj.tvSettings?.scoreWebhookUrl)
                  .then((res) => {
                      if (res.hostPeerId) setScoreHostPeerId(res.hostPeerId);
                      setScoreSyncStatus({ ok: res.ok, at: new Date().toLocaleTimeString(), error: res.error });
                  })
                  .catch((err: any) => setScoreSyncStatus({ ok: false, at: new Date().toLocaleTimeString(), error: err?.message || 'Error' }));
          };

          const ensureCodeAndEnable = (forceNew = false, customCode?: string) => {
              const rawInput = (customCode || '').trim();
              const sanitizedCustom = rawInput ? sanitizeSyncCode(rawInput) : '';
              const isRawUrl = isHttpUrl(rawInput);
              const code = sanitizedCustom || ((!activeCode || forceNew) ? generateShortSyncCode('MRC') : activeCode);
              const nextWebhook = (isRawUrl && !sanitizedCustom) ? rawInput : liveMatch.tvSettings?.scoreWebhookUrl;
              const nextMatch: LiveMatchState = {
                  ...liveMatch,
                  tvSettings: {
                      ...(liveMatch.tvSettings || { style: 'horizontal' }),
                      scoreSyncCode: code,
                      scoreSyncActive: true,
                      ...(nextWebhook ? { scoreWebhookUrl: nextWebhook } : {}),
                  }
              };
              updateLiveMatch(() => nextMatch);
              publishNow(code, nextMatch, nextWebhook);
              if (rawInput) setCustomScoreCodeInput('');
          };

          const toggleSyncActive = () => {
              if (!activeCode) {
                  ensureCodeAndEnable(true);
                  return;
              }
              const nextActive = !liveMatch.tvSettings?.scoreSyncActive;
              const nextMatch: LiveMatchState = {
                  ...liveMatch,
                  tvSettings: {
                      ...(liveMatch.tvSettings || { style: 'horizontal' }),
                      scoreSyncActive: nextActive,
                  }
              };
              updateLiveMatch(() => nextMatch);
              if (nextActive) publishNow(activeCode, nextMatch);
          };

          const saveWebhookUrl = () => {
              const trimmed = scoreWebhookInput.trim();
              const nextMatch: LiveMatchState = {
                  ...liveMatch,
                  tvSettings: {
                      ...(liveMatch.tvSettings || { style: 'horizontal' }),
                      scoreWebhookUrl: trimmed || undefined,
                      scoreSyncCode: activeCode || generateShortSyncCode('MRC'),
                      scoreSyncActive: true,
                  }
              };
              updateLiveMatch(() => nextMatch);
              publishNow(nextMatch.tvSettings!.scoreSyncCode!, nextMatch, trimmed || undefined);
              setCopiedSyncToast(trimmed ? 'URL de envío guardada y sincronizada' : 'URL de envío eliminada');
              setTimeout(() => setCopiedSyncToast(null), 2200);
          };

          const handleCopy = (val: string, label: string) => {
              navigator.clipboard?.writeText(val).catch(() => {});
              setCopiedSyncToast(label);
              setTimeout(() => setCopiedSyncToast(null), 2200);
          };

          return (
              <div className="fixed inset-0 bg-black/85 z-[130] flex items-center justify-center p-3 sm:p-6 backdrop-blur-md overflow-y-auto">
                  <div className="bg-slate-900 border border-cyan-500/30 rounded-2xl w-full max-w-md p-5 sm:p-6 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
                      <div className="flex items-center justify-between border-b border-white/10 pb-3">
                          <div>
                              <h3 className="text-lg font-black text-white uppercase italic tracking-tight">🔗 Sincronizar Marcador</h3>
                              <p className="text-[11px] text-slate-400">Comparte solo el marcador en vivo hacia otra página web</p>
                          </div>
                          <button onClick={() => setShowScoreSyncModal(false)} className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 text-white font-bold">✕</button>
                      </div>

                      {!activeCode ? (
                          <div className="text-center py-4 space-y-4">
                              <p className="text-xs text-slate-300">Genera un código o pega el código / enlace de tu otra página para sincronizar solo el marcador.</p>
                              <button
                                  onClick={() => ensureCodeAndEnable(true)}
                                  className="w-full py-3.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black text-xs uppercase tracking-widest min-h-[46px]"
                              >
                                  ✨ Generar Código de Conexión
                              </button>
                              <div className="flex gap-2 pt-1">
                                  <input
                                      type="text"
                                      value={customScoreCodeInput}
                                      onChange={e => setCustomScoreCodeInput(e.target.value)}
                                      placeholder="Código (MRC-1234) o enlace web"
                                      className="flex-1 px-3 py-2 bg-black/60 border border-white/15 rounded-xl text-white text-xs font-mono outline-none focus:border-cyan-400"
                                  />
                                  <button
                                      type="button"
                                      onClick={() => ensureCodeAndEnable(false, customScoreCodeInput)}
                                      disabled={!sanitizeSyncCode(customScoreCodeInput) && !isHttpUrl(customScoreCodeInput)}
                                      className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-40 text-white text-xs font-bold uppercase"
                                  >
                                      Usar
                                  </button>
                              </div>
                          </div>
                      ) : (
                          <>
                              <div className="bg-black/50 border border-cyan-500/30 rounded-2xl p-4 flex items-center justify-between gap-3">
                                  <div>
                                      <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 block">Código de Conexión</span>
                                      <span className="text-3xl font-mono font-black text-cyan-300 tracking-widest select-all">{activeCode}</span>
                                  </div>
                                  <button
                                      onClick={toggleSyncActive}
                                      className={`px-3.5 py-2 rounded-xl text-xs font-black uppercase min-h-[40px] ${
                                          isSyncOn ? 'bg-emerald-500 text-slate-950' : 'bg-slate-700 text-slate-300'
                                      }`}
                                  >
                                      {isSyncOn ? '● En Vivo' : 'Pausado'}
                                  </button>
                              </div>

                              {isSyncOn && (
                                  <div className={`px-3 py-2 rounded-xl border text-[11px] font-bold flex items-center justify-between ${
                                      scoreSyncStatus?.ok
                                          ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                                          : scoreSyncStatus?.error
                                              ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                                              : 'bg-cyan-500/10 border-cyan-500/30 text-cyan-200'
                                  }`}>
                                      <span>
                                          {scoreSyncStatus?.ok
                                              ? `🟢 Transmitiendo en vivo (${scoreSyncStatus.at})`
                                              : scoreSyncStatus?.error
                                                  ? `⚠️ Error: ${scoreSyncStatus.error}`
                                                  : '⏳ Conectando marcación...'}
                                      </span>
                                      <button
                                          onClick={() => publishNow(activeCode, liveMatch)}
                                          className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] uppercase"
                                      >
                                          Reenviar
                                      </button>
                                  </div>
                              )}

                              <div className="grid grid-cols-2 gap-2">
                                  <button
                                      onClick={() => handleCopy(activeCode, 'Código copiado')}
                                      className="py-2.5 px-3 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-black uppercase min-h-[42px]"
                                  >
                                      📋 Copiar Código
                                  </button>
                                  <button
                                      onClick={() => ensureCodeAndEnable(true)}
                                      className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold uppercase min-h-[42px]"
                                  >
                                      🔄 Nuevo Código
                                  </button>
                              </div>

                              <div className="bg-black/40 border border-white/10 rounded-xl p-3 space-y-2.5">
                                  <div>
                                      <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-300 block mb-1">
                                          Enlace Directo (Solo Marcador)
                                      </span>
                                      <div className="flex gap-1.5">
                                          <input
                                              type="text"
                                              readOnly
                                              value={scoreShareUrl}
                                              className="flex-1 px-2.5 py-1.5 bg-black/60 border border-white/10 rounded-lg text-[11px] font-mono text-cyan-200 select-all"
                                          />
                                          <button
                                              type="button"
                                              onClick={() => handleCopy(scoreShareUrl, 'Enlace Solo Marcador copiado')}
                                              className="px-2.5 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 text-[10px] font-black uppercase shrink-0"
                                          >
                                              Copiar
                                          </button>
                                      </div>
                                  </div>

                                  <div>
                                      <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300 block mb-1">
                                          Insertar en Otra Página Web (&lt;iframe&gt;)
                                      </span>
                                      <div className="flex gap-1.5">
                                          <input
                                              type="text"
                                              readOnly
                                              value={iframeCode}
                                              className="flex-1 px-2.5 py-1.5 bg-black/60 border border-white/10 rounded-lg text-[10px] font-mono text-amber-200 select-all"
                                          />
                                          <button
                                              type="button"
                                              onClick={() => handleCopy(iframeCode, 'Código HTML iframe copiado')}
                                              className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-[10px] font-black uppercase shrink-0"
                                          >
                                              Copiar
                                          </button>
                                      </div>
                                  </div>

                                  <div>
                                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
                                          Endpoint JSON en Tiempo Real (API)
                                      </span>
                                      <div className="flex gap-1.5">
                                          <input
                                              type="text"
                                              readOnly
                                              value={apiJsonUrl}
                                              className="flex-1 px-2.5 py-1.5 bg-black/60 border border-white/10 rounded-lg text-[11px] font-mono text-emerald-200 select-all"
                                          />
                                          <button
                                              type="button"
                                              onClick={() => handleCopy(apiJsonUrl, 'URL API copiada')}
                                              className="px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 text-[10px] font-black uppercase shrink-0"
                                          >
                                              Copiar
                                          </button>
                                      </div>
                                  </div>
                              </div>

                              <div className="bg-black/30 border border-white/10 rounded-xl p-3 space-y-2">
                                  <div className="flex gap-1.5">
                                      <input
                                          type="text"
                                          value={customScoreCodeInput}
                                          onChange={e => setCustomScoreCodeInput(e.target.value)}
                                          placeholder="Usar código de otra página (ej: MRC-1234)"
                                          className="flex-1 px-2.5 py-1.5 bg-black/60 border border-white/10 rounded-lg text-white text-[11px] font-mono outline-none focus:border-cyan-400"
                                      />
                                      <button
                                          type="button"
                                          onClick={() => ensureCodeAndEnable(false, customScoreCodeInput)}
                                          disabled={!sanitizeSyncCode(customScoreCodeInput) && !isHttpUrl(customScoreCodeInput)}
                                          className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 text-white text-[10px] font-bold uppercase"
                                      >
                                          Conectar
                                      </button>
                                  </div>
                                  <div className="flex gap-1.5">
                                      <input
                                          type="url"
                                          value={scoreWebhookInput !== '' ? scoreWebhookInput : (liveMatch.tvSettings?.scoreWebhookUrl || '')}
                                          onChange={e => setScoreWebhookInput(e.target.value)}
                                          placeholder="URL receptora externa opcional (POST JSON)"
                                          className="flex-1 px-2.5 py-1.5 bg-black/60 border border-white/10 rounded-lg text-white text-[11px] font-mono outline-none focus:border-cyan-400"
                                      />
                                      <button
                                          type="button"
                                          onClick={saveWebhookUrl}
                                          className="px-3 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 text-[10px] font-bold uppercase"
                                      >
                                          Guardar
                                      </button>
                                  </div>
                              </div>

                              <div className="grid grid-cols-2 gap-2">
                                  <a
                                      href={isDevPreview ? localScoreUrl : scoreShareUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="py-2.5 px-3 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-100 text-xs font-bold uppercase text-center min-h-[42px] flex items-center justify-center"
                                  >
                                      ↗️ Abrir Solo Marcador
                                  </a>
                                  <button
                                      onClick={() => { setShowScoreSyncModal(false); setSyncedScoreViewCode(activeCode); }}
                                      className="py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-bold uppercase min-h-[42px]"
                                  >
                                      👁️ Vista Previa Aquí
                                  </button>
                              </div>

                              {copiedSyncToast && (
                                  <p className="text-center text-xs font-bold text-emerald-400">{copiedSyncToast}</p>
                              )}
                          </>
                      )}
                  </div>
              </div>
          );
      })()}

      {/* RULETA EN TV (DESACTIVADA POR DEFECTO, CON CONTROL EXPLÍCITO PARA ACTIVAR EN VIVO) */}
      {showRouletteModal && liveMatch && (() => {
          const curRoulette = liveMatch.tvSettings?.roulette;
          const eliminatedList = Array.isArray(curRoulette?.eliminated) ? curRoulette.eliminated : [];
          const bannerPos = curRoulette?.bannerPosition || 'bottom';
          const cropTop = Math.max(0, Math.min(45, Number(curRoulette?.cropTop || 0)));
          const cropBottom = Math.max(0, Math.min(45, Number(curRoulette?.cropBottom || 0)));
          const zoom = Math.max(1, Math.min(2.4, Number(curRoulette?.zoom || 1)));

          const updateRouletteState = (partial: Partial<RouletteState>) => {
              const now = Date.now();
              updateLiveMatch(prev => {
                  if (!prev) return null;
                  const latest = prev.tvSettings?.roulette;
                  const nextState: RouletteState = {
                      syncCode: latest?.syncCode,
                      externalUrl: latest?.externalUrl,
                      imageUrl: latest?.imageUrl,
                      frameAllowed: latest?.frameAllowed,
                      displayMode: latest?.displayMode || (latest?.externalUrl && latest?.frameAllowed !== false ? 'embed' : 'image'),
                      isVisibleOnTV: latest?.isVisibleOnTV ?? false,
                      title: '',
                      items: latest?.items || [],
                      selectedPerson: latest?.selectedPerson ?? null,
                      selectedStatus: latest?.selectedStatus ?? null,
                      eliminated: latest?.eliminated || [],
                      bannerPosition: latest?.bannerPosition || 'bottom',
                      cropTop: latest?.cropTop ?? 0,
                      cropBottom: latest?.cropBottom ?? 0,
                      zoom: latest?.zoom ?? 1,
                      isSpinning: latest?.isSpinning ?? false,
                      winner: latest?.winner ?? null,
                      explicitlyActivatedAt: latest?.explicitlyActivatedAt,
                      ...partial,
                      updatedAt: now,
                  };
                  if (nextState.syncCode) {
                      publishRouletteSync(nextState.syncCode, nextState).catch(() => {});
                  }
                  return {
                      ...prev,
                      tvSettings: {
                          ...(prev.tvSettings || { style: 'horizontal' }),
                          roulette: nextState,
                      }
                  };
              });
          };

          const handleFetchExternalRoulette = async (overrideUrl?: string) => {
              const raw = (overrideUrl ?? rouletteCodeInput).trim();
              if (!raw) {
                  setRouletteConnectError('Pega el enlace o código de la ruleta primero.');
                  return;
              }
              setRouletteConnectError(null);

              const extractedCode = extractSyncCodeFromUrl(raw);
              if (extractedCode && !isHttpUrl(raw)) {
                  updateRouletteState({
                      syncCode: extractedCode,
                      externalUrl: undefined,
                      displayMode: 'image',
                  });
                  return;
              }

              if (!isHttpUrl(raw)) {
                  setRouletteConnectError('Pega el enlace completo de la ruleta (ej: https://...)');
                  return;
              }

              setRouletteLoadingLink(true);
              try {
                  const res = await fetchExternalRouletteData(raw);
                  const manualImage = rouletteImageInput.trim();
                  const resolvedImage = manualImage || res.imageUrl || curRoulette?.imageUrl;
                  const frameOk = res.frameAllowed !== false;
                  const preferredMode: 'image' | 'embed' =
                      res.kind === 'image' ? 'image' : (frameOk ? 'embed' : (resolvedImage ? 'image' : 'embed'));

                  if (res.imageUrl && !manualImage) {
                      setRouletteImageInput(res.imageUrl);
                  }
                  if (!frameOk && !resolvedImage) {
                      setRouletteConnectError('Esa web restringe incrustación directa; si no se ve abajo, sube una imagen con 🖼️ Imagen.');
                  }
                  setRouletteSyncStatus('synced');
                  updateRouletteState({
                      syncCode: extractedCode || undefined,
                      externalUrl: raw,
                      imageUrl: resolvedImage,
                      frameAllowed: frameOk,
                      displayMode: preferredMode,
                      title: '',
                      items: res.items && res.items.length > 0 ? res.items : (curRoulette?.items || []),
                      selectedPerson: res.selectedPerson || curRoulette?.selectedPerson || null,
                      selectedStatus: res.selectedStatus || curRoulette?.selectedStatus || null,
                      eliminated: res.eliminated || curRoulette?.eliminated || [],
                      winner: res.winner ?? curRoulette?.winner ?? null,
                      isSpinning: Boolean(res.isSpinning),
                  });
              } catch {
                  setRouletteConnectError('No se pudo cargar el enlace externo. Verifica que sea una URL válida.');
              } finally {
                  setRouletteLoadingLink(false);
              }
          };

          const handleImageFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
              setRouletteConnectError(null);
              handleFileUpload(e, (compressedDataUrl) => {
                  setRouletteImageInput(compressedDataUrl);
                  updateRouletteState({
                      imageUrl: compressedDataUrl,
                      displayMode: 'image',
                  });
              });
              e.target.value = '';
          };

          const handleMarkSelected = (status: 'eliminado' | 'ganador', personOverride?: string) => {
              const name = (personOverride ?? roulettePersonInput).trim();
              if (!name) {
                  setRouletteConnectError('Escribe primero el nombre del elegido.');
                  return;
              }
              setRouletteConnectError(null);
              const nextElim = status === 'eliminado'
                  ? (eliminatedList.includes(name) ? eliminatedList : [...eliminatedList, name])
                  : eliminatedList;
              updateRouletteState({
                  selectedPerson: name,
                  selectedStatus: status,
                  eliminated: nextElim,
                  winner: status === 'ganador' ? name : curRoulette?.winner ?? null,
                  isSpinning: false,
              });
              if (!personOverride) setRoulettePersonInput('');
          };

          const handleClearRouletteSource = () => {
              setRouletteCodeInput('');
              setRouletteImageInput('');
              setRouletteConnectError(null);
              setShowRouletteCrop(false);
              setRouletteVisibilityOnTV(false);
              updateRouletteState({
                  syncCode: undefined,
                  externalUrl: undefined,
                  imageUrl: undefined,
                  displayMode: 'image',
                  items: [],
                  selectedPerson: null,
                  selectedStatus: null,
                  eliminated: [],
                  winner: null,
                  cropTop: 0,
                  cropBottom: 0,
                  zoom: 1,
                  isVisibleOnTV: false,
                  explicitlyActivatedAt: undefined,
              });
          };

          const hasRouletteSource = Boolean(curRoulette?.externalUrl || curRoulette?.imageUrl || curRoulette?.syncCode);
          const participantItems = Array.isArray(curRoulette?.items) ? curRoulette.items.filter(Boolean) : [];

          const ResultControlBar = (
              <div className="bg-black/60 border border-amber-500/25 rounded-xl p-3 space-y-2.5 shrink-0 relative z-20">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-black uppercase tracking-wider text-amber-300">
                          Elegido en la ruleta
                      </span>
                      <div className="flex items-center gap-1 bg-black/50 p-0.5 rounded-lg border border-white/10">
                          <button
                              type="button"
                              onClick={() => updateRouletteState({ bannerPosition: 'top' })}
                              className={`px-2.5 py-1 rounded-md text-[10px] font-black uppercase ${
                                  bannerPos === 'top' ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:text-white'
                              }`}
                          >
                              ↑ Arriba
                          </button>
                          <button
                              type="button"
                              onClick={() => updateRouletteState({ bannerPosition: 'bottom' })}
                              className={`px-2.5 py-1 rounded-md text-[10px] font-black uppercase ${
                                  bannerPos !== 'top' ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:text-white'
                              }`}
                          >
                              ↓ Abajo
                          </button>
                      </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                      <input
                          type="text"
                          value={roulettePersonInput}
                          onChange={e => { setRoulettePersonInput(e.target.value); setRouletteConnectError(null); }}
                          onKeyDown={e => {
                              if (e.key === 'Enter' && roulettePersonInput.trim()) {
                                  e.preventDefault();
                                  handleMarkSelected('eliminado');
                              }
                          }}
                          placeholder="Nombre elegido que salió..."
                          className="flex-1 min-w-[160px] px-3 py-2 bg-black/60 border border-white/15 rounded-xl text-white text-xs font-bold outline-none focus:border-amber-400"
                      />
                      <button
                          type="button"
                          onClick={() => handleMarkSelected('eliminado')}
                          className={`px-3 py-2 rounded-xl text-[11px] font-black uppercase min-h-[38px] transition ${
                              roulettePersonInput.trim()
                                  ? 'bg-rose-600 hover:bg-rose-500 text-white'
                                  : 'bg-rose-900/40 text-rose-200/70 hover:bg-rose-800/50'
                          }`}
                      >
                          ❌ Eliminado
                      </button>
                      <button
                          type="button"
                          onClick={() => handleMarkSelected('ganador')}
                          className={`px-3 py-2 rounded-xl text-[11px] font-black uppercase min-h-[38px] transition ${
                              roulettePersonInput.trim()
                                  ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                                  : 'bg-amber-500/30 text-amber-200/70 hover:bg-amber-500/45'
                          }`}
                      >
                          🏆 Ganador
                      </button>
                  </div>

                  {participantItems.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1 pt-1">
                          <span className="text-[10px] font-bold uppercase text-slate-400 mr-1">Lista:</span>
                          {participantItems.slice(0, 14).map((item, idx) => (
                              <button
                                  type="button"
                                  key={`${item}-${idx}`}
                                  onClick={() => setRoulettePersonInput(item)}
                                  className="px-2 py-0.5 rounded bg-white/10 hover:bg-amber-400/25 border border-white/10 text-[10px] font-bold text-slate-200"
                              >
                                  {item}
                              </button>
                          ))}
                      </div>
                  )}

                  {(curRoulette?.selectedPerson || curRoulette?.winner || eliminatedList.length > 0) && (
                      <div className="pt-2 border-t border-white/10 space-y-2">
                          {curRoulette?.selectedPerson && (
                              <div className={`px-3 py-2 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
                                  curRoulette.selectedStatus === 'eliminado'
                                      ? 'bg-rose-600/20 border-rose-400/60'
                                      : 'bg-amber-400/20 border-amber-300/70'
                              }`}>
                                  <div className="flex items-center gap-2 min-w-0">
                                      <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${
                                          curRoulette.selectedStatus === 'eliminado'
                                              ? 'bg-rose-600 text-white'
                                              : 'bg-amber-400 text-slate-950'
                                      }`}>
                                          {curRoulette.selectedStatus === 'eliminado' ? '✨ ELEGIDO • ❌ ELIMINADO' : '✨ ELEGIDO • 🏆 GANADOR'}
                                      </span>
                                      <span className="text-base sm:text-lg font-black uppercase text-white truncate">
                                          {curRoulette.selectedPerson}
                                      </span>
                                  </div>
                                  <button
                                      type="button"
                                      onClick={() => updateRouletteState({ selectedPerson: null, selectedStatus: null, eliminated: [], winner: null })}
                                      className="text-[10px] font-bold uppercase text-slate-300 hover:text-rose-300"
                                  >
                                      Limpiar
                                  </button>
                              </div>
                          )}
                          {eliminatedList.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1">
                                  <span className="text-[10px] font-bold uppercase text-rose-400 mr-1">Eliminados:</span>
                                  {eliminatedList.map((p, i) => (
                                      <span key={`${p}-${i}`} className="px-2 py-0.5 rounded bg-rose-950/60 border border-rose-500/30 text-[10px] font-bold text-rose-200 line-through">
                                          {i + 1}. {p}
                                      </span>
                                  ))}
                                  {!curRoulette?.selectedPerson && (
                                      <button
                                          type="button"
                                          onClick={() => updateRouletteState({ selectedPerson: null, selectedStatus: null, eliminated: [], winner: null })}
                                          className="ml-auto text-[10px] font-bold uppercase text-slate-400 hover:text-rose-300"
                                      >
                                          Limpiar
                                      </button>
                                  )}
                              </div>
                          )}
                      </div>
                  )}
              </div>
          );

          return (
              <div className="fixed inset-0 bg-black/85 z-[130] flex items-start sm:items-center justify-center p-2 sm:p-5 backdrop-blur-md overflow-y-auto">
                  <div className="bg-[#0a1324] border border-amber-400/50 rounded-2xl w-full max-w-3xl p-3.5 sm:p-5 shadow-2xl space-y-3 my-auto max-h-[92vh] overflow-y-auto flex flex-col relative">
                      {/* Barra superior de configuración */}
                      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 pb-3 shrink-0 relative z-20">
                          <span className="text-lg">🎡</span>
                          <input
                              type="url"
                              value={rouletteCodeInput}
                              onChange={e => { setRouletteCodeInput(e.target.value); setRouletteConnectError(null); }}
                              onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                      e.preventDefault();
                                      handleFetchExternalRoulette();
                                  }
                              }}
                              placeholder="Enlace de la ruleta (https://...)"
                              className="flex-1 min-w-[160px] px-3 py-2 bg-black/60 border border-white/15 rounded-xl text-white text-xs font-mono focus:border-amber-400 outline-none"
                          />
                          <button
                              type="button"
                              onClick={() => handleFetchExternalRoulette()}
                              disabled={rouletteLoadingLink}
                              className={`px-3 py-2 rounded-xl font-black text-xs uppercase shrink-0 min-h-[38px] transition ${
                                  rouletteCodeInput.trim()
                                      ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                                      : 'bg-amber-500/35 text-amber-100 hover:bg-amber-500/50'
                              }`}
                          >
                              {rouletteLoadingLink ? '...' : 'Traer'}
                          </button>
                          <label className="px-2.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold uppercase cursor-pointer shrink-0 min-h-[38px] inline-flex items-center">
                              🖼️ Imagen
                              <input type="file" accept="image/*" onChange={handleImageFileChange} className="hidden" />
                          </label>
                          <button
                              type="button"
                              onClick={() => {
                                  if (!hasRouletteSource) {
                                      setRouletteConnectError('Primero trae un enlace o sube una imagen de ruleta.');
                                      return;
                                  }
                                  setShowRouletteCrop(v => !v);
                              }}
                              className={`px-2.5 py-2 rounded-xl text-[11px] font-bold uppercase shrink-0 min-h-[38px] ${
                                  showRouletteCrop || cropTop > 0 || cropBottom > 0 || zoom > 1
                                      ? 'bg-amber-500/25 text-amber-200 border border-amber-400/40'
                                      : 'bg-white/10 text-slate-200 hover:bg-white/20'
                              }`}
                              title="Recortar títulos y botones para mostrar solo la ruleta"
                          >
                              ✂️ Enmarcar
                          </button>
                          <button
                              type="button"
                              onClick={() => {
                                  if (curRoulette?.isVisibleOnTV) {
                                      setRouletteVisibilityOnTV(false);
                                      return;
                                  }
                                  if (!hasRouletteSource) {
                                      setRouletteConnectError('Primero pega un enlace o sube una imagen de ruleta antes de activar en vivo.');
                                      return;
                                  }
                                  setRouletteConnectError(null);
                                  setRouletteVisibilityOnTV(true);
                              }}
                              className={`px-3 py-2 rounded-xl text-[11px] font-black uppercase min-h-[38px] shrink-0 transition ${
                                  curRoulette?.isVisibleOnTV
                                      ? 'bg-red-500/25 text-red-200 border border-red-500/40 hover:bg-red-500/40'
                                      : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                              }`}
                          >
                              {curRoulette?.isVisibleOnTV ? '⏹️ Desactivar En Vivo' : '📺 Activar En Vivo'}
                          </button>
                          {hasRouletteSource && (
                              <button
                                  type="button"
                                  onClick={handleClearRouletteSource}
                                  className="px-2.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/30 text-rose-200 border border-rose-500/30 text-[11px] font-bold uppercase min-h-[38px] shrink-0"
                                  title="Quitar ruleta actual"
                              >
                                  🗑️ Quitar
                              </button>
                          )}
                          <button type="button" onClick={() => setShowRouletteModal(false)} className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 text-white font-bold shrink-0">✕</button>
                      </div>

                      {showRouletteCrop && hasRouletteSource && (
                          <div className="bg-black/50 border border-amber-400/30 rounded-xl p-3 space-y-2 shrink-0 relative z-20">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-[10px] font-black uppercase tracking-wider text-amber-300">
                                      Recortar textos externos (solo ruleta en TV)
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                      <button
                                          type="button"
                                          onClick={() => updateRouletteState({ cropTop: 18, cropBottom: 24, zoom: 1.18 })}
                                          className="px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 text-[10px] font-black uppercase"
                                      >
                                          Ocultar títulos y botones
                                      </button>
                                      <button
                                          type="button"
                                          onClick={() => updateRouletteState({ cropTop: 0, cropBottom: 0, zoom: 1 })}
                                          className="px-2.5 py-1 rounded-lg bg-white/10 text-slate-300 text-[10px] font-bold uppercase"
                                      >
                                          Restablecer
                                      </button>
                                  </div>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[10px] text-slate-300">
                                  <label className="flex flex-col gap-1">
                                      <span>Arriba: {cropTop}%</span>
                                      <input
                                          type="range"
                                          min={0}
                                          max={40}
                                          value={cropTop}
                                          onChange={e => updateRouletteState({ cropTop: Number(e.target.value) })}
                                      />
                                  </label>
                                  <label className="flex flex-col gap-1">
                                      <span>Abajo: {cropBottom}%</span>
                                      <input
                                          type="range"
                                          min={0}
                                          max={40}
                                          value={cropBottom}
                                          onChange={e => updateRouletteState({ cropBottom: Number(e.target.value) })}
                                      />
                                  </label>
                                  <label className="flex flex-col gap-1">
                                      <span>Zoom: {zoom.toFixed(2)}x</span>
                                      <input
                                          type="range"
                                          min={1}
                                          max={2.2}
                                          step={0.05}
                                          value={zoom}
                                          onChange={e => updateRouletteState({ zoom: Number(e.target.value) })}
                                      />
                                  </label>
                              </div>
                          </div>
                      )}

                      {rouletteConnectError && (
                          <p className="text-[11px] text-rose-400 font-bold shrink-0">{rouletteConnectError}</p>
                      )}

                      {bannerPos === 'top' && ResultControlBar}

                      {/* Solo la Ruleta */}
                      <div className="bg-slate-950 border border-white/10 rounded-2xl overflow-hidden flex items-center justify-center relative shrink-0 min-h-[220px]">
                          {curRoulette?.displayMode === 'embed' && curRoulette?.externalUrl ? (
                              <div className="relative w-full h-[260px] sm:h-[360px] overflow-hidden">
                                  <iframe
                                      src={curRoulette.externalUrl}
                                      title="Ruleta"
                                      className="w-full bg-slate-950 border-0 absolute left-0 right-0"
                                      style={{
                                          height: `${100 + cropTop + cropBottom}%`,
                                          top: `-${cropTop}%`,
                                          transform: zoom > 1 ? `scale(${zoom})` : undefined,
                                          transformOrigin: 'center center',
                                      }}
                                      allow="autoplay; fullscreen; clipboard-read; clipboard-write"
                                  />
                              </div>
                          ) : curRoulette?.imageUrl ? (
                              <img
                                  src={curRoulette.imageUrl}
                                  alt="Ruleta"
                                  className="max-h-[340px] w-auto object-contain p-2 transition-transform"
                                  style={zoom > 1 ? { transform: `scale(${zoom})` } : undefined}
                              />
                          ) : (
                              <div className="p-8 text-center space-y-2">
                                  <div className="text-4xl">🎡</div>
                                  <p className="text-xs text-slate-400">Pega el enlace de la ruleta arriba o sube una imagen para previsualizarla.</p>
                              </div>
                          )}
                      </div>

                      {bannerPos !== 'top' && ResultControlBar}
                  </div>
              </div>
          );
      })()}

      {/* STREAM GUIDE MODAL */}
      <StreamGuideModal 
        isOpen={showStreamGuide} 
        onClose={() => setShowStreamGuide(false)} 
        matchUrl={window.location.href} 
      />

      {/* TEAM LOGO IMAGE PICKER MODAL */}
      <ImageSelectorModal
        isOpen={showTeamLogoModal}
        title="Escudo / Logo del Club"
        currentImage={newTeamLogo}
        targetType="team"
        onSelectImage={(url) => setNewTeamLogo(url)}
        onClose={() => setShowTeamLogoModal(false)}
      />

      {/* TOURNAMENT LOGO IMAGE PICKER MODAL */}
      <ImageSelectorModal
        isOpen={showTourneyLogoModal}
        title="Logo Oficial del Torneo"
        currentImage={newTourneyData.logoUrl}
        targetType="team"
        onSelectImage={(url) => setNewTourneyData(prev => ({ ...prev, logoUrl: url }))}
        onClose={() => setShowTourneyLogoModal(false)}
      />

    </Layout>
  );
};

export default App;