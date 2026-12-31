import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Layout, getRoleDisplayLabel } from './components/Layout';
import { Court } from './components/Court';
import { ScoreControl } from './components/ScoreControl';
import { Login } from './components/Login';
import TVOverlay from './components/TVOverlay';
import { VARTransmitter } from './components/VARTransmitter';
import { RotationView } from './components/RotationView';
import { ChallengeButtonsPanel } from './components/ChallengeButtonsPanel';
import { HighlightPickerModal } from './components/HighlightPickerModal';
import { UserManagement } from './components/UserManagement';
import { SetStatsModal } from './components/SetStatsModal';
import { CloudConfig } from './components/CloudConfig';
import { StandingsTable, sortGroupKeys } from './components/StandingsTable'; 
import { TopPlayers } from './components/TopPlayers'; 
import { TournamentBracket } from './components/TournamentBracket';
import { ProfileEditor } from './components/ProfileEditor';
import { StreamGuideModal } from './components/StreamGuideModal';
import { ImageSelectorModal } from './components/ImageSelectorModal';
import { BulkPlayerPhotosModal } from './components/BulkPlayerPhotosModal';
import { DailyFlyerModal } from './components/DailyFlyerModal';
import {
  getTeamPhotosKey,
  applyPhotoMapToTeam,
  mergePlayerPhotoFallback,
  stripInlinePlayerPhotos,
  withPlayerPhoto,
} from './utils/teamPhotos';
import { downloadPlayerCard } from './utils/playerCardExport';
import { 
  Tournament, Team, LiveMatchState, 
  Player, PlayerRole, PlayerStats, PointLogType, MatchSet, RequestItem, User, MatchConfig,
  createEmptyPlayerStats, isSemifinalOrFinalGroup
} from './types';
import {
  generateSmartFixture,
  generateBasicFixture,
  computeGroupSizes,
  formatGroupPreview,
  redistributeFixtureDates,
  buildTournamentPlanOptions,
  formatPerDayPlanPreview,
  formatKnockoutSchedulePreview,
  redistributeFixturesByMaxPerDay,
  buildAvailableDates,
  AutoStrategyId,
  TournamentPlan
} from './services/geminiService';
import { downloadFixtureImage, getSortedDayDates, sortFixturesForDay } from './utils/fixtureExport';
import { 
  initCloud, syncData, pushData, loadConfig, checkForSyncLink, resetCloudData,
  sanitizeSyncCode, extractSyncCodeFromUrl, isHttpUrl, getShareableOrigins,
  generateShortSyncCode
} from './services/cloud';

// --- HELPERS ---
const createEmptyPlayer = (id: string, number: number, role?: PlayerRole): Player => {
  return {
    id,
    name: `Jugador ${number}`,
    number,
    role: role || PlayerRole.OutsideHitter,
    isCaptain: false,
    stats: createEmptyPlayerStats(),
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

const toLocalDateInputString = (date: Date = new Date()): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const parseFixtureDate = (dateStr?: string): Date => {
  if (!dateStr) return new Date();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (match) {
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  const parsed = new Date(dateStr);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
};

const isKnockoutGroupName = (groupName?: string): boolean => {
  const normalized = (groupName || '').toLowerCase();
  return (
    normalized.includes('semifinal') ||
    normalized.includes('final') ||
    normalized.includes('cuarto') ||
    normalized.includes('tercer') ||
    normalized.includes('3er') ||
    normalized.includes('qf') ||
    normalized.includes('sf') ||
    normalized.includes('eliminatoria')
  );
};

export const App: React.FC = () => {
  // --- STATE ---
  const [vmixMode] = useState<'none' | 'overlay' | 'control'>(() => {
    if (typeof window === 'undefined') return 'none';
    const params = new URLSearchParams(window.location.search);
    const vmixParam = (params.get('vmix') || '').toLowerCase();
    if (vmixParam === 'overlay' || params.get('overlay') === '1' || Boolean(params.get('view'))) {
      return 'overlay';
    }
    if (vmixParam === 'control' || params.get('control') === '1') {
      return 'control';
    }
    return 'none';
  });
  const [vmixChroma] = useState<'none' | 'green' | 'magenta' | 'blue'>(() => {
    if (typeof window === 'undefined') return 'none';
    const params = new URLSearchParams(window.location.search);
    const c = (params.get('chroma') || '').toLowerCase();
    if (c === 'green' || c === 'magenta' || c === 'blue' || c === 'none') return c;
    return 'none';
  });
  const [vmixOrientation] = useState<'auto' | 'horizontal' | 'vertical'>(() => {
    if (typeof window === 'undefined') return 'auto';
    const params = new URLSearchParams(window.location.search);
    const o = (params.get('orientation') || '').toLowerCase();
    if (o === 'vertical' || o === 'horizontal') return o;
    return 'auto';
  });
  const vmixControlAutoOpenedRef = useRef(false);

  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const vmixParam = (params.get('vmix') || '').toLowerCase();
    const isAutoViewer =
      vmixParam === 'overlay' ||
      params.get('overlay') === '1' ||
      Boolean(params.get('view'));
    if (isAutoViewer) {
      return { id: 'guest-' + Date.now(), username: 'Espectador', role: 'VIEWER' };
    }
    return null;
  });

  // Apply true alpha transparency class on <html> for vMix/OBS Web Browser overlays
  useEffect(() => {
    if (vmixMode === 'overlay' && vmixChroma === 'none') {
      document.documentElement.classList.add('vmix-overlay');
      return () => {
        document.documentElement.classList.remove('vmix-overlay');
      };
    }
    document.documentElement.classList.remove('vmix-overlay');
    return undefined;
  }, [vmixMode, vmixChroma]);

  // Ensure cloud sync initializes immediately for auto-viewer vMix overlays
  useEffect(() => {
    if (vmixMode !== 'overlay') return;
    const saved = loadConfig();
    if (saved?.config) {
      initCloud(saved.config, saved.organizationId || '');
    }
  }, [vmixMode]);

  // Check for 'var' param in URL on mount
  useEffect(() => {
      const params = new URLSearchParams(window.location.search);
      const varParam = params.get('var') || params.get('var_code') || params.get('transmitter');
      if (varParam) {
          setIsTransmitterMode(true);
      }
  }, []);

  const isAdmin = currentUser?.role === 'ADMIN';
  const isClub = currentUser?.role === 'CLUB';
  const isTenantManager = isAdmin || isClub;
  const isMainReferee = currentUser?.role === 'MAIN_REFEREE';
  const isCoach = currentUser?.role === 'COACH_A' || currentUser?.role === 'COACH_B';
  const coachTeamId = isCoach ? currentUser?.linkedTeamId : undefined;
  
  // Navigation
  const [currentView, setCurrentView] = useState('home'); 
  
  // App Data State
  const [users, setUsers] = useState<User[]>([DEFAULT_ADMIN]);
  const clubOwnerIds = new Set(users.filter(u => u.role === 'CLUB').map(u => u.id));
  const currentTenantId = isClub ? currentUser?.id : currentUser?.ownerId;
  const isClubSubUser = Boolean(currentTenantId && clubOwnerIds.has(currentTenantId));
  const belongsToCurrentTenant = (ownerId?: string) => {
    if (isAdmin) return true;
    if (isClub) return ownerId === currentUser?.id;
    if (isClubSubUser) return ownerId === currentTenantId;
    // Legacy or Admin-created sub-users see all non-Club-owned records
    return !ownerId || !clubOwnerIds.has(ownerId);
  };
  const [siteLogoUrl, setSiteLogoUrl] = useState<string>(() => {
    try {
      return localStorage.getItem('vnl_site_logo') || '';
    } catch {
      return '';
    }
  });
  const [siteBgUrl, setSiteBgUrl] = useState<string>(() => {
    try {
      return localStorage.getItem('vnl_site_bg') || '';
    } catch {
      return '';
    }
  });
  const [clubLogoUrl, setClubLogoUrl] = useState<string>('');
  const [clubBgUrl, setClubBgUrl] = useState<string>('');
  const clubBrandingKey = isClub && currentUser?.id
    ? `clubBranding_${currentUser.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)}`
    : '';
  const displayLogoUrl = isClub ? (clubLogoUrl || siteLogoUrl) : siteLogoUrl;
  const displayBgUrl = isClub ? (clubBgUrl || siteBgUrl) : siteBgUrl;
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
  const registeredTeamsRef = useRef<Team[]>(registeredTeams);
  registeredTeamsRef.current = registeredTeams;
  const [teamPhotosByTeam, setTeamPhotosByTeam] = useState<Record<string, Record<string, string>>>({});
  const teamPhotosRef = useRef<Record<string, Record<string, string>>>({});
  teamPhotosRef.current = teamPhotosByTeam;
  const [bulkPhotoTeamId, setBulkPhotoTeamId] = useState<string | null>(null);
  const [teamsCupFilter, setTeamsCupFilter] = useState<'ACTIVE_CUP' | 'ALL'>('ACTIVE_CUP');
  const [addNewTeamToActiveCup, setAddNewTeamToActiveCup] = useState(true);
  
  // Tournament State
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [activeTournamentId, setActiveTournamentId] = useState<string | null>(null);
  
  const activeTournament = useMemo(() => {
    const raw = tournaments.find(t => t.id === activeTournamentId) || null;
    if (!raw) return null;
    if (registeredTeams.length === 0) return raw;
    return {
      ...raw,
      teams: (raw.teams || []).map(tm => {
        const full = registeredTeams.find(rt => rt.id === tm.id);
        if (!full) return tm;
        const players = (tm.players || []).map(p => {
          const normName = (p.name || '').trim().toLowerCase();
          const fullP = (full.players || []).find(
            fp =>
              fp.id === p.id ||
              (fp.number === p.number && (fp.name || '').trim().toLowerCase() === normName)
          );
          if (!fullP) return p;
          const photoUrl = fullP.profile?.photoUrl || p.profile?.photoUrl || '';
          if (!photoUrl && !fullP.profile) return p;
          return {
            ...p,
            profile: {
              ...(p.profile || {}),
              ...(fullP.profile || {}),
              photoUrl,
            } as Player['profile'],
          };
        });
        return {
          ...tm,
          logoUrl: tm.logoUrl || full.logoUrl,
          players: players.map(p => mergePlayerPhotoFallback(p, teamPhotosByTeam)),
        };
      }),
    };
  }, [tournaments, activeTournamentId, registeredTeams, teamPhotosByTeam]);
  const canManageTournament = (tourney?: Tournament | null) =>
    Boolean(isAdmin || (isClub && tourney && tourney.ownerId === currentUser?.id));
  const canManageActiveTournament = canManageTournament(activeTournament);
  const canEditTeam = (teamId: string) => {
    if (isAdmin) return true;
    if (isClub) {
      const team = registeredTeams.find(t => t.id === teamId);
      return Boolean(team && team.ownerId === currentUser?.id);
    }
    return Boolean(isCoach && coachTeamId && coachTeamId === teamId);
  };
  const canControlMatch = isAdmin || isMainReferee || (isClub && canManageActiveTournament);
  const scopedTeams = isAdmin ? registeredTeams : registeredTeams.filter(t => belongsToCurrentTenant(t.ownerId));
  const scopedTournaments = isAdmin ? tournaments : tournaments.filter(t => belongsToCurrentTenant(t.ownerId));

  const [liveMatch, setLiveMatch] = useState<LiveMatchState | null>(null);
  
  // UI States
  const [swapSides, setSwapSides] = useState(false);
  const [tvMode, setTvMode] = useState(false);
  const [isTransmitterMode, setIsTransmitterMode] = useState(false);
  const [showChallengesPanel, setShowChallengesPanel] = useState(false);
  const [showMatchupPanel, setShowMatchupPanel] = useState(false);
  const [showHighlightPicker, setShowHighlightPicker] = useState(false);
  const [showBracket, setShowBracket] = useState(false);
  const [fixtureGroupFilter, setFixtureGroupFilter] = useState<string>('ALL');
  const [fixtureEditMode, setFixtureEditMode] = useState<'none' | 'teams' | 'groups' | 'manual'>('none');
  const [groupEditorDraft, setGroupEditorDraft] = useState<Record<string, string[]>>({});
  const [groupEditorMode, setGroupEditorMode] = useState<'GROUPS_RR' | 'GROUPS_2M'>('GROUPS_RR');
  const [groupEditorNotice, setGroupEditorNotice] = useState<string | null>(null);
  const [confirmCustomGroupsRegen, setConfirmCustomGroupsRegen] = useState(false);
  const [confirmRandomDrawMode, setConfirmRandomDrawMode] = useState<'NONE' | 'AUTO' | 'LEAGUE' | 'GROUPS' | 'KNOCKOUT'>('NONE');
  const [showDailyFlyerModal, setShowDailyFlyerModal] = useState(false);
  const [fixtureMaxPerDayInput, setFixtureMaxPerDayInput] = useState<string>('');
  useEffect(() => {
    setFixtureMaxPerDayInput(
      activeTournament?.maxMatchesPerDay && activeTournament.maxMatchesPerDay >= 1
        ? String(activeTournament.maxMatchesPerDay)
        : ''
    );
  }, [activeTournament?.id, activeTournament?.maxMatchesPerDay]);
  useEffect(() => {
    setGroupEditorDraft({});
    setGroupEditorNotice(null);
    setConfirmCustomGroupsRegen(false);
    setFixtureEditMode(prev => (prev === 'groups' ? 'none' : prev));
  }, [activeTournament?.id]);
  const [confirmClearFixtures, setConfirmClearFixtures] = useState(false);
  const [confirmRemoveTeamId, setConfirmRemoveTeamId] = useState<string | null>(null);
  const [showResetStatsConfirm, setShowResetStatsConfirm] = useState(false);
  const [manualMatchDraft, setManualMatchDraft] = useState({
    teamAId: '',
    teamBId: '',
    group: 'Grupo A',
    customGroup: '',
    date: toLocalDateInputString(),
    time: '',
  });
  const [selectedMvpPlayerId, setSelectedMvpPlayerId] = useState<string | null>(null);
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
  const [isDownloadingFixture, setIsDownloadingFixture] = useState(false);
  const [newTourneyData, setNewTourneyData] = useState({
      name: '',
      startDate: toLocalDateInputString(),
      endDate: toLocalDateInputString(new Date(Date.now() + 2*24*60*60*1000)),
      logoUrl: '',
      secondaryLogoUrl: '',
      matchDays: [] as string[],
      format: 'AUTO' as 'AUTO' | 'LEAGUE' | 'GROUPS' | 'KNOCKOUT',
      knockout: 'SEMIS' as 'SEMIS' | 'FINAL' | 'NONE',
      courts: 1,
      planOverride: undefined as AutoStrategyId | undefined,
      matchesPerTeamPerDay: null as number | null,
      maxMatchesPerDay: null as number | null,
      groupCount: null as number | null,
      includeThirdPlace: false
  });
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>([]);
  
  // Modals
  const [showSubModal, setShowSubModal] = useState<{teamId: string} | null>(null);
  const [showRotationModal, setShowRotationModal] = useState<{teamId: string} | null>(null);
  const [showRefereeRotationModal, setShowRefereeRotationModal] = useState(false);
  const [refereeRotationTab, setRefereeRotationTab] = useState<'both' | 'teamA' | 'teamB'>('both');
  const [refereePreviewMatch, setRefereePreviewMatch] = useState<{ teamA: Team; teamB: Team; rotationA: Player[]; rotationB: Player[]; servingTeamId?: string } | null>(null);
  const [mobileMatchTab, setMobileMatchTab] = useState<'scoring' | 'tv' | 'courts'>('scoring');
  const [showCloudConfig, setShowCloudConfig] = useState(false);
  const [isCloudConnected, setIsCloudConnected] = useState(false);

  const [subPlayerOutNum, setSubPlayerOutNum] = useState('');
  const [subPlayerInNum, setSubPlayerInNum] = useState('');
  const [rotationInput, setRotationInput] = useState<string[]>(Array(6).fill(''));
  const [rotationError, setRotationError] = useState<string | null>(null);

  // New Team Form State
  const [newTeamName, setNewTeamName] = useState('');
  const [newTeamCoach, setNewTeamCoach] = useState('');
  const [newTeamLogo, setNewTeamLogo] = useState('');
  const [newTeamColor, setNewTeamColor] = useState('#1e3a8a');
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [showTeamLogoModal, setShowTeamLogoModal] = useState(false);
  const [tourneyLogoPickerTarget, setTourneyLogoPickerTarget] = useState<
    null | 'create_primary' | 'create_secondary' | 'edit_primary' | 'edit_secondary' | 'live_secondary'
  >(null);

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
              // Keep current non-guest user's permissions (e.g. allowedTournamentIds, linkedTeamId) synced live
              setCurrentUser(prev => {
                  if (!prev || prev.id.startsWith('guest-')) return prev;
                  const updated = loadedUsers.find(u => u.id === prev.id);
                  if (!updated) return prev;
                  const sameAccess =
                      JSON.stringify(prev.allowedTournamentIds) === JSON.stringify(updated.allowedTournamentIds) &&
                      prev.linkedTeamId === updated.linkedTeamId &&
                      prev.role === updated.role;
                  return sameAccess ? prev : { ...prev, ...updated };
              });
          } else {
              setUsers([DEFAULT_ADMIN]);
          }
      });
      const unsubSiteSettings = syncData<any>('siteSettings', (val) => {
          if (val && typeof val === 'object') {
              if (typeof val.logoUrl === 'string') {
                  setSiteLogoUrl(val.logoUrl);
                  try {
                      if (val.logoUrl) localStorage.setItem('vnl_site_logo', val.logoUrl);
                      else localStorage.removeItem('vnl_site_logo');
                  } catch {}
              }
              if (typeof val.bgUrl === 'string') {
                  setSiteBgUrl(val.bgUrl);
                  try {
                      if (val.bgUrl) localStorage.setItem('vnl_site_bg', val.bgUrl);
                      else localStorage.removeItem('vnl_site_bg');
                  } catch {}
              }
          }
      });
      const mergePlayerFromPool = (p: Player, fullP?: Player): Player => {
          if (!fullP) return p;
          return {
              ...p,
              name: fullP.name || p.name,
              number: typeof fullP.number === 'number' && !Number.isNaN(fullP.number) ? fullP.number : p.number,
              role: fullP.role || p.role,
              isCaptain: fullP.isCaptain ?? p.isCaptain,
              profile: fullP.profile
                  ? {
                        ...(p.profile || {}),
                        ...fullP.profile,
                        photoUrl: fullP.profile.photoUrl || p.profile?.photoUrl || '',
                    }
                  : p.profile,
          };
      };

      const findMatchingPoolPlayer = (p: Player, poolPlayers: Player[] = []): Player | undefined => {
          const byId = poolPlayers.find(fp => fp.id === p.id);
          if (byId) return byId;
          const normName = (p.name || '').trim().toLowerCase();
          if (!normName) return undefined;
          return poolPlayers.find(
              fp => fp.number === p.number && (fp.name || '').trim().toLowerCase() === normName
          );
      };

      const hydrateTeamVisuals = (team: Team, pool: Team[]): Team => {
          const full = pool.find(rt => rt.id === team.id);
          if (!full) return { ...team, players: team.players || [] };
          const players = (team.players || []).map(p => {
              const fullP = findMatchingPoolPlayer(p, full.players || []);
              return mergePlayerFromPool(p, fullP);
          });
          // Include any players newly added to the team in registeredTeams
          const existingIds = new Set(players.map(p => p.id));
          (full.players || []).forEach(fp => {
              if (!existingIds.has(fp.id)) players.push(fp);
          });
          return {
              ...team,
              logoUrl: team.logoUrl || full.logoUrl,
              players,
          };
      };

      const hydratePlayersFromPool = (players: Player[], pool: Team[]): Player[] => {
          if (pool.length === 0) return players;
          return players.map(p => {
              for (const tm of pool) {
                  const fullP = findMatchingPoolPlayer(p, tm.players || []);
                  if (fullP) {
                      return mergePlayerFromPool(p, fullP);
                  }
              }
              return p;
          });
      };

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
          const loaded = normalizeArray<Team>(val).map(team => {
              const base: Team = { ...team, players: team.players || [] };
              return applyPhotoMapToTeam(base, teamPhotosRef.current[team.id]);
          });
          registeredTeamsRef.current = loaded;
          setRegisteredTeams(loaded);
          // Backfill any previously hydrated tournaments/liveMatch with full-resolution logos & photos
          setTournaments(prev => prev.map(t => ({
              ...t,
              teams: (t.teams || []).map(tm => hydrateTeamVisuals(tm, loaded))
          })));
          setLiveMatch(prev => {
              if (!prev) return prev;
              const next: LiveMatchState = {
                  ...prev,
                  rotationA: hydratePlayersFromPool(prev.rotationA || [], loaded),
                  rotationB: hydratePlayersFromPool(prev.rotationB || [], loaded),
                  benchA: hydratePlayersFromPool(prev.benchA || [], loaded),
                  benchB: hydratePlayersFromPool(prev.benchB || [], loaded),
              };
              liveMatchRef.current = next;
              return next;
          });
          try {
              localStorage.setItem('vnl_registered_teams', JSON.stringify(loaded));
          } catch (e) {}
      });
      const getCurrentPool = (): Team[] => {
          if (registeredTeamsRef.current.length > 0) return registeredTeamsRef.current;
          try {
              const raw = localStorage.getItem('vnl_registered_teams');
              if (raw) {
                  const parsed = JSON.parse(raw);
                  if (Array.isArray(parsed)) return parsed;
              }
          } catch {}
          return [];
      };
      const unsubTourneys = syncData<any>('tournaments', (val) => {
          const pool = getCurrentPool();
          const loaded = normalizeArray<Tournament>(val).map(t => ({
              ...t,
              teams: (t.teams || []).map(tm => hydrateTeamVisuals(tm, pool)),
              fixtures: t.fixtures || []
          }));
          setTournaments(loaded);
      });
      const unsubLive = syncData<LiveMatchState | null>('liveMatch', (val) => {
          if (!val) {
              liveMatchRef.current = null;
              setLiveMatch(null);
              return;
          }
          const pool = getCurrentPool();
          const nextState: LiveMatchState = {
              ...val,
              rotationA: hydratePlayersFromPool(normalizeArray<Player>(val.rotationA), pool),
              rotationB: hydratePlayersFromPool(normalizeArray<Player>(val.rotationB), pool),
              benchA: hydratePlayersFromPool(normalizeArray<Player>(val.benchA), pool),
              benchB: hydratePlayersFromPool(normalizeArray<Player>(val.benchB), pool),
              sets: normalizeArray<MatchSet>(val.sets),
          };
          if (typeof val.tvSettings?.swapSides === 'boolean') {
              setSwapSides(val.tvSettings.swapSides);
          }
          liveMatchRef.current = nextState;
          setLiveMatch(nextState);
      });
      return () => { unsubUsers(); unsubSiteSettings(); unsubTeams(); unsubTourneys(); unsubLive(); };
  }, [isCloudConnected]);

  // --- PER-TEAM PLAYER PHOTO SHARD SYNC (bypasses single-doc 1 MiB limit across all participating teams) ---
  const teamPhotoIdsKey = useMemo(
    () =>
      registeredTeams
        .map(t => t.id)
        .filter(Boolean)
        .sort()
        .join('|'),
    [registeredTeams]
  );

  useEffect(() => {
    if (!isCloudConnected || !teamPhotoIdsKey) return;
    const teamIds = teamPhotoIdsKey.split('|').filter(Boolean);
    const unsubs = teamIds.map(teamId => {
      const shardKey = getTeamPhotosKey(teamId);
      return syncData<Record<string, string>>(shardKey, (val) => {
        if (!val || typeof val !== 'object' || Array.isArray(val)) return;
        const cleanMap: Record<string, string> = {};
        for (const [playerId, url] of Object.entries(val)) {
          if (typeof url === 'string' && url.trim().length > 0) {
            cleanMap[playerId] = url;
          }
        }
        const nextAll = { ...teamPhotosRef.current, [teamId]: cleanMap };
        teamPhotosRef.current = nextAll;
        setTeamPhotosByTeam(nextAll);

        setRegisteredTeams(prev => {
          let changed = false;
          const next = prev.map(tm => {
            if (tm.id !== teamId) return tm;
            const merged = applyPhotoMapToTeam(tm, cleanMap);
            if (merged !== tm) changed = true;
            return merged;
          });
          if (changed) registeredTeamsRef.current = next;
          return changed ? next : prev;
        });

        setTournaments(prev => {
          let anyChanged = false;
          const next = prev.map(t => {
            let tChanged = false;
            const nextTeams = (t.teams || []).map(tm => {
              if (tm.id !== teamId) return tm;
              const merged = applyPhotoMapToTeam(tm, cleanMap);
              if (merged !== tm) tChanged = true;
              return merged;
            });
            if (tChanged) anyChanged = true;
            return tChanged ? { ...t, teams: nextTeams } : t;
          });
          return anyChanged ? next : prev;
        });

        setLiveMatch(prev => {
          if (!prev) return prev;
          const patchList = (list: Player[]) => {
            let changed = false;
            const nextList = (list || []).map(p => {
              const url = cleanMap[p.id];
              if (typeof url === 'string' && url.length > 0 && url !== (p.profile?.photoUrl || '')) {
                changed = true;
                return withPlayerPhoto(p, url);
              }
              return p;
            });
            return { changed, nextList };
          };
          const rA = patchList(prev.rotationA);
          const rB = patchList(prev.rotationB);
          const bA = patchList(prev.benchA);
          const bB = patchList(prev.benchB);
          if (!rA.changed && !rB.changed && !bA.changed && !bB.changed) return prev;
          const next: LiveMatchState = {
            ...prev,
            rotationA: rA.nextList,
            rotationB: rB.nextList,
            benchA: bA.nextList,
            benchB: bB.nextList,
          };
          liveMatchRef.current = next;
          return next;
        });
      });
    });
    return () => {
      unsubs.forEach(fn => {
        try { fn(); } catch {}
      });
    };
  }, [isCloudConnected, teamPhotoIdsKey]);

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
      if (
          vmixMode === 'control' &&
          !vmixControlAutoOpenedRef.current &&
          currentUser &&
          currentUser.role !== 'VIEWER' &&
          liveMatch &&
          tournaments.length > 0
      ) {
          const foundT = tournaments.find(t => t.fixtures?.some(f => f.id === liveMatch.matchId));
          if (foundT) {
              setActiveTournamentId(foundT.id);
              setCurrentView('match');
              vmixControlAutoOpenedRef.current = true;
          }
      }
  }, [liveMatch, currentUser, tournaments, activeTournamentId, currentView, tvMode, vmixMode]);

  // --- ROLE & TOURNAMENT ACCESS GUARD ---
  useEffect(() => {
    if (!currentUser) return;
    if (currentView === 'users' && currentUser.role !== 'ADMIN' && currentUser.role !== 'CLUB') {
      setCurrentView('home');
      return;
    }
    if (!isAdmin && activeTournamentId && ['dashboard', 'fixture', 'standings', 'stats'].includes(currentView)) {
      const targetTourney = tournaments.find(t => t.id === activeTournamentId);
      if (!targetTourney || !belongsToCurrentTenant(targetTourney.ownerId)) {
        setActiveTournamentId(null);
        setCurrentView('lobby');
        return;
      }
      if (isCoach) {
        const allowed = Array.isArray(currentUser.allowedTournamentIds)
          ? currentUser.allowedTournamentIds.includes(activeTournamentId)
          : Boolean(coachTeamId && targetTourney.teams?.some(tm => tm.id === coachTeamId));
        if (!allowed) {
          setActiveTournamentId(null);
          setCurrentView('lobby');
        }
      }
    }
  }, [currentUser, currentView, isAdmin, isClub, isCoach, coachTeamId, activeTournamentId, tournaments, users]);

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


  // --- PER-CLUB BRANDING SYNC (isolated from global siteSettings) ---
  useEffect(() => {
    if (!clubBrandingKey) {
      setClubLogoUrl('');
      setClubBgUrl('');
      return;
    }
    try {
      setClubLogoUrl(localStorage.getItem(`vnl_${clubBrandingKey}_logo`) || '');
      setClubBgUrl(localStorage.getItem(`vnl_${clubBrandingKey}_bg`) || '');
    } catch {
      setClubLogoUrl('');
      setClubBgUrl('');
    }
    const unsubClubBranding = syncData<any>(clubBrandingKey, (val) => {
      if (val && typeof val === 'object') {
        if (typeof val.logoUrl === 'string') {
          setClubLogoUrl(val.logoUrl);
          try {
            if (val.logoUrl) localStorage.setItem(`vnl_${clubBrandingKey}_logo`, val.logoUrl);
            else localStorage.removeItem(`vnl_${clubBrandingKey}_logo`);
          } catch {}
        }
        if (typeof val.bgUrl === 'string') {
          setClubBgUrl(val.bgUrl);
          try {
            if (val.bgUrl) localStorage.setItem(`vnl_${clubBrandingKey}_bg`, val.bgUrl);
            else localStorage.removeItem(`vnl_${clubBrandingKey}_bg`);
          } catch {}
        }
      }
    });
    return () => {
      unsubClubBranding();
    };
  }, [clubBrandingKey]);

  // --- SYNC HELPERS ---
  const handleUpdateSiteLogo = (url: string) => {
      if (!isAdmin) return;
      setSiteLogoUrl(url);
      try {
          if (url) localStorage.setItem('vnl_site_logo', url);
          else localStorage.removeItem('vnl_site_logo');
      } catch {}
      pushData('siteSettings', { logoUrl: url, bgUrl: siteBgUrl });
  };
  const handleUpdateSiteBg = (url: string) => {
      if (!isAdmin) return;
      setSiteBgUrl(url);
      try {
          if (url) localStorage.setItem('vnl_site_bg', url);
          else localStorage.removeItem('vnl_site_bg');
      } catch {}
      pushData('siteSettings', { logoUrl: siteLogoUrl, bgUrl: url });
  };
  const handleUpdateClubLogo = (url: string) => {
      if (!isClub || !clubBrandingKey) return;
      setClubLogoUrl(url);
      try {
          if (url) localStorage.setItem(`vnl_${clubBrandingKey}_logo`, url);
          else localStorage.removeItem(`vnl_${clubBrandingKey}_logo`);
      } catch {}
      pushData(clubBrandingKey, { logoUrl: url, bgUrl: clubBgUrl });
  };
  const handleUpdateClubBg = (url: string) => {
      if (!isClub || !clubBrandingKey) return;
      setClubBgUrl(url);
      try {
          if (url) localStorage.setItem(`vnl_${clubBrandingKey}_bg`, url);
          else localStorage.removeItem(`vnl_${clubBrandingKey}_bg`);
      } catch {}
      pushData(clubBrandingKey, { logoUrl: clubLogoUrl, bgUrl: url });
  };
  const updateTeams = (newTeamsOrUpdater: Team[] | ((prev: Team[]) => Team[])) => {
      setRegisteredTeams(prev => {
          const nextTeams = typeof newTeamsOrUpdater === 'function' ? newTeamsOrUpdater(prev) : newTeamsOrUpdater;
          registeredTeamsRef.current = nextTeams;
          try {
              localStorage.setItem('vnl_registered_teams', JSON.stringify(nextTeams));
          } catch (e) {
              try {
                  localStorage.setItem('vnl_registered_teams', JSON.stringify(stripInlinePlayerPhotos(nextTeams)));
              } catch {
                  console.warn('Could not save teams to localStorage:', e);
              }
          }
          pushData('teams', nextTeams).catch(err => {
              console.error('Failed to sync teams to cloud:', err);
          });
          return nextTeams;
      });
  };
  const syncTeamPhotoShard = (teamId: string, photoUpdates: Record<string, string>) => {
      const shardKey = getTeamPhotosKey(teamId);
      const nextMap: Record<string, string> = { ...(teamPhotosRef.current[teamId] || {}) };
      for (const [playerId, url] of Object.entries(photoUpdates)) {
          if (typeof url === 'string' && url.trim().length > 0) {
              nextMap[playerId] = url;
          } else {
              delete nextMap[playerId];
          }
      }
      const nextAll = { ...teamPhotosRef.current, [teamId]: nextMap };
      teamPhotosRef.current = nextAll;
      setTeamPhotosByTeam(nextAll);
      pushData(shardKey, nextMap).catch(err => {
          console.error(`Failed to sync photos for team ${teamId}:`, err);
      });
  };
  const handleSaveTeamPhotosBatch = (teamId: string, photoUpdates: Record<string, string>) => {
      const entries = Object.entries(photoUpdates);
      if (entries.length === 0) return;

      // 1. Persist full photos into dedicated per-team shard (avoids 1 MiB single-doc overflow)
      syncTeamPhotoShard(teamId, photoUpdates);

      // 2. Update registeredTeams
      updateTeams(prev => prev.map(tm => {
          if (tm.id !== teamId) return tm;
          return {
              ...tm,
              players: (tm.players || []).map(p =>
                  p.id in photoUpdates ? withPlayerPhoto(p, photoUpdates[p.id] || '') : p
              ),
          };
      }));

      // 3. Propagate into tournaments
      const updatedTournaments = tournaments.map(tourney => {
          let changed = false;
          const nextTeams = (tourney.teams || []).map(tm => {
              if (tm.id !== teamId) return tm;
              const nextPlayers = (tm.players || []).map(p => {
                  if (!(p.id in photoUpdates)) return p;
                  changed = true;
                  return withPlayerPhoto(p, photoUpdates[p.id] || '');
              });
              return { ...tm, players: nextPlayers };
          });
          return changed ? { ...tourney, teams: nextTeams } : tourney;
      });
      if (updatedTournaments.some((t, i) => t !== tournaments[i])) {
          updateTournaments(updatedTournaments);
      }

      // 4. Propagate into liveMatch rotations & benches immediately
      if (liveMatchRef.current) {
          const patchList = (list: Player[]) => {
              let changed = false;
              const nextList = (list || []).map(p => {
                  if (!(p.id in photoUpdates)) return p;
                  changed = true;
                  return withPlayerPhoto(p, photoUpdates[p.id] || '');
              });
              return { changed, nextList };
          };
          const cur = liveMatchRef.current;
          const rA = patchList(cur.rotationA);
          const rB = patchList(cur.rotationB);
          const bA = patchList(cur.benchA);
          const bB = patchList(cur.benchB);
          if (rA.changed || rB.changed || bA.changed || bB.changed) {
              updateLiveMatch(prev =>
                  prev
                      ? {
                            ...prev,
                            rotationA: rA.nextList,
                            rotationB: rB.nextList,
                            benchA: bA.nextList,
                            benchB: bB.nextList,
                        }
                      : null
              );
          }
      }
  };
  const updateTournaments = (newTourneys: Tournament[]) => { setTournaments(newTourneys); pushData('tournaments', newTourneys); };
  const liveMatchRef = useRef<LiveMatchState | null>(null);
  liveMatchRef.current = liveMatch;
  const updateLiveMatch = (update: LiveMatchState | null | ((prev: LiveMatchState | null) => LiveMatchState | null)) => {
      const prev = liveMatchRef.current;
      const newVal = update instanceof Function ? update(prev) : update;
      liveMatchRef.current = newVal;
      setLiveMatch(newVal);
      pushData('liveMatch', newVal);
  };
  const effectiveSwapSides = Boolean(liveMatch?.tvSettings?.swapSides ?? swapSides);
  const handleToggleSwapSides = () => {
      const next = !effectiveSwapSides;
      setSwapSides(next);
      updateLiveMatch(prev => prev ? {
          ...prev,
          tvSettings: {
              ...(prev.tvSettings || { style: 'horizontal' }),
              swapSides: next,
          },
      } : null);
  };
  
  const handleAddTeam = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = newTeamName.trim();
    if (!trimmedName) return;
    
    if (editingTeamId) {
        if (!canEditTeam(editingTeamId)) return;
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
        // Also sync updated team metadata into tournaments so displays stay fresh
        const nextTournaments = tournaments.map(tourney => {
            let changed = false;
            const nextTeams = (tourney.teams || []).map(tm => {
                if (tm.id !== editingTeamId) return tm;
                changed = true;
                return {
                    ...tm,
                    name: trimmedName,
                    coachName: newTeamCoach.trim() || 'Sin entrenador',
                    logoUrl: newTeamLogo || tm.logoUrl,
                    color: newTeamColor || tm.color || '#1e3a8a'
                };
            });
            return changed ? { ...tourney, teams: nextTeams } : tourney;
        });
        if (nextTournaments.some((t, i) => t !== tournaments[i])) {
            updateTournaments(nextTournaments);
        }
        setEditingTeamId(null);
    } else {
        if (!isTenantManager) return;
        const newTeamId = `t-${Date.now()}`;
        const newTeam: Team = {
          id: newTeamId,
          ownerId: isClub ? currentUser?.id : undefined,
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
        const targetCup =
          activeTournament ||
          (liveMatchRef.current?.matchId
            ? scopedTournaments.find(t => (t.fixtures || []).some(f => f.id === liveMatchRef.current?.matchId))
            : null) ||
          null;
        if (teamsCupFilter === 'ACTIVE_CUP' && addNewTeamToActiveCup && targetCup && canManageTournament(targetCup)) {
            const nextTournaments = tournaments.map(tourney => {
                if (tourney.id !== targetCup.id) return tourney;
                if ((tourney.teams || []).some(tm => tm.id === newTeam.id)) return tourney;
                return { ...tourney, teams: [...(tourney.teams || []), newTeam] };
            });
            updateTournaments(nextTournaments);
        }
    }
    setNewTeamName(''); 
    setNewTeamCoach(''); 
    setNewTeamLogo('');
    setNewTeamColor('#1e3a8a');
  };

  const handleEditTeam = (team: Team) => {
    if (!canEditTeam(team.id)) return;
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
      const targetTeam = registeredTeams.find(t => t.id === teamId);
      if (!isAdmin && !(isClub && targetTeam && targetTeam.ownerId === currentUser?.id)) return;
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

  const handleAddUser = (user: User) => {
    setUsers(prev => {
      const next = [...prev, user];
      pushData('users', next);
      return next;
    });
  };
  const handleDeleteUser = (userId: string) => {
    setUsers(prev => {
      const next = prev.filter(u => u.id !== userId);
      pushData('users', next);
      return next;
    });
  };
  const handleUpdateUser = (updatedUser: User) => {
    setUsers(prev => {
      const next = prev.map(u => u.id === updatedUser.id ? updatedUser : u);
      pushData('users', next);
      return next;
    });
    if (currentUser && currentUser.id === updatedUser.id) {
      setCurrentUser(updatedUser);
    }
  };

  const handleResetTournamentStats = () => {
    if (!canManageActiveTournament || !activeTournament) return;
    const resetTeams = (activeTournament.teams || []).map(team => ({
      ...team,
      players: (team.players || []).map(player => ({
        ...player,
        stats: createEmptyPlayerStats(),
      })),
    }));
    updateActiveTournament({
      teams: resetTeams,
      semifinalPlayerStats: {},
    });
    setShowResetStatsConfirm(false);
  };

  const handleCreateTournament = async () => {
    try {
        if (!currentUser) return;
        if (selectedTeamIds.length < 2) { alert("Debes seleccionar al menos 2 equipos para el torneo."); return; }
        if (!newTourneyData.name.trim()) { alert("Ingresa un nombre para el torneo"); return; }

        setLoading(true);
        let fixtureData: { groups: any; fixtures: any[]; appliedPlan?: TournamentPlan; suggestedEndDate?: string } = { groups: {}, fixtures: [] };
        
        // Filter teams within current tenant scope and reset all player stats to 0 for the new tournament
        const tournamentTeams: Team[] = scopedTeams
          .filter(t => selectedTeamIds.includes(t.id))
          .map(t => ({
            ...t,
            players: (t.players || []).map(p => ({
              ...p,
              stats: createEmptyPlayerStats(),
            })),
          }));

        const normalizedStart = newTourneyData.startDate || toLocalDateInputString();
        const rawEnd = newTourneyData.endDate || normalizedStart;
        const normalizedEnd = rawEnd < normalizedStart ? normalizedStart : rawEnd;
        const sanitizedMaxPerDay =
          newTourneyData.maxMatchesPerDay && newTourneyData.maxMatchesPerDay >= 1
            ? Math.floor(newTourneyData.maxMatchesPerDay)
            : null;
        const sanitizedPerTeam =
          newTourneyData.matchesPerTeamPerDay && newTourneyData.matchesPerTeamPerDay >= 1
            ? Math.floor(newTourneyData.matchesPerTeamPerDay)
            : null;
        const passThirdPlace =
          newTourneyData.format === 'KNOCKOUT' || newTourneyData.knockout === 'SEMIS'
            ? newTourneyData.includeThirdPlace
            : undefined;

        const sanitizedGroupCount =
          newTourneyData.format === 'GROUPS' && newTourneyData.groupCount && newTourneyData.groupCount >= 1
            ? Math.min(tournamentTeams.length || 1, Math.floor(newTourneyData.groupCount))
            : null;
        try {
            fixtureData = await generateSmartFixture(
                tournamentTeams, 
                normalizedStart, 
                normalizedEnd,
                newTourneyData.matchDays,
                {
                  format: newTourneyData.format,
                  knockout: newTourneyData.knockout,
                  courts: newTourneyData.courts,
                  planOverride: newTourneyData.planOverride,
                  matchesPerTeamPerDay: (newTourneyData.format === 'GROUPS' || newTourneyData.format === 'LEAGUE') ? sanitizedPerTeam : null,
                  maxMatchesPerDay: sanitizedMaxPerDay,
                  groupCount: sanitizedGroupCount,
                  includeThirdPlace: passThirdPlace
                }
            );
        } catch (e) {
            console.error("Smart Fixture Generation Failed, forcing basic fallback", e);
            fixtureData = generateBasicFixture(
                tournamentTeams, 
                normalizedStart, 
                normalizedEnd, 
                newTourneyData.matchDays,
                {
                  format: newTourneyData.format,
                  knockout: newTourneyData.knockout,
                  courts: newTourneyData.courts,
                  planOverride: newTourneyData.planOverride,
                  matchesPerTeamPerDay: (newTourneyData.format === 'GROUPS' || newTourneyData.format === 'LEAGUE') ? sanitizedPerTeam : null,
                  maxMatchesPerDay: sanitizedMaxPerDay,
                  groupCount: sanitizedGroupCount,
                  includeThirdPlace: passThirdPlace
                }
            );
        } finally {
            const { groups, fixtures, appliedPlan, suggestedEndDate } = fixtureData;
            const resolvedFormat: 'LEAGUE' | 'GROUPS' | 'KNOCKOUT' = appliedPlan
              ? appliedPlan.effectiveFormat
              : newTourneyData.format === 'AUTO'
                ? 'GROUPS'
                : newTourneyData.format;
            const resolvedKnockout: 'SEMIS' | 'FINAL' | 'NONE' = appliedPlan
              ? appliedPlan.knockoutStage === 'NONE'
                ? 'NONE'
                : appliedPlan.knockoutStage === 'FINAL'
                  ? 'FINAL'
                  : 'SEMIS'
              : newTourneyData.knockout;
            const finalEndDate =
              suggestedEndDate && suggestedEndDate > normalizedEnd ? suggestedEndDate : normalizedEnd;
            
            const newTournament: Tournament = {
              id: `tourney-${Date.now()}`,
              ownerId: currentUser.id, 
              name: newTourneyData.name,
              logoUrl: newTourneyData.logoUrl,
              secondaryLogoUrl: newTourneyData.secondaryLogoUrl || undefined,
              emphasisLogos: [newTourneyData.logoUrl, newTourneyData.secondaryLogoUrl].filter(Boolean),
              startDate: normalizedStart,
              endDate: finalEndDate,
              teams: tournamentTeams,
              groups,
              format: resolvedFormat,
              knockout: resolvedKnockout,
              courts: newTourneyData.courts,
              matchesPerTeamPerDay: (resolvedFormat === 'GROUPS' || resolvedFormat === 'LEAGUE') ? sanitizedPerTeam : null,
              maxMatchesPerDay: sanitizedMaxPerDay,
              groupCount: resolvedFormat === 'GROUPS' ? sanitizedGroupCount : null,
              matchDays: [...newTourneyData.matchDays],
              includeThirdPlace: (resolvedFormat === 'KNOCKOUT' || resolvedKnockout === 'SEMIS') ? newTourneyData.includeThirdPlace : false,
              semifinalPlayerStats: {},
              semifinalTeamIds: [],
              fixtures: fixtures.map((f: any, i: number) => ({ ...f, id: `fix-${i}-${Date.now()}`, status: 'scheduled' }))
            };
            updateTournaments([...tournaments, newTournament]);
            setActiveTournamentId(newTournament.id);
            setFixtureGroupFilter('ALL');
            if (resolvedFormat === 'KNOCKOUT') {
              setShowBracket(true);
              setCurrentView('fixture');
            } else if (resolvedFormat === 'GROUPS') {
              setShowBracket(false);
              setCurrentView('dashboard');
            } else {
              setCurrentView('dashboard');
            }
            
            setShowCreateTourneyModal(false);
            
            setNewTourneyData({
                name: '',
                startDate: toLocalDateInputString(),
                endDate: toLocalDateInputString(new Date(Date.now() + 2*24*60*60*1000)),
                logoUrl: '',
                secondaryLogoUrl: '',
                matchDays: [],
                format: 'AUTO',
                knockout: 'SEMIS',
                courts: 1,
                planOverride: undefined,
                matchesPerTeamPerDay: null,
                maxMatchesPerDay: null,
                groupCount: null,
                includeThirdPlace: false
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

  const toggleEditDaySelection = (day: string) => {
      setEditTourneyData(prev => {
          const exists = prev.matchDays.includes(day);
          return {
              ...prev,
              matchDays: exists ? prev.matchDays.filter(d => d !== day) : [...prev.matchDays, day]
          };
      });
  };

  const handleDeleteTournament = async (id?: string) => {
      const targetId = id || activeTournamentId;
      const targetTourney = tournaments.find(t => t.id === targetId);
      if (!targetId || !canManageTournament(targetTourney)) return;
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
      updateLiveMatch(prev => prev ? { ...prev, servingTeamId: teamId } : null);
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

  const computeFinalMatchSummary = (matchObj: LiveMatchState) => {
      const sets = [...(matchObj.sets || [])];
      let winsA = sets.filter(s => s.scoreA > s.scoreB).length;
      let winsB = sets.filter(s => s.scoreB > s.scoreA).length;
      // Fallback if match is ended manually before closing the first set
      if (winsA === 0 && winsB === 0 && (matchObj.scoreA > 0 || matchObj.scoreB > 0)) {
          if (matchObj.scoreA > matchObj.scoreB) winsA = 1;
          else if (matchObj.scoreB > matchObj.scoreA) winsB = 1;
      }
      return { sets, winsA, winsB, resultString: `${winsA}-${winsB}` };
  };

  const getPlayerMatchStats = (matchObj: LiveMatchState, playerId: string) => {
      const allHistory = (matchObj.sets || []).flatMap(s => s.history || []);
      const actions = allHistory.filter(h => h.playerId === playerId);
      const points = actions.filter(h => h.type === 'attack' || h.type === 'block' || h.type === 'ace').length;
      const aces = actions.filter(h => h.type === 'ace').length;
      const blocks = actions.filter(h => h.type === 'block').length;
      return { points, aces, blocks, totalActions: actions.length };
  };

  const handleOpenMvpSelection = () => {
      if (!liveMatch || !activeTournament || !canControlMatch) return;
      // Default selection to highest scorer across both teams
      const fixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
      const tA = activeTournament.teams.find(t => t.id === fixture?.teamAId);
      const tB = activeTournament.teams.find(t => t.id === fixture?.teamBId);
      const allPlayers = [...(tA?.players || []), ...(tB?.players || [])];
      let topPlayerId: string | null = liveMatch.tvSettings?.mvpAward?.playerId || null;
      if (!topPlayerId && allPlayers.length > 0) {
          let bestPts = -1;
          for (const p of allPlayers) {
              const pts = getPlayerMatchStats(liveMatch, p.id).points;
              if (pts > bestPts) {
                  bestPts = pts;
                  topPlayerId = p.id;
              }
          }
      }
      setSelectedMvpPlayerId(topPlayerId);
      setShowMvpModal(true);
  };

  const handleShowMvpAwardOnTV = (mvpPlayerId: string) => {
      if (!liveMatch || !activeTournament) return;
      const fixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
      const tA = activeTournament.teams.find(t => t.id === fixture?.teamAId);
      const tB = activeTournament.teams.find(t => t.id === fixture?.teamBId);
      const mvpTeam =
        tA?.players?.some(p => p.id === mvpPlayerId) ? tA :
        tB?.players?.some(p => p.id === mvpPlayerId) ? tB : null;
      const player = mvpTeam?.players?.find(p => p.id === mvpPlayerId);
      if (!mvpTeam || !player) return;

      const stats = getPlayerMatchStats(liveMatch, player.id);
      const { resultString } = computeFinalMatchSummary(liveMatch);

      updateLiveMatch(prev => prev ? {
          ...prev,
          tvSettings: {
              ...(prev.tvSettings || { style: 'horizontal' }),
              mvpAward: {
                  isActive: true,
                  playerId: player.id,
                  playerName: player.name,
                  playerNumber: player.number,
                  playerRole: player.role,
                  teamId: mvpTeam.id,
                  teamName: mvpTeam.name,
                  teamColor: mvpTeam.color,
                  teamLogoUrl: mvpTeam.logoUrl,
                  points: stats.points,
                  aces: stats.aces,
                  blocks: stats.blocks,
                  resultString,
                  tournamentName: activeTournament.name,
                  tournamentLogoUrl: activeTournament.logoUrl,
                  updatedAt: Date.now(),
              },
          },
      } : null);

      setSelectedMvpPlayerId(player.id);
      setShowMvpModal(false);
      setTvMode(true);
  };

  const findNextReadyFixture = (
      fixturesList: NonNullable<Tournament['fixtures']>,
      finishedMatchId: string,
      teamsList: Team[]
  ) => {
      const isReady = (f: NonNullable<Tournament['fixtures']>[number]) =>
        f.id !== finishedMatchId &&
        f.status !== 'finished' &&
        Boolean(f.teamAId && f.teamBId) &&
        !f.teamAId.startsWith('PLACEHOLDER') &&
        !f.teamBId.startsWith('PLACEHOLDER') &&
        teamsList.some(t => t.id === f.teamAId) &&
        teamsList.some(t => t.id === f.teamBId);

      // Prefer any match already marked live
      const alreadyLive = fixturesList.find(f => f.status === 'live' && isReady(f));
      if (alreadyLive) return alreadyLive;

      // Otherwise look after the current fixture index, then wrap around
      const currentIdx = fixturesList.findIndex(f => f.id === finishedMatchId);
      if (currentIdx >= 0) {
          for (let i = currentIdx + 1; i < fixturesList.length; i++) {
              if (isReady(fixturesList[i])) return fixturesList[i];
          }
          for (let i = 0; i < currentIdx; i++) {
              if (isReady(fixturesList[i])) return fixturesList[i];
          }
      }
      return fixturesList.find(isReady) || null;
  };

  const handleConfirmMatchEnd = (mvpPlayerId: string | null, goToNextLive: boolean = true) => {
      if (!liveMatch || !activeTournament) return;
      
      const { sets, winsA, winsB, resultString } = computeFinalMatchSummary(liveMatch);
      const fixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
      
      let updatedFixtures = activeTournament.fixtures || [];

      if (fixture) {
          const winnerId = winsA > winsB ? fixture.teamAId : (winsB > winsA ? fixture.teamBId : undefined);
          const loserId =
            winnerId === fixture.teamAId
              ? fixture.teamBId
              : winnerId === fixture.teamBId
                ? fixture.teamAId
                : undefined;

          updatedFixtures = (activeTournament.fixtures || []).map(f =>
              f.id === liveMatch.matchId
                  ? { ...f, status: 'finished' as const, winnerId, resultString }
                  : f
          );

          // Automatically advance winner/loser inside elimination bracket placeholders
          if (winnerId && isKnockoutGroupName(fixture.group)) {
            const gLower = (fixture.group || '').toLowerCase();
            const sameRound = updatedFixtures.filter(
              f => (f.group || '').toLowerCase() === gLower
            );
            const idxInRound = sameRound.findIndex(f => f.id === fixture.id);
            if (idxInRound >= 0) {
              const replacePlaceholder = (token: string, realId: string) => {
                updatedFixtures = updatedFixtures.map(f => {
                  if (f.status === 'finished') return f;
                  return {
                    ...f,
                    teamAId: f.teamAId === token ? realId : f.teamAId,
                    teamBId: f.teamBId === token ? realId : f.teamBId,
                  };
                });
              };
              if (gLower.includes('octavo') || gLower === 'r16') {
                replacePlaceholder(`PLACEHOLDER_OF${idxInRound + 1}_W`, winnerId);
              } else if (gLower.includes('cuarto') || gLower === 'qf') {
                replacePlaceholder(`PLACEHOLDER_QF${idxInRound + 1}_W`, winnerId);
              } else if (gLower.includes('semi') || gLower === 'sf') {
                replacePlaceholder(idxInRound === 0 ? 'PLACEHOLDER_FINAL_A' : 'PLACEHOLDER_FINAL_B', winnerId);
                if (loserId) {
                  replacePlaceholder(idxInRound === 0 ? 'PLACEHOLDER_3RD_A' : 'PLACEHOLDER_3RD_B', loserId);
                }
              }
            }
          }
      }

      const allHistory = sets.flatMap(s => s.history || []);
      const isSemiMatch = Boolean(fixture && isSemifinalOrFinalGroup(fixture.group));
      const matchTeamIds = new Set<string>(
        [fixture?.teamAId, fixture?.teamBId].filter(
          (id): id is string => Boolean(id && !id.startsWith('PLACEHOLDER'))
        )
      );

      const applyPlayerStatsToTeams = (teamsList: Team[]) =>
          teamsList.map(team => {
              const playedThisMatch = matchTeamIds.has(team.id);
              const updatedPlayers = (team.players || []).map(player => {
                  const playerActions = allHistory.filter(h => h.playerId === player.id);
                  const points = playerActions.filter(h => h.type === 'attack' || h.type === 'block' || h.type === 'ace').length;
                  const aces = playerActions.filter(h => h.type === 'ace').length;
                  const blocks = playerActions.filter(h => h.type === 'block').length;
                  const yellowCards = playerActions.filter(h => h.type === 'yellow_card').length;
                  const redCards = playerActions.filter(h => h.type === 'red_card').length;
                  const setterPlays = playerActions.filter(h => h.type === 'setter_play').length;
                  const liberoReceptions = playerActions.filter(h => h.type === 'libero_reception').length;
                  const liberoDigs = playerActions.filter(h => h.type === 'libero_dig').length;
                  const isMvp = player.id === mvpPlayerId;

                  if (playedThisMatch || points > 0 || playerActions.length > 0 || isMvp) {
                      return {
                          ...player,
                          stats: {
                              ...player.stats,
                              matchesPlayed: (player.stats?.matchesPlayed || 0) + (playedThisMatch ? 1 : 0),
                              points: (player.stats?.points || 0) + points,
                              aces: (player.stats?.aces || 0) + aces,
                              blocks: (player.stats?.blocks || 0) + blocks,
                              mvps: (player.stats?.mvps || 0) + (isMvp ? 1 : 0),
                              yellowCards: (player.stats?.yellowCards || 0) + yellowCards,
                              redCards: (player.stats?.redCards || 0) + redCards,
                              setterPlays: (player.stats?.setterPlays || 0) + setterPlays,
                              liberoReceptions: (player.stats?.liberoReceptions || 0) + liberoReceptions,
                              liberoDigs: (player.stats?.liberoDigs || 0) + liberoDigs,
                          }
                      };
                  }
                  return player;
              });
              return { ...team, players: updatedPlayers };
          });

      // Update global teams pool
      const updatedGlobalTeams = applyPlayerStatsToTeams(registeredTeams);
      updateTeams(updatedGlobalTeams);

      // Only update teams belonging to this tournament (never re-add removed teams!)
      const updatedTournamentTeams = applyPlayerStatsToTeams(activeTournament.teams || []);

      // Update separate Semifinal+ reset statistics when match is in Semifinals / 3rd / Final
      let nextSemiStats: Record<string, PlayerStats> = { ...(activeTournament.semifinalPlayerStats || {}) };
      const semiTeamSet = new Set<string>(activeTournament.semifinalTeamIds || []);
      if (isSemiMatch) {
          matchTeamIds.forEach(id => semiTeamSet.add(id));
          updatedTournamentTeams
            .filter(tm => matchTeamIds.has(tm.id))
            .forEach(tm => {
                (tm.players || []).forEach(player => {
                    const playerActions = allHistory.filter(h => h.playerId === player.id);
                    const points = playerActions.filter(h => h.type === 'attack' || h.type === 'block' || h.type === 'ace').length;
                    const aces = playerActions.filter(h => h.type === 'ace').length;
                    const blocks = playerActions.filter(h => h.type === 'block').length;
                    const yellowCards = playerActions.filter(h => h.type === 'yellow_card').length;
                    const redCards = playerActions.filter(h => h.type === 'red_card').length;
                    const setterPlays = playerActions.filter(h => h.type === 'setter_play').length;
                    const liberoReceptions = playerActions.filter(h => h.type === 'libero_reception').length;
                    const liberoDigs = playerActions.filter(h => h.type === 'libero_dig').length;
                    const isMvp = player.id === mvpPlayerId;
                    const prevS = nextSemiStats[player.id] || createEmptyPlayerStats();
                    nextSemiStats[player.id] = {
                        ...prevS,
                        matchesPlayed: (prevS.matchesPlayed || 0) + 1,
                        points: (prevS.points || 0) + points,
                        aces: (prevS.aces || 0) + aces,
                        blocks: (prevS.blocks || 0) + blocks,
                        mvps: (prevS.mvps || 0) + (isMvp ? 1 : 0),
                        yellowCards: (prevS.yellowCards || 0) + yellowCards,
                        redCards: (prevS.redCards || 0) + redCards,
                        setterPlays: (prevS.setterPlays || 0) + setterPlays,
                        liberoReceptions: (prevS.liberoReceptions || 0) + liberoReceptions,
                        liberoDigs: (prevS.liberoDigs || 0) + liberoDigs,
                    };
                });
            });
      }
      const nextSemiTeamIds = Array.from(semiTeamSet);

      // Check for the next ready match so we can seamlessly continue live
      const nextFixture = goToNextLive
        ? findNextReadyFixture(updatedFixtures, liveMatch.matchId, updatedTournamentTeams)
        : null;

      if (nextFixture) {
          const nextTeamA = updatedTournamentTeams.find(t => t.id === nextFixture.teamAId);
          const nextTeamB = updatedTournamentTeams.find(t => t.id === nextFixture.teamBId);
          if (nextTeamA && nextTeamB) {
              const fixturesWithNextLive = updatedFixtures.map(f =>
                f.id === nextFixture.id ? { ...f, status: 'live' as const } : f
              );

              // Atomic update: mark current finished, advance bracket, save MVP/stats, mark next live
              updateActiveTournament({
                fixtures: fixturesWithNextLive,
                teams: updatedTournamentTeams,
                semifinalPlayerStats: nextSemiStats,
                semifinalTeamIds: nextSemiTeamIds,
              });

              const initialSet: MatchSet = { scoreA: 0, scoreB: 0, history: [], durationMinutes: 0 };
              const rotationA = (nextTeamA.players || []).slice(0, 6);
              const rotationB = (nextTeamB.players || []).slice(0, 6);
              const prevTv = liveMatch.tvSettings || { style: 'horizontal' as const };

              updateLiveMatch({
                matchId: nextFixture.id,
                config: liveMatch.config || matchConfig,
                status: 'warmup',
                currentSet: 1,
                sets: [initialSet],
                rotationA,
                rotationB,
                benchA: (nextTeamA.players || []).filter(p => !rotationA.find(r => r.id === p.id)),
                benchB: (nextTeamB.players || []).filter(p => !rotationB.find(r => r.id === p.id)),
                servingTeamId: nextTeamA.id,
                scoreA: 0,
                scoreB: 0,
                timeoutsA: 0,
                timeoutsB: 0,
                substitutionsA: 0,
                substitutionsB: 0,
                requests: [],
                tvSettings: {
                  ...prevTv,
                  halftimeActive: false,
                  showDigitalScoreboard: false,
                  showStandingsLive: false,
                  showMatchupVersus: false,
                  matchupFixtureId: undefined,
                  swapSides: false,
                  mvpAward: undefined,
                },
              });

              setSelectedMvpPlayerId(null);
              setShowMvpModal(false);
              setShowBracket(false);
              setSwapSides(false);
              setCurrentView('match');
              setTvMode(true);
              return;
          }
      }

      // No more ready matches (or user explicitly chose Fixture): finalize and go to Fixture
      updateActiveTournament({ 
          fixtures: updatedFixtures,
          teams: updatedTournamentTeams,
          semifinalPlayerStats: nextSemiStats,
          semifinalTeamIds: nextSemiTeamIds,
      });

      setSelectedMvpPlayerId(null);
      updateLiveMatch(null);
      setTvMode(false);
      setShowMvpModal(false);
      setShowBracket(false);
      setCurrentView('fixture');
  };

  const rotateTeam = (players: Player[]) => {
    const newRotation = [...players];
    const first = newRotation.shift();
    if (first) newRotation.push(first);
    return newRotation;
  };

  const handlePoint = (teamId: string, type: PointLogType, playerId?: string) => {
    if (!liveMatch || !activeTournament) return;
    const fixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
    if (!fixture) return;
    const teamAId = fixture.teamAId;
    const isTeamAScoring = teamId === teamAId;

    updateLiveMatch(prev => {
      if (!prev) return null;
      if (prev.status === 'finished') return prev;

      // Special non-scoreboard plays for Armador & Libero: log only, never modify score/serve/rotation
      if (type === 'setter_play' || type === 'libero_reception' || type === 'libero_dig') {
          const finishedSets = [...prev.sets];
          const setIndex = prev.currentSet - 1;
          const currentSetData = finishedSets[setIndex] || { scoreA: prev.scoreA, scoreB: prev.scoreB, history: [], durationMinutes: 0 };
          const currentHistory = currentSetData.history || [];
          finishedSets[setIndex] = {
              ...currentSetData,
              history: [...currentHistory, { teamId, playerId, type, scoreSnapshot: `${prev.scoreA}-${prev.scoreB}` }]
          };
          return { ...prev, sets: finishedSets };
      }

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

        // Remove the last actual scoring log so non-scoreboard special plays aren't accidentally erased
        for (let i = currentHistory.length - 1; i >= 0; i--) {
            const t = currentHistory[i].type;
            if (t !== 'yellow_card' && t !== 'setter_play' && t !== 'libero_reception' && t !== 'libero_dig') {
                currentHistory.splice(i, 1);
                break;
            }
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

  const getSyncedTeamRoster = (teamId: string): Team | undefined => {
      const tourneyTeam = activeTournament?.teams?.find(t => t.id === teamId);
      const globalTeam = registeredTeams.find(t => t.id === teamId);
      if (!tourneyTeam && !globalTeam) return undefined;
      if (!tourneyTeam) return globalTeam;
      if (!globalTeam) return tourneyTeam;
      const mergedPlayers = (tourneyTeam.players || []).map(p => {
          const gp = (globalTeam.players || []).find(x => x.id === p.id);
          if (!gp) return p;
          return {
              ...p,
              name: gp.name || p.name,
              number: typeof gp.number === 'number' && !Number.isNaN(gp.number) ? gp.number : p.number,
              role: gp.role || p.role,
              isCaptain: gp.isCaptain ?? p.isCaptain,
              profile: gp.profile
                  ? { ...(p.profile || {}), ...gp.profile, photoUrl: gp.profile.photoUrl || p.profile?.photoUrl || '' }
                  : p.profile,
          };
      });
      const existingIds = new Set(mergedPlayers.map(p => p.id));
      (globalTeam.players || []).forEach(gp => {
          if (!existingIds.has(gp.id)) mergedPlayers.push(gp);
      });
      return {
          ...tourneyTeam,
          logoUrl: globalTeam.logoUrl || tourneyTeam.logoUrl,
          players: mergedPlayers,
      };
  };

  const initiateRotationCheck = (teamId: string) => {
      if (!liveMatch) return;
      const fixture = activeTournament?.fixtures?.find(f => f.id === liveMatch.matchId);
      const isTeamA = teamId === fixture?.teamAId;
      const currentRot = isTeamA ? (liveMatch.rotationA || []) : (liveMatch.rotationB || []);
      const syncedTeam = getSyncedTeamRoster(teamId);

      // Refresh pre-filled jersey numbers using the latest player profiles
      const prefilled = Array.from({ length: 6 }, (_, idx) => {
          const slotPlayer = currentRot[idx];
          if (!slotPlayer) return '';
          const fresh = syncedTeam?.players?.find(p => p.id === slotPlayer.id) || slotPlayer;
          return String(fresh.number ?? '');
      });
      setRotationError(null);
      setRotationInput(prefilled);
      setShowRotationModal({ teamId });
  };

  const handleUpdateRotation = () => {
      if (!liveMatch || !showRotationModal || !activeTournament) return;
      const { teamId } = showRotationModal;
      const fixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
      const isTeamA = teamId === fixture?.teamAId;
      
      const team = getSyncedTeamRoster(teamId);
      if (!team) {
          setRotationError('No se encontró el equipo seleccionado.');
          return;
      }

      const newRotation: Player[] = [];
      const usedPlayerIds = new Set<string>();
      const missingSlots: string[] = [];
      const duplicateNums: string[] = [];

      for (let i = 0; i < 6; i++) {
          const raw = (rotationInput[i] ?? '').toString().trim();
          const num = parseInt(raw, 10);
          if (!raw || Number.isNaN(num)) {
              missingSlots.push(`Pos ${i + 1} (vacía)`);
              continue;
          }
          const p = (team.players || []).find(pl => Number(pl.number) === num);
          if (!p) {
              missingSlots.push(`Pos ${i + 1} (#${num} no existe)`);
              continue;
          }
          if (usedPlayerIds.has(p.id)) {
              duplicateNums.push(`#${num}`);
              continue;
          }
          usedPlayerIds.add(p.id);
          newRotation.push(p);
      }

      if (missingSlots.length > 0) {
          setRotationError(`Revisa: ${missingSlots.join(', ')}. Verifica el número actualizado en la ficha.`);
          return;
      }
      if (duplicateNums.length > 0) {
          setRotationError(`Número repetido en cancha: ${Array.from(new Set(duplicateNums)).join(', ')}.`);
          return;
      }
      if (newRotation.length !== 6) {
          setRotationError('Debes especificar 6 jugadores válidos distintos.');
          return;
      }

      // Remaining players go to bench (always using the latest synced player objects)
      const newBench = (team.players || []).filter(p => !usedPlayerIds.has(p.id));

      updateLiveMatch(prev => prev ? {
          ...prev,
          rotationA: isTeamA ? newRotation : prev.rotationA,
          rotationB: !isTeamA ? newRotation : prev.rotationB,
          benchA: isTeamA ? newBench : prev.benchA,
          benchB: !isTeamA ? newBench : prev.benchB
      } : null);

      setRotationError(null);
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

      updateLiveMatch(prev => {
        if (!prev) return null;
        return {
          ...prev,
          showRotation: nextState,
          tvSettings: {
            ...(prev.tvSettings || { style: 'horizontal' }),
            showRotationMode: nextMode,
            showFormations: nextState
          }
        };
      });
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
      if (teamId === 'PLACEHOLDER_3RD_A') return { name: 'Perdedor SF1', id: teamId, logoUrl: '' };
      if (teamId === 'PLACEHOLDER_3RD_B') return { name: 'Perdedor SF2', id: teamId, logoUrl: '' };
      const qfMatch = /^PLACEHOLDER_QF(\d+)_W$/.exec(teamId);
      if (qfMatch) return { name: `Ganador CF${qfMatch[1]}`, id: teamId, logoUrl: '' };
      const ofMatch = /^PLACEHOLDER_OF(\d+)_W$/.exec(teamId);
      if (ofMatch) return { name: `Ganador OF${ofMatch[1]}`, id: teamId, logoUrl: '' };
      const grpPosMatch = /^PLACEHOLDER_GRP_(\d+)([A-Z])$/.exec(teamId);
      if (grpPosMatch) return { name: `${grpPosMatch[1]}º Grupo ${grpPosMatch[2]}`, id: teamId, logoUrl: '' };
      const bestMatch = /^PLACEHOLDER_BEST(\d+)_(\d+)$/.exec(teamId);
      if (bestMatch) return { name: `Mejor ${bestMatch[1]}º (#${bestMatch[2]})`, id: teamId, logoUrl: '' };
      const seedMatch = /^PLACEHOLDER_SEED_(\d+)$/.exec(teamId);
      if (seedMatch) return { name: `Clasificado #${seedMatch[1]}`, id: teamId, logoUrl: '' };
      
      // Generic fallback for unknown placeholders
      if (teamId.startsWith('PLACEHOLDER')) return { name: 'Por Definir', id: teamId, logoUrl: '' };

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
      secondaryLogoUrl: '',
      matchDays: [] as string[],
      format: 'AUTO' as 'AUTO' | 'LEAGUE' | 'GROUPS' | 'KNOCKOUT',
      knockout: 'SEMIS' as 'SEMIS' | 'FINAL' | 'NONE',
      courts: 1,
      planOverride: undefined as AutoStrategyId | undefined,
      matchesPerTeamPerDay: null as number | null,
      maxMatchesPerDay: null as number | null,
      groupCount: null as number | null,
      includeThirdPlace: false
  });

  const getEmphasisLogosList = (tourney?: Tournament | null, matchObj?: LiveMatchState | null): string[] => {
      const candidates = [
          tourney?.logoUrl,
          tourney?.secondaryLogoUrl,
          ...(tourney?.emphasisLogos || []),
          ...(matchObj?.tvSettings?.emphasisLogos || []),
      ].filter((u): u is string => Boolean(u && typeof u === 'string'));
      return Array.from(new Set(candidates));
  };

  const handleCycleEmphasisLogo = () => {
      if (!liveMatch) return;
      const logos = getEmphasisLogosList(activeTournament, liveMatch);
      const count = logos.length;
      const nextIdx = count > 1 ? ((liveMatch.tvSettings?.activeEmphasisLogoIndex || 0) + 1) % count : 0;
      updateLiveMatch(prev => prev ? {
          ...prev,
          tvSettings: {
              ...(prev.tvSettings || { style: 'horizontal' }),
              activeEmphasisLogoIndex: nextIdx,
              emphasisLogos: logos,
              triggerInLogoTransition: Date.now(),
          },
      } : null);
  };

  const handleOpenEditTournament = () => {
      if (!activeTournament) return;
      setEditTourneyData({
          id: activeTournament.id,
          name: activeTournament.name,
          startDate: activeTournament.startDate,
          endDate: activeTournament.endDate,
          logoUrl: activeTournament.logoUrl || '',
          secondaryLogoUrl: activeTournament.secondaryLogoUrl || activeTournament.emphasisLogos?.[1] || '',
          matchDays: Array.isArray(activeTournament.matchDays) ? [...activeTournament.matchDays] : [],
          format: activeTournament.format || 'AUTO',
          knockout: activeTournament.knockout || 'SEMIS',
          courts: activeTournament.courts || 1,
          planOverride: undefined,
          matchesPerTeamPerDay: activeTournament.matchesPerTeamPerDay ?? null,
          maxMatchesPerDay: activeTournament.maxMatchesPerDay ?? null,
          groupCount: activeTournament.groupCount ?? null,
          includeThirdPlace: Boolean(activeTournament.includeThirdPlace)
      });
      setShowEditTourneyModal(true);
  };

  const handleUpdateTournament = async (forceRegenerate = false) => {
      if (!activeTournament || !editTourneyData.name) return;
      
      const normalizedStart = editTourneyData.startDate || activeTournament.startDate;
      const rawEnd = editTourneyData.endDate || normalizedStart;
      const normalizedEnd = rawEnd < normalizedStart ? normalizedStart : rawEnd;
      const datesChanged =
        normalizedStart !== activeTournament.startDate ||
        normalizedEnd !== activeTournament.endDate;
      const oldFormat = activeTournament.format || 'LEAGUE';
      const oldKnockout = activeTournament.knockout || 'SEMIS';
      const oldPerDay = activeTournament.matchesPerTeamPerDay ?? null;
      const oldMaxPerDay = activeTournament.maxMatchesPerDay ?? null;
      const oldGroupCount = activeTournament.groupCount ?? null;
      const oldMatchDays = [...(activeTournament.matchDays || [])].sort().join(',');
      const newMatchDays = [...(editTourneyData.matchDays || [])].sort().join(',');
      const matchDaysChanged = oldMatchDays !== newMatchDays;
      const oldThird = Boolean(activeTournament.includeThirdPlace);
      const sanitizedMaxPerDay =
        editTourneyData.maxMatchesPerDay && editTourneyData.maxMatchesPerDay >= 1
          ? Math.floor(editTourneyData.maxMatchesPerDay)
          : null;
      const sanitizedPerTeam =
        editTourneyData.matchesPerTeamPerDay && editTourneyData.matchesPerTeamPerDay >= 1
          ? Math.floor(editTourneyData.matchesPerTeamPerDay)
          : null;
      const sanitizedGroupCount =
        editTourneyData.format === 'GROUPS' && editTourneyData.groupCount && editTourneyData.groupCount >= 1
          ? Math.min(activeTournament.teams.length || 1, Math.floor(editTourneyData.groupCount))
          : null;
      const maxPerDayChanged = sanitizedMaxPerDay !== oldMaxPerDay;
      const groupCountChanged = editTourneyData.format === 'GROUPS' && sanitizedGroupCount !== oldGroupCount;
      const passThirdPlace =
        editTourneyData.format === 'KNOCKOUT' || editTourneyData.knockout === 'SEMIS'
          ? editTourneyData.includeThirdPlace
          : undefined;
      
      // Check if critical structure changed (Format, Knockout type, per-team limit, group count, 3rd place, or explicit AUTO/regeneration)
      const structureChanged =
        forceRegenerate ||
        editTourneyData.format === 'AUTO' ||
        editTourneyData.format !== oldFormat ||
        editTourneyData.knockout !== oldKnockout ||
        sanitizedPerTeam !== oldPerDay ||
        groupCountChanged ||
        editTourneyData.includeThirdPlace !== oldThird ||
        Boolean(editTourneyData.planOverride);
      
      if (structureChanged) {
          const confirmMsg = forceRegenerate
            ? `⚠️ ATENCIÓN: Se regenerará el fixture de "${activeTournament.name}" (${formatGroupPreview(activeTournament.teams.length, sanitizedGroupCount)}) y se reiniciarán los resultados actuales. ¿Deseas continuar?`
            : editTourneyData.format === 'AUTO'
              ? `⚡ Se reorganizará automáticamente el fixture de "${activeTournament.name}" para terminar dentro de los días elegidos (${activeTournament.teams.length} equipos) y se reiniciarán los resultados actuales. ¿Deseas continuar?`
              : "⚠️ ATENCIÓN: Has cambiado la configuración de grupos o formato del torneo. Esto REGENERARÁ EL FIXTURE y se perderán los resultados actuales. ¿Deseas continuar?";
          if (!window.confirm(confirmMsg)) return;
      }

      setLoading(true);

      let newFixtureData: { groups: any; fixtures: any[]; appliedPlan?: TournamentPlan; suggestedEndDate?: string } = {
        groups: activeTournament.groups,
        fixtures: activeTournament.fixtures
      };
      
      if (structureChanged) {
          try {
            newFixtureData = await generateSmartFixture(
                activeTournament.teams,
                normalizedStart,
                normalizedEnd,
                editTourneyData.matchDays,
                {
                  format: editTourneyData.format,
                  knockout: editTourneyData.knockout,
                  courts: editTourneyData.courts,
                  planOverride: editTourneyData.planOverride,
                  matchesPerTeamPerDay: (editTourneyData.format === 'GROUPS' || editTourneyData.format === 'LEAGUE') ? sanitizedPerTeam : null,
                  maxMatchesPerDay: sanitizedMaxPerDay,
                  groupCount: sanitizedGroupCount,
                  includeThirdPlace: passThirdPlace
                }
            );
          } catch (e) {
             console.error("Failed to regenerate fixture", e);
             newFixtureData = generateBasicFixture(
                activeTournament.teams,
                normalizedStart,
                normalizedEnd,
                editTourneyData.matchDays,
                {
                  format: editTourneyData.format,
                  knockout: editTourneyData.knockout,
                  courts: editTourneyData.courts,
                  planOverride: editTourneyData.planOverride,
                  matchesPerTeamPerDay: (editTourneyData.format === 'GROUPS' || editTourneyData.format === 'LEAGUE') ? sanitizedPerTeam : null,
                  maxMatchesPerDay: sanitizedMaxPerDay,
                  groupCount: sanitizedGroupCount,
                  includeThirdPlace: passThirdPlace
                }
             );
          }
      }

      const resolvedFormat: 'LEAGUE' | 'GROUPS' | 'KNOCKOUT' = newFixtureData.appliedPlan
        ? newFixtureData.appliedPlan.effectiveFormat
        : editTourneyData.format === 'AUTO'
          ? 'GROUPS'
          : editTourneyData.format;
      const resolvedKnockout: 'SEMIS' | 'FINAL' | 'NONE' = newFixtureData.appliedPlan
        ? newFixtureData.appliedPlan.knockoutStage === 'NONE'
          ? 'NONE'
          : newFixtureData.appliedPlan.knockoutStage === 'FINAL'
            ? 'FINAL'
            : 'SEMIS'
        : editTourneyData.knockout;

      let nextFixtures = activeTournament.fixtures;
      let finalEndDate = normalizedEnd;
      if (structureChanged) {
        nextFixtures = newFixtureData.fixtures.map((f, i) => ({
          ...f,
          id: `${activeTournament.id}_fix_${Date.now()}_${i}`,
          status: 'scheduled' as const
        }));
        if (newFixtureData.suggestedEndDate && newFixtureData.suggestedEndDate > finalEndDate) {
          finalEndDate = newFixtureData.suggestedEndDate;
        }
      } else if (sanitizedMaxPerDay && (maxPerDayChanged || datesChanged || matchDaysChanged)) {
        // Non-destructively repack existing fixtures respecting the daily cap and selected days
        const packed = redistributeFixturesByMaxPerDay(
          activeTournament.fixtures || [],
          normalizedStart,
          editTourneyData.matchDays,
          sanitizedMaxPerDay
        );
        nextFixtures = packed.fixtures;
        if (packed.endDate) {
          finalEndDate = packed.endDate;
        }
      } else if (datesChanged || matchDaysChanged) {
        nextFixtures = redistributeFixtureDates(activeTournament.fixtures || [], normalizedStart, normalizedEnd, editTourneyData.matchDays);
      }

      const updatedTournament: Tournament = {
          ...activeTournament,
          name: editTourneyData.name,
          startDate: normalizedStart,
          endDate: finalEndDate,
          logoUrl: editTourneyData.logoUrl,
          secondaryLogoUrl: editTourneyData.secondaryLogoUrl || undefined,
          emphasisLogos: [editTourneyData.logoUrl, editTourneyData.secondaryLogoUrl].filter(Boolean),
          format: resolvedFormat,
          knockout: resolvedKnockout,
          courts: editTourneyData.courts,
          matchesPerTeamPerDay: (resolvedFormat === 'GROUPS' || resolvedFormat === 'LEAGUE') ? sanitizedPerTeam : null,
          maxMatchesPerDay: sanitizedMaxPerDay,
          groupCount: resolvedFormat === 'GROUPS' ? sanitizedGroupCount : null,
          matchDays: [...editTourneyData.matchDays],
          includeThirdPlace: (resolvedFormat === 'KNOCKOUT' || resolvedKnockout === 'SEMIS') ? editTourneyData.includeThirdPlace : false,
          // Only update groups if structure changed; remap dates non-destructively otherwise
          groups: structureChanged ? newFixtureData.groups : activeTournament.groups,
          fixtures: nextFixtures
      };

      const updatedList = tournaments.map(t => t.id === updatedTournament.id ? updatedTournament : t);
      setTournaments(updatedList);
      setActiveTournamentId(updatedTournament.id); // Refresh active
      if (structureChanged) {
        setFixtureGroupFilter('ALL');
        setShowBracket(resolvedFormat === 'KNOCKOUT');
      }
      pushData('tournaments', updatedList);
      
      setShowEditTourneyModal(false);
      setLoading(false);
  };

  // --- RENDER HELPERS ---
  const handleUpdateFixtureTime = (tournamentId: string, fixtureId: string, time: string) => {
    const cleanTime = time.trim();
    const updatedList = tournaments.map((t) => {
      if (t.id !== tournamentId) return t;
      return {
        ...t,
        fixtures: (t.fixtures || []).map((f) =>
          f.id === fixtureId ? { ...f, time: cleanTime || undefined } : f
        ),
      };
    });
    updateTournaments(updatedList);
  };

  const handleUpdateFixtureMatchNumber = (
    tournamentId: string,
    fixtureId: string,
    matchNumber: number | undefined
  ) => {
    const updatedList = tournaments.map((t) => {
      if (t.id !== tournamentId) return t;
      return {
        ...t,
        fixtures: (t.fixtures || []).map((f) =>
          f.id === fixtureId ? { ...f, matchNumber } : f
        ),
      };
    });
    updateTournaments(updatedList);
  };

  const handleRenumberDayFixtures = (tournamentId: string, dateStr: string) => {
    const updatedList = tournaments.map((t) => {
      if (t.id !== tournamentId) return t;
      const ordered = sortFixturesForDay(t.fixtures || [], dateStr);
      const numById = new Map<string, number>();
      ordered.forEach((f, idx) => numById.set(f.id, idx + 1));
      return {
        ...t,
        fixtures: (t.fixtures || []).map((f) =>
          numById.has(f.id) ? { ...f, matchNumber: numById.get(f.id) } : f
        ),
      };
    });
    updateTournaments(updatedList);
  };

  const handleRenumberAllTournamentFixtures = (tournamentId: string) => {
    const updatedList = tournaments.map((t) => {
      if (t.id !== tournamentId) return t;
      const dayDates = getSortedDayDates(t.fixtures || []);
      const numById = new Map<string, number>();
      let counter = 1;
      dayDates.forEach((d) => {
        sortFixturesForDay(t.fixtures || [], d).forEach((f) => {
          numById.set(f.id, counter++);
        });
      });
      return {
        ...t,
        fixtures: (t.fixtures || []).map((f) =>
          numById.has(f.id) ? { ...f, matchNumber: numById.get(f.id) } : f
        ),
      };
    });
    updateTournaments(updatedList);
  };

  const handleRemoveTeamFromTournament = (teamId: string) => {
    if (!activeTournament) return;
    const nextTeams = (activeTournament.teams || []).filter((t) => t.id !== teamId);
    const nextFixtures = (activeTournament.fixtures || []).filter(
      (f) => f.teamAId !== teamId && f.teamBId !== teamId
    );
    const nextGroups: { [key: string]: string[] } = {};
    Object.entries(activeTournament.groups || {}).forEach(([gName, ids]) => {
      const filtered = (ids || []).filter((id) => id !== teamId);
      if (filtered.length > 0 || isKnockoutGroupName(gName)) {
        nextGroups[gName] = filtered;
      }
    });
    updateActiveTournament({
      teams: nextTeams,
      fixtures: nextFixtures,
      groups: nextGroups,
    });
    setConfirmRemoveTeamId(null);
    if (manualMatchDraft.teamAId === teamId) {
      setManualMatchDraft((prev) => ({ ...prev, teamAId: '' }));
    }
    if (manualMatchDraft.teamBId === teamId) {
      setManualMatchDraft((prev) => ({ ...prev, teamBId: '' }));
    }
  };

  const handleAddTeamToTournament = (team: Team) => {
    if (!activeTournament) return;
    if ((activeTournament.teams || []).some((t) => t.id === team.id)) return;
    updateActiveTournament({
      teams: [...(activeTournament.teams || []), team],
    });
  };

  const handleApplyMaxMatchesPerDay = (rawCap: number) => {
    if (!activeTournament || !(activeTournament.fixtures?.length > 0)) return;
    const cap = Math.max(1, Math.min(30, Math.floor(rawCap)));
    const packed = redistributeFixturesByMaxPerDay(
      activeTournament.fixtures,
      activeTournament.startDate || toLocalDateInputString(),
      activeTournament.matchDays || [],
      cap
    );
    updateActiveTournament({
      fixtures: packed.fixtures,
      endDate: packed.endDate || activeTournament.endDate,
      maxMatchesPerDay: cap,
    });
    setFixtureMaxPerDayInput(String(cap));
  };

  const buildEditableGroupsFromTournament = (tourney: Tournament): Record<string, string[]> => {
    const validTeamIds = new Set((tourney.teams || []).map((t) => t.id));
    const used = new Set<string>();
    const draft: Record<string, string[]> = {};

    Object.entries(tourney.groups || {}).forEach(([gName, ids]) => {
      if (isKnockoutGroupName(gName)) return;
      const cleanName = gName.trim();
      if (!cleanName || cleanName === 'Fase Regular' || cleanName === 'Fase Única') return;
      const cleanedIds: string[] = [];
      (ids || []).forEach((id) => {
        if (validTeamIds.has(id) && !used.has(id)) {
          used.add(id);
          cleanedIds.push(id);
        }
      });
      draft[cleanName] = cleanedIds;
    });

    // If no groups exist yet (e.g. switching from League/Knockout), auto-create balanced groups
    if (Object.keys(draft).length === 0) {
      const sizes = computeGroupSizes((tourney.teams || []).length);
      const list = (tourney.teams || []).map((t) => t.id);
      let cursor = 0;
      sizes.forEach((size, idx) => {
        const gName = `Grupo ${String.fromCharCode(65 + idx)}`;
        draft[gName] = list.slice(cursor, cursor + size);
        cursor += size;
      });
      return draft;
    }

    // Add any remaining unassigned teams from fixtures if present
    (tourney.fixtures || []).forEach((f) => {
      const gName = (f.group || '').trim();
      if (!gName || isKnockoutGroupName(gName) || !draft[gName]) return;
      [f.teamAId, f.teamBId].forEach((id) => {
        if (id && validTeamIds.has(id) && !used.has(id)) {
          used.add(id);
          draft[gName].push(id);
        }
      });
    });

    return draft;
  };

  const handleOpenGroupEditor = () => {
    if (!activeTournament) return;
    if (fixtureEditMode === 'groups') {
      setFixtureEditMode('none');
      setConfirmCustomGroupsRegen(false);
      setGroupEditorNotice(null);
      return;
    }
    setGroupEditorDraft(buildEditableGroupsFromTournament(activeTournament));
    setGroupEditorNotice(null);
    setConfirmCustomGroupsRegen(false);
    setConfirmClearFixtures(false);
    setConfirmRemoveTeamId(null);
    setFixtureEditMode('groups');
  };

  const handleMoveTeamInDraft = (teamId: string, targetGroup: string | null) => {
    setGroupEditorNotice(null);
    setConfirmCustomGroupsRegen(false);
    setGroupEditorDraft((prev) => {
      const next: Record<string, string[]> = {};
      Object.entries(prev).forEach(([gName, ids]) => {
        next[gName] = ids.filter((id) => id !== teamId);
      });
      if (targetGroup && next[targetGroup]) {
        next[targetGroup] = [...next[targetGroup], teamId];
      }
      return next;
    });
  };

  const handleAddGroupInDraft = () => {
    setGroupEditorNotice(null);
    setConfirmCustomGroupsRegen(false);
    setGroupEditorDraft((prev) => {
      let idx = 0;
      while (idx < 26) {
        const candidate = `Grupo ${String.fromCharCode(65 + idx)}`;
        if (!prev[candidate]) return { ...prev, [candidate]: [] };
        idx++;
      }
      const fallback = `Grupo ${Object.keys(prev).length + 1}`;
      return { ...prev, [fallback]: [] };
    });
  };

  const handleRemoveGroupInDraft = (groupName: string) => {
    setGroupEditorNotice(null);
    setConfirmCustomGroupsRegen(false);
    setGroupEditorDraft((prev) => {
      const next = { ...prev };
      delete next[groupName];
      return next;
    });
  };

  const handleShuffleDraftTeams = () => {
    if (!activeTournament) return;
    const groupNames = sortGroupKeys(Object.keys(groupEditorDraft));
    if (groupNames.length === 0) return;
    const shuffled = [...(activeTournament.teams || []).map((t) => t.id)];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const next: Record<string, string[]> = {};
    groupNames.forEach((g) => { next[g] = []; });
    shuffled.forEach((id, idx) => {
      const target = groupNames[idx % groupNames.length];
      next[target].push(id);
    });
    setGroupEditorDraft(next);
    setGroupEditorNotice('Equipos mezclados al azar en los grupos actuales.');
    setConfirmCustomGroupsRegen(false);
  };

  const handleSaveDraftGroupsOnly = () => {
    if (!activeTournament) return;
    const nextGroups: Record<string, string[]> = {};
    sortGroupKeys(Object.keys(groupEditorDraft)).forEach((gName) => {
      const ids = groupEditorDraft[gName] || [];
      if (ids.length > 0) nextGroups[gName] = ids;
    });
    sortGroupKeys(Object.keys(activeTournament.groups || {})).forEach((gName) => {
      if (isKnockoutGroupName(gName)) nextGroups[gName] = activeTournament.groups[gName];
    });
    updateActiveTournament({
      groups: nextGroups,
      format: Object.keys(nextGroups).filter((g) => !isKnockoutGroupName(g)).length >= 1 ? 'GROUPS' : activeTournament.format,
    });
    setGroupEditorNotice('Grupos guardados. Los resultados actuales se mantuvieron.');
  };

  const handleRegenerateWithCustomGroups = () => {
    if (!activeTournament) return;
    const cleanedGroups: Record<string, string[]> = {};
    sortGroupKeys(Object.keys(groupEditorDraft)).forEach((gName) => {
      const ids = groupEditorDraft[gName] || [];
      if (ids.length > 0) cleanedGroups[gName] = [...ids];
    });
    const groupCount = Object.keys(cleanedGroups).length;
    if (groupCount === 0) {
      setGroupEditorNotice('Asigna equipos al menos a un grupo antes de generar.');
      return;
    }
    const hasPair = Object.values(cleanedGroups).some((ids) => ids.length >= 2);
    if (!hasPair) {
      setGroupEditorNotice('Al menos un grupo debe tener 2 o más equipos.');
      return;
    }
    handleRunRandomFixtureDraw(
      'GROUPS',
      activeTournament.startDate,
      activeTournament.endDate,
      activeTournament.matchDays || [],
      activeTournament.courts || 1,
      activeTournament.matchesPerTeamPerDay ? undefined : groupEditorMode,
      activeTournament.matchesPerTeamPerDay ?? null,
      activeTournament.includeThirdPlace,
      activeTournament.maxMatchesPerDay ?? null,
      cleanedGroups,
      Object.keys(cleanedGroups).length
    );
    setConfirmCustomGroupsRegen(false);
    setGroupEditorNotice('Fixture aleatorio generado respetando los equipos de cada grupo.');
  };

  const handleRunRandomFixtureDraw = (
    targetFormat: 'AUTO' | 'GROUPS' | 'LEAGUE' | 'KNOCKOUT',
    overrideStartDate?: string,
    overrideEndDate?: string,
    overrideMatchDays?: string[],
    overrideCourts?: number,
    overridePlan?: AutoStrategyId,
    overridePerDay?: number | null,
    overrideIncludeThirdPlace?: boolean,
    overrideMaxPerDay?: number | null,
    overrideCustomGroups?: Record<string, string[]>,
    overrideGroupCount?: number | null
  ) => {
    if (!activeTournament || activeTournament.teams.length < 2) return;
    const normalizedStart = overrideStartDate || activeTournament.startDate || toLocalDateInputString();
    const rawEnd = overrideEndDate || activeTournament.endDate || normalizedStart;
    const normalizedEnd = rawEnd < normalizedStart ? normalizedStart : rawEnd;
    const resolvedMatchDays =
      overrideMatchDays !== undefined ? overrideMatchDays : (activeTournament.matchDays || []);
    const courts = overrideCourts || activeTournament.courts || 1;
    const rawPerDay =
      overridePerDay !== undefined ? overridePerDay : (activeTournament.matchesPerTeamPerDay ?? null);
    const matchesPerTeamPerDay = rawPerDay && rawPerDay >= 1 ? Math.floor(rawPerDay) : null;
    const rawMaxPerDay =
      overrideMaxPerDay !== undefined ? overrideMaxPerDay : (activeTournament.maxMatchesPerDay ?? null);
    const maxMatchesPerDay = rawMaxPerDay && rawMaxPerDay >= 1 ? Math.floor(rawMaxPerDay) : null;
    const rawGroupCount =
      overrideGroupCount !== undefined ? overrideGroupCount : (activeTournament.groupCount ?? null);
    const groupCount =
      targetFormat === 'GROUPS' && rawGroupCount && rawGroupCount >= 1
        ? Math.min(activeTournament.teams.length, Math.floor(rawGroupCount))
        : null;
    const includeThirdPlace =
      overrideIncludeThirdPlace !== undefined
        ? overrideIncludeThirdPlace
        : activeTournament.includeThirdPlace;
    const knockoutMode = activeTournament.knockout || 'SEMIS';
    const newData = generateBasicFixture(
      activeTournament.teams,
      normalizedStart,
      normalizedEnd,
      resolvedMatchDays,
      {
        format: targetFormat,
        knockout: knockoutMode,
        courts,
        planOverride: overridePlan,
        matchesPerTeamPerDay: (targetFormat === 'GROUPS' || targetFormat === 'LEAGUE') ? matchesPerTeamPerDay : null,
        maxMatchesPerDay,
        groupCount,
        includeThirdPlace: (targetFormat === 'KNOCKOUT' || knockoutMode === 'SEMIS') ? includeThirdPlace : undefined,
        customGroups: targetFormat === 'GROUPS' ? overrideCustomGroups : undefined
      }
    );
    const resolvedFormat: 'LEAGUE' | 'GROUPS' | 'KNOCKOUT' = newData.appliedPlan
      ? newData.appliedPlan.effectiveFormat
      : targetFormat === 'AUTO'
        ? 'GROUPS'
        : targetFormat;
    const resolvedKnockout: 'SEMIS' | 'FINAL' | 'NONE' = newData.appliedPlan
      ? newData.appliedPlan.knockoutStage === 'NONE'
        ? 'NONE'
        : newData.appliedPlan.knockoutStage === 'FINAL'
          ? 'FINAL'
          : 'SEMIS'
      : knockoutMode;
    const finalEndDate =
      newData.suggestedEndDate && newData.suggestedEndDate > normalizedEnd
        ? newData.suggestedEndDate
        : normalizedEnd;
    const updatedTournament: Tournament = {
      ...activeTournament,
      startDate: normalizedStart,
      endDate: finalEndDate,
      format: resolvedFormat,
      knockout: resolvedKnockout,
      courts,
      matchesPerTeamPerDay: (resolvedFormat === 'GROUPS' || resolvedFormat === 'LEAGUE') ? matchesPerTeamPerDay : null,
      maxMatchesPerDay,
      groupCount: resolvedFormat === 'GROUPS' ? groupCount : null,
      matchDays: [...resolvedMatchDays],
      includeThirdPlace: (resolvedFormat === 'KNOCKOUT' || resolvedKnockout === 'SEMIS') ? Boolean(includeThirdPlace) : false,
      groups: newData.groups,
      fixtures: newData.fixtures.map((f, i) => ({
        ...f,
        id: `${activeTournament.id}_fix_${Date.now()}_${i}`,
        status: 'scheduled' as const,
      })),
    };
    const updatedList = tournaments.map((t) =>
      t.id === updatedTournament.id ? updatedTournament : t
    );
    setTournaments(updatedList);
    setActiveTournamentId(updatedTournament.id);
    setFixtureGroupFilter('ALL');
    setShowBracket(resolvedFormat === 'KNOCKOUT');
    setConfirmRandomDrawMode('NONE');
    pushData('tournaments', updatedList);
  };

  const handleDownloadFixturePng = async () => {
    if (!activeTournament || (activeTournament.fixtures || []).length === 0) return;
    setIsDownloadingFixture(true);
    try {
      await downloadFixtureImage(activeTournament, resolveTeam);
    } catch (err) {
      console.error('Error exporting fixture PNG:', err);
    } finally {
      setIsDownloadingFixture(false);
    }
  };

  const handleAddManualFixture = () => {
    if (!activeTournament) return;
    const { teamAId, teamBId, group, customGroup, date, time } = manualMatchDraft;
    if (!teamAId || !teamBId || teamAId === teamBId) return;
    const finalGroup = (group === '__CUSTOM__' ? customGroup.trim() : group.trim()) || 'Fase Única';
    const newFix = {
      id: `${activeTournament.id}_man_${Date.now()}`,
      date: date || activeTournament.startDate || toLocalDateInputString(),
      time: time.trim() || undefined,
      teamAId,
      teamBId,
      group: finalGroup,
      status: 'scheduled' as const,
    };
    const nextFixtures = [...(activeTournament.fixtures || []), newFix];
    const nextGroups = { ...(activeTournament.groups || {}) };
    if (!isKnockoutGroupName(finalGroup)) {
      const currentIds = new Set(nextGroups[finalGroup] || []);
      if (!teamAId.startsWith('PLACEHOLDER')) currentIds.add(teamAId);
      if (!teamBId.startsWith('PLACEHOLDER')) currentIds.add(teamBId);
      nextGroups[finalGroup] = Array.from(currentIds);
    }
    updateActiveTournament({
      fixtures: nextFixtures,
      groups: nextGroups,
    });
    setManualMatchDraft((prev) => ({ ...prev, teamBId: '' }));
  };

  const handleDeleteFixture = (fixtureId: string) => {
    if (!activeTournament) return;
    const nextFixtures = (activeTournament.fixtures || []).filter((f) => f.id !== fixtureId);
    updateActiveTournament({ fixtures: nextFixtures });
  };

  const handleClearAllFixtures = () => {
    if (!activeTournament) return;
    updateActiveTournament({ fixtures: [], groups: {} });
    setConfirmClearFixtures(false);
    setFixtureGroupFilter('ALL');
  };

  const renderGroupedFixtureView = (tournament: Tournament, mode: 'dashboard' | 'fixture') => {
    const allFixtures = tournament.fixtures || [];
    const groupMap = tournament.groups || {};

    const orderedGroupNames: string[] = [];
    Object.keys(groupMap).forEach((name) => {
      if (name && !isKnockoutGroupName(name) && !orderedGroupNames.includes(name)) {
        orderedGroupNames.push(name);
      }
    });
    allFixtures.forEach((fix) => {
      const g = (fix.group || '').trim();
      if (g && !isKnockoutGroupName(g) && !orderedGroupNames.includes(g)) {
        orderedGroupNames.push(g);
      }
    });
    orderedGroupNames.sort((a, b) => a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' }));

    const matchesByGroup: Record<string, typeof allFixtures> = {};
    orderedGroupNames.forEach((name) => {
      matchesByGroup[name] = [];
    });
    const knockoutFixtures: typeof allFixtures = [];

    allFixtures.forEach((fix) => {
      const g = (fix.group || '').trim();
      if (!g || isKnockoutGroupName(g)) {
        knockoutFixtures.push(fix);
      } else {
        if (!matchesByGroup[g]) matchesByGroup[g] = [];
        matchesByGroup[g].push(fix);
      }
    });

    const getGroupTeamIds = (groupName: string): string[] => {
      const configured = groupMap[groupName];
      if (Array.isArray(configured) && configured.length > 0) return configured;
      const derived = new Set<string>();
      (matchesByGroup[groupName] || []).forEach((f) => {
        if (f.teamAId && !f.teamAId.startsWith('PLACEHOLDER')) derived.add(f.teamAId);
        if (f.teamBId && !f.teamBId.startsWith('PLACEHOLDER')) derived.add(f.teamBId);
      });
      return Array.from(derived);
    };

    const getScheduledCountForTeam = (groupName: string, teamId: string): number =>
      (matchesByGroup[groupName] || []).filter((f) => f.teamAId === teamId || f.teamBId === teamId).length;

    const isGroupsFormat = tournament.format === 'GROUPS' || orderedGroupNames.length > 1;
    const validFilter =
      fixtureGroupFilter === 'ALL'
        ? 'ALL'
        : fixtureGroupFilter === 'KNOCKOUT' && knockoutFixtures.length > 0
          ? 'KNOCKOUT'
          : orderedGroupNames.includes(fixtureGroupFilter)
            ? fixtureGroupFilter
            : 'ALL';

    const visibleGroups =
      validFilter === 'ALL'
        ? orderedGroupNames
        : validFilter === 'KNOCKOUT'
          ? []
          : [validFilter];
    const showKnockout =
      knockoutFixtures.length > 0 && (validFilter === 'ALL' || validFilter === 'KNOCKOUT');

    const renderMatchCard = (fix: (typeof allFixtures)[number]) => {
      const teamA = resolveTeam(fix.teamAId, tournament.teams);
      const teamB = resolveTeam(fix.teamBId, tournament.teams);
      if (!teamA || !teamB) return null;

      const isLive = fix.status === 'live';
      const isFinished = fix.status === 'finished';
      const isPlaceholder = fix.teamAId.startsWith('PLACEHOLDER') || fix.teamBId.startsWith('PLACEHOLDER');
      const localDate = parseFixtureDate(fix.date);

      if (mode === 'fixture') {
        return (
          <div
            key={fix.id}
            className={`bg-black/30 border ${isLive ? 'border-red-500/50 shadow-[0_0_20px_rgba(239,68,68,0.2)]' : 'border-white/10'} rounded-lg p-3.5 sm:p-4 flex flex-col md:flex-row items-center justify-between gap-3 sm:gap-4 group transition hover:bg-white/5`}
          >
            <div className="flex items-center justify-between md:justify-start gap-3 w-full md:w-[30%] min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <div className="text-center w-11 shrink-0 bg-black/40 py-1 rounded">
                  <div className="text-xs font-bold text-slate-300 uppercase">{localDate.getDate()}</div>
                  <div className="text-[9px] font-black text-slate-500 uppercase">
                    {localDate.toLocaleString('es-ES', { month: 'short' })}
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {isAdmin ? (
                      <label className="inline-flex items-center gap-1 bg-cyan-950/60 border border-cyan-400/35 rounded px-1.5 py-0.5" title="Número de partido editable">
                        <span className="text-[9px] font-black text-cyan-300">P</span>
                        <input
                          type="number"
                          min={1}
                          max={999}
                          value={fix.matchNumber ?? ''}
                          placeholder="#"
                          onChange={(e) => {
                            const raw = e.target.value.trim();
                            if (!raw) {
                              handleUpdateFixtureMatchNumber(tournament.id, fix.id, undefined);
                              return;
                            }
                            const parsed = parseInt(raw, 10);
                            if (Number.isFinite(parsed) && parsed >= 1) {
                              handleUpdateFixtureMatchNumber(tournament.id, fix.id, Math.min(999, parsed));
                            }
                          }}
                          className="w-8 bg-transparent text-[10px] font-black text-cyan-200 text-center outline-none"
                        />
                      </label>
                    ) : fix.matchNumber ? (
                      <span className="text-[9px] font-black text-slate-950 bg-cyan-400 rounded px-1.5 py-0.5">
                        P{fix.matchNumber}
                      </span>
                    ) : null}
                    <span className="text-[10px] font-bold text-vnl-accent/90 uppercase tracking-widest leading-tight">
                      {fix.group}
                    </span>
                  </div>
                  {canControlMatch ? (
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] text-amber-300" title="Hora del partido">🕒</span>
                      <input
                        type="time"
                        value={fix.time || ''}
                        onChange={(e) => handleUpdateFixtureTime(tournament.id, fix.id, e.target.value)}
                        aria-label={`Hora del partido ${teamA.name} vs ${teamB.name}`}
                        className="bg-black/60 border border-white/15 focus:border-amber-400 rounded-md px-1.5 py-0.5 text-[11px] font-mono font-bold text-amber-200 outline-none w-[92px] [color-scheme:dark]"
                      />
                      {fix.time && (
                        <button
                          type="button"
                          onClick={() => handleUpdateFixtureTime(tournament.id, fix.id, '')}
                          className="text-[10px] text-slate-500 hover:text-red-400 px-1"
                          title="Quitar hora"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  ) : (
                    fix.time && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-mono font-bold text-amber-300 bg-amber-500/10 border border-amber-400/25 rounded px-1.5 py-0.5 w-fit">
                        <span>🕒</span>
                        <span>{fix.time}</span>
                      </span>
                    )
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {isLive && (
                  <span className="bg-red-600 text-white text-[9px] px-1.5 py-0.5 rounded font-black uppercase animate-pulse">
                    EN VIVO
                  </span>
                )}
                {isFinished && (
                  <span className="bg-slate-700 text-white text-[9px] px-1.5 py-0.5 rounded font-black uppercase">
                    FINAL
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center justify-center gap-2 sm:gap-4 w-full md:w-[50%]">
              <div className={`flex-1 flex items-center justify-end gap-2 min-w-0 ${fix.winnerId === teamA.id ? 'text-yellow-400' : 'text-white'}`}>
                <span className="font-bold uppercase text-xs sm:text-base text-right truncate">{teamA.name}</span>
                {teamA.logoUrl && <img src={teamA.logoUrl} className="w-7 h-7 sm:w-8 sm:h-8 object-contain shrink-0" />}
              </div>
              <span className="text-white/50 font-black italic text-xs sm:text-sm shrink-0">VS</span>
              <div className={`flex-1 flex items-center justify-start gap-2 min-w-0 ${fix.winnerId === teamB.id ? 'text-yellow-400' : 'text-white'}`}>
                {teamB.logoUrl && <img src={teamB.logoUrl} className="w-7 h-7 sm:w-8 sm:h-8 object-contain shrink-0" />}
                <span className="font-bold uppercase text-xs sm:text-base truncate">{teamB.name}</span>
              </div>
            </div>

            <div className="w-full md:w-[24%] flex flex-wrap items-center justify-center md:justify-end gap-2">
              <span className="bg-black/40 px-3 py-1 rounded text-base sm:text-lg font-black font-mono text-white tracking-widest">
                {isLive || isFinished ? fix.resultString || '0-0' : '-'}
              </span>
              {canControlMatch && !isPlaceholder && (
                isLive ? (
                  <button
                    type="button"
                    onClick={() => handleInitiateMatch(fix.id, 'control')}
                    className="bg-green-600 hover:bg-green-500 text-white px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider shadow transition animate-pulse"
                  >
                    Continuar
                  </button>
                ) : isFinished ? (
                  <button
                    type="button"
                    onClick={() => handleResetMatch(fix.id)}
                    className="text-[10px] font-bold text-slate-400 hover:text-red-400 uppercase tracking-wider px-2.5 py-1.5 border border-white/10 hover:border-red-500/30 rounded-lg transition"
                  >
                    Reiniciar
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleInitiateMatch(fix.id, 'control')}
                    className="bg-vnl-accent hover:bg-cyan-400 text-slate-950 px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider shadow transition"
                  >
                    Iniciar
                  </button>
                )
              )}
              {canManageActiveTournament && (
                <button
                  type="button"
                  onClick={() => handleDeleteFixture(fix.id)}
                  className="w-8 h-8 rounded-lg bg-red-500/10 hover:bg-red-600/30 border border-red-500/25 text-red-300 text-xs flex items-center justify-center transition"
                  title="Quitar este partido del fixture"
                  aria-label="Eliminar partido"
                >
                  🗑️
                </button>
              )}
            </div>
          </div>
        );
      }

      return (
        <div
          key={fix.id}
          className={`bg-corp-panel border ${isLive ? 'border-red-500/50 shadow-[0_0_20px_rgba(239,68,68,0.2)]' : 'border-white/10'} rounded-xl p-3.5 sm:p-4 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 sm:gap-4 group transition hover:bg-white/5`}
        >
          <div className="flex items-center justify-between md:justify-start gap-3 w-full md:w-[28%] min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="text-center w-10 shrink-0 bg-black/30 py-1 rounded">
                <div className="text-xs font-bold text-slate-400 uppercase">{localDate.getDate()}</div>
                <div className="text-[9px] font-black text-slate-500 uppercase">
                  {localDate.toLocaleString('es-ES', { month: 'short' })}
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest leading-tight">{fix.group}</span>
                {canControlMatch ? (
                  <div className="flex items-center gap-1">
                    <span className="text-[10px] text-amber-300" title="Hora del partido">🕒</span>
                    <input
                      type="time"
                      value={fix.time || ''}
                      onChange={(e) => handleUpdateFixtureTime(tournament.id, fix.id, e.target.value)}
                      aria-label={`Hora del partido ${teamA.name} vs ${teamB.name}`}
                      className="bg-black/50 border border-white/15 focus:border-amber-400 rounded-md px-1.5 py-0.5 text-[11px] font-mono font-bold text-amber-200 outline-none w-[92px] [color-scheme:dark]"
                    />
                  </div>
                ) : (
                  fix.time && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono font-bold text-amber-300 bg-amber-500/10 border border-amber-400/25 rounded px-1.5 py-0.5 w-fit">
                      <span>🕒</span>
                      <span>{fix.time}</span>
                    </span>
                  )
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {isLive && <span className="bg-red-600 text-white text-[9px] px-2 py-0.5 rounded font-black uppercase animate-pulse">EN VIVO</span>}
              {isFinished && <span className="bg-slate-700 text-white text-[9px] px-2 py-0.5 rounded font-black uppercase">FINAL</span>}
            </div>
          </div>

          <div className="flex items-center justify-center gap-2 sm:gap-4 w-full md:w-1/2">
            <div className={`flex-1 flex items-center justify-end gap-1.5 sm:gap-2 min-w-0 ${fix.winnerId === teamA.id ? 'text-yellow-400' : 'text-white'}`}>
              <span className="font-bold uppercase text-xs sm:text-base text-right truncate">{teamA.name}</span>
              {teamA.logoUrl && <img src={teamA.logoUrl} className="w-7 h-7 sm:w-8 sm:h-8 object-contain shrink-0" />}
            </div>
            <div className="bg-black/40 px-2.5 sm:px-3 py-1 rounded text-base sm:text-xl font-black text-white font-mono tracking-widest shrink-0">
              {isFinished ? fix.resultString : isLive ? 'VS' : '-'}
            </div>
            <div className={`flex-1 flex items-center justify-start gap-1.5 sm:gap-2 min-w-0 ${fix.winnerId === teamB.id ? 'text-yellow-400' : 'text-white'}`}>
              {teamB.logoUrl && <img src={teamB.logoUrl} className="w-7 h-7 sm:w-8 sm:h-8 object-contain shrink-0" />}
              <span className="font-bold uppercase text-xs sm:text-base truncate">{teamB.name}</span>
            </div>
          </div>

          <div className="w-full md:w-1/4 flex justify-end gap-2">
            {canControlMatch && (
              <>
                {isLive ? (
                  <button
                    onClick={() => handleInitiateMatch(fix.id, 'control')}
                    className="w-full md:w-auto bg-green-600 hover:bg-green-500 text-white px-4 py-2.5 rounded-lg text-xs font-black uppercase tracking-widest shadow-lg transition animate-pulse min-h-[42px]"
                  >
                    Continuar
                  </button>
                ) : isFinished ? (
                  <button
                    onClick={() => handleResetMatch(fix.id)}
                    className="w-full md:w-auto text-xs font-bold text-slate-400 hover:text-red-400 uppercase tracking-wider px-3 py-2 border border-white/10 hover:border-red-500/30 rounded-lg transition min-h-[40px]"
                  >
                    Reiniciar
                  </button>
                ) : (
                  <button
                    onClick={() => handleInitiateMatch(fix.id, 'control')}
                    disabled={isPlaceholder}
                    className={`w-full md:w-auto px-4 py-2.5 rounded-lg text-xs font-black uppercase tracking-widest shadow transition min-h-[42px] ${isPlaceholder ? 'bg-slate-700 text-slate-500 cursor-not-allowed' : 'bg-vnl-accent hover:bg-cyan-400 text-black'}`}
                    title={isPlaceholder ? 'Esperando clasificación de equipos' : 'Iniciar Partido'}
                  >
                    {isPlaceholder ? 'Por Definir' : 'Iniciar'}
                  </button>
                )}
              </>
            )}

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

            {(isLive || isFinished) && !canControlMatch && currentUser?.role !== 'REFEREE' && !(isLive && isCoach) && (
              <button
                onClick={() => {
                  setLiveMatch(liveMatch);
                  setCurrentView('match');
                  setTvMode(true);
                }}
                className="bg-slate-700/90 hover:bg-slate-600 text-white px-4 py-2 rounded-lg text-xs font-black uppercase tracking-widest border border-sky-200/35 transition"
              >
                {isLive ? '🔴 Ver en Vivo' : 'Ver Resultado'}
              </button>
            )}
          </div>
        </div>
      );
    };

    return (
      <div className="space-y-5">
        {/* Resumen de Equipos por Grupo */}
        {orderedGroupNames.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-black uppercase tracking-widest text-slate-300">
                {isGroupsFormat ? 'Grupos Formados' : 'Equipos Participantes'}
              </h3>
              {isGroupsFormat && (
                <span className="text-[10px] font-bold uppercase tracking-widest text-vnl-accent">
                  2 partidos por equipo en fase de grupos
                </span>
              )}
            </div>

            <div className={`grid gap-3 ${orderedGroupNames.length === 1 ? 'grid-cols-1' : orderedGroupNames.length === 2 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'}`}>
              {orderedGroupNames.map((groupName) => {
                const teamIds = getGroupTeamIds(groupName);
                const isSelected = validFilter === groupName;
                const groupMatchCount = (matchesByGroup[groupName] || []).length;

                return (
                  <button
                    key={groupName}
                    type="button"
                    onClick={() => setFixtureGroupFilter(isSelected ? 'ALL' : groupName)}
                    className={`text-left rounded-xl p-3.5 border transition ${
                      isSelected
                        ? 'bg-vnl-accent/10 border-vnl-accent shadow-[0_0_20px_rgba(6,182,212,0.18)]'
                        : 'bg-black/30 border-white/10 hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2.5 pb-2 border-b border-white/10">
                      <span className="text-sm font-black uppercase italic tracking-tight text-white">
                        {groupName}
                      </span>
                      <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        <span>{teamIds.length} eq.</span>
                        <span className="text-slate-600">·</span>
                        <span>{groupMatchCount} part.</span>
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      {teamIds.map((tId) => {
                        const team = resolveTeam(tId, tournament.teams);
                        if (!team) return null;
                        const pj = getScheduledCountForTeam(groupName, tId);
                        return (
                          <div
                            key={tId}
                            className="flex items-center justify-between gap-2 bg-white/5 rounded-lg px-2.5 py-1.5"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {team.logoUrl ? (
                                <img src={team.logoUrl} className="w-5 h-5 object-contain shrink-0" />
                              ) : (
                                <span className="w-5 h-5 rounded-full bg-white/10 flex items-center justify-center text-[9px] font-black text-slate-300 shrink-0">
                                  {team.name.slice(0, 1).toUpperCase()}
                                </span>
                              )}
                              <span className="text-xs font-bold uppercase text-white truncate">
                                {team.name}
                              </span>
                            </div>
                            <span className="text-[10px] font-mono font-bold text-vnl-accent shrink-0">
                              {pj} PJ
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Filtros por Grupo */}
        {(orderedGroupNames.length > 1 || knockoutFixtures.length > 0) && (
          <div className="flex flex-wrap gap-2 border-b border-white/10 pb-3">
            <button
              type="button"
              onClick={() => setFixtureGroupFilter('ALL')}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wider transition border ${
                validFilter === 'ALL'
                  ? 'bg-vnl-accent text-black border-vnl-accent'
                  : 'bg-black/40 text-slate-300 border-white/10 hover:border-white/30'
              }`}
            >
              Todos ({allFixtures.length})
            </button>
            {orderedGroupNames.map((groupName) => (
              <button
                key={groupName}
                type="button"
                onClick={() => setFixtureGroupFilter(groupName)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wider transition border ${
                  validFilter === groupName
                    ? 'bg-vnl-accent text-black border-vnl-accent'
                    : 'bg-black/40 text-slate-300 border-white/10 hover:border-white/30'
                }`}
              >
                {groupName} ({(matchesByGroup[groupName] || []).length})
              </button>
            ))}
            {knockoutFixtures.length > 0 && (
              <button
                type="button"
                onClick={() => setFixtureGroupFilter('KNOCKOUT')}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-wider transition border ${
                  validFilter === 'KNOCKOUT'
                    ? 'bg-yellow-400 text-black border-yellow-400'
                    : 'bg-black/40 text-yellow-300 border-yellow-500/30 hover:border-yellow-400'
                }`}
              >
                Fase Final ({knockoutFixtures.length})
              </button>
            )}
          </div>
        )}

        {/* Partidos Agrupados */}
        <div className="space-y-6">
          {visibleGroups.map((groupName) => {
            const groupMatches = matchesByGroup[groupName] || [];
            const teamNames = getGroupTeamIds(groupName)
              .map((tId) => resolveTeam(tId, tournament.teams)?.name)
              .filter(Boolean)
              .join(' · ');

            return (
              <div key={groupName} className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-l-4 border-vnl-accent pl-3 py-0.5">
                  <div className="min-w-0">
                    <h4 className="text-sm sm:text-base font-black uppercase italic tracking-tight text-white">
                      {groupName}
                    </h4>
                    {teamNames && (
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 truncate">
                        {teamNames}
                      </p>
                    )}
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 shrink-0">
                    {groupMatches.length} partidos
                  </span>
                </div>
                {groupMatches.length > 0 ? (
                  <div className="grid gap-3">
                    {groupMatches.map((fix) => renderMatchCard(fix))}
                  </div>
                ) : (
                  <div className="text-xs text-slate-500 bg-black/20 border border-white/5 rounded-lg p-4 text-center">
                    No hay partidos programados en {groupName}.
                  </div>
                )}
              </div>
            );
          })}

          {showKnockout && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 border-l-4 border-yellow-400 pl-3 py-0.5">
                <h4 className="text-sm sm:text-base font-black uppercase italic tracking-tight text-yellow-300">
                  Fase Final / Eliminatorias
                </h4>
                <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 shrink-0">
                  {knockoutFixtures.length} partidos
                </span>
              </div>
              <div className="grid gap-3">
                {knockoutFixtures.map((fix) => renderMatchCard(fix))}
              </div>
            </div>
          )}

          {allFixtures.length === 0 && (
            <div className="text-xs text-slate-400 bg-black/20 border border-white/10 rounded-xl p-6 text-center">
              Aún no hay partidos en este torneo.
            </div>
          )}
        </div>
      </div>
    );
  };

  if (isTransmitterMode) {
      return (
          <VARTransmitter 
            onExit={() => setIsTransmitterMode(false)}
          />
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
            siteLogoUrl={siteLogoUrl}
            siteBgUrl={siteBgUrl}
          />
      );
  }


  const isTvOverlayActive = Boolean(tvMode && liveMatch && activeTournament);

  // Dedicated vMix / OBS Web Browser alpha-transparent overlay mode (no dark chrome, no login flash)
  if (vmixMode === 'overlay') {
    if (!liveMatch || !activeTournament) {
      return (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{
            backgroundColor:
              vmixChroma === 'green'
                ? '#00FF00'
                : vmixChroma === 'magenta'
                ? '#FF00FF'
                : vmixChroma === 'blue'
                ? '#0000FF'
                : 'transparent',
          }}
        />
      );
    }
    const vmixFixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
    const vmixTeamA = activeTournament.teams.find(t => t.id === vmixFixture?.teamAId) || { id: 'A', name: 'Equipo A', players: [], coachName: '', color: '#ef4444' };
    const vmixTeamB = activeTournament.teams.find(t => t.id === vmixFixture?.teamBId) || { id: 'B', name: 'Equipo B', players: [], coachName: '', color: '#3b82f6' };
    return (
      <TVOverlay
        match={liveMatch}
        teamA={vmixTeamA}
        teamB={vmixTeamB}
        swapSides={effectiveSwapSides}
        tournament={activeTournament}
        currentUser={currentUser}
        onExit={() => {}}
        showStatsOverlay={liveMatch.showStats}
        showScoreboard={liveMatch.showScoreboard}
        isCloudConnected={isCloudConnected}
        vmixOverlayMode
        initialChromaMode={vmixChroma}
        forceOrientation={vmixOrientation === 'auto' ? undefined : vmixOrientation}
      />
    );
  }

  return (
    <>
      {isTvOverlayActive && liveMatch && activeTournament && (
        <>
          <TVOverlay
            match={liveMatch}
            teamA={activeTournament.teams.find(t => t.id === activeTournament?.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId) || { id: 'A', name: 'Equipo A', players: [], coachName: '', color: '#ef4444' }}
            teamB={activeTournament.teams.find(t => t.id === activeTournament?.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId) || { id: 'B', name: 'Equipo B', players: [], coachName: '', color: '#3b82f6' }}
            swapSides={effectiveSwapSides}
            tournament={activeTournament}
            currentUser={currentUser}
            onExit={() => setTvMode(false)}
            onLogout={currentUser.role === 'VIEWER' ? () => { setCurrentUser(null); setLiveMatch(null); setCurrentView('home'); } : undefined}
            onBack={currentUser.role === 'VIEWER' ? () => { setCurrentView('dashboard'); setTvMode(false); } : undefined}
            onNextSet={handleStartNextSet}
            nextSetCountdown={nextSetCountdown}
            showStatsOverlay={liveMatch.showStats}
            showScoreboard={liveMatch.showScoreboard}
            isCloudConnected={isCloudConnected}
            onUpdateMatch={(updates: Partial<LiveMatchState>) => {
              updateLiveMatch(prev => prev ? { ...prev, ...updates } : null);
            }}
            onPoint={handlePoint}
            onSubtractPoint={handleSubtractPoint}
            onRequestTimeout={handleRequestTimeout}
            onRequestSub={initiateSubRequest}
            onModifyRotation={initiateRotationCheck}
            onSetServe={handleSetServe}
            onFinishFromMvp={canControlMatch ? (mvpId) => handleConfirmMatchEnd(mvpId, true) : undefined}
          />

          {/* Substitution Modal (TV Mode) */}
          {showSubModal && (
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
      )}

      <div className={isTvOverlayActive ? 'fixed inset-0 overflow-hidden opacity-0 pointer-events-none -z-10' : ''}>
        <Layout
          currentUser={currentUser}
          onLogout={() => { setCurrentUser(null); setLiveMatch(null); setCurrentView('home'); }}
          onNavigate={(v) => {
            if (v === 'users' && !isTenantManager) return;
            setCurrentView(v);
          }}
          currentView={currentView}
          isCloudConnected={isCloudConnected}
          onOpenCloudConfig={() => setShowCloudConfig(true)}
          siteLogoUrl={displayLogoUrl}
          siteBgUrl={displayBgUrl}
          onChangeOwnPassword={(newPassword) => handleUpdateUser({ ...currentUser, password: newPassword })}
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
         <div className="flex flex-col items-center justify-center min-h-[60vh] text-center space-y-6 sm:space-y-8 animate-in fade-in zoom-in-95 duration-500 px-1">
             <div className="relative flex flex-col items-center gap-4">
                 {displayLogoUrl && (
                   <img
                     src={displayLogoUrl}
                     alt="Logo Principal"
                     className="relative w-24 h-24 sm:w-28 sm:h-28 object-contain drop-shadow-[0_12px_28px_rgba(0,0,0,0.45)]"
                   />
                 )}
                 <h1 className="relative text-3xl sm:text-5xl md:text-6xl font-black text-white italic tracking-tighter drop-shadow-[0_6px_20px_rgba(4,12,28,0.45)] uppercase">
                     {getRoleDisplayLabel(currentUser.role)} - <span className="text-transparent bg-clip-text bg-gradient-to-r from-sky-300 to-cyan-200">JSPORT</span>
                 </h1>
             </div>
             
             <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 w-full max-w-2xl">
                 <button onClick={() => setCurrentView('lobby')} className="bg-corp-panel/95 hover:bg-[#102342] border border-sky-200/15 hover:border-sky-300/40 shadow-xl p-5 sm:p-6 rounded-xl group transition duration-300 min-h-[110px]">
                     <span className="text-3xl sm:text-4xl mb-2 block group-hover:scale-110 transition">🏆</span>
                     <h3 className="text-lg sm:text-xl font-bold text-white uppercase italic">Torneos</h3>
                     <p className="text-xs sm:text-sm text-slate-300/80 mt-1">Gestionar campeonatos y fixtures</p>
                 </button>
                 <button onClick={() => { setTeamsCupFilter('ACTIVE_CUP'); setCurrentView('teams'); }} className="bg-corp-panel/95 hover:bg-[#102342] border border-sky-200/15 hover:border-sky-300/40 shadow-xl p-5 sm:p-6 rounded-xl group transition duration-300 min-h-[110px]">
                     <span className="text-3xl sm:text-4xl mb-2 block group-hover:scale-110 transition">👥</span>
                     <h3 className="text-lg sm:text-xl font-bold text-white uppercase italic">Equipos</h3>
                     <p className="text-xs sm:text-sm text-slate-300/80 mt-1">Administrar plantillas y jugadores</p>
                 </button>
                 {isTenantManager && (
                    <button onClick={() => setCurrentView('users')} className="bg-corp-panel/95 hover:bg-[#102342] border border-sky-200/15 hover:border-sky-300/40 shadow-xl p-5 sm:p-6 rounded-xl group transition duration-300 md:col-span-2 min-h-[100px]">
                        <span className="text-3xl sm:text-4xl mb-2 block group-hover:scale-110 transition">⚙️</span>
                        <h3 className="text-lg sm:text-xl font-bold text-white uppercase italic">{isAdmin ? 'Administración' : 'Usuarios del Club'}</h3>
                        <p className="text-xs sm:text-sm text-slate-300/80 mt-1">
                          {isAdmin ? 'Clubes, Usuarios, Contraseñas y Configuración' : 'Crear entrenadores y árbitros de tu club o empresa'}
                        </p>
                    </button>
                 )}
             </div>
         </div>
      )}

      {/* 2. LOBBY VIEW (Tournaments List) */}
      {currentView === 'lobby' && (() => {
          const visibleTournaments = isCoach
            ? scopedTournaments.filter((t) =>
                Array.isArray(currentUser.allowedTournamentIds)
                  ? currentUser.allowedTournamentIds.includes(t.id)
                  : Boolean(coachTeamId && (t.teams || []).some((tm) => tm.id === coachTeamId))
              )
            : scopedTournaments;

          return (
          <div className="space-y-5 sm:space-y-6 animate-in slide-in-from-right-4">
              <div className="flex flex-wrap justify-between items-center gap-3">
                  <h2 className="text-2xl sm:text-3xl font-black text-white uppercase italic tracking-tighter">Torneos <span className="text-vnl-accent">Activos</span></h2>
                  {isTenantManager && (
                      <button onClick={() => setShowCreateTourneyModal(true)} className="bg-vnl-accent hover:bg-cyan-400 text-black font-black px-4 sm:px-6 py-3 rounded-xl shadow-[0_0_15px_rgba(6,182,212,0.3)] transition uppercase text-xs tracking-widest min-h-[44px]">
                          + Nuevo Torneo
                      </button>
                  )}
              </div>
              
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
                  {visibleTournaments.map(t => {
                      const ownerUser = isAdmin ? users.find(u => u.id === t.ownerId) : undefined;
                      return (
                      <div key={t.id} className="relative group">
                          <div onClick={() => { setActiveTournamentId(t.id); setCurrentView('dashboard'); }} className="bg-corp-panel/85 backdrop-blur border border-white/10 rounded-xl overflow-hidden hover:border-vnl-accent/50 transition cursor-pointer h-full">
                              <div className="h-28 sm:h-32 bg-gradient-to-br from-blue-900/40 to-black relative flex items-center justify-center p-4">
                                  {t.logoUrl ? <img src={t.logoUrl} className="h-full max-w-[75%] object-contain drop-shadow-lg group-hover:scale-105 transition duration-500" alt={t.name} /> : <span className="text-5xl group-hover:scale-110 transition duration-500">🏆</span>}
                              </div>
                              <div className="p-4">
                                  <h3 className="text-lg sm:text-xl font-black text-white uppercase italic tracking-tight truncate">{t.name}</h3>
                                  {isAdmin && ownerUser && ownerUser.role === 'CLUB' && (
                                      <span className="inline-block mt-1 text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/35 text-cyan-200">
                                        {ownerUser.organizationName || ownerUser.username}
                                      </span>
                                  )}
                                  <p className="text-xs text-slate-400 font-bold uppercase mt-1">{t.teams.length} Equipos • {t.fixtures?.length || 0} Partidos</p>
                                  <div className="mt-4 flex justify-between items-center">
                                      <span className="text-[10px] bg-white/10 px-2 py-1 rounded text-slate-300">{parseFixtureDate(t.startDate).toLocaleDateString()}</span>
                                      <span className="text-vnl-accent text-xs font-bold uppercase tracking-widest group-hover:translate-x-1 transition">Ver Panel →</span>
                                  </div>
                              </div>
                          </div>
                          {canManageTournament(t) && (
                              <button onClick={(e) => { e.stopPropagation(); handleDeleteTournament(t.id); }} className="absolute top-2 right-2 bg-red-600/85 hover:bg-red-500 text-white w-9 h-9 rounded-full flex items-center justify-center sm:opacity-0 sm:group-hover:opacity-100 transition z-10 shadow-lg" title="Eliminar torneo">
                                  🗑️
                              </button>
                          )}
                      </div>
                      );
                  })}
                  {visibleTournaments.length === 0 && (
                      <div className="col-span-full py-20 text-center text-slate-400 font-bold uppercase tracking-widest text-xs">
                        {isCoach ? 'No tienes torneos asignados' : 'No hay torneos creados'}
                      </div>
                  )}
              </div>
          </div>
          );
      })()}

      {/* 3. DASHBOARD VIEW (Single Tournament) */}
      {currentView === 'dashboard' && activeTournament && (
          <div className="space-y-6 sm:space-y-8 animate-in slide-in-from-right-4">
               {/* Tournament Header */}
               <div className="flex flex-col md:flex-row justify-between items-start md:items-end border-b border-white/10 pb-4 gap-4">
                   <div className="flex items-center gap-3 sm:gap-4 min-w-0 w-full md:w-auto">
                       <button onClick={() => setCurrentView('lobby')} className="bg-slate-800/95 hover:bg-slate-700 text-white border border-sky-200/35 transition px-3 py-2 rounded-lg text-xs font-bold shrink-0 min-h-[40px] shadow-sm">← Volver</button>
                       {activeTournament.logoUrl && <img src={activeTournament.logoUrl} className="w-12 h-12 sm:w-16 sm:h-16 object-contain shrink-0" />}
                       <div className="min-w-0 flex-1">
                           <h1 className="text-2xl sm:text-4xl font-black text-white uppercase italic tracking-tighter leading-tight truncate">{activeTournament.name}</h1>
                           <div className="flex flex-wrap gap-3 mt-1.5 text-[11px] sm:text-xs font-bold text-slate-400 uppercase tracking-widest">
                               <span>📅 {parseFixtureDate(activeTournament.startDate).toLocaleDateString()}</span>
                               <span>👥 {activeTournament.teams.length} Equipos</span>
                               {activeTournament.format === 'GROUPS' && (
                                   <span className="text-vnl-accent">
                                       🗂 {Object.keys(activeTournament.groups || {}).length} Grupos
                                   </span>
                               )}
                           </div>
                       </div>
                   </div>
                   
                   <div className="flex flex-wrap gap-2 w-full md:w-auto">
                       <button onClick={() => { setTeamsCupFilter('ACTIVE_CUP'); setCurrentView('teams'); }} className="flex-1 sm:flex-none bg-slate-700/90 hover:bg-slate-600 text-white border border-sky-200/35 px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition min-h-[42px] shadow-sm">Equipos</button>
                       <button onClick={() => setCurrentView('fixture')} className="flex-1 sm:flex-none bg-slate-700/90 hover:bg-slate-600 text-white border border-sky-200/35 px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition min-h-[42px] shadow-sm">Fixture</button>
                       <button onClick={() => setCurrentView('standings')} className="flex-1 sm:flex-none bg-slate-700/90 hover:bg-slate-600 text-white border border-sky-200/35 px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition min-h-[42px] shadow-sm">Tabla</button>
                       <button onClick={() => setCurrentView('stats')} className="flex-1 sm:flex-none bg-slate-700/90 hover:bg-slate-600 text-white border border-sky-200/35 px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition min-h-[42px] shadow-sm">Estadísticas</button>
                       {canManageActiveTournament && (
                           <>
                               <button onClick={handleOpenEditTournament} className="bg-blue-600/85 hover:bg-blue-500 text-white border border-blue-300/50 px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition min-h-[42px] shadow-sm">Editar</button>
                               <button onClick={() => handleDeleteTournament()} className="bg-red-600/85 hover:bg-red-500 text-white border border-red-300/50 px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition min-h-[42px] shadow-sm">Eliminar</button>
                           </>
                       )}
                   </div>
               </div>

               {/* Fixture / Matches List grouped by formed groups */}
               {renderGroupedFixtureView(activeTournament, 'dashboard')}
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
                                 <button onClick={() => setCurrentView('dashboard')} className="text-white hover:bg-slate-700 bg-slate-800/95 border border-sky-200/35 px-3 py-1.5 rounded-lg font-bold text-xs uppercase tracking-wider shrink-0 min-h-[38px]">← Panel</button>
                                 <span className="text-white font-bold uppercase tracking-tight text-sm sm:text-lg truncate">{activeTournament.name}</span>
                             </div>
                             <span className={`px-2 py-1 rounded text-[10px] font-bold uppercase tracking-widest shrink-0 ${liveMatch.status === 'playing' ? 'bg-red-600 text-white animate-pulse' : 'bg-slate-700 text-slate-300'}`}>
                                 {liveMatch.status === 'warmup' ? 'Calent.' : liveMatch.status === 'finished_set' ? 'Set Fin' : liveMatch.status === 'finished' ? 'Finalizado' : 'En Vivo'}
                             </span>
                         </div>
                         <div className="flex gap-1.5 sm:gap-2 overflow-x-auto pb-0.5 sm:pb-0 sm:flex-wrap sm:justify-end items-center no-scrollbar">
                             <button onClick={toggleFullScreen} className="bg-slate-700/90 hover:bg-slate-600 text-white px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider border border-sky-200/35 focus:ring-2 focus:ring-vnl-accent/50 outline-none hidden md:block shrink-0">Pantalla Completa</button>
                             <button
                                 type="button"
                                 onClick={handleToggleSwapSides}
                                 className={`px-3 py-2 rounded-lg text-[11px] font-black uppercase tracking-wider border focus:ring-2 focus:ring-cyan-400 outline-none shrink-0 min-h-[38px] transition cursor-pointer ${
                                     effectiveSwapSides
                                         ? 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 border-cyan-300 shadow-[0_0_14px_rgba(6,182,212,0.45)]'
                                         : 'bg-slate-700/90 hover:bg-slate-600 text-white border-sky-200/35'
                                 }`}
                                 title="Intercambiar lados de equipos en panel, cancha, TV y vMix"
                             >
                                 ⇄ {effectiveSwapSides ? 'Lado Invertido' : 'Lado'}
                             </button>
                             
                             {/* Botón Desafíos (solo títulos de énfasis para En Vivo) */}
                             <button 
                                 onClick={() => setShowChallengesPanel(prev => !prev)} 
                                 className={`px-3 py-2 rounded-lg text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow transition-all shrink-0 min-h-[38px] ${
                                     showChallengesPanel || liveMatch.varChallenge?.isActive
                                         ? 'bg-red-600 text-white shadow-[0_0_15px_rgba(239,68,68,0.5)] border border-red-400 animate-pulse' 
                                         : 'bg-slate-800 text-amber-300 hover:bg-slate-700 border border-amber-500/35'
                                 }`}
                                 title="Mostrar títulos de desafío como énfasis en el En Vivo"
                             >
                                 <span>🚩</span>
                                 <span>Desafíos</span>
                                 {liveMatch.varChallenge?.isActive && (
                                     <span className="w-2 h-2 rounded-full bg-white animate-ping ml-0.5"></span>
                                 )}
                             </button>

                             {canControlMatch && (
                                 <>
                                    <button
                                        type="button"
                                        onClick={() => updateLiveMatch(prev => prev ? {
                                            ...prev,
                                            tvSettings: {
                                                ...(prev.tvSettings || { style: 'horizontal' }),
                                                halftimeActive: !prev.tvSettings?.halftimeActive,
                                            },
                                        } : null)}
                                        className={`px-3 py-2 rounded-lg text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow transition shrink-0 min-h-[40px] whitespace-nowrap ${
                                            liveMatch.tvSettings?.halftimeActive
                                                ? 'bg-blue-600 hover:bg-blue-500 text-white border border-blue-300 shadow-[0_0_15px_rgba(37,99,235,0.55)] animate-pulse'
                                                : 'bg-slate-800 hover:bg-slate-700 text-blue-300 border border-blue-500/30'
                                        }`}
                                        title="Mostrar / ocultar pantalla dividida de Medio Tiempo en TV"
                                    >
                                        <span>⏱️</span>
                                        <span className="hidden sm:inline">{liveMatch.tvSettings?.halftimeActive ? 'Medio Tiempo ON' : 'Medio Tiempo'}</span>
                                        <span className="sm:hidden">{liveMatch.tvSettings?.halftimeActive ? 'M.T. ON' : 'M. Tiempo'}</span>
                                    </button>
                                    {getEmphasisLogosList(activeTournament, liveMatch).length > 1 && (
                                      <button
                                          type="button"
                                          onClick={handleCycleEmphasisLogo}
                                          className="px-3 py-2 rounded-lg text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow transition shrink-0 min-h-[40px] whitespace-nowrap bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-200 border border-indigo-400/35"
                                          title="Cambiar al siguiente logo de énfasis y reproducir transición"
                                      >
                                          <span>🔄</span>
                                          <span>
                                            Logo {((liveMatch.tvSettings?.activeEmphasisLogoIndex || 0) % getEmphasisLogosList(activeTournament, liveMatch).length) + 1}/{getEmphasisLogosList(activeTournament, liveMatch).length}
                                          </span>
                                      </button>
                                    )}
                                    <div className="inline-flex items-center shrink-0">
                                        <button
                                            type="button"
                                            onClick={() => updateLiveMatch(prev => prev ? {
                                                ...prev,
                                                tvSettings: {
                                                    ...(prev.tvSettings || { style: 'horizontal' }),
                                                    showDigitalScoreboard: !prev.tvSettings?.showDigitalScoreboard,
                                                },
                                            } : null)}
                                            className={`px-3 py-2 text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow transition min-h-[40px] whitespace-nowrap shrink-0 ${
                                                liveMatch.tvSettings?.showDigitalScoreboard
                                                    ? 'rounded-l-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-[0_0_15px_rgba(16,185,129,0.45)]'
                                                    : 'rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/30'
                                            }`}
                                            title={liveMatch.tvSettings?.showDigitalScoreboard ? 'Desactivar Marcador Digital Stat Set (para poner Challenger)' : 'Activar Marcador Digital General (Stat Set) en una sola pantalla'}
                                        >
                                            <span>🖥️</span>
                                            <span className="hidden sm:inline">
                                                {liveMatch.tvSettings?.showDigitalScoreboard ? 'Stat Set Público ON' : 'Marcador Digital'}
                                            </span>
                                            <span className="sm:hidden">
                                                {liveMatch.tvSettings?.showDigitalScoreboard ? 'Público ON' : 'Marcador'}
                                            </span>
                                        </button>
                                        {liveMatch.tvSettings?.showDigitalScoreboard && (
                                            <button
                                                type="button"
                                                onClick={() => setTvMode(true)}
                                                className="px-2.5 py-2 rounded-r-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-black min-h-[40px] border-l border-black/20 whitespace-nowrap shrink-0"
                                                title="Ver Marcador Digital General (Stat Set) en pantalla completa"
                                            >
                                                Ver
                                            </button>
                                        )}
                                    </div>
                                    <div className="inline-flex items-center shrink-0">
                                        <button
                                            type="button"
                                            onClick={() => updateLiveMatch(prev => {
                                                if (!prev) return null;
                                                const nextVal = !prev.tvSettings?.showStandingsLive;
                                                return {
                                                    ...prev,
                                                    tvSettings: {
                                                        ...(prev.tvSettings || { style: 'horizontal' }),
                                                        showStandingsLive: nextVal,
                                                        ...(nextVal ? { showMatchupVersus: false, halftimeActive: false, showDigitalScoreboard: false } : {}),
                                                    },
                                                };
                                            })}
                                            className={`px-3 py-2 text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow transition min-h-[40px] whitespace-nowrap shrink-0 ${
                                                liveMatch.tvSettings?.showStandingsLive
                                                    ? 'rounded-l-lg bg-amber-400 hover:bg-amber-300 text-slate-950 shadow-[0_0_15px_rgba(251,191,36,0.45)]'
                                                    : 'rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30'
                                            }`}
                                            title="Mostrar / ocultar Tabla de Posiciones en vivo (TV y vMix)"
                                        >
                                            <span>🏆</span>
                                            <span>{liveMatch.tvSettings?.showStandingsLive ? 'Tabla ON' : 'Tabla'}</span>
                                        </button>
                                        {liveMatch.tvSettings?.showStandingsLive && (
                                            <button
                                                type="button"
                                                onClick={() => updateLiveMatch(prev => prev ? {
                                                    ...prev,
                                                    tvSettings: { ...(prev.tvSettings || { style: 'horizontal' }), showStandingsLive: false },
                                                } : null)}
                                                className="px-2 py-2 rounded-r-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-black min-h-[40px] border-l border-black/20"
                                                title="Quitar Tabla de TV"
                                            >
                                                ✕
                                            </button>
                                        )}
                                    </div>
                                    <div className="inline-flex items-center shrink-0">
                                        <button
                                            type="button"
                                            onClick={() => setShowMatchupPanel(prev => !prev)}
                                            className={`px-3 py-2 text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow transition min-h-[40px] whitespace-nowrap shrink-0 ${
                                                liveMatch.tvSettings?.showMatchupVersus
                                                    ? 'rounded-l-lg bg-rose-500 hover:bg-rose-400 text-white shadow-[0_0_15px_rgba(244,63,94,0.45)]'
                                                    : showMatchupPanel
                                                    ? 'rounded-lg bg-rose-600/30 text-rose-200 border border-rose-400/60'
                                                    : 'rounded-lg bg-slate-800 hover:bg-slate-700 text-rose-300 border border-rose-500/30'
                                            }`}
                                            title="Elegir y mostrar el Versus de los equipos que van a jugar en TV y vMix"
                                        >
                                            <span>⚔️</span>
                                            <span>{liveMatch.tvSettings?.showMatchupVersus ? 'Versus ON' : 'Versus'}</span>
                                        </button>
                                        {liveMatch.tvSettings?.showMatchupVersus && (
                                            <button
                                                type="button"
                                                onClick={() => updateLiveMatch(prev => prev ? {
                                                    ...prev,
                                                    tvSettings: { ...(prev.tvSettings || { style: 'horizontal' }), showMatchupVersus: false },
                                                } : null)}
                                                className="px-2 py-2 rounded-r-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-black min-h-[40px] border-l border-black/20"
                                                title="Quitar Versus de TV"
                                            >
                                                ✕
                                            </button>
                                        )}
                                    </div>
                                    <button onClick={() => setTvMode(true)} className="bg-blue-600 hover:bg-blue-500 text-white px-3 py-2 rounded-lg text-[11px] font-bold uppercase tracking-wider shadow focus:ring-2 focus:ring-blue-400 outline-none shrink-0 min-h-[40px]">TV 📺</button>
                                    <button onClick={() => setShowStreamGuide(true)} className="bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-2 rounded-lg text-[11px] font-bold uppercase tracking-wider shadow border border-indigo-400/30 focus:ring-2 focus:ring-indigo-400 outline-none shrink-0 min-h-[40px]" title="Conectar y transmitir con vMix / OBS / Móvil">🎥 vMix</button>
                                    <button onClick={openEditRules} className="bg-slate-700/90 hover:bg-slate-600 text-white px-3 py-2 rounded-lg text-[11px] font-bold uppercase tracking-wider border border-sky-200/35 focus:ring-2 focus:ring-vnl-accent/50 outline-none shrink-0 min-h-[40px]">Reglas</button>
                                    {liveMatch.status === 'playing' && <button onClick={() => {if(confirm('¿Terminar Set actual manualmente?')) handleSetOperation('FINISH', liveMatch.currentSet - 1)}} className="bg-orange-600/85 hover:bg-orange-500 text-white border border-orange-300/50 px-3 py-2 rounded-lg text-[11px] font-bold uppercase tracking-wider shrink-0 min-h-[40px]">Fin Set</button>}
                                    <button onClick={handleOpenMvpSelection} className="bg-red-600/85 hover:bg-red-500 text-white border border-red-300/50 px-3 py-2 rounded-lg text-[11px] font-bold uppercase tracking-wider shrink-0 min-h-[40px]">Fin Partido</button>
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
                     
                     {/* SELECTOR RÁPIDO DE GRUPO PARA TABLA EN VIVO */}
                     {canControlMatch && liveMatch.tvSettings?.showStandingsLive && (() => {
                         const grpKeys = sortGroupKeys(Object.keys(activeTournament.groups || {}));
                         if (grpKeys.length <= 1) return null;
                         const currentFilter = liveMatch.tvSettings?.standingsGroupFilter || 'ALL';
                         return (
                             <div className="bg-slate-900/95 border border-amber-400/35 rounded-xl p-2.5 flex flex-wrap items-center gap-2 shadow-lg">
                                 <span className="text-[11px] font-black uppercase tracking-wider text-amber-300 px-1">🏆 Tabla en Vivo:</span>
                                 <button
                                     type="button"
                                     onClick={() => updateLiveMatch(prev => prev ? {
                                         ...prev,
                                         tvSettings: { ...(prev.tvSettings || { style: 'horizontal' }), standingsGroupFilter: 'ALL' },
                                     } : null)}
                                     className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase transition cursor-pointer ${
                                         currentFilter === 'ALL'
                                             ? 'bg-amber-400 text-slate-950'
                                             : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border border-white/10'
                                     }`}
                                 >
                                     Todos
                                 </button>
                                 {grpKeys.map(g => (
                                     <button
                                         key={g}
                                         type="button"
                                         onClick={() => updateLiveMatch(prev => prev ? {
                                             ...prev,
                                             tvSettings: { ...(prev.tvSettings || { style: 'horizontal' }), standingsGroupFilter: g },
                                         } : null)}
                                         className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase transition cursor-pointer ${
                                             currentFilter === g
                                                 ? 'bg-amber-400 text-slate-950'
                                                 : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border border-white/10'
                                         }`}
                                     >
                                         {g}
                                     </button>
                                 ))}
                             </div>
                         );
                     })()}

                     {/* PANEL DE VERSUS DE EQUIPOS QUE VAN A JUGAR (PARA EN VIVO / VMIX) */}
                     {canControlMatch && showMatchupPanel && (() => {
                         const allFixtures = activeTournament.fixtures || [];
                         const readyFixtures = allFixtures.filter(f =>
                             Boolean(f.teamAId && f.teamBId) &&
                             !f.teamAId.startsWith('PLACEHOLDER') &&
                             !f.teamBId.startsWith('PLACEHOLDER')
                         );
                         const sortedFixtures = [...readyFixtures].sort((a, b) => {
                             // Put unfinished upcoming matches first, then live, then finished
                             const rank = (f: typeof a) =>
                                 f.id === liveMatch.matchId ? 0 : f.status !== 'finished' ? 1 : 2;
                             const rDiff = rank(a) - rank(b);
                             if (rDiff !== 0) return rDiff;
                             const da = `${a.date || ''} ${a.time || ''}`;
                             const db = `${b.date || ''} ${b.time || ''}`;
                             return da.localeCompare(db);
                         });
                         const activeFxId = liveMatch.tvSettings?.matchupFixtureId;
                         const isShowing = Boolean(liveMatch.tvSettings?.showMatchupVersus);
                         const showFixtureOnLive = (fixtureId: string) => {
                             updateLiveMatch(prev => prev ? {
                                 ...prev,
                                 tvSettings: {
                                     ...(prev.tvSettings || { style: 'horizontal' }),
                                     showMatchupVersus: true,
                                     matchupFixtureId: fixtureId,
                                     showStandingsLive: false,
                                     halftimeActive: false,
                                     showDigitalScoreboard: false,
                                 },
                             } : null);
                         };

                         return (
                             <div className="bg-slate-900/95 border border-rose-500/35 rounded-xl p-3 space-y-2.5 shadow-xl">
                                 <div className="flex flex-wrap items-center justify-between gap-2">
                                     <div className="flex items-center gap-2">
                                         <span className="text-sm font-black uppercase tracking-wider text-rose-300">
                                             ⚔️ Versus de Equipos en Vivo
                                         </span>
                                         {isShowing && (
                                             <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black uppercase animate-pulse">
                                                 EN AIRE
                                             </span>
                                         )}
                                     </div>
                                     <div className="flex items-center gap-1.5">
                                         {isShowing && (
                                             <button
                                                 type="button"
                                                 onClick={() => updateLiveMatch(prev => prev ? {
                                                     ...prev,
                                                     tvSettings: { ...(prev.tvSettings || { style: 'horizontal' }), showMatchupVersus: false },
                                                 } : null)}
                                                 className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-black uppercase cursor-pointer"
                                             >
                                                 Quitar de TV
                                             </button>
                                         )}
                                         <button
                                             type="button"
                                             onClick={() => setShowMatchupPanel(false)}
                                             className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-300 text-[11px] font-bold uppercase cursor-pointer"
                                         >
                                             Cerrar
                                         </button>
                                     </div>
                                 </div>
                                 <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-0.5">
                                     {sortedFixtures.map(fix => {
                                         const tA = activeTournament.teams.find(t => t.id === fix.teamAId);
                                         const tB = activeTournament.teams.find(t => t.id === fix.teamBId);
                                         if (!tA || !tB) return null;
                                         const isCurrent = fix.id === liveMatch.matchId;
                                         const isSelectedOnAir = isShowing && activeFxId === fix.id;
                                         return (
                                             <button
                                                 key={fix.id}
                                                 type="button"
                                                 onClick={() => showFixtureOnLive(fix.id)}
                                                 className={`text-left p-2.5 rounded-xl border transition cursor-pointer flex flex-col gap-1 ${
                                                     isSelectedOnAir
                                                         ? 'bg-rose-600/25 border-rose-400 shadow-[0_0_16px_rgba(244,63,94,0.3)]'
                                                         : 'bg-slate-800/80 hover:bg-slate-700/80 border-white/10'
                                                 }`}
                                             >
                                                 <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase">
                                                     <span className={isCurrent ? 'text-red-400' : fix.status === 'finished' ? 'text-slate-400' : 'text-amber-300'}>
                                                         {isCurrent ? '● En vivo' : fix.status === 'finished' ? `Final ${fix.resultString || ''}` : 'Próximo'}
                                                     </span>
                                                     <span className="text-slate-400 truncate">
                                                         {fix.group || ''}{fix.time ? ` · ${fix.time}` : ''}
                                                     </span>
                                                 </div>
                                                 <div className="text-xs font-black text-white uppercase truncate">
                                                     {tA.name} <span className="text-amber-300 italic">VS</span> {tB.name}
                                                 </div>
                                                 {fix.date && (
                                                     <span className="text-[10px] text-slate-400 font-mono">
                                                         📅 {parseFixtureDate(fix.date).toLocaleDateString('es-ES')}
                                                     </span>
                                                 )}
                                             </button>
                                         );
                                     })}
                                     {sortedFixtures.length === 0 && (
                                         <div className="col-span-full text-center text-xs text-slate-400 py-4">
                                             No hay partidos programados con equipos asignados.
                                         </div>
                                     )}
                                 </div>
                             </div>
                         );
                     })()}

                     {/* SECCIÓN DE BOTONES DE DESAFÍO (ÉNFASIS DE TÍTULOS EN VIVO) */}
                     {showChallengesPanel && (() => {
                         const fixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
                         const tA = activeTournament.teams.find(t => t.id === fixture?.teamAId);
                         const tB = activeTournament.teams.find(t => t.id === fixture?.teamBId);
                         if (!tA || !tB) return null;

                         return (
                             <div className="mb-4">
                                 <ChallengeButtonsPanel 
                                     match={liveMatch}
                                     teamA={tA}
                                     teamB={tB}
                                     onUpdateMatch={(updates) => updateLiveMatch(prev => prev ? { ...prev, ...updates } : null)}
                                     onOpenHighlights={() => setShowHighlightPicker(true)}
                                     onClose={() => setShowChallengesPanel(false)}
                                 />
                             </div>
                         );
                     })()}

                     {/* Game Area */}
                     <div className="flex flex-col lg:grid lg:grid-cols-12 gap-6">
                        
                        {/* 1. Scoreboard (Top on Mobile, Center Top on Desktop via Flex Column) */}
                        <div className="order-1 lg:col-span-6 lg:order-2 flex flex-col gap-4">
                            {/* Scoreboard Display */}
                            {(() => {
                                const fx = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
                                const tA = activeTournament.teams.find(t => t.id === fx?.teamAId);
                                const tB = activeTournament.teams.find(t => t.id === fx?.teamBId);
                                const leftTeam = effectiveSwapSides ? tB : tA;
                                const rightTeam = effectiveSwapSides ? tA : tB;
                                const leftScore = effectiveSwapSides ? liveMatch.scoreB : liveMatch.scoreA;
                                const rightScore = effectiveSwapSides ? liveMatch.scoreA : liveMatch.scoreB;
                                const leftServing = Boolean(leftTeam?.id && liveMatch.servingTeamId === leftTeam.id);
                                const rightServing = Boolean(rightTeam?.id && liveMatch.servingTeamId === rightTeam.id);
                                return (
                                    <div className="bg-black/60 rounded-xl border border-white/10 p-4 flex justify-between items-center shadow-2xl relative overflow-hidden gap-2">
                                        <div className={`w-[38%] min-w-0 text-left pl-2.5 border-l-4 ${effectiveSwapSides ? 'border-rose-500' : 'border-cyan-400'}`}>
                                            <div className="flex items-center gap-1.5 min-w-0">
                                                <span className="text-[10px] sm:text-xs font-black uppercase tracking-wide text-slate-300 truncate">{leftTeam?.name || 'Local'}</span>
                                                {leftServing && <span className="text-[10px] shrink-0">🏐</span>}
                                            </div>
                                            <div className="text-4xl lg:text-6xl font-black text-white tabular-nums leading-tight">{leftScore}</div>
                                        </div>
                                        <div className="flex flex-col items-center z-10 w-[24%] shrink-0">
                                            <div className="text-[10px] md:text-xs font-bold text-slate-500 uppercase tracking-widest text-center truncate w-full">Set {liveMatch.currentSet}</div>
                                            <div className="text-xl md:text-2xl font-black text-white italic">VS</div>
                                            {liveMatch.status === 'finished_set' && (
                                                <button onClick={handleStartNextSet} className="mt-2 bg-green-600 hover:bg-green-500 text-white px-4 py-1 rounded-full text-xs font-bold uppercase animate-pulse shadow-lg whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-green-400">
                                                    Siguiente Set
                                                </button>
                                            )}
                                            {liveMatch.status === 'warmup' && canManageActiveTournament && (
                                                <button onClick={handleStartGame} className="mt-2 bg-green-600 hover:bg-green-500 text-white px-4 py-1 rounded-full text-xs font-bold uppercase animate-pulse shadow-lg whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-green-400">
                                                    Iniciar Partido
                                                </button>
                                            )}
                                        </div>
                                        <div className={`w-[38%] min-w-0 text-right pr-2.5 border-r-4 ${effectiveSwapSides ? 'border-cyan-400' : 'border-rose-500'}`}>
                                            <div className="flex items-center justify-end gap-1.5 min-w-0">
                                                {rightServing && <span className="text-[10px] shrink-0">🏐</span>}
                                                <span className="text-[10px] sm:text-xs font-black uppercase tracking-wide text-slate-300 truncate">{rightTeam?.name || 'Visita'}</span>
                                            </div>
                                            <div className="text-4xl lg:text-6xl font-black text-white tabular-nums leading-tight">{rightScore}</div>
                                        </div>
                                    </div>
                                );
                            })()}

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

                                    <div className="flex flex-col gap-2 bg-black/35 rounded-xl p-2.5 mb-2 border border-emerald-500/25">
                                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                            <div className="min-w-0">
                                                <span className="text-xs font-black text-emerald-300 uppercase tracking-wider block">
                                                    🖥️ Marcador Digital (Stat Set)
                                                </span>
                                                <span className="text-[10px] text-slate-400 block">
                                                    Muestra las estadísticas y marcador del Set en pantalla pública
                                                </span>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => updateLiveMatch(prev => prev ? {
                                                    ...prev,
                                                    tvSettings: {
                                                        ...(prev.tvSettings || { style: 'horizontal' }),
                                                        showDigitalScoreboard: !prev.tvSettings?.showDigitalScoreboard,
                                                    },
                                                } : null)}
                                                className={`px-3.5 py-2 rounded-lg text-xs font-black uppercase tracking-wider transition whitespace-nowrap shrink-0 min-h-[42px] ${
                                                    liveMatch.tvSettings?.showDigitalScoreboard
                                                        ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-[0_0_12px_rgba(16,185,129,0.4)]'
                                                        : 'bg-slate-700 hover:bg-slate-600 text-slate-200'
                                                }`}
                                            >
                                                {liveMatch.tvSettings?.showDigitalScoreboard ? 'Activo (Desactivar)' : 'Activar'}
                                            </button>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (!liveMatch.tvSettings?.showDigitalScoreboard) {
                                                    updateLiveMatch(prev => prev ? {
                                                        ...prev,
                                                        tvSettings: {
                                                            ...(prev.tvSettings || { style: 'horizontal' }),
                                                            showDigitalScoreboard: true,
                                                        },
                                                    } : null);
                                                }
                                                setTvMode(true);
                                            }}
                                            className="w-full py-2 px-3 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-400/30 text-[11px] font-black uppercase tracking-wider transition min-h-[40px]"
                                        >
                                            📺 Abrir Stat Set Digital en TV
                                        </button>
                                    </div>

                                    {/* MEDIO TIEMPO & LOGOS DE ÉNFASIS */}
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2">
                                        <div className="bg-blue-950/35 border border-blue-500/30 rounded-xl p-2.5 flex flex-col justify-between gap-2">
                                            <div>
                                                <span className="text-xs font-black text-blue-300 uppercase tracking-wider block">
                                                    ⏱️ Medio Tiempo TV
                                                </span>
                                                <span className="text-[10px] text-slate-400 block">
                                                    Pantalla dividida de descanso y puntos por rally
                                                </span>
                                            </div>
                                            <div className="flex gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => updateLiveMatch(prev => prev ? {
                                                        ...prev,
                                                        tvSettings: {
                                                            ...(prev.tvSettings || { style: 'horizontal' }),
                                                            halftimeActive: !prev.tvSettings?.halftimeActive,
                                                        },
                                                    } : null)}
                                                    className={`flex-1 py-2 px-3 rounded-lg text-xs font-black uppercase tracking-wider transition min-h-[40px] ${
                                                        liveMatch.tvSettings?.halftimeActive
                                                            ? 'bg-blue-600 text-white shadow-[0_0_14px_rgba(37,99,235,0.55)]'
                                                            : 'bg-slate-800 hover:bg-slate-700 text-blue-200 border border-white/10'
                                                    }`}
                                                >
                                                    {liveMatch.tvSettings?.halftimeActive ? 'Activo (Quitar)' : 'Activar Medio Tiempo'}
                                                </button>
                                                {liveMatch.tvSettings?.halftimeActive && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setTvMode(true)}
                                                        className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-black uppercase min-h-[40px]"
                                                        title="Ver en Pantalla TV"
                                                    >
                                                        Ver
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        <div className="bg-indigo-950/35 border border-indigo-500/30 rounded-xl p-2.5 flex flex-col justify-between gap-2">
                                            {(() => {
                                                const logos = getEmphasisLogosList(activeTournament, liveMatch);
                                                const activeIdx = logos.length > 0 ? (liveMatch.tvSettings?.activeEmphasisLogoIndex || 0) % logos.length : 0;
                                                const currentLogo = logos[activeIdx];
                                                return (
                                                    <>
                                                        <div className="flex items-center justify-between gap-2">
                                                            <div className="min-w-0">
                                                                <span className="text-xs font-black text-indigo-300 uppercase tracking-wider block">
                                                                    ✨ Logo de Énfasis
                                                                </span>
                                                                <span className="text-[10px] text-slate-400 block">
                                                                    {logos.length > 0 ? `Activo ${activeIdx + 1} de ${logos.length}` : 'Sin logos configurados'}
                                                                </span>
                                                            </div>
                                                            {currentLogo && (
                                                                <img src={currentLogo} className="w-9 h-9 object-contain shrink-0" alt="Énfasis" />
                                                            )}
                                                        </div>
                                                        <div className="flex gap-1.5">
                                                            <button
                                                                type="button"
                                                                onClick={handleCycleEmphasisLogo}
                                                                className="flex-1 py-2 px-2.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-[11px] font-black uppercase tracking-wider transition min-h-[40px]"
                                                                title="Alternar logo de énfasis y disparar animación"
                                                            >
                                                                🔄 Cambiar Logo
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => setTourneyLogoPickerTarget('live_secondary')}
                                                                className="px-2.5 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-indigo-200 text-[11px] font-bold uppercase min-h-[40px] shrink-0"
                                                                title="Agregar o cambiar logo adicional de énfasis"
                                                            >
                                                                + Adicional
                                                            </button>
                                                        </div>
                                                    </>
                                                );
                                            })()}
                                        </div>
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
                                            {(() => {
                                                const vsFixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
                                                const vsTeamA = activeTournament.teams.find(t => t.id === vsFixture?.teamAId);
                                                const vsTeamB = activeTournament.teams.find(t => t.id === vsFixture?.teamBId);
                                                const norm = (s?: string) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                                                const allPlayersA = [...liveMatch.rotationA, ...liveMatch.benchA];
                                                const allPlayersB = [...liveMatch.rotationB, ...liveMatch.benchB];
                                                const resolveVsPreview = (
                                                    explicitId: string | undefined,
                                                    liveList: Player[],
                                                    teamPool: Player[]
                                                ) => {
                                                    const chosen =
                                                        (explicitId && (teamPool.find(p => p.id === explicitId) || liveList.find(p => p.id === explicitId))) ||
                                                        (() => {
                                                            const f = liveMatch.tvSettings?.versusPositionFilter || '';
                                                            if (f.startsWith('pos_')) {
                                                                const idx = Math.max(0, Math.min(5, parseInt(f.replace('pos_', '')) - 1));
                                                                return liveList[idx] || teamPool[idx];
                                                            }
                                                            if (f) {
                                                                const nf = norm(f);
                                                                return teamPool.find(p => norm(p.role).includes(nf)) || liveList.find(p => norm(p.role).includes(nf));
                                                            }
                                                            return liveList[0] || teamPool[0];
                                                        })();
                                                    if (!chosen) return null;
                                                    const fromTeam = teamPool.find(
                                                        p => p.id === chosen.id || (p.number === chosen.number && norm(p.name) === norm(chosen.name))
                                                    );
                                                    const fromLive = liveList.find(
                                                        p => p.id === chosen.id || (p.number === chosen.number && norm(p.name) === norm(chosen.name))
                                                    );
                                                    return {
                                                        player: chosen,
                                                        photoUrl: chosen.profile?.photoUrl || fromTeam?.profile?.photoUrl || fromLive?.profile?.photoUrl || '',
                                                    };
                                                };
                                                const previewA = resolveVsPreview(liveMatch.tvSettings?.versusPlayerAId, allPlayersA, vsTeamA?.players || []);
                                                const previewB = resolveVsPreview(liveMatch.tvSettings?.versusPlayerBId, allPlayersB, vsTeamB?.players || []);

                                                return (
                                                <div className="grid grid-cols-2 gap-2">
                                                    {/* Jugador EQ A */}
                                                    <div className="flex flex-col gap-1.5">
                                                        <label className="text-[9px] font-black text-cyan-400 uppercase tracking-wider flex items-center justify-between">
                                                            <span>Jugador EQ. A</span>
                                                        </label>
                                                        {previewA && (
                                                            <div className="flex items-center gap-2 p-1.5 rounded-lg bg-cyan-950/35 border border-cyan-500/25">
                                                                <div className="w-10 h-10 rounded-lg bg-black/60 border border-cyan-400/40 overflow-hidden shrink-0 flex items-center justify-center">
                                                                    {previewA.photoUrl ? (
                                                                        <img src={previewA.photoUrl} alt={previewA.player.name} className="w-full h-full object-cover object-top" />
                                                                    ) : (
                                                                        <span className="text-xs font-black text-cyan-300">#{previewA.player.number}</span>
                                                                    )}
                                                                </div>
                                                                <div className="min-w-0 flex-1">
                                                                    <div className="text-[11px] font-black text-white truncate">{previewA.player.name}</div>
                                                                    <div className="text-[9px] font-bold text-cyan-300/90 uppercase truncate">
                                                                        {previewA.photoUrl ? `#${previewA.player.number} · ${previewA.player.role}` : 'Sin foto guardada'}
                                                                    </div>
                                                                </div>
                                                                {vsTeamA && (isAdmin || canEditTeam(vsTeamA.id)) && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            const canonical = registeredTeams.find(t => t.id === vsTeamA.id)?.players?.find(p => p.id === previewA.player.id) || previewA.player;
                                                                            setEditingPlayer(canonical);
                                                                        }}
                                                                        className="px-2 py-1 rounded-md bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/40 text-cyan-200 text-[9px] font-black uppercase shrink-0"
                                                                        title={previewA.photoUrl ? 'Cambiar foto' : 'Subir foto del jugador'}
                                                                    >
                                                                        {previewA.photoUrl ? 'Foto' : '+ Foto'}
                                                                    </button>
                                                                )}
                                                            </div>
                                                        )}
                                                        <select
                                                            value={liveMatch.tvSettings?.versusPlayerAId || ''}
                                                            onChange={e => {
                                                                const val = e.target.value;
                                                                updateLiveMatch(prev => prev ? {...prev, tvSettings: {...(prev.tvSettings || {style:'horizontal'}), versusPlayerAId: val || undefined}} : null);
                                                            }}
                                                            className="p-2 bg-slate-900 border border-cyan-500/30 text-white text-[11px] font-bold outline-none rounded uppercase focus:border-cyan-400"
                                                        >
                                                            <option value="">-- Auto (Por Posición) --</option>
                                                            {allPlayersA.sort((p1, p2) => p1.number - p2.number).map(p => (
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
                                                    <div className="flex flex-col gap-1.5">
                                                        <label className="text-[9px] font-black text-rose-400 uppercase tracking-wider flex items-center justify-between">
                                                            <span>Jugador EQ. B</span>
                                                        </label>
                                                        {previewB && (
                                                            <div className="flex items-center gap-2 p-1.5 rounded-lg bg-rose-950/35 border border-rose-500/25">
                                                                <div className="w-10 h-10 rounded-lg bg-black/60 border border-rose-400/40 overflow-hidden shrink-0 flex items-center justify-center">
                                                                    {previewB.photoUrl ? (
                                                                        <img src={previewB.photoUrl} alt={previewB.player.name} className="w-full h-full object-cover object-top" />
                                                                    ) : (
                                                                        <span className="text-xs font-black text-rose-300">#{previewB.player.number}</span>
                                                                    )}
                                                                </div>
                                                                <div className="min-w-0 flex-1">
                                                                    <div className="text-[11px] font-black text-white truncate">{previewB.player.name}</div>
                                                                    <div className="text-[9px] font-bold text-rose-300/90 uppercase truncate">
                                                                        {previewB.photoUrl ? `#${previewB.player.number} · ${previewB.player.role}` : 'Sin foto guardada'}
                                                                    </div>
                                                                </div>
                                                                {vsTeamB && (isAdmin || canEditTeam(vsTeamB.id)) && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            const canonical = registeredTeams.find(t => t.id === vsTeamB.id)?.players?.find(p => p.id === previewB.player.id) || previewB.player;
                                                                            setEditingPlayer(canonical);
                                                                        }}
                                                                        className="px-2 py-1 rounded-md bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-rose-200 text-[9px] font-black uppercase shrink-0"
                                                                        title={previewB.photoUrl ? 'Cambiar foto' : 'Subir foto del jugador'}
                                                                    >
                                                                        {previewB.photoUrl ? 'Foto' : '+ Foto'}
                                                                    </button>
                                                                )}
                                                            </div>
                                                        )}
                                                        <select
                                                            value={liveMatch.tvSettings?.versusPlayerBId || ''}
                                                            onChange={e => {
                                                                const val = e.target.value;
                                                                updateLiveMatch(prev => prev ? {...prev, tvSettings: {...(prev.tvSettings || {style:'horizontal'}), versusPlayerBId: val || undefined}} : null);
                                                            }}
                                                            className="p-2 bg-slate-900 border border-rose-500/30 text-white text-[11px] font-bold outline-none rounded uppercase focus:border-rose-400"
                                                        >
                                                            <option value="">-- Auto (Por Posición) --</option>
                                                            {allPlayersB.sort((p1, p2) => p1.number - p2.number).map(p => (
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
                                                );
                                            })()}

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

                                </div>
                            )}
                            
                            {/* Courts - Desktop Only here, hidden on mobile */}
                            <div className={`hidden lg:flex ${isVertical && currentUser.role !== 'REFEREE' && currentUser.role !== 'MAIN_REFEREE' ? 'flex-row' : 'flex-col'} gap-1`}>
                                <Court 
                                    players={effectiveSwapSides ? liveMatch.rotationB : liveMatch.rotationA} 
                                    serving={liveMatch.servingTeamId === (effectiveSwapSides ? activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId : activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId)}
                                    teamName={activeTournament.teams.find(t => t.id === (effectiveSwapSides ? activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId : activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId))?.name!}
                                    variant={(currentUser.role === 'REFEREE' || currentUser.role === 'MAIN_REFEREE') ? 'referee' : 'default'}
                                    isVertical={isVertical && currentUser.role !== 'REFEREE' && currentUser.role !== 'MAIN_REFEREE'}
                                    courtSide="top"
                                />
                                <div className={`${isVertical && currentUser.role !== 'REFEREE' && currentUser.role !== 'MAIN_REFEREE' ? 'w-1 h-full' : 'h-2 w-full'} bg-white/80 rounded-full flex items-center justify-center relative`}>
                                  {(!isVertical || currentUser.role === 'REFEREE' || currentUser.role === 'MAIN_REFEREE') && (
                                    <span className="bg-slate-950 text-white text-[8px] font-black tracking-widest px-2 py-0.5 rounded-full border border-white/40 uppercase">RED</span>
                                  )}
                                </div>
                                <Court 
                                    players={effectiveSwapSides ? liveMatch.rotationA : liveMatch.rotationB} 
                                    serving={liveMatch.servingTeamId === (effectiveSwapSides ? activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId : activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId)}
                                    teamName={activeTournament.teams.find(t => t.id === (effectiveSwapSides ? activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId : activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId))?.name!}
                                    variant={(currentUser.role === 'REFEREE' || currentUser.role === 'MAIN_REFEREE') ? 'referee' : 'default'}
                                    isVertical={isVertical && currentUser.role !== 'REFEREE' && currentUser.role !== 'MAIN_REFEREE'}
                                    courtSide="bottom"
                                />
                            </div>
                        </div>

                        {/* 2. Team A Control (Middle Left on Desktop) */}
                        <div className={`${mobileMatchTab === 'scoring' ? 'block' : 'hidden lg:block'} ${effectiveSwapSides ? 'order-3 lg:order-3' : 'order-2 lg:order-1'} lg:col-span-3 space-y-4`}>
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
                        <div className={`${mobileMatchTab === 'scoring' ? 'block' : 'hidden lg:block'} ${effectiveSwapSides ? 'order-2 lg:order-1' : 'order-3 lg:order-3'} lg:col-span-3 space-y-4`}>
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
                                    players={effectiveSwapSides ? liveMatch.rotationB : liveMatch.rotationA} 
                                    serving={liveMatch.servingTeamId === (effectiveSwapSides ? activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId : activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId)}
                                    teamName={activeTournament.teams.find(t => t.id === (effectiveSwapSides ? activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId : activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId))?.name!}
                                    variant={(currentUser.role === 'REFEREE' || currentUser.role === 'MAIN_REFEREE') ? 'referee' : 'default'}
                                    isVertical={false}
                                    courtSide="top"
                                />
                                <div className="h-2 w-full bg-white/80 rounded-full flex items-center justify-center relative">
                                    <span className="bg-slate-950 text-white text-[8px] font-black tracking-widest px-2 py-0.5 rounded-full border border-white/40 uppercase">RED</span>
                                </div>
                                <Court 
                                    players={effectiveSwapSides ? liveMatch.rotationA : liveMatch.rotationB} 
                                    serving={liveMatch.servingTeamId === (effectiveSwapSides ? activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId : activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId)}
                                    teamName={activeTournament.teams.find(t => t.id === (effectiveSwapSides ? activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamAId : activeTournament.fixtures?.find(f => f.id === liveMatch.matchId)?.teamBId))?.name!}
                                    variant={(currentUser.role === 'REFEREE' || currentUser.role === 'MAIN_REFEREE') ? 'referee' : 'default'}
                                    isVertical={false}
                                    courtSide="bottom"
                                />
                            </div>
                        </div>
                     </div>
                </div>
          </div>
      )}
      
      {/* 4. TEAMS MANAGEMENT VIEW */}
      {currentView === 'teams' && (() => {
          const playingCup =
            activeTournament ||
            (liveMatch?.matchId
              ? scopedTournaments.find(t => (t.fixtures || []).some(f => f.id === liveMatch.matchId))
              : null) ||
            null;
          const filteringByCup = teamsCupFilter === 'ACTIVE_CUP' && Boolean(playingCup);
          const cupTeamIds = new Set((playingCup?.teams || []).map(t => t.id));
          const visibleTeams = filteringByCup
            ? scopedTeams.filter(t => cupTeamIds.has(t.id))
            : scopedTeams;
          const availableCupsForFilter = isCoach
            ? scopedTournaments.filter(t =>
                Array.isArray(currentUser.allowedTournamentIds)
                  ? currentUser.allowedTournamentIds.includes(t.id)
                  : Boolean(coachTeamId && (t.teams || []).some(tm => tm.id === coachTeamId))
              )
            : scopedTournaments;

          return (
          <div className="space-y-8 animate-in slide-in-from-right-4">
               <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-white/10 pb-4">
                   <div className="min-w-0">
                       <h2 className="text-3xl font-black text-white uppercase italic tracking-tighter">Gestión de <span className="text-vnl-accent">Equipos</span></h2>
                       <p className="text-xs font-bold text-slate-300/90 uppercase tracking-wider mt-1">
                           {filteringByCup && playingCup
                               ? `Copa en juego: ${playingCup.name} · ${visibleTeams.length} equipo${visibleTeams.length === 1 ? '' : 's'}`
                               : `Mostrando todos los equipos · ${visibleTeams.length}`}
                       </p>
                   </div>
                   {(availableCupsForFilter.length > 0 || isTenantManager) && (
                       <div className="flex flex-wrap items-center gap-2 shrink-0">
                           {availableCupsForFilter.length > 0 && (
                               <select
                                   value={filteringByCup && playingCup ? playingCup.id : '__ALL__'}
                                   onChange={e => {
                                       const val = e.target.value;
                                       if (val === '__ALL__') {
                                           setTeamsCupFilter('ALL');
                                       } else {
                                           setActiveTournamentId(val);
                                           setTeamsCupFilter('ACTIVE_CUP');
                                       }
                                   }}
                                   className="px-3 py-2 bg-slate-900 border border-sky-200/25 rounded-xl text-xs font-bold text-white uppercase outline-none focus:border-vnl-accent cursor-pointer min-h-[40px]"
                               >
                                   {availableCupsForFilter.map(t => (
                                       <option key={t.id} value={t.id} className="bg-slate-900 text-white">
                                           🏆 {t.name} ({(t.teams || []).length})
                                       </option>
                                   ))}
                                   {isTenantManager && (
                                       <option value="__ALL__" className="bg-slate-900 text-white">
                                           Todos los equipos ({scopedTeams.length})
                                       </option>
                                   )}
                               </select>
                           )}
                       </div>
                   )}
               </div>
               
               {/* Team Form (Add or Edit - Admin/Club can create & edit own; Coach can edit ONLY their own team) */}
               {(isTenantManager || (isCoach && editingTeamId && canEditTeam(editingTeamId))) && (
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
                           {!editingTeamId && filteringByCup && playingCup && canManageTournament(playingCup) && (
                               <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-300 cursor-pointer select-none pt-1">
                                   <input
                                       type="checkbox"
                                       checked={addNewTeamToActiveCup}
                                       onChange={e => setAddNewTeamToActiveCup(e.target.checked)}
                                       className="w-4 h-4 accent-cyan-400 rounded cursor-pointer"
                                   />
                                   <span>Agregar este equipo directamente a <span className="text-vnl-accent">{playingCup.name}</span></span>
                               </label>
                           )}
                       </form>
                   </div>
               )}

               {visibleTeams.length === 0 && (
                   <div className="bg-corp-panel border border-white/10 rounded-2xl p-8 text-center space-y-3">
                       <p className="text-sm font-bold text-slate-300">
                           {filteringByCup && playingCup
                               ? `No hay equipos inscritos en ${playingCup.name}.`
                               : 'No hay equipos registrados todavía.'}
                       </p>
                       {filteringByCup && isTenantManager && scopedTeams.length > 0 && (
                           <button
                               type="button"
                               onClick={() => setTeamsCupFilter('ALL')}
                               className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold uppercase tracking-wider transition"
                           >
                               Ver todos los equipos ({scopedTeams.length})
                           </button>
                       )}
                   </div>
               )}

               {/* Teams List (Coach's assigned team prioritized first at the top) */}
               <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                   {[...visibleTeams]
                     .sort((a, b) => {
                       if (coachTeamId) {
                         if (a.id === coachTeamId) return -1;
                         if (b.id === coachTeamId) return 1;
                       }
                       return 0;
                     })
                     .map(team => {
                       const isOwnCoachTeam = Boolean(isCoach && coachTeamId && team.id === coachTeamId);
                       const editable = canEditTeam(team.id);
                       const ownerClub = isAdmin && team.ownerId ? users.find(u => u.id === team.ownerId) : undefined;
                       return (
                       <div
                         key={team.id}
                         className={`bg-corp-panel border rounded-2xl overflow-hidden group transition-all duration-200 shadow-lg flex flex-col ${
                           isOwnCoachTeam
                             ? 'border-cyan-400/65 shadow-[0_0_25px_rgba(6,182,212,0.18)] lg:col-span-2'
                             : 'border-white/10 hover:border-vnl-accent/40'
                         }`}
                       >
                           {/* Team Header */}
                           <div className={`p-4 sm:p-5 bg-gradient-to-r ${isOwnCoachTeam ? 'from-cyan-900/45 via-blue-950/35 to-transparent' : 'from-blue-950/40 via-corp-panel to-transparent'} flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/5`}>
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
                                       <div className="flex flex-wrap items-center gap-2">
                                         <h3 className="font-black text-white text-lg sm:text-xl uppercase italic tracking-tight truncate">
                                             {team.name || 'Sin nombre'}
                                         </h3>
                                         {isOwnCoachTeam && (
                                           <span className="px-2 py-0.5 rounded-md bg-cyan-400 text-slate-950 text-[9px] font-black uppercase tracking-wider shrink-0">
                                             ★ Tu Equipo
                                           </span>
                                         )}
                                         {isCoach && !isOwnCoachTeam && (
                                           <span className="px-2 py-0.5 rounded-md bg-white/10 border border-white/15 text-slate-300 text-[9px] font-bold uppercase tracking-wider shrink-0">
                                             Solo visualización
                                            </span>
                                          )}
                                          {isAdmin && ownerClub && ownerClub.role === 'CLUB' && (
                                            <span className="px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-400/35 text-cyan-200 text-[9px] font-bold uppercase tracking-wider shrink-0">
                                              {ownerClub.organizationName || ownerClub.username}
                                            </span>
                                          )}
                                       </div>
                                       <div className="flex flex-wrap items-center gap-2 mt-0.5">
                                           <span className="text-[11px] font-bold text-slate-400 tracking-wider">
                                               DT: {team.coachName || 'Sin entrenador'}
                                           </span>
                                           <span className="text-slate-600">·</span>
                                           <span className="text-[11px] font-mono text-cyan-400 font-semibold">
                                               {(team.players || []).length} Jugadores
                                           </span>
                                           <span className="text-slate-600">·</span>
                                           {(() => {
                                               const photoCount = (team.players || []).filter(p => Boolean(p.profile?.photoUrl)).length;
                                               const totalPlayers = (team.players || []).length;
                                               return (
                                                   <span className={`text-[11px] font-mono font-semibold ${photoCount > 0 && photoCount === totalPlayers ? 'text-emerald-400' : photoCount > 0 ? 'text-amber-300' : 'text-slate-500'}`}>
                                                       {photoCount}/{totalPlayers} fotos
                                                   </span>
                                               );
                                           })()}
                                       </div>
                                   </div>
                               </div>

                               {editable && (
                                   <div className="flex flex-wrap items-center gap-2 shrink-0 self-end sm:self-center">
                                       <button
                                           type="button"
                                           onClick={() => setBulkPhotoTeamId(team.id)}
                                           className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 hover:text-white font-bold text-xs uppercase tracking-wider transition active:scale-95 min-h-[40px]"
                                           title="Subir varias fotos de jugadores de este equipo a la vez"
                                       >
                                           <span>📸</span>
                                           <span>Fotos</span>
                                       </button>
                                       <button 
                                           onClick={() => handleEditTeam(team)} 
                                           className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-yellow-500/15 hover:bg-yellow-500/30 border border-yellow-500/40 text-yellow-300 hover:text-yellow-200 font-bold text-xs uppercase tracking-wider transition active:scale-95 min-h-[40px]"
                                           title="Modificar nombre, DT o escudo"
                                       >
                                           <span>✏️</span>
                                           <span>Modificar</span>
                                       </button>
                                       {canEditTeam(team.id) && isTenantManager && (
                                           <button 
                                               onClick={() => handleDeleteTeam(team.id)} 
                                               className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/30 border border-red-500/40 text-red-300 hover:text-red-200 font-bold text-xs uppercase tracking-wider transition active:scale-95 min-h-[40px]"
                                               title="Eliminar equipo"
                                           >
                                               <span>🗑️</span>
                                               <span>Eliminar</span>
                                           </button>
                                       )}
                                   </div>
                               )}
                           </div>
                           
                           {/* Players Grid */}
                           <div className="p-4 sm:p-5 flex-grow space-y-3">
                               <div className="flex items-center justify-between text-[11px] text-slate-400 font-semibold uppercase tracking-wider">
                                   <span>Plantilla Oficial</span>
                                   <span className={`text-[10px] ${editable ? 'text-vnl-accent' : 'text-slate-500'}`}>
                                     {editable ? 'Toca un jugador para editar' : 'Solo visualización'}
                                   </span>
                               </div>
                               <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                                   {(team.players || []).map(p => (
                                       <div 
                                         key={p.id} 
                                         onClick={() => setEditingPlayer(p)}
                                         className={`bg-black/30 hover:bg-white/10 p-2.5 rounded-xl border border-white/5 ${editable ? 'hover:border-vnl-accent/50' : 'hover:border-white/20'} flex flex-col items-center cursor-pointer transition-all duration-150 group/player relative`}
                                         title={editable ? `Toca para editar ficha de ${p.name}` : `Ver ficha de ${p.name}`}
                                       >
                                           <button
                                               type="button"
                                               onClick={(e) => {
                                                   e.stopPropagation();
                                                   const cupForTeam =
                                                     activeTournament && (activeTournament.teams || []).some(tm => tm.id === team.id)
                                                       ? activeTournament
                                                       : scopedTournaments.find(t => (t.teams || []).some(tm => tm.id === team.id));
                                                   downloadPlayerCard({
                                                       player: p,
                                                       team,
                                                       tournamentName: cupForTeam?.name,
                                                       appLogoUrl: displayLogoUrl,
                                                   });
                                               }}
                                               className="absolute top-1 left-1 w-6 h-6 rounded-md bg-emerald-500/85 hover:bg-emerald-400 text-slate-950 flex items-center justify-center text-[11px] shadow transition active:scale-95"
                                               title={`Descargar ficha de ${p.name}`}
                                               aria-label={`Descargar ficha de ${p.name}`}
                                           >
                                               📥
                                           </button>
                                           <div className="w-9 h-9 rounded-full bg-slate-800 flex items-center justify-center text-xs font-black text-white mb-1.5 overflow-hidden border border-white/10 group-hover/player:border-vnl-accent">
                                               {p.profile?.photoUrl ? (
                                                   <img src={p.profile.photoUrl} alt={p.name} className="w-full h-full object-cover object-top" />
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
                       );
                     })}
               </div>
          </div>
          );
      })()}

      {/* 5. USERS VIEW (Admin General & Club/Empresa managers) */}
      {currentView === 'users' && isTenantManager && (
          <UserManagement 
            users={users} 
            teams={registeredTeams}
            tournaments={tournaments}
            currentUser={currentUser}
            siteLogoUrl={isAdmin ? siteLogoUrl : isClub ? clubLogoUrl : undefined}
            onUpdateSiteLogo={isAdmin ? handleUpdateSiteLogo : isClub ? handleUpdateClubLogo : undefined}
            siteBgUrl={isAdmin ? siteBgUrl : isClub ? clubBgUrl : undefined}
            onUpdateSiteBg={isAdmin ? handleUpdateSiteBg : isClub ? handleUpdateClubBg : undefined}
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
                  <button onClick={() => setCurrentView('dashboard')} className="bg-slate-800/95 hover:bg-slate-700 text-white border border-sky-200/35 px-3 py-2 rounded-lg text-xs font-bold transition shrink-0 min-h-[40px]">← Volver</button>
                  <h2 className="text-3xl font-black text-white uppercase italic tracking-tighter">
                      Filtrar <span className="text-vnl-accent">Fixture</span>
                  </h2>
              </div>
              <div className="bg-corp-panel border border-white/15 rounded-xl p-4 flex flex-col gap-6">
                  {/* Top Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
                      <div className="flex flex-wrap items-center gap-2">
                          <button onClick={() => setShowBracket(false)} className={`px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-widest transition ${!showBracket ? 'bg-indigo-600 text-white border border-indigo-300/40' : 'bg-slate-700/90 hover:bg-slate-600 text-slate-100 border border-slate-400/40'}`}>
                              {!showBracket ? '✓ Modo Lista' : 'Modo Lista'}
                          </button>
                          <button onClick={() => setShowBracket(true)} className={`px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-widest transition ${showBracket ? 'bg-indigo-600 text-white border border-indigo-300/40' : 'bg-slate-700/90 hover:bg-slate-600 text-slate-100 border border-slate-400/40'}`}>
                              {showBracket ? '✓ Bracket / Llaves' : 'Bracket / Llaves'}
                          </button>
                          {((activeTournament.fixtures || []).length > 0 || Object.keys(activeTournament.groups || {}).length > 0) && (
                            <button
                              type="button"
                              onClick={() => setShowDailyFlyerModal(true)}
                              className="px-3.5 py-2 rounded-lg text-xs font-black uppercase tracking-wider bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-md transition flex items-center gap-1.5"
                            >
                              <span>📲</span>
                              <span>Flyer (Día / Grupos)</span>
                            </button>
                          )}
                          {!showBracket && (activeTournament.fixtures || []).length > 0 && (
                            <button
                              type="button"
                              onClick={handleDownloadFixturePng}
                              disabled={isDownloadingFixture}
                              className="px-3.5 py-2 rounded-lg text-xs font-black uppercase tracking-wider bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-md transition disabled:opacity-60 flex items-center gap-1.5"
                            >
                              <span>📥</span>
                              <span>{isDownloadingFixture ? 'Generando PNG...' : 'Descargar Fixture (PNG)'}</span>
                            </button>
                          )}
                          {canManageActiveTournament && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setFixtureEditMode(prev => prev === 'teams' ? 'none' : 'teams');
                                  setConfirmRemoveTeamId(null);
                                }}
                                className={`px-3.5 py-2 rounded-lg text-xs font-black uppercase tracking-wider border transition ${
                                  fixtureEditMode === 'teams'
                                    ? 'bg-amber-500 text-slate-950 border-amber-300'
                                    : 'bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 border-amber-300/50'
                                }`}
                              >
                                👥 Equipos ({activeTournament.teams.length})
                              </button>
                              {activeTournament.teams.length >= 2 && (
                                <button
                                  type="button"
                                  onClick={handleOpenGroupEditor}
                                  className={`px-3.5 py-2 rounded-lg text-xs font-black uppercase tracking-wider border transition ${
                                    fixtureEditMode === 'groups'
                                      ? 'bg-vnl-accent text-slate-950 border-cyan-200'
                                      : 'bg-cyan-700/60 hover:bg-cyan-600/80 text-white border-cyan-300/50'
                                  }`}
                                >
                                  🗂️ Editar Grupos
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setFixtureEditMode(prev => prev === 'manual' ? 'none' : 'manual');
                                  setConfirmClearFixtures(false);
                                }}
                                className={`px-3.5 py-2 rounded-lg text-xs font-black uppercase tracking-wider border transition ${
                                  fixtureEditMode === 'manual'
                                    ? 'bg-emerald-500 text-slate-950 border-emerald-300'
                                    : 'bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 border-emerald-300/50'
                                }`}
                              >
                                ✏️ Armar Manual
                              </button>
                            </>
                          )}
                      </div>
                      {canManageActiveTournament && activeTournament.teams.length >= 2 && (() => {
                          const sizes = computeGroupSizes(activeTournament.teams.length);
                          const allEqual = sizes.every(s => s === sizes[0]);
                          const currentGroupCount = Object.keys(activeTournament.groups || {}).filter(g => !isKnockoutGroupName(g)).length;
                          const needsGroupSplit =
                            activeTournament.teams.length >= 4 &&
                            activeTournament.format !== 'KNOCKOUT' &&
                            (currentGroupCount !== sizes.length || activeTournament.format !== 'GROUPS');
                          const splitLabel = allEqual
                            ? `Sortear en ${sizes.length} Grupos de ${sizes[0]}`
                            : `Sortear en ${sizes.length} Grupos`;

                          return (
                            <div className="flex flex-wrap items-center gap-2">
                              {confirmRandomDrawMode !== 'NONE' ? (
                                <div className="flex items-center gap-2 bg-red-950/60 border border-red-400/40 rounded-lg px-3 py-1.5">
                                  <span className="text-[11px] font-bold text-red-200">
                                    {confirmRandomDrawMode === 'AUTO'
                                      ? `¿Ajustar automáticamente (${activeTournament.teams.length} eq. en sus días)?`
                                      : confirmRandomDrawMode === 'KNOCKOUT'
                                        ? `¿Crear llave directa (${activeTournament.teams.length} equipos)?`
                                        : `¿Rehacer fixture (${activeTournament.teams.length} equipos)?`}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleRunRandomFixtureDraw(confirmRandomDrawMode)}
                                    className="px-2.5 py-1 rounded bg-vnl-accent text-slate-950 text-[10px] font-black uppercase"
                                  >
                                    Sí, generar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRandomDrawMode('NONE')}
                                    className="px-2 py-1 rounded bg-white/10 text-slate-200 text-[10px] font-bold uppercase"
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRandomDrawMode('AUTO')}
                                    className="px-3.5 py-2 rounded-lg text-[11px] font-black uppercase tracking-wider bg-emerald-500/20 hover:bg-emerald-500 text-emerald-200 hover:text-slate-950 border border-emerald-400/45 transition"
                                  >
                                    ⚡ Auto según Días
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRandomDrawMode('KNOCKOUT')}
                                    className="px-3.5 py-2 rounded-lg text-[11px] font-black uppercase tracking-wider bg-amber-500/15 hover:bg-amber-500 text-amber-300 hover:text-slate-950 border border-amber-400/40 transition"
                                  >
                                    🏆 Llave desde Inicio
                                  </button>
                                  {needsGroupSplit && (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmRandomDrawMode('GROUPS')}
                                      className="px-3.5 py-2 rounded-lg text-[11px] font-black uppercase tracking-wider bg-cyan-950/60 hover:bg-vnl-accent text-vnl-accent hover:text-black border border-vnl-accent/40 transition"
                                    >
                                      🎲 {splitLabel}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRandomDrawMode(activeTournament.format === 'GROUPS' ? 'GROUPS' : activeTournament.format === 'KNOCKOUT' ? 'KNOCKOUT' : 'LEAGUE')}
                                    className="px-3.5 py-2 rounded-lg text-[11px] font-black uppercase tracking-wider bg-white/10 hover:bg-white/20 text-white border border-white/20 transition"
                                  >
                                    🎲 Sortear de Nuevo
                                  </button>
                                  {activeTournament.fixtures && activeTournament.fixtures.length > 0 && (
                                    <div className="inline-flex items-center gap-1.5 bg-cyan-950/55 border border-cyan-400/35 rounded-lg px-2.5 py-1.5">
                                      <span className="text-[10px] font-black text-cyan-200 uppercase tracking-wider whitespace-nowrap">
                                        📅 Partidos/día
                                      </span>
                                      <input
                                        type="number"
                                        min={1}
                                        max={30}
                                        value={fixtureMaxPerDayInput}
                                        onChange={e => setFixtureMaxPerDayInput(e.target.value)}
                                        onKeyDown={e => {
                                          if (e.key === 'Enter') {
                                            const parsed = parseInt(fixtureMaxPerDayInput, 10);
                                            if (Number.isFinite(parsed) && parsed >= 1) {
                                              handleApplyMaxMatchesPerDay(parsed);
                                            }
                                          }
                                        }}
                                        placeholder="Auto"
                                        className="w-14 px-1.5 py-0.5 rounded bg-black/50 border border-white/15 text-white text-xs font-black text-center outline-none focus:border-vnl-accent"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const parsed = parseInt(fixtureMaxPerDayInput, 10);
                                          if (Number.isFinite(parsed) && parsed >= 1) {
                                            handleApplyMaxMatchesPerDay(parsed);
                                          }
                                        }}
                                        disabled={!fixtureMaxPerDayInput || parseInt(fixtureMaxPerDayInput, 10) < 1}
                                        className="px-2 py-0.5 rounded bg-vnl-accent hover:bg-cyan-400 disabled:opacity-40 text-slate-950 text-[10px] font-black uppercase transition"
                                        title="Reacomodar fechas sin perder resultados"
                                      >
                                        Aplicar
                                      </button>
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          );
                      })()}
                  </div>

                  {/* PANEL 1: Gestión de Equipos del Fixture (quitar equipos ausentes / volver a agregar) */}
                  {canManageActiveTournament && fixtureEditMode === 'teams' && (() => {
                    const availableToAdd = scopedTeams.filter(
                      rt => !activeTournament.teams.some(t => t.id === rt.id)
                    );
                    return (
                      <div className="bg-black/40 border border-amber-400/35 rounded-2xl p-4 sm:p-5 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                          <div>
                            <h3 className="text-sm font-black text-amber-300 uppercase tracking-wider">
                              Equipos en este Fixture ({activeTournament.teams.length})
                            </h3>
                            <p className="text-[11px] text-slate-400">
                              Quita los equipos que no participarán antes de sortear otro fixture aleatorio o armarlo manualmente.
                            </p>
                          </div>
                          {activeTournament.teams.length >= 2 && (
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => handleRunRandomFixtureDraw('LEAGUE')}
                                className="px-3 py-1.5 rounded-lg bg-vnl-accent hover:bg-cyan-400 text-slate-950 text-[11px] font-black uppercase tracking-wider transition"
                              >
                                🎲 Aleatorio (Liga)
                              </button>
                              {activeTournament.teams.length >= 4 && (
                                <button
                                  type="button"
                                  onClick={() => handleRunRandomFixtureDraw('GROUPS')}
                                  className="px-3 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-[11px] font-black uppercase tracking-wider transition"
                                >
                                  🎲 Aleatorio (Grupos)
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                          {activeTournament.teams.map(team => {
                            const isConfirming = confirmRemoveTeamId === team.id;
                            return (
                              <div
                                key={team.id}
                                className="flex items-center justify-between gap-2.5 bg-white/[0.04] border border-white/10 rounded-xl px-3 py-2.5"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  {team.logoUrl ? (
                                    <img src={team.logoUrl} alt={team.name} className="w-8 h-8 object-contain shrink-0" />
                                  ) : (
                                    <div className="w-8 h-8 rounded-lg bg-slate-800 flex items-center justify-center text-xs font-black text-slate-400 shrink-0">
                                      {team.name.slice(0, 2).toUpperCase()}
                                    </div>
                                  )}
                                  <div className="min-w-0">
                                    <div className="text-xs font-black text-white uppercase truncate">{team.name}</div>
                                    <div className="text-[10px] text-slate-400">{(team.players || []).length} jugadores</div>
                                  </div>
                                </div>
                                {isConfirming ? (
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveTeamFromTournament(team.id)}
                                      className="px-2 py-1 rounded-lg bg-red-600 text-white text-[10px] font-black uppercase"
                                    >
                                      Sí, quitar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmRemoveTeamId(null)}
                                      className="px-2 py-1 rounded-lg bg-white/10 text-slate-300 text-[10px] font-bold"
                                    >
                                      No
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRemoveTeamId(team.id)}
                                    className="px-2.5 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-600/35 border border-red-500/35 text-red-300 text-[10px] font-black uppercase tracking-wider shrink-0 transition"
                                  >
                                    Quitar
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {availableToAdd.length > 0 && (
                          <div className="pt-3 border-t border-white/10 space-y-2">
                            <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">
                              Agregar equipo disponible al torneo
                            </span>
                            <div className="flex flex-wrap gap-2">
                              {availableToAdd.map(team => (
                                <button
                                  key={team.id}
                                  type="button"
                                  onClick={() => handleAddTeamToTournament(team)}
                                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-200 text-xs font-bold transition"
                                >
                                  <span>+</span>
                                  {team.logoUrl && (
                                    <img src={team.logoUrl} alt={team.name} className="w-4 h-4 object-contain" />
                                  )}
                                  <span>{team.name}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* PANEL 1B: Editor Manual de Grupos (mover equipos entre grupos y regenerar fixture aleatorio) */}
                  {canManageActiveTournament && fixtureEditMode === 'groups' && (() => {
                    const groupNames = sortGroupKeys(Object.keys(groupEditorDraft));
                    const assignedIds = new Set<string>();
                    groupNames.forEach((gName) => {
                      (groupEditorDraft[gName] || []).forEach((id) => assignedIds.add(id));
                    });
                    const unassignedTeams = (activeTournament.teams || []).filter(
                      (t) => !assignedIds.has(t.id)
                    );
                    const hasCompletedMatches = (activeTournament.fixtures || []).some(
                      (f) => f.status === 'finished' || f.status === 'live'
                    );

                    return (
                      <div className="bg-black/45 border border-cyan-400/40 rounded-2xl p-4 sm:p-5 space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-3">
                          <div>
                            <h3 className="text-sm font-black text-cyan-300 uppercase tracking-wider">
                              Editar Equipos por Grupo
                            </h3>
                            <p className="text-[11px] text-slate-400">
                              Mueve los equipos manualmente entre grupos y luego genera el fixture aleatorio respetando exactamente estos grupos.
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={handleAddGroupInDraft}
                              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white border border-white/20 text-[11px] font-black uppercase tracking-wider transition"
                            >
                              + Agregar Grupo
                            </button>
                            <button
                              type="button"
                              onClick={handleShuffleDraftTeams}
                              className="px-3 py-1.5 rounded-lg bg-indigo-500/25 hover:bg-indigo-500/40 text-indigo-200 border border-indigo-400/40 text-[11px] font-black uppercase tracking-wider transition"
                            >
                              🔀 Mezclar al Azar
                            </button>
                          </div>
                        </div>

                        {groupEditorNotice && (
                          <div className="px-3 py-2 rounded-xl bg-cyan-950/60 border border-cyan-400/35 text-xs font-bold text-cyan-200">
                            {groupEditorNotice}
                          </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                          {groupNames.map((gName) => {
                            const ids = groupEditorDraft[gName] || [];
                            return (
                              <div
                                key={gName}
                                className="bg-slate-950/75 border border-white/15 rounded-xl p-3 space-y-2.5"
                              >
                                <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs font-black text-vnl-accent uppercase tracking-wider">
                                      {gName}
                                    </span>
                                    <span className="text-[10px] font-mono font-bold text-slate-300 bg-white/10 px-1.5 py-0.5 rounded">
                                      {ids.length} eq.
                                    </span>
                                  </div>
                                  {groupNames.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveGroupInDraft(gName)}
                                      className="text-[10px] font-bold text-red-300 hover:text-red-200 bg-red-500/15 hover:bg-red-500/30 border border-red-400/30 px-2 py-0.5 rounded transition"
                                      title={`Quitar ${gName} (sus equipos pasan a Sin asignar)`}
                                    >
                                      Quitar grupo
                                    </button>
                                  )}
                                </div>

                                {ids.length === 0 ? (
                                  <div className="py-4 text-center text-[11px] text-slate-500 font-bold border border-dashed border-white/10 rounded-lg">
                                    Sin equipos aún
                                  </div>
                                ) : (
                                  <div className="space-y-1.5">
                                    {ids.map((teamId) => {
                                      const team = activeTournament.teams.find((t) => t.id === teamId);
                                      if (!team) return null;
                                      return (
                                        <div
                                          key={teamId}
                                          className="flex items-center justify-between gap-2 bg-white/[0.05] border border-white/10 rounded-lg px-2.5 py-1.5"
                                        >
                                          <div className="flex items-center gap-2 min-w-0">
                                            {team.logoUrl ? (
                                              <img src={team.logoUrl} alt={team.name} className="w-5 h-5 object-contain shrink-0" />
                                            ) : (
                                              <span className="w-5 h-5 rounded-full bg-slate-800 border border-white/15 flex items-center justify-center text-[9px] font-black text-slate-300 shrink-0">
                                                {team.name.slice(0, 2).toUpperCase()}
                                              </span>
                                            )}
                                            <span className="text-xs font-bold text-white truncate">
                                              {team.name}
                                            </span>
                                          </div>
                                          <div className="flex items-center gap-1 shrink-0">
                                            <select
                                              aria-label={`Mover ${team.name} a otro grupo`}
                                              value={gName}
                                              onChange={(e) =>
                                                handleMoveTeamInDraft(
                                                  teamId,
                                                  e.target.value === '__UNASSIGNED__' ? null : e.target.value
                                                )
                                              }
                                              className="bg-black/60 border border-cyan-400/35 text-cyan-200 rounded-md px-1.5 py-1 text-[10px] font-black outline-none focus:border-vnl-accent max-w-[96px]"
                                            >
                                              {groupNames.map((optGroup) => (
                                                <option key={optGroup} value={optGroup}>
                                                  {optGroup}
                                                </option>
                                              ))}
                                              <option value="__UNASSIGNED__">Sin asignar</option>
                                            </select>
                                            <button
                                              type="button"
                                              onClick={() => handleMoveTeamInDraft(teamId, null)}
                                              className="w-6 h-6 rounded-md bg-red-500/20 hover:bg-red-600 text-red-200 hover:text-white text-[10px] font-black transition"
                                              title={`Sacar a ${team.name} de ${gName}`}
                                            >
                                              ✕
                                            </button>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {unassignedTeams.length > 0 && (
                          <div className="bg-amber-950/35 border border-amber-400/35 rounded-xl p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10px] font-black text-amber-300 uppercase tracking-widest">
                                Equipos sin asignar ({unassignedTeams.length})
                              </span>
                              <span className="text-[10px] text-amber-200/80">Elige a qué grupo enviar cada equipo</span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                              {unassignedTeams.map((team) => (
                                <div
                                  key={team.id}
                                  className="flex items-center justify-between gap-2 bg-black/45 border border-white/10 rounded-lg px-2.5 py-1.5"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    {team.logoUrl && (
                                      <img src={team.logoUrl} alt={team.name} className="w-5 h-5 object-contain shrink-0" />
                                    )}
                                    <span className="text-xs font-bold text-white truncate">{team.name}</span>
                                  </div>
                                  <div className="flex flex-wrap gap-1 justify-end shrink-0">
                                    {groupNames.map((gName) => (
                                      <button
                                        key={gName}
                                        type="button"
                                        onClick={() => handleMoveTeamInDraft(team.id, gName)}
                                        className="px-2 py-1 rounded bg-vnl-accent/20 hover:bg-vnl-accent text-cyan-200 hover:text-slate-950 border border-cyan-400/35 text-[10px] font-black transition"
                                      >
                                        + {gName.replace(/^Grupo\s+/i, 'G')}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/10">
                          {!activeTournament.matchesPerTeamPerDay ? (
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-bold text-slate-400 uppercase mr-1">Cruces:</span>
                              <button
                                type="button"
                                onClick={() => setGroupEditorMode('GROUPS_RR')}
                                className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase border transition ${
                                  groupEditorMode === 'GROUPS_RR'
                                    ? 'bg-vnl-accent text-slate-950 border-cyan-200'
                                    : 'bg-black/40 text-slate-300 border-white/15 hover:border-cyan-400/40'
                                }`}
                              >
                                Todos vs Todos
                              </button>
                              <button
                                type="button"
                                onClick={() => setGroupEditorMode('GROUPS_2M')}
                                className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase border transition ${
                                  groupEditorMode === 'GROUPS_2M'
                                    ? 'bg-vnl-accent text-slate-950 border-cyan-200'
                                    : 'bg-black/40 text-slate-300 border-white/15 hover:border-cyan-400/40'
                                }`}
                              >
                                2p por equipo
                              </button>
                            </div>
                          ) : (
                            <div className="text-[11px] font-bold text-cyan-200">
                              Respetará {activeTournament.matchesPerTeamPerDay}p/equipo por día (sin repetir rival)
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={handleSaveDraftGroupsOnly}
                              className="px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white border border-white/20 text-[11px] font-black uppercase tracking-wider transition"
                            >
                              Guardar solo grupos
                            </button>
                            {confirmCustomGroupsRegen ? (
                              <div className="flex items-center gap-2 bg-red-950/65 border border-red-400/45 rounded-lg px-3 py-1.5">
                                <span className="text-[11px] font-bold text-red-200">
                                  Se reiniciarán los resultados. ¿Confirmar?
                                </span>
                                <button
                                  type="button"
                                  onClick={handleRegenerateWithCustomGroups}
                                  className="px-2.5 py-1 rounded bg-vnl-accent text-slate-950 text-[10px] font-black uppercase"
                                >
                                  Sí, sortear
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmCustomGroupsRegen(false)}
                                  className="px-2 py-1 rounded bg-white/10 text-slate-200 text-[10px] font-bold uppercase"
                                >
                                  Cancelar
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  if (hasCompletedMatches) {
                                    setConfirmCustomGroupsRegen(true);
                                  } else {
                                    handleRegenerateWithCustomGroups();
                                  }
                                }}
                                className="px-4 py-2 rounded-lg bg-vnl-accent hover:bg-cyan-400 text-slate-950 text-[11px] font-black uppercase tracking-wider shadow-lg transition"
                              >
                                🎲 Generar Fixture Aleatorio con estos Grupos
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* PANEL 2: Constructor Manual de Fixture */}
                  {canManageActiveTournament && fixtureEditMode === 'manual' && (() => {
                    const existingGroups = Array.from(
                      new Set([
                        ...sortGroupKeys([
                          ...Object.keys(activeTournament.groups || {}),
                          ...(activeTournament.fixtures || [])
                            .map(f => f.group)
                            .filter((g): g is string => Boolean(g) && !isKnockoutGroupName(g)),
                          'Grupo A',
                          'Grupo B',
                          'Grupo C',
                        ]),
                        'Fase Única',
                        'Cuartos de Final',
                        'Semifinal',
                        'Tercer Puesto',
                        'Final',
                      ])
                    );
                    const canAddManual =
                      Boolean(manualMatchDraft.teamAId) &&
                      Boolean(manualMatchDraft.teamBId) &&
                      manualMatchDraft.teamAId !== manualMatchDraft.teamBId;

                    return (
                      <div className="bg-black/40 border border-emerald-400/35 rounded-2xl p-4 sm:p-5 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                          <div>
                            <h3 className="text-sm font-black text-emerald-300 uppercase tracking-wider">
                              Armar Fixture Manualmente
                            </h3>
                            <p className="text-[11px] text-slate-400">
                              Elige los equipos, grupo/fase, fecha y hora para agregar partidos uno por uno. También puedes quitar partidos abajo con 🗑️.
                            </p>
                          </div>
                          {(activeTournament.fixtures || []).length > 0 && (
                            confirmClearFixtures ? (
                              <div className="flex items-center gap-2 bg-red-950/60 border border-red-400/40 rounded-lg px-3 py-1.5">
                                <span className="text-[10px] font-bold text-red-200">¿Vaciar todo?</span>
                                <button
                                  type="button"
                                  onClick={handleClearAllFixtures}
                                  className="px-2 py-1 rounded bg-red-600 text-white text-[10px] font-black uppercase"
                                >
                                  Sí, vaciar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmClearFixtures(false)}
                                  className="px-2 py-1 rounded bg-white/10 text-slate-200 text-[10px] font-bold"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmClearFixtures(true)}
                                className="px-3 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-600/30 border border-red-500/30 text-red-300 text-[11px] font-black uppercase tracking-wider transition"
                              >
                                🗑️ Vaciar Fixture
                              </button>
                            )
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Equipo A</label>
                            <select
                              value={manualMatchDraft.teamAId}
                              onChange={(e) => setManualMatchDraft(prev => ({ ...prev, teamAId: e.target.value }))}
                              className="w-full p-2.5 rounded-xl bg-slate-900 border border-white/15 text-white text-xs font-bold outline-none focus:border-emerald-400"
                            >
                              <option value="">Elegir...</option>
                              {activeTournament.teams.map(t => (
                                <option key={t.id} value={t.id}>{t.name}</option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Equipo B</label>
                            <select
                              value={manualMatchDraft.teamBId}
                              onChange={(e) => setManualMatchDraft(prev => ({ ...prev, teamBId: e.target.value }))}
                              className="w-full p-2.5 rounded-xl bg-slate-900 border border-white/15 text-white text-xs font-bold outline-none focus:border-emerald-400"
                            >
                              <option value="">Elegir...</option>
                              {activeTournament.teams.map(t => (
                                <option key={t.id} value={t.id} disabled={t.id === manualMatchDraft.teamAId}>
                                  {t.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Grupo / Fase</label>
                            <select
                              value={manualMatchDraft.group}
                              onChange={(e) => setManualMatchDraft(prev => ({ ...prev, group: e.target.value }))}
                              className="w-full p-2.5 rounded-xl bg-slate-900 border border-white/15 text-white text-xs font-bold outline-none focus:border-emerald-400"
                            >
                              {existingGroups.map(g => (
                                <option key={g} value={g}>{g}</option>
                              ))}
                              <option value="__CUSTOM__">+ Personalizado...</option>
                            </select>
                          </div>

                          {manualMatchDraft.group === '__CUSTOM__' ? (
                            <div>
                              <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Nombre Fase</label>
                              <input
                                type="text"
                                value={manualMatchDraft.customGroup}
                                onChange={(e) => setManualMatchDraft(prev => ({ ...prev, customGroup: e.target.value }))}
                                placeholder="Ej: Grupo D"
                                className="w-full p-2.5 rounded-xl bg-slate-900 border border-white/15 text-white text-xs font-bold outline-none focus:border-emerald-400"
                              />
                            </div>
                          ) : (
                            <div>
                              <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Fecha</label>
                              <input
                                type="date"
                                value={manualMatchDraft.date}
                                onChange={(e) => setManualMatchDraft(prev => ({ ...prev, date: e.target.value }))}
                                className="w-full p-2.5 rounded-xl bg-slate-900 border border-white/15 text-white text-xs font-bold outline-none focus:border-emerald-400 [color-scheme:dark]"
                              />
                            </div>
                          )}

                          <div>
                            <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Hora</label>
                            <input
                              type="time"
                              value={manualMatchDraft.time}
                              onChange={(e) => setManualMatchDraft(prev => ({ ...prev, time: e.target.value }))}
                              className="w-full p-2.5 rounded-xl bg-slate-900 border border-white/15 text-white text-xs font-bold outline-none focus:border-emerald-400 [color-scheme:dark]"
                            />
                          </div>

                          <button
                            type="button"
                            disabled={!canAddManual}
                            onClick={handleAddManualFixture}
                            className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-black text-xs uppercase tracking-wider transition min-h-[40px]"
                          >
                            + Agregar Partido
                          </button>
                        </div>
                        {manualMatchDraft.group === '__CUSTOM__' && (
                          <div className="max-w-[200px]">
                            <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Fecha del Partido</label>
                            <input
                              type="date"
                              value={manualMatchDraft.date}
                              onChange={(e) => setManualMatchDraft(prev => ({ ...prev, date: e.target.value }))}
                              className="w-full p-2 rounded-xl bg-slate-900 border border-white/15 text-white text-xs font-bold outline-none focus:border-emerald-400 [color-scheme:dark]"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })()}
                  
                  {showBracket ? (
                      <TournamentBracket tournament={activeTournament} resolveTeam={resolveTeam} />
                  ) : (
                      renderGroupedFixtureView(activeTournament, 'fixture')
                  )}
               </div>
           </div>
      )}

      {/* 6. STANDINGS VIEW */}
      {currentView === 'standings' && activeTournament && (
         <div className="space-y-6">
             <div className="flex items-center gap-4 border-b border-white/10 pb-4">
                 <button onClick={() => setCurrentView('dashboard')} className="bg-slate-800/95 hover:bg-slate-700 text-white border border-sky-200/35 px-3 py-2 rounded-lg text-xs font-bold transition shrink-0 min-h-[40px]">← Volver</button>
                 <h2 className="text-3xl font-black text-white uppercase italic tracking-tighter">Tabla de <span className="text-vnl-accent">Posiciones</span></h2>
             </div>
             <StandingsTable tournament={activeTournament} />
         </div>
      )}

      {/* 7. STATS VIEW */}
      {currentView === 'stats' && activeTournament && (
          <div className="space-y-6">
             <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
                 <div className="flex items-center gap-4">
                     <button onClick={() => setCurrentView('dashboard')} className="bg-slate-800/95 hover:bg-slate-700 text-white border border-sky-200/35 px-3 py-2 rounded-lg text-xs font-bold transition shrink-0 min-h-[40px]">← Volver</button>
                     <h2 className="text-3xl font-black text-white uppercase italic tracking-tighter">Top <span className="text-vnl-accent">Players</span></h2>
                 </div>
                 {canManageActiveTournament && (
                     <button
                         type="button"
                         onClick={() => setShowResetStatsConfirm(true)}
                         className="bg-red-600/85 hover:bg-red-500 text-white border border-red-300/50 px-4 py-2 rounded-lg text-xs font-black uppercase tracking-wider transition shadow-sm min-h-[40px] flex items-center gap-1.5"
                     >
                         <span>↺</span>
                         <span>Reiniciar Conteo</span>
                     </button>
                 )}
             </div>
             <TopPlayers tournament={activeTournament} />
          </div>
      )}

      {/* CONFIRM RESET STATS MODAL (ADMIN / OWNER CLUB) */}
      {showResetStatsConfirm && canManageActiveTournament && activeTournament && (
          <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[90] backdrop-blur-sm p-4">
              <div className="bg-vnl-panel border border-red-400/40 rounded-2xl p-6 shadow-2xl w-full max-w-md space-y-4">
                  <div className="space-y-1">
                      <h3 className="font-black text-white text-lg uppercase italic">Reiniciar Conteo de Estadísticas</h3>
                      <p className="text-xs text-slate-300 font-bold">
                          Torneo: <span className="text-vnl-accent">{activeTournament.name}</span>
                      </p>
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">
                      Esta acción pondrá en <span className="text-white font-black">0</span> todas las estadísticas acumuladas de jugadores (MVP, bloqueos, aces, armadores, líberos, puntas, opuestos, centrales y fase semifinal) de este torneo. Los equipos, jugadores, fixture y resultados de partidos se mantendrán intactos.
                  </p>
                  <div className="flex justify-end gap-3 pt-2">
                      <button
                          type="button"
                          onClick={() => setShowResetStatsConfirm(false)}
                          className="px-4 py-2 rounded-lg bg-slate-700/90 hover:bg-slate-600 text-white border border-sky-200/30 font-bold uppercase text-xs transition"
                      >
                          Cancelar
                      </button>
                      <button
                          type="button"
                          onClick={handleResetTournamentStats}
                          className="px-5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white border border-red-300/50 font-black uppercase text-xs transition"
                      >
                          Confirmar Reinicio
                      </button>
                  </div>
              </div>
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
      
      {/* MVP Selection & Award Ceremony Modal */}
      {showDailyFlyerModal && activeTournament && (
        <DailyFlyerModal
          tournament={activeTournament}
          isAdmin={isAdmin}
          resolveTeam={resolveTeam}
          onUpdateMatchNumber={handleUpdateFixtureMatchNumber}
          onUpdateMatchTime={handleUpdateFixtureTime}
          onRenumberDay={handleRenumberDayFixtures}
          onRenumberAllDays={handleRenumberAllTournamentFixtures}
          onClose={() => setShowDailyFlyerModal(false)}
        />
      )}

      {showMvpModal && liveMatch && activeTournament && (() => {
          const fixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
          const teamA = activeTournament.teams.find(t => t.id === fixture?.teamAId);
          const teamB = activeTournament.teams.find(t => t.id === fixture?.teamBId);
          const { resultString, winsA, winsB } = computeFinalMatchSummary(liveMatch);

          const renderTeamMvpGrid = (team?: Team) => {
            if (!team) return null;
            return (
              <div>
                <div className="flex items-center justify-center gap-2 border-b border-white/10 pb-2 mb-3">
                  {team.logoUrl && <img src={team.logoUrl} alt={team.name} className="w-6 h-6 object-contain" />}
                  <h4 className="text-base sm:text-lg font-black text-white uppercase truncate">{team.name}</h4>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {(team.players || []).map(p => {
                    const stats = getPlayerMatchStats(liveMatch, p.id);
                    const isSelected = selectedMvpPlayerId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSelectedMvpPlayerId(p.id)}
                        className={`p-2.5 rounded-xl border flex flex-col items-center gap-1.5 transition group ${
                          isSelected
                            ? 'bg-amber-400/20 border-amber-300 ring-2 ring-amber-400/60 shadow-[0_0_20px_rgba(251,191,36,0.3)]'
                            : 'bg-white/5 hover:bg-amber-500/15 hover:border-amber-400/50 border-white/10'
                        }`}
                      >
                        <div className="w-12 h-12 rounded-xl bg-black/50 border border-white/10 flex items-center justify-center overflow-hidden">
                          {p.profile?.photoUrl ? (
                            <img src={p.profile.photoUrl} alt={p.name} className="w-full h-full object-contain" />
                          ) : (
                            <span className={`text-xl font-black ${isSelected ? 'text-amber-300' : 'text-slate-500 group-hover:text-amber-300'}`}>
                              #{p.number}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] font-black text-white uppercase truncate w-full text-center">
                          #{p.number} {p.name.split(' ')[0]}
                        </span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${isSelected ? 'bg-amber-400 text-slate-950' : 'bg-white/10 text-slate-300'}`}>
                          {stats.points} Pts{stats.blocks > 0 ? ` · ${stats.blocks} Blq` : ''}{stats.aces > 0 ? ` · ${stats.aces} Ace` : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          };

          return (
            <div className="fixed inset-0 bg-black/95 z-[120] flex items-center justify-center p-3 sm:p-6 backdrop-blur-md overflow-y-auto">
              <div className="bg-vnl-panel border border-amber-400/40 p-5 sm:p-6 w-full max-w-4xl shadow-[0_0_60px_rgba(245,158,11,0.22)] rounded-2xl max-h-[92vh] overflow-y-auto space-y-6">
                <div className="text-center space-y-1.5">
                  <h3 className="text-2xl sm:text-3xl font-black text-amber-400 uppercase italic tracking-tighter">
                    🏆 Finalizar Partido y Premiar MVP
                  </h3>
                  <div className="inline-flex items-center gap-3 px-4 py-1.5 rounded-full bg-black/50 border border-white/15 text-xs sm:text-sm font-black uppercase text-white">
                    <span className={winsA > winsB ? 'text-amber-300' : 'text-slate-300'}>{teamA?.name || 'Equipo A'}</span>
                    <span className="font-mono text-amber-300 text-base">{resultString}</span>
                    <span className={winsB > winsA ? 'text-amber-300' : 'text-slate-300'}>{teamB?.name || 'Equipo B'}</span>
                  </div>
                  <p className="text-slate-400 text-xs uppercase tracking-widest">
                    1) Selecciona al jugador MVP · 2) Muéstralo en pantalla o pasa al en vivo del siguiente partido
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {renderTeamMvpGrid(teamA)}
                  {renderTeamMvpGrid(teamB)}
                </div>

                <div className="pt-4 border-t border-white/10 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5">
                  <button
                    type="button"
                    disabled={!selectedMvpPlayerId}
                    onClick={() => selectedMvpPlayerId && handleShowMvpAwardOnTV(selectedMvpPlayerId)}
                    className="px-5 py-3 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-black text-xs uppercase tracking-wider shadow-[0_0_20px_rgba(251,191,36,0.35)] transition min-h-[46px]"
                  >
                    📺 Mostrar MVP en Pantalla (Premiación)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConfirmMatchEnd(selectedMvpPlayerId, true)}
                    className="px-5 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs uppercase tracking-wider shadow-[0_0_20px_rgba(16,185,129,0.35)] transition min-h-[46px]"
                  >
                    {findNextReadyFixture(activeTournament.fixtures || [], liveMatch.matchId, activeTournament.teams || [])
                      ? '▶️ Finalizar · Siguiente En Vivo'
                      : '✅ Finalizar e Ir al Fixture'}
                  </button>
                </div>

                <div className="flex flex-wrap justify-center gap-6">
                  <button
                    type="button"
                    onClick={() => handleConfirmMatchEnd(selectedMvpPlayerId, false)}
                    className="text-slate-300 text-xs font-bold uppercase tracking-widest hover:text-white transition"
                  >
                    Solo ir al Fixture
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConfirmMatchEnd(null, true)}
                    className="text-slate-400 text-xs font-bold uppercase tracking-widest hover:text-white transition"
                  >
                    Finalizar sin MVP
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowMvpModal(false)}
                    className="text-red-400 text-xs font-bold uppercase tracking-widest hover:text-red-300 transition"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            </div>
          );
      })()}

      {/* Edit Tournament Modal */}
      {showEditTourneyModal && (
          <div className="fixed inset-0 bg-black/90 z-[120] flex items-center justify-center p-3 sm:p-6 backdrop-blur-md overflow-y-auto">
              <div className="bg-vnl-panel border border-white/20 p-5 sm:p-6 w-full max-w-lg shadow-[0_0_50px_rgba(6,182,212,0.2)] rounded-2xl max-h-[92vh] overflow-y-auto">
                  <h3 className="text-xl font-black text-white uppercase italic tracking-tighter mb-6 border-b border-white/10 pb-2">Editar Torneo</h3>
                  <div className="space-y-4">
                      <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Nombre</label>
                          <input value={editTourneyData.name} onChange={e => setEditTourneyData({...editTourneyData, name: e.target.value})} className="w-full p-3 bg-black/40 border border-white/10 rounded-lg text-white font-bold focus:border-vnl-accent outline-none min-h-[44px]" />
                      </div>

                      {/* LOGOS DE ÉNFASIS (PRINCIPAL Y ADICIONAL) */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Logo Principal</label>
                              <div className="flex gap-2 items-center">
                                  <button
                                      type="button"
                                      onClick={() => setTourneyLogoPickerTarget('edit_primary')}
                                      className="flex-1 bg-black/40 hover:bg-white/5 border border-white/15 hover:border-vnl-accent rounded-xl p-2.5 flex items-center justify-center gap-2 transition min-h-[46px]"
                                  >
                                      <span>🏆</span>
                                      <span className="text-xs font-bold text-slate-200 uppercase truncate">
                                          {editTourneyData.logoUrl ? 'Cambiar #1' : 'Elegir Logo #1'}
                                      </span>
                                  </button>
                                  {editTourneyData.logoUrl && (
                                      <div className="w-11 h-11 bg-black/40 rounded-xl border border-white/10 flex items-center justify-center p-1 relative shrink-0">
                                          <img src={editTourneyData.logoUrl} className="max-w-full max-h-full object-contain" />
                                          <button type="button" onClick={() => setEditTourneyData(prev => ({ ...prev, logoUrl: '' }))} className="absolute -top-1 -right-1 bg-red-600 text-white rounded-full w-4 h-4 flex items-center justify-center text-[10px] font-bold">✕</button>
                                      </div>
                                  )}
                              </div>
                          </div>
                          <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Logo Adicional (Énfasis)</label>
                              <div className="flex gap-2 items-center">
                                  <button
                                      type="button"
                                      onClick={() => setTourneyLogoPickerTarget('edit_secondary')}
                                      className="flex-1 bg-black/40 hover:bg-white/5 border border-white/15 hover:border-indigo-400 rounded-xl p-2.5 flex items-center justify-center gap-2 transition min-h-[46px]"
                                  >
                                      <span>✨</span>
                                      <span className="text-xs font-bold text-indigo-200 uppercase truncate">
                                          {editTourneyData.secondaryLogoUrl ? 'Cambiar #2' : 'Agregar Logo #2'}
                                      </span>
                                  </button>
                                  {editTourneyData.secondaryLogoUrl && (
                                      <div className="w-11 h-11 flex items-center justify-center relative shrink-0">
                                          <img src={editTourneyData.secondaryLogoUrl} className="max-w-full max-h-full object-contain" alt="Logo #2" />
                                          <button type="button" onClick={() => setEditTourneyData(prev => ({ ...prev, secondaryLogoUrl: '' }))} className="absolute -top-1 -right-1 bg-red-600 text-white rounded-full w-4 h-4 flex items-center justify-center text-[10px] font-bold">✕</button>
                                      </div>
                                  )}
                              </div>
                          </div>
                      </div>
                      
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="min-w-0">
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Formato</label>
                              <select 
                                value={editTourneyData.format} 
                                onChange={e => setEditTourneyData({...editTourneyData, format: e.target.value as any, planOverride: undefined})} 
                                className="w-full p-3 bg-black/40 border border-white/10 rounded-lg text-white font-bold focus:border-vnl-accent outline-none min-h-[44px]"
                              >
                                  <option value="AUTO">⚡ Automático (Ajustado a equipos y días)</option>
                                  <option value="GROUPS">Fase de Grupos</option>
                                  <option value="LEAGUE">Liga (Todos contra Todos)</option>
                                  <option value="KNOCKOUT">🏆 Eliminación Directa (Llaves desde el inicio)</option>
                              </select>
                          </div>
                          {editTourneyData.format === 'AUTO' ? (
                            <div className="min-w-0">
                                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Canchas simultáneas</label>
                                <select
                                  value={editTourneyData.courts}
                                  onChange={e => setEditTourneyData({...editTourneyData, courts: Number(e.target.value) || 1, planOverride: undefined})}
                                  className="w-full p-3 bg-black/40 border border-white/10 rounded-lg text-white font-bold focus:border-vnl-accent outline-none min-h-[44px]"
                                >
                                    <option value={1}>1 Cancha</option>
                                    <option value={2}>2 Canchas</option>
                                    <option value={3}>3 Canchas</option>
                                    <option value={4}>4 Canchas</option>
                                </select>
                            </div>
                          ) : (
                            <div className="min-w-0">
                                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Fase Final</label>
                                <select 
                                  value={editTourneyData.knockout} 
                                  onChange={e => setEditTourneyData({...editTourneyData, knockout: e.target.value as any})} 
                                  className="w-full p-3 bg-black/40 border border-white/10 rounded-lg text-white font-bold focus:border-vnl-accent outline-none min-h-[44px]"
                                >
                                    <option value="SEMIS">Semifinal + Final (Top 4)</option>
                                    <option value="FINAL">Solo Final (Top 2)</option>
                                    <option value="NONE">Sin Fase Final</option>
                                </select>
                            </div>
                          )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="min-w-0">
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Inicio</label>
                              <input type="date" value={editTourneyData.startDate} onChange={e => setEditTourneyData({...editTourneyData, startDate: e.target.value, planOverride: undefined})} className="w-full p-3 bg-black/40 border border-white/10 rounded-lg text-white font-bold focus:border-vnl-accent outline-none min-h-[44px]" />
                          </div>
                          <div className="min-w-0">
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Fin</label>
                              <input type="date" value={editTourneyData.endDate} onChange={e => setEditTourneyData({...editTourneyData, endDate: e.target.value, planOverride: undefined})} className="w-full p-3 bg-black/40 border border-white/10 rounded-lg text-white font-bold focus:border-vnl-accent outline-none min-h-[44px]" />
                          </div>
                      </div>

                      {editTourneyData.format === 'AUTO' && (activeTournament?.teams.length || 0) >= 2 && (() => {
                        const teamCount = activeTournament?.teams.length || 0;
                        const options = buildTournamentPlanOptions(teamCount, editTourneyData.startDate, editTourneyData.endDate, editTourneyData.matchDays, editTourneyData.courts);
                        const selectedPlan = options.find(o => o.strategy === editTourneyData.planOverride) || options[0];
                        return (
                          <div className="bg-emerald-950/35 border border-emerald-400/35 rounded-xl p-3 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[10px] font-black text-emerald-300 uppercase tracking-widest">
                                ⚡ Plan para {teamCount} equipos en {selectedPlan.totalDays} día{selectedPlan.totalDays > 1 ? 's' : ''}
                              </span>
                              <span className="text-[10px] font-mono font-bold text-emerald-200 bg-emerald-500/20 px-2 py-0.5 rounded">
                                {selectedPlan.totalMatches}p · máx {selectedPlan.maxMatchesPerCourtDay}/cancha/día
                              </span>
                            </div>
                            <div className="text-xs font-black text-white leading-snug">{selectedPlan.title}</div>
                            <div className="text-[11px] text-slate-300 leading-snug">{selectedPlan.reason}</div>
                            <div className="flex flex-wrap gap-1.5">
                              {selectedPlan.daySummary.map((line, i) => (
                                <span key={i} className="text-[10px] font-bold text-cyan-100 bg-black/45 border border-white/10 px-2 py-1 rounded-lg">
                                  {line}
                                </span>
                              ))}
                            </div>
                            {!selectedPlan.feasible && (
                              <div className="text-[10px] font-bold text-amber-200 bg-amber-950/60 border border-amber-400/40 px-2.5 py-1.5 rounded-lg">
                                ⚠️ Agenda ajustada: considera sumar 1 cancha, agregar 1 día o elegir Eliminación Directa.
                              </div>
                            )}
                            {options.length > 1 && (
                              <div className="pt-1.5 border-t border-white/10 flex flex-wrap gap-1.5">
                                {options.map(opt => {
                                  const isSelected = opt.strategy === selectedPlan.strategy;
                                  return (
                                    <button
                                      key={opt.strategy}
                                      type="button"
                                      onClick={() => setEditTourneyData(prev => ({ ...prev, planOverride: opt.strategy }))}
                                      className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition ${
                                        isSelected
                                          ? 'bg-emerald-400 text-slate-950 border-emerald-200'
                                          : 'bg-black/40 text-slate-300 border-white/10 hover:border-emerald-400/50'
                                      }`}
                                    >
                                      {opt.recommended ? '★ ' : ''}{opt.shortTag} ({opt.totalMatches}p){!opt.feasible ? ' ⚠️' : ''}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                      {(editTourneyData.format === 'GROUPS' || editTourneyData.format === 'LEAGUE') && (
                        <div className="bg-black/35 border border-cyan-400/25 rounded-xl p-3 space-y-2.5">
                          {editTourneyData.format === 'GROUPS' && (
                            <div className="pb-2.5 border-b border-white/10 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-black text-amber-300 uppercase tracking-widest">
                                  Cantidad de grupos
                                </span>
                                <input
                                  type="number"
                                  min={1}
                                  max={Math.max(1, activeTournament?.teams.length || 16)}
                                  value={editTourneyData.groupCount ?? ''}
                                  onChange={e => {
                                    const raw = e.target.value;
                                    const maxG = Math.max(1, activeTournament?.teams.length || 16);
                                    setEditTourneyData(prev => ({
                                      ...prev,
                                      groupCount: raw ? Math.max(1, Math.min(maxG, parseInt(raw, 10) || 1)) : null
                                    }));
                                  }}
                                  placeholder="Auto"
                                  className="w-16 h-7 rounded-lg bg-black/50 border border-amber-400/45 text-amber-200 font-black text-xs text-center outline-none focus:border-amber-300"
                                />
                              </div>
                              <div className="grid grid-cols-6 gap-1">
                                {([
                                  { val: null, label: 'Auto' },
                                  { val: 2, label: '2' },
                                  { val: 3, label: '3' },
                                  { val: 4, label: '4' },
                                  { val: 5, label: '5' },
                                  { val: 6, label: '6' },
                                ]).map(opt => {
                                  const active = editTourneyData.groupCount === opt.val;
                                  return (
                                    <button
                                      key={`ed-grp-${String(opt.val)}`}
                                      type="button"
                                      onClick={() => setEditTourneyData(prev => ({ ...prev, groupCount: opt.val }))}
                                      className={`py-1 rounded-md text-[10px] font-black uppercase border transition ${
                                        active
                                          ? 'bg-amber-400 text-slate-950 border-amber-200'
                                          : 'bg-black/40 text-slate-300 border-white/10 hover:border-amber-400/45'
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[10px] font-black text-cyan-300 uppercase tracking-widest">
                              Partidos por equipo (cada día)
                            </span>
                            <span className="text-[10px] text-slate-400">Sin repetir rival</span>
                          </div>
                          <div className="grid grid-cols-4 gap-1.5">
                            {([
                              { val: null, label: 'Normal' },
                              { val: 2, label: '2p/día' },
                              { val: 3, label: '3p/día' },
                              { val: 4, label: '4p/día' },
                            ]).map((opt) => {
                              const active = editTourneyData.matchesPerTeamPerDay === opt.val;
                              return (
                                <button
                                  key={String(opt.val)}
                                  type="button"
                                  onClick={() => setEditTourneyData(prev => ({ ...prev, matchesPerTeamPerDay: opt.val }))}
                                  className={`py-2 px-1.5 rounded-lg text-[11px] font-black uppercase border transition ${
                                    active
                                      ? 'bg-vnl-accent text-slate-950 border-cyan-200'
                                      : 'bg-black/40 text-slate-300 border-white/10 hover:border-cyan-400/40'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-1">
                            <span className="text-[10px] font-bold text-slate-300 uppercase">Cantidad exacta por equipo/día:</span>
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setEditTourneyData(prev => {
                                  const next = (prev.matchesPerTeamPerDay ?? 1) - 1;
                                  return { ...prev, matchesPerTeamPerDay: next >= 1 ? next : null };
                                })}
                                className="w-8 h-8 rounded-lg bg-black/50 hover:bg-white/10 border border-white/15 text-white font-black text-sm"
                              >
                                -
                              </button>
                              <input
                                type="number"
                                min={1}
                                max={15}
                                value={editTourneyData.matchesPerTeamPerDay ?? ''}
                                onChange={e => {
                                  const raw = e.target.value;
                                  if (!raw) {
                                    setEditTourneyData(prev => ({ ...prev, matchesPerTeamPerDay: null }));
                                    return;
                                  }
                                  const val = Math.max(1, Math.min(15, parseInt(raw, 10) || 1));
                                  setEditTourneyData(prev => ({ ...prev, matchesPerTeamPerDay: val }));
                                }}
                                placeholder="Auto"
                                className="w-14 h-8 rounded-lg bg-black/50 border border-cyan-400/40 text-cyan-200 font-black text-xs text-center outline-none focus:border-vnl-accent"
                              />
                              <button
                                type="button"
                                onClick={() => setEditTourneyData(prev => ({
                                  ...prev,
                                  matchesPerTeamPerDay: Math.min(15, (prev.matchesPerTeamPerDay ?? 0) + 1)
                                }))}
                                className="w-8 h-8 rounded-lg bg-black/50 hover:bg-white/10 border border-white/15 text-white font-black text-sm"
                              >
                                +
                              </button>
                            </div>
                          </div>
                          <div className="pt-2 border-t border-white/10 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10px] font-black text-indigo-300 uppercase tracking-widest">
                                Máx. partidos totales por día
                              </span>
                              <input
                                type="number"
                                min={1}
                                max={30}
                                value={editTourneyData.maxMatchesPerDay ?? ''}
                                onChange={e => {
                                  const raw = e.target.value;
                                  setEditTourneyData(prev => ({
                                    ...prev,
                                    maxMatchesPerDay: raw ? Math.max(1, Math.min(30, parseInt(raw, 10) || 1)) : null
                                  }));
                                }}
                                placeholder="Auto"
                                className="w-16 h-7 rounded-lg bg-black/50 border border-indigo-400/40 text-indigo-200 font-black text-xs text-center outline-none focus:border-indigo-300"
                              />
                            </div>
                            <div className="grid grid-cols-5 gap-1">
                              {([
                                { val: null, label: 'Auto' },
                                { val: 2, label: '2' },
                                { val: 4, label: '4' },
                                { val: 6, label: '6' },
                                { val: 8, label: '8' },
                              ]).map(opt => {
                                const active = editTourneyData.maxMatchesPerDay === opt.val;
                                return (
                                  <button
                                    key={`ed-max-${String(opt.val)}`}
                                    type="button"
                                    onClick={() => setEditTourneyData(prev => ({ ...prev, maxMatchesPerDay: opt.val }))}
                                    className={`py-1 rounded-md text-[10px] font-black uppercase border transition ${
                                      active
                                        ? 'bg-indigo-400 text-slate-950 border-indigo-200'
                                        : 'bg-black/40 text-slate-300 border-white/10 hover:border-indigo-400/40'
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                          {editTourneyData.knockout === 'SEMIS' && (
                            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/10">
                              <span className="text-[10px] font-bold text-slate-300 uppercase">En Semifinal + Final:</span>
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditTourneyData(prev => ({ ...prev, includeThirdPlace: false }))}
                                  className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase border transition ${
                                    !editTourneyData.includeThirdPlace
                                      ? 'bg-amber-400 text-slate-950 border-amber-200'
                                      : 'bg-black/40 text-slate-300 border-white/10'
                                  }`}
                                >
                                  Solo 1er Puesto
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditTourneyData(prev => ({ ...prev, includeThirdPlace: true }))}
                                  className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase border transition ${
                                    editTourneyData.includeThirdPlace
                                      ? 'bg-amber-400 text-slate-950 border-amber-200'
                                      : 'bg-black/40 text-slate-300 border-white/10'
                                  }`}
                                >
                                  Con 3er Puesto
                                </button>
                              </div>
                            </div>
                          )}
                          {(editTourneyData.matchesPerTeamPerDay || editTourneyData.maxMatchesPerDay) && (() => {
                            const teamCount = activeTournament?.teams.length || 0;
                            if (editTourneyData.matchesPerTeamPerDay) {
                              const preview = formatPerDayPlanPreview(
                                teamCount,
                                editTourneyData.format,
                                editTourneyData.startDate,
                                editTourneyData.endDate,
                                editTourneyData.matchDays,
                                editTourneyData.matchesPerTeamPerDay,
                                editTourneyData.knockout,
                                editTourneyData.includeThirdPlace,
                                editTourneyData.maxMatchesPerDay,
                                editTourneyData.groupCount
                              );
                              return (
                                <div className="bg-cyan-950/45 border border-cyan-400/30 rounded-lg p-2.5 space-y-1.5">
                                  <div className="text-[11px] font-black text-cyan-200">{preview.summary}</div>
                                  <div className="flex flex-wrap gap-1">
                                    {preview.days.map((dLine, idx) => (
                                      <span key={idx} className="text-[10px] font-bold text-white bg-black/45 border border-white/10 px-2 py-0.5 rounded">
                                        {dLine}
                                      </span>
                                    ))}
                                  </div>
                                  {preview.warning && (
                                    <div className="text-[10px] font-bold text-amber-200">{preview.warning}</div>
                                  )}
                                </div>
                              );
                            }
                            const cap = Math.max(1, editTourneyData.maxMatchesPerDay || 1);
                            const existingCount = activeTournament?.fixtures?.length || 0;
                            if (existingCount > 0) {
                              const neededDays = Math.ceil(existingCount / cap);
                              return (
                                <div className="bg-indigo-950/45 border border-indigo-400/30 rounded-lg p-2.5 text-[11px] font-bold text-indigo-200">
                                  Se reacomodarán los {existingCount} partidos actuales en {neededDays} día{neededDays > 1 ? 's' : ''} (máx. {cap}/día) sin perder resultados.
                                </div>
                              );
                            }
                            return null;
                          })()}
                        </div>
                      )}
                      {editTourneyData.format === 'GROUPS' && !editTourneyData.matchesPerTeamPerDay && (
                          <div className="bg-cyan-950/40 border border-vnl-accent/30 rounded-lg px-3 py-2.5 text-xs text-cyan-200 font-bold">
                              {formatGroupPreview(activeTournament?.teams.length || 0, editTourneyData.groupCount)}
                          </div>
                      )}
                      {editTourneyData.format === 'KNOCKOUT' && (
                        <div className="bg-amber-950/35 border border-amber-400/35 rounded-xl p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-black text-amber-300 uppercase tracking-widest">
                              Partidos por día (Eliminatoria)
                            </span>
                            <input
                              type="number"
                              min={1}
                              max={20}
                              value={editTourneyData.maxMatchesPerDay ?? ''}
                              onChange={e => {
                                const raw = e.target.value;
                                setEditTourneyData(prev => ({
                                  ...prev,
                                  maxMatchesPerDay: raw ? Math.max(1, Math.min(20, parseInt(raw, 10) || 1)) : null
                                }));
                              }}
                              placeholder="Auto"
                              className="w-16 h-7 rounded-lg bg-black/50 border border-amber-400/45 text-amber-200 font-black text-xs text-center outline-none focus:border-amber-300"
                            />
                          </div>
                          <div className="grid grid-cols-5 gap-1.5">
                            {([
                              { val: null, label: 'Auto' },
                              { val: 2, label: '2' },
                              { val: 3, label: '3' },
                              { val: 4, label: '4' },
                              { val: 6, label: '6' },
                            ]).map(opt => {
                              const active = editTourneyData.maxMatchesPerDay === opt.val;
                              return (
                                <button
                                  key={`ed-ko-${String(opt.val)}`}
                                  type="button"
                                  onClick={() => setEditTourneyData(prev => ({ ...prev, maxMatchesPerDay: opt.val }))}
                                  className={`py-1.5 rounded-lg text-[11px] font-black uppercase border transition ${
                                    active
                                      ? 'bg-amber-400 text-slate-950 border-amber-200'
                                      : 'bg-black/40 text-slate-300 border-white/10 hover:border-amber-400/45'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                            <span className="text-[10px] font-bold text-slate-300 uppercase">Podio final:</span>
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditTourneyData(prev => ({ ...prev, includeThirdPlace: false }))}
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase border transition ${
                                  !editTourneyData.includeThirdPlace
                                    ? 'bg-amber-400 text-slate-950 border-amber-200'
                                    : 'bg-black/40 text-slate-300 border-white/10'
                                }`}
                              >
                                Solo 1er Puesto
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditTourneyData(prev => ({ ...prev, includeThirdPlace: true }))}
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase border transition ${
                                  editTourneyData.includeThirdPlace
                                    ? 'bg-amber-400 text-slate-950 border-amber-200'
                                    : 'bg-black/40 text-slate-300 border-white/10'
                                }`}
                              >
                                Con 3er Puesto
                              </button>
                            </div>
                          </div>
                          {(() => {
                            const preview = formatKnockoutSchedulePreview(
                              activeTournament?.teams.length || 0,
                              editTourneyData.startDate,
                              editTourneyData.endDate,
                              editTourneyData.matchDays,
                              editTourneyData.maxMatchesPerDay,
                              editTourneyData.includeThirdPlace
                            );
                            return (
                              <div className="bg-black/40 border border-amber-400/25 rounded-lg p-2.5 space-y-1.5">
                                <div className="text-[11px] font-black text-amber-200">{preview.summary}</div>
                                <div className="flex flex-wrap gap-1">
                                  {preview.days.map((dLine, idx) => (
                                    <span key={idx} className="text-[10px] font-bold text-white bg-black/50 border border-white/10 px-2 py-0.5 rounded">
                                      {dLine}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      )}
                      
                      <div className="bg-black/35 border border-white/10 rounded-xl p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-[10px] font-black text-slate-300 uppercase tracking-widest">
                            Días de Partido seleccionados
                          </label>
                          <span className="text-[10px] font-bold text-cyan-300">
                            {editTourneyData.matchDays.length === 0
                              ? 'Todos los días'
                              : `${buildAvailableDates(editTourneyData.startDate, editTourneyData.endDate, editTourneyData.matchDays).length} fecha(s)`}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {DAYS_OF_WEEK.map(day => (
                            <button
                              key={`ed-day-${day}`}
                              type="button"
                              onClick={() => toggleEditDaySelection(day)}
                              className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase transition border ${
                                editTourneyData.matchDays.includes(day)
                                  ? 'bg-vnl-accent text-slate-950 border-cyan-200'
                                  : 'bg-black/40 text-slate-400 border-white/10 hover:border-white/40'
                              }`}
                            >
                              {day.substring(0, 3)}
                            </button>
                          ))}
                        </div>
                        {editTourneyData.matchDays.length > 0 && (() => {
                          const dates = buildAvailableDates(editTourneyData.startDate, editTourneyData.endDate, editTourneyData.matchDays);
                          return (
                            <div className="text-[10px] text-slate-300 font-semibold">
                              Se programará solo en: <span className="text-cyan-200">{dates.join(', ')}</span>
                            </div>
                          );
                        })()}
                      </div>

                      {/* Equipos participantes (quitar ausentes antes de regenerar) */}
                      {activeTournament && (
                        <div className="bg-black/35 border border-white/10 rounded-xl p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-black text-amber-300 uppercase tracking-widest">
                              Equipos Participantes ({activeTournament.teams.length})
                            </span>
                            <span className="text-[10px] text-slate-400">Quita los que no jugarán</span>
                          </div>
                          <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
                            {activeTournament.teams.map(team => (
                              <div
                                key={team.id}
                                className="inline-flex items-center gap-1.5 pl-2 pr-1 py-1 rounded-lg bg-white/5 border border-white/15 text-[11px] font-bold text-white"
                              >
                                {team.logoUrl && <img src={team.logoUrl} alt={team.name} className="w-4 h-4 object-contain" />}
                                <span className="max-w-[120px] truncate">{team.name}</span>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveTeamFromTournament(team.id)}
                                  className="w-5 h-5 rounded bg-red-500/25 hover:bg-red-600 text-red-200 hover:text-white flex items-center justify-center text-[10px] font-black transition"
                                  title={`Quitar a ${team.name}`}
                                >
                                  ✕
                                </button>
                              </div>
                            ))}
                          </div>
                          {scopedTeams.filter(rt => !activeTournament.teams.some(t => t.id === rt.id)).length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1.5 border-t border-white/10">
                              {scopedTeams
                                .filter(rt => !activeTournament.teams.some(t => t.id === rt.id))
                                .map(team => (
                                  <button
                                    key={team.id}
                                    type="button"
                                    onClick={() => handleAddTeamToTournament(team)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-400/30 text-emerald-200 text-[10px] font-bold"
                                  >
                                    <span>+</span>
                                    <span>{team.name}</span>
                                  </button>
                                ))}
                            </div>
                          )}
                        </div>
                      )}

                      <div className="bg-red-900/20 border border-red-500/30 p-3 rounded text-xs text-red-300 font-bold">
                          ⚠️ Advertencia: Cambiar el formato o regenerar el fixture borrará los resultados actuales.
                      </div>

                      <button onClick={() => handleUpdateTournament(false)} disabled={loading} className="w-full bg-vnl-accent hover:bg-cyan-400 text-black font-black py-3.5 rounded-xl uppercase tracking-widest text-xs shadow-lg transition mt-4 flex items-center justify-center gap-2 min-h-[44px]">
                          {loading ? 'Actualizando...' : 'Guardar Cambios'}
                      </button>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            handleRunRandomFixtureDraw(
                              editTourneyData.format,
                              editTourneyData.startDate,
                              editTourneyData.endDate,
                              editTourneyData.matchDays,
                              editTourneyData.courts,
                              editTourneyData.planOverride,
                              editTourneyData.matchesPerTeamPerDay,
                              editTourneyData.includeThirdPlace,
                              editTourneyData.maxMatchesPerDay,
                              undefined,
                              editTourneyData.groupCount
                            );
                            setShowEditTourneyModal(false);
                          }}
                          disabled={loading || (activeTournament?.teams.length || 0) < 2}
                          className="w-full bg-cyan-950/60 hover:bg-cyan-900/70 disabled:opacity-40 text-cyan-200 border border-vnl-accent/40 font-black py-3 rounded-xl uppercase tracking-widest text-[11px] transition min-h-[42px]"
                        >
                          🎲 Regenerar Aleatorio
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowEditTourneyModal(false);
                            setFixtureEditMode('manual');
                            setShowBracket(false);
                            setCurrentView('fixture');
                          }}
                          className="w-full bg-emerald-950/60 hover:bg-emerald-900/70 text-emerald-200 border border-emerald-400/40 font-black py-3 rounded-xl uppercase tracking-widest text-[11px] transition min-h-[42px]"
                        >
                          ✏️ Armar Manual
                        </button>
                      </div>
                      <button onClick={() => setShowEditTourneyModal(false)} className="w-full text-slate-400 text-xs font-bold uppercase tracking-widest hover:text-white transition py-2.5 min-h-[40px]">Cancelar</button>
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
                          <input value={newTourneyData.name} onChange={e => setNewTourneyData({...newTourneyData, name: e.target.value})} className="w-full p-3 bg-black/40 border border-white/10 rounded-lg text-white font-bold focus:border-vnl-accent outline-none min-h-[44px]" placeholder="Ej: Copa Verano 2024" />
                      </div>
                      
                      {/* LOGO UPLOAD SECTION (PRINCIPAL Y ADICIONAL) */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Logo Principal</label>
                              <div className="flex gap-2 items-center">
                                  <button
                                      type="button"
                                      onClick={() => setTourneyLogoPickerTarget('create_primary')}
                                      className="flex-1 bg-black/40 hover:bg-white/5 border border-white/15 hover:border-vnl-accent rounded-xl p-2.5 flex items-center justify-center gap-2 transition group min-h-[46px]"
                                  >
                                      <span>🏆</span>
                                      <span className="text-xs font-bold text-slate-300 group-hover:text-white uppercase tracking-wider truncate">
                                          {newTourneyData.logoUrl ? 'Cambiar #1' : 'Logo #1'}
                                      </span>
                                  </button>
                                  {newTourneyData.logoUrl && (
                                      <div className="w-12 h-12 bg-black/40 rounded-xl border border-white/10 flex items-center justify-center p-1 relative shrink-0">
                                          <img src={newTourneyData.logoUrl} className="max-w-full max-h-full object-contain" />
                                          <button type="button" onClick={() => setNewTourneyData(prev => ({...prev, logoUrl: ''}))} className="absolute -top-1 -right-1 bg-red-600 text-white rounded-full w-5 h-5 flex items-center justify-center text-xs font-bold shadow-sm">✕</button>
                                      </div>
                                  )}
                              </div>
                          </div>

                          <div>
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Logo Adicional (Énfasis)</label>
                              <div className="flex gap-2 items-center">
                                  <button
                                      type="button"
                                      onClick={() => setTourneyLogoPickerTarget('create_secondary')}
                                      className="flex-1 bg-black/40 hover:bg-white/5 border border-white/15 hover:border-indigo-400 rounded-xl p-2.5 flex items-center justify-center gap-2 transition group min-h-[46px]"
                                  >
                                      <span>✨</span>
                                      <span className="text-xs font-bold text-indigo-200 group-hover:text-white uppercase tracking-wider truncate">
                                          {newTourneyData.secondaryLogoUrl ? 'Cambiar #2' : 'Logo #2'}
                                      </span>
                                  </button>
                                  {newTourneyData.secondaryLogoUrl && (
                                      <div className="w-12 h-12 flex items-center justify-center relative shrink-0">
                                          <img src={newTourneyData.secondaryLogoUrl} className="max-w-full max-h-full object-contain" alt="Logo #2" />
                                          <button type="button" onClick={() => setNewTourneyData(prev => ({...prev, secondaryLogoUrl: ''}))} className="absolute -top-1 -right-1 bg-red-600 text-white rounded-full w-5 h-5 flex items-center justify-center text-xs font-bold shadow-sm">✕</button>
                                      </div>
                                  )}
                              </div>
                          </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="min-w-0">
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Formato</label>
                              <select 
                                value={newTourneyData.format} 
                                onChange={e => setNewTourneyData({...newTourneyData, format: e.target.value as 'AUTO' | 'LEAGUE' | 'GROUPS' | 'KNOCKOUT', planOverride: undefined})} 
                                className="w-full p-3 bg-black/40 border border-white/10 rounded-lg text-white font-bold focus:border-vnl-accent outline-none min-h-[44px]"
                              >
                                  <option value="AUTO">⚡ Automático (Ajustado a equipos y días)</option>
                                  <option value="GROUPS">Fase de Grupos</option>
                                  <option value="LEAGUE">Liga (Todos contra Todos)</option>
                                  <option value="KNOCKOUT">🏆 Eliminación Directa (Llaves desde el inicio)</option>
                              </select>
                          </div>
                          {newTourneyData.format === 'AUTO' ? (
                            <div className="min-w-0">
                                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Canchas simultáneas</label>
                                <select
                                  value={newTourneyData.courts}
                                  onChange={e => setNewTourneyData({...newTourneyData, courts: Number(e.target.value) || 1, planOverride: undefined})}
                                  className="w-full p-3 bg-black/40 border border-white/10 rounded-lg text-white font-bold focus:border-vnl-accent outline-none min-h-[44px]"
                                >
                                    <option value={1}>1 Cancha</option>
                                    <option value={2}>2 Canchas</option>
                                    <option value={3}>3 Canchas</option>
                                    <option value={4}>4 Canchas</option>
                                </select>
                            </div>
                          ) : (
                            <div className="min-w-0">
                                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Fase Final</label>
                                <select 
                                  value={newTourneyData.knockout} 
                                  onChange={e => setNewTourneyData({...newTourneyData, knockout: e.target.value as 'SEMIS' | 'FINAL' | 'NONE'})} 
                                  className="w-full p-3 bg-black/40 border border-white/10 rounded-lg text-white font-bold focus:border-vnl-accent outline-none min-h-[44px]"
                                >
                                    <option value="SEMIS">Semifinal + Final (Top 4)</option>
                                    <option value="FINAL">Solo Final (Top 2)</option>
                                    <option value="NONE">Sin Fase Final</option>
                                </select>
                            </div>
                          )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="min-w-0">
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Inicio</label>
                              <input type="date" value={newTourneyData.startDate} onChange={e => setNewTourneyData({...newTourneyData, startDate: e.target.value, planOverride: undefined})} className="w-full p-3 bg-black/40 border border-white/10 rounded-lg text-white font-bold focus:border-vnl-accent outline-none min-h-[44px]" />
                          </div>
                          <div className="min-w-0">
                              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Fin</label>
                              <input type="date" value={newTourneyData.endDate} onChange={e => setNewTourneyData({...newTourneyData, endDate: e.target.value, planOverride: undefined})} className="w-full p-3 bg-black/40 border border-white/10 rounded-lg text-white font-bold focus:border-vnl-accent outline-none min-h-[44px]" />
                          </div>
                      </div>
                      {newTourneyData.format === 'AUTO' && (
                        selectedTeamIds.length < 2 ? (
                          <div className="bg-emerald-950/25 border border-emerald-400/25 rounded-lg px-3 py-2 text-xs text-emerald-200/90 font-bold">
                            Selecciona al menos 2 equipos para calcular automáticamente la mejor fórmula según los días elegidos.
                          </div>
                        ) : (() => {
                          const options = buildTournamentPlanOptions(selectedTeamIds.length, newTourneyData.startDate, newTourneyData.endDate, newTourneyData.matchDays, newTourneyData.courts);
                          const selectedPlan = options.find(o => o.strategy === newTourneyData.planOverride) || options[0];
                          return (
                            <div className="bg-emerald-950/35 border border-emerald-400/35 rounded-xl p-3 space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[10px] font-black text-emerald-300 uppercase tracking-widest">
                                  ⚡ Plan para {selectedTeamIds.length} equipos en {selectedPlan.totalDays} día{selectedPlan.totalDays > 1 ? 's' : ''}
                                </span>
                                <span className="text-[10px] font-mono font-bold text-emerald-200 bg-emerald-500/20 px-2 py-0.5 rounded">
                                  {selectedPlan.totalMatches}p · máx {selectedPlan.maxMatchesPerCourtDay}/cancha/día
                                </span>
                              </div>
                              <div className="text-xs font-black text-white leading-snug">{selectedPlan.title}</div>
                              <div className="text-[11px] text-slate-300 leading-snug">{selectedPlan.reason}</div>
                              <div className="flex flex-wrap gap-1.5">
                                {selectedPlan.daySummary.map((line, i) => (
                                  <span key={i} className="text-[10px] font-bold text-cyan-100 bg-black/45 border border-white/10 px-2 py-1 rounded-lg">
                                    {line}
                                  </span>
                                ))}
                              </div>
                              {!selectedPlan.feasible && (
                                <div className="text-[10px] font-bold text-amber-200 bg-amber-950/60 border border-amber-400/40 px-2.5 py-1.5 rounded-lg">
                                  ⚠️ Agenda ajustada: considera sumar 1 cancha, agregar 1 día o elegir Eliminación Directa.
                                </div>
                              )}
                              {options.length > 1 && (
                                <div className="pt-1.5 border-t border-white/10 flex flex-wrap gap-1.5">
                                  {options.map(opt => {
                                    const isSelected = opt.strategy === selectedPlan.strategy;
                                    return (
                                      <button
                                        key={opt.strategy}
                                        type="button"
                                        onClick={() => setNewTourneyData(prev => ({ ...prev, planOverride: opt.strategy }))}
                                        className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition ${
                                          isSelected
                                            ? 'bg-emerald-400 text-slate-950 border-emerald-200'
                                            : 'bg-black/40 text-slate-300 border-white/10 hover:border-emerald-400/50'
                                        }`}
                                      >
                                        {opt.recommended ? '★ ' : ''}{opt.shortTag} ({opt.totalMatches}p){!opt.feasible ? ' ⚠️' : ''}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })()
                      )}
                      {(newTourneyData.format === 'GROUPS' || newTourneyData.format === 'LEAGUE') && (
                        <div className="bg-black/35 border border-cyan-400/25 rounded-xl p-3 space-y-2.5">
                          {newTourneyData.format === 'GROUPS' && (
                            <div className="pb-2.5 border-b border-white/10 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-black text-amber-300 uppercase tracking-widest">
                                  Cantidad de grupos
                                </span>
                                <input
                                  type="number"
                                  min={1}
                                  max={Math.max(1, selectedTeamIds.length || 16)}
                                  value={newTourneyData.groupCount ?? ''}
                                  onChange={e => {
                                    const raw = e.target.value;
                                    const maxG = Math.max(1, selectedTeamIds.length || 16);
                                    setNewTourneyData(prev => ({
                                      ...prev,
                                      groupCount: raw ? Math.max(1, Math.min(maxG, parseInt(raw, 10) || 1)) : null
                                    }));
                                  }}
                                  placeholder="Auto"
                                  className="w-16 h-7 rounded-lg bg-black/50 border border-amber-400/45 text-amber-200 font-black text-xs text-center outline-none focus:border-amber-300"
                                />
                              </div>
                              <div className="grid grid-cols-6 gap-1">
                                {([
                                  { val: null, label: 'Auto' },
                                  { val: 2, label: '2' },
                                  { val: 3, label: '3' },
                                  { val: 4, label: '4' },
                                  { val: 5, label: '5' },
                                  { val: 6, label: '6' },
                                ]).map(opt => {
                                  const active = newTourneyData.groupCount === opt.val;
                                  return (
                                    <button
                                      key={`new-grp-${String(opt.val)}`}
                                      type="button"
                                      onClick={() => setNewTourneyData(prev => ({ ...prev, groupCount: opt.val }))}
                                      className={`py-1 rounded-md text-[10px] font-black uppercase border transition ${
                                        active
                                          ? 'bg-amber-400 text-slate-950 border-amber-200'
                                          : 'bg-black/40 text-slate-300 border-white/10 hover:border-amber-400/45'
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[10px] font-black text-cyan-300 uppercase tracking-widest">
                              Partidos por equipo (cada día)
                            </span>
                            <span className="text-[10px] text-slate-400">Sin repetir rival</span>
                          </div>
                          <div className="grid grid-cols-4 gap-1.5">
                            {([
                              { val: null, label: 'Normal' },
                              { val: 2, label: '2p/día' },
                              { val: 3, label: '3p/día' },
                              { val: 4, label: '4p/día' },
                            ]).map((opt) => {
                              const active = newTourneyData.matchesPerTeamPerDay === opt.val;
                              return (
                                <button
                                  key={String(opt.val)}
                                  type="button"
                                  onClick={() => setNewTourneyData(prev => ({ ...prev, matchesPerTeamPerDay: opt.val }))}
                                  className={`py-2 px-1.5 rounded-lg text-[11px] font-black uppercase border transition ${
                                    active
                                      ? 'bg-vnl-accent text-slate-950 border-cyan-200'
                                      : 'bg-black/40 text-slate-300 border-white/10 hover:border-cyan-400/40'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-1">
                            <span className="text-[10px] font-bold text-slate-300 uppercase">Cantidad exacta por equipo/día:</span>
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setNewTourneyData(prev => {
                                  const next = (prev.matchesPerTeamPerDay ?? 1) - 1;
                                  return { ...prev, matchesPerTeamPerDay: next >= 1 ? next : null };
                                })}
                                className="w-8 h-8 rounded-lg bg-black/50 hover:bg-white/10 border border-white/15 text-white font-black text-sm"
                              >
                                -
                              </button>
                              <input
                                type="number"
                                min={1}
                                max={15}
                                value={newTourneyData.matchesPerTeamPerDay ?? ''}
                                onChange={e => {
                                  const raw = e.target.value;
                                  if (!raw) {
                                    setNewTourneyData(prev => ({ ...prev, matchesPerTeamPerDay: null }));
                                    return;
                                  }
                                  const val = Math.max(1, Math.min(15, parseInt(raw, 10) || 1));
                                  setNewTourneyData(prev => ({ ...prev, matchesPerTeamPerDay: val }));
                                }}
                                placeholder="Auto"
                                className="w-14 h-8 rounded-lg bg-black/50 border border-cyan-400/40 text-cyan-200 font-black text-xs text-center outline-none focus:border-vnl-accent"
                              />
                              <button
                                type="button"
                                onClick={() => setNewTourneyData(prev => ({
                                  ...prev,
                                  matchesPerTeamPerDay: Math.min(15, (prev.matchesPerTeamPerDay ?? 0) + 1)
                                }))}
                                className="w-8 h-8 rounded-lg bg-black/50 hover:bg-white/10 border border-white/15 text-white font-black text-sm"
                              >
                                +
                              </button>
                            </div>
                          </div>
                          <div className="pt-2 border-t border-white/10 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10px] font-black text-indigo-300 uppercase tracking-widest">
                                Máx. partidos totales por día
                              </span>
                              <input
                                type="number"
                                min={1}
                                max={30}
                                value={newTourneyData.maxMatchesPerDay ?? ''}
                                onChange={e => {
                                  const raw = e.target.value;
                                  setNewTourneyData(prev => ({
                                    ...prev,
                                    maxMatchesPerDay: raw ? Math.max(1, Math.min(30, parseInt(raw, 10) || 1)) : null
                                  }));
                                }}
                                placeholder="Auto"
                                className="w-16 h-7 rounded-lg bg-black/50 border border-indigo-400/40 text-indigo-200 font-black text-xs text-center outline-none focus:border-indigo-300"
                              />
                            </div>
                            <div className="grid grid-cols-5 gap-1">
                              {([
                                { val: null, label: 'Auto' },
                                { val: 2, label: '2' },
                                { val: 4, label: '4' },
                                { val: 6, label: '6' },
                                { val: 8, label: '8' },
                              ]).map(opt => {
                                const active = newTourneyData.maxMatchesPerDay === opt.val;
                                return (
                                  <button
                                    key={`new-max-${String(opt.val)}`}
                                    type="button"
                                    onClick={() => setNewTourneyData(prev => ({ ...prev, maxMatchesPerDay: opt.val }))}
                                    className={`py-1 rounded-md text-[10px] font-black uppercase border transition ${
                                      active
                                        ? 'bg-indigo-400 text-slate-950 border-indigo-200'
                                        : 'bg-black/40 text-slate-300 border-white/10 hover:border-indigo-400/40'
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                          {newTourneyData.knockout === 'SEMIS' && (
                            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/10">
                              <span className="text-[10px] font-bold text-slate-300 uppercase">En Semifinal + Final:</span>
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setNewTourneyData(prev => ({ ...prev, includeThirdPlace: false }))}
                                  className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase border transition ${
                                    !newTourneyData.includeThirdPlace
                                      ? 'bg-amber-400 text-slate-950 border-amber-200'
                                      : 'bg-black/40 text-slate-300 border-white/10'
                                  }`}
                                >
                                  Solo 1er Puesto
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setNewTourneyData(prev => ({ ...prev, includeThirdPlace: true }))}
                                  className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase border transition ${
                                    newTourneyData.includeThirdPlace
                                      ? 'bg-amber-400 text-slate-950 border-amber-200'
                                      : 'bg-black/40 text-slate-300 border-white/10'
                                  }`}
                                >
                                  Con 3er Puesto
                                </button>
                              </div>
                            </div>
                          )}
                          {newTourneyData.matchesPerTeamPerDay ? (() => {
                            const preview = formatPerDayPlanPreview(
                              selectedTeamIds.length,
                              newTourneyData.format,
                              newTourneyData.startDate,
                              newTourneyData.endDate,
                              newTourneyData.matchDays,
                              newTourneyData.matchesPerTeamPerDay,
                              newTourneyData.knockout,
                              newTourneyData.includeThirdPlace,
                              newTourneyData.maxMatchesPerDay,
                              newTourneyData.groupCount
                            );
                            return (
                              <div className="bg-cyan-950/45 border border-cyan-400/30 rounded-lg p-2.5 space-y-1.5">
                                <div className="text-[11px] font-black text-cyan-200">{preview.summary}</div>
                                <div className="flex flex-wrap gap-1">
                                  {preview.days.map((dLine, idx) => (
                                    <span key={idx} className="text-[10px] font-bold text-white bg-black/45 border border-white/10 px-2 py-0.5 rounded">
                                      {dLine}
                                    </span>
                                  ))}
                                </div>
                                {preview.warning && (
                                  <div className="text-[10px] font-bold text-amber-200">{preview.warning}</div>
                                )}
                              </div>
                            );
                          })() : newTourneyData.maxMatchesPerDay && selectedTeamIds.length >= 2 ? (
                            <div className="bg-indigo-950/45 border border-indigo-400/30 rounded-lg p-2.5 text-[11px] font-bold text-indigo-200">
                              Los partidos se repartirán en orden de fases con un máximo de {newTourneyData.maxMatchesPerDay} partido{newTourneyData.maxMatchesPerDay > 1 ? 's' : ''} por día.
                            </div>
                          ) : null}
                        </div>
                      )}
                      {newTourneyData.format === 'GROUPS' && !newTourneyData.matchesPerTeamPerDay && (
                          <div className="bg-cyan-950/40 border border-vnl-accent/30 rounded-lg px-3 py-2.5 text-xs text-cyan-200 font-bold">
                              {formatGroupPreview(selectedTeamIds.length, newTourneyData.groupCount)}
                          </div>
                      )}
                      {newTourneyData.format === 'KNOCKOUT' && (
                        <div className="bg-amber-950/35 border border-amber-400/35 rounded-xl p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-black text-amber-300 uppercase tracking-widest">
                              Partidos por día (Eliminatoria)
                            </span>
                            <input
                              type="number"
                              min={1}
                              max={20}
                              value={newTourneyData.maxMatchesPerDay ?? ''}
                              onChange={e => {
                                const raw = e.target.value;
                                setNewTourneyData(prev => ({
                                  ...prev,
                                  maxMatchesPerDay: raw ? Math.max(1, Math.min(20, parseInt(raw, 10) || 1)) : null
                                }));
                              }}
                              placeholder="Auto"
                              className="w-16 h-7 rounded-lg bg-black/50 border border-amber-400/45 text-amber-200 font-black text-xs text-center outline-none focus:border-amber-300"
                            />
                          </div>
                          <div className="grid grid-cols-5 gap-1.5">
                            {([
                              { val: null, label: 'Auto' },
                              { val: 2, label: '2' },
                              { val: 3, label: '3' },
                              { val: 4, label: '4' },
                              { val: 6, label: '6' },
                            ]).map(opt => {
                              const active = newTourneyData.maxMatchesPerDay === opt.val;
                              return (
                                <button
                                  key={`new-ko-${String(opt.val)}`}
                                  type="button"
                                  onClick={() => setNewTourneyData(prev => ({ ...prev, maxMatchesPerDay: opt.val }))}
                                  className={`py-1.5 rounded-lg text-[11px] font-black uppercase border transition ${
                                    active
                                      ? 'bg-amber-400 text-slate-950 border-amber-200'
                                      : 'bg-black/40 text-slate-300 border-white/10 hover:border-amber-400/45'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                            <span className="text-[10px] font-bold text-slate-300 uppercase">Podio final:</span>
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => setNewTourneyData(prev => ({ ...prev, includeThirdPlace: false }))}
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase border transition ${
                                  !newTourneyData.includeThirdPlace
                                    ? 'bg-amber-400 text-slate-950 border-amber-200'
                                    : 'bg-black/40 text-slate-300 border-white/10'
                                }`}
                              >
                                Solo 1er Puesto
                              </button>
                              <button
                                type="button"
                                onClick={() => setNewTourneyData(prev => ({ ...prev, includeThirdPlace: true }))}
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase border transition ${
                                  newTourneyData.includeThirdPlace
                                    ? 'bg-amber-400 text-slate-950 border-amber-200'
                                    : 'bg-black/40 text-slate-300 border-white/10'
                                }`}
                              >
                                Con 3er Puesto
                              </button>
                            </div>
                          </div>
                          {(() => {
                            const preview = formatKnockoutSchedulePreview(
                              selectedTeamIds.length,
                              newTourneyData.startDate,
                              newTourneyData.endDate,
                              newTourneyData.matchDays,
                              newTourneyData.maxMatchesPerDay,
                              newTourneyData.includeThirdPlace
                            );
                            return (
                              <div className="bg-black/40 border border-amber-400/25 rounded-lg p-2.5 space-y-1.5">
                                <div className="text-[11px] font-black text-amber-200">{preview.summary}</div>
                                {preview.days.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {preview.days.map((dLine, idx) => (
                                      <span key={idx} className="text-[10px] font-bold text-white bg-black/50 border border-white/10 px-2 py-0.5 rounded">
                                        {dLine}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      )}
                      <div className="bg-black/35 border border-white/10 rounded-xl p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                              <label className="text-[10px] font-black text-slate-300 uppercase tracking-widest">
                                  Días de Partido seleccionados
                              </label>
                              <span className="text-[10px] font-bold text-cyan-300">
                                  {newTourneyData.matchDays.length === 0
                                    ? 'Todos los días'
                                    : `${buildAvailableDates(newTourneyData.startDate, newTourneyData.endDate, newTourneyData.matchDays).length} fecha(s)`}
                              </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                              {DAYS_OF_WEEK.map(day => (
                                  <button
                                    key={day}
                                    type="button"
                                    onClick={() => toggleDaySelection(day)}
                                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase transition border ${newTourneyData.matchDays.includes(day) ? 'bg-vnl-accent text-slate-950 border-cyan-200' : 'bg-black/40 text-slate-400 border-white/10 hover:border-white/40'}`}
                                  >
                                      {day.substring(0,3)}
                                  </button>
                              ))}
                          </div>
                          {newTourneyData.matchDays.length > 0 && (() => {
                            const dates = buildAvailableDates(newTourneyData.startDate, newTourneyData.endDate, newTourneyData.matchDays);
                            return (
                              <div className="text-[10px] text-slate-300 font-semibold">
                                Se programará solo en: <span className="text-cyan-200">{dates.join(', ')}</span>
                              </div>
                            );
                          })()}
                      </div>
                      
                      {/* TEAM SELECTION */}
                      <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Equipos Participantes ({selectedTeamIds.length})</label>
                          <div className="grid grid-cols-2 gap-2 max-h-40 overflow-y-auto p-2 bg-black/20 rounded border border-white/5">
                              {scopedTeams.map(team => (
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
                          {scopedTeams.length === 0 && <p className="text-xs text-red-400 mt-1">No hay equipos registrados.</p>}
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
      {showSubModal && !isTvOverlayActive && liveMatch && activeTournament && (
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
      {showRotationModal && liveMatch && (() => {
          const rotTeam = getSyncedTeamRoster(showRotationModal.teamId);
          const rosterSorted = [...(rotTeam?.players || [])].sort((a, b) => Number(a.number) - Number(b.number));
          const usedNums = new Set(rotationInput.map(v => parseInt(v, 10)).filter(n => !Number.isNaN(n)));
          return (
            <div className="fixed inset-0 bg-black/85 z-[120] flex items-center justify-center p-3 sm:p-6 backdrop-blur-md overflow-y-auto">
                <div className="bg-vnl-panel border border-white/20 p-5 sm:p-6 w-full max-w-md shadow-2xl rounded-2xl max-h-[92vh] overflow-y-auto space-y-4">
                     <div className="text-center">
                         <h3 className="text-lg font-black text-white uppercase italic tracking-tighter">Editar Rotación (P1 - P6)</h3>
                         {rotTeam && (
                             <p className="text-[11px] font-bold text-vnl-accent uppercase tracking-widest mt-0.5">{rotTeam.name}</p>
                         )}
                     </div>
                     <div className="grid grid-cols-3 gap-2.5">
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
                                       if (rotationError) setRotationError(null);
                                   }}
                                   className="w-full p-2.5 bg-black/40 border border-white/15 rounded-xl text-white font-bold text-center focus:border-vnl-accent outline-none text-base"
                                 />
                             </div>
                         ))}
                     </div>
                     {rotationError && (
                         <div className="bg-red-950/70 border border-red-500/50 text-red-200 text-xs font-bold px-3 py-2.5 rounded-xl text-center">
                             ⚠️ {rotationError}
                         </div>
                     )}
                     {rosterSorted.length > 0 && (
                         <div className="bg-black/35 border border-white/10 rounded-xl p-2.5 space-y-1.5">
                             <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                                 Números Actuales del Equipo
                             </div>
                             <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                                 {rosterSorted.map(p => {
                                     const isUsed = usedNums.has(Number(p.number));
                                     return (
                                         <span
                                           key={p.id}
                                           className={`px-2 py-1 rounded-lg text-[10px] font-bold border ${
                                             isUsed
                                               ? 'bg-vnl-accent/20 border-vnl-accent/50 text-cyan-200'
                                               : 'bg-white/5 border-white/10 text-slate-300'
                                           }`}
                                         >
                                             #{p.number} {p.name.split(' ')[0]}
                                         </span>
                                     );
                                 })}
                             </div>
                         </div>
                     )}
                     <div className="flex gap-2 pt-1">
                        <button onClick={() => { setRotationError(null); setShowRotationModal(null); }} className="flex-1 bg-white/10 hover:bg-white/20 text-white py-3 rounded-xl text-xs font-bold uppercase min-h-[44px]">Cancelar</button>
                        <button onClick={handleUpdateRotation} className="flex-1 bg-vnl-accent hover:bg-cyan-400 text-black py-3 rounded-xl text-xs font-black uppercase shadow-[0_0_15px_rgba(6,182,212,0.3)] min-h-[44px]">Actualizar</button>
                     </div>
                </div>
            </div>
          );
      })()}

      {/* Player Profile Editor */}
      {editingPlayer && currentUser && (() => {
          const ownerTeam =
            registeredTeams.find(t => (t.players || []).some(p => p.id === editingPlayer.id)) ||
            activeTournament?.teams?.find(t => (t.players || []).some(p => p.id === editingPlayer.id));
          const canEditThisPlayer =
            isAdmin ||
            currentUser.linkedPlayerId === editingPlayer.id ||
            Boolean(isClub && ownerTeam && ownerTeam.ownerId === currentUser.id) ||
            Boolean(isCoach && coachTeamId && ownerTeam?.id === coachTeamId);
          return (
          <ProfileEditor 
            player={editingPlayer} 
            currentUser={currentUser}
            team={ownerTeam}
            tournamentName={activeTournament?.name}
            appLogoUrl={displayLogoUrl}
            canEditOverride={canEditThisPlayer}
            onClose={() => setEditingPlayer(null)}
            onSave={(rawUpdated) => {
                const updated: Player = {
                    ...rawUpdated,
                    profile: rawUpdated.profile
                        ? { ...rawUpdated.profile, photoUrl: rawUpdated.profile.photoUrl || '' }
                        : { bio: '', height: 180, weight: 75, achievements: [], photoUrl: '' },
                };
                // 0. Persist player photo into dedicated per-team shard (keeps all teams' photos under Firestore 1 MiB limit)
                if (ownerTeam?.id) {
                    syncTeamPhotoShard(ownerTeam.id, { [updated.id]: updated.profile?.photoUrl || '' });
                }
                // 1. Update global registeredTeams pool
                updateTeams(prev => prev.map(t => {
                    const pIndex = (t.players || []).findIndex(p => p.id === updated.id);
                    if (pIndex !== -1) {
                        const newPlayers = [...t.players];
                        newPlayers[pIndex] = updated;
                        return { ...t, players: newPlayers };
                    }
                    return t;
                }));
                // 2. Propagate updated jersey number, name, role & photo into all tournaments
                const updatedTournaments = tournaments.map(tourney => {
                    let changed = false;
                    const nextTeams = (tourney.teams || []).map(tm => {
                        const pIdx = (tm.players || []).findIndex(p => p.id === updated.id);
                        if (pIdx === -1) return tm;
                        changed = true;
                        const nextPlayers = [...tm.players];
                        nextPlayers[pIdx] = updated;
                        return { ...tm, players: nextPlayers };
                    });
                    return changed ? { ...tourney, teams: nextTeams } : tourney;
                });
                if (updatedTournaments.some((t, i) => t !== tournaments[i])) {
                    updateTournaments(updatedTournaments);
                }
                // 3. Propagate into liveMatch rotations, benches & MVP award immediately
                if (liveMatchRef.current) {
                    const replaceInList = (list: Player[]) =>
                        (list || []).map(p => (p.id === updated.id ? { ...p, ...updated, profile: updated.profile } : p));
                    const cur = liveMatchRef.current;
                    const hasPlayer =
                        (cur.rotationA || []).some(p => p.id === updated.id) ||
                        (cur.rotationB || []).some(p => p.id === updated.id) ||
                        (cur.benchA || []).some(p => p.id === updated.id) ||
                        (cur.benchB || []).some(p => p.id === updated.id);
                    if (hasPlayer) {
                        updateLiveMatch(prev => {
                            if (!prev) return null;
                            const nextTv = prev.tvSettings?.mvpAward?.playerId === updated.id
                                ? {
                                      ...prev.tvSettings,
                                      mvpAward: {
                                          ...prev.tvSettings.mvpAward,
                                          playerName: updated.name,
                                          playerNumber: updated.number,
                                          playerRole: updated.role,
                                      },
                                  }
                                : prev.tvSettings;
                            return {
                                ...prev,
                                rotationA: replaceInList(prev.rotationA),
                                rotationB: replaceInList(prev.rotationB),
                                benchA: replaceInList(prev.benchA),
                                benchB: replaceInList(prev.benchB),
                                ...(nextTv ? { tvSettings: nextTv } : {}),
                            };
                        });
                    }
                }
                setEditingPlayer(null);
            }}
          />
          );
      })()}

      {/* Bulk Team Player Photos Uploader */}
      {bulkPhotoTeamId && (() => {
          const targetTeam = registeredTeams.find(t => t.id === bulkPhotoTeamId);
          if (!targetTeam || !canEditTeam(targetTeam.id)) return null;
          return (
              <BulkPlayerPhotosModal
                  team={targetTeam}
                  onSaveBatch={handleSaveTeamPhotosBatch}
                  onClose={() => setBulkPhotoTeamId(null)}
              />
          );
      })()}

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
              refereeVerticalCourt={true}
              onClose={() => { setShowRefereeRotationModal(false); setRefereePreviewMatch(null); }}
            />
          );
      })()}

      {/* STREAM GUIDE MODAL */}
      <StreamGuideModal 
        isOpen={showStreamGuide} 
        onClose={() => setShowStreamGuide(false)} 
        matchUrl={window.location.href} 
        baseUrl={window.location.origin}
        matchId={liveMatch?.matchId}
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

      {/* TOURNAMENT LOGO IMAGE PICKER MODAL (PRINCIPAL O ADICIONAL DE ÉNFASIS) */}
      <ImageSelectorModal
        isOpen={tourneyLogoPickerTarget !== null}
        title={
          tourneyLogoPickerTarget === 'create_secondary' ||
          tourneyLogoPickerTarget === 'edit_secondary' ||
          tourneyLogoPickerTarget === 'live_secondary'
            ? 'Logo Adicional de Énfasis'
            : 'Logo Oficial del Torneo'
        }
        currentImage={
          tourneyLogoPickerTarget === 'create_primary'
            ? newTourneyData.logoUrl
            : tourneyLogoPickerTarget === 'create_secondary'
              ? newTourneyData.secondaryLogoUrl
              : tourneyLogoPickerTarget === 'edit_primary'
                ? editTourneyData.logoUrl
                : tourneyLogoPickerTarget === 'edit_secondary'
                  ? editTourneyData.secondaryLogoUrl
                  : activeTournament?.secondaryLogoUrl || ''
        }
        targetType="team"
        onSelectImage={(url) => {
          if (tourneyLogoPickerTarget === 'create_primary') {
            setNewTourneyData(prev => ({ ...prev, logoUrl: url }));
          } else if (tourneyLogoPickerTarget === 'create_secondary') {
            setNewTourneyData(prev => ({ ...prev, secondaryLogoUrl: url }));
          } else if (tourneyLogoPickerTarget === 'edit_primary') {
            setEditTourneyData(prev => ({ ...prev, logoUrl: url }));
          } else if (tourneyLogoPickerTarget === 'edit_secondary') {
            setEditTourneyData(prev => ({ ...prev, secondaryLogoUrl: url }));
          } else if (tourneyLogoPickerTarget === 'live_secondary' && activeTournament) {
            const nextLogos = Array.from(
              new Set([activeTournament.logoUrl, url, ...(activeTournament.emphasisLogos || [])].filter((x): x is string => Boolean(x)))
            );
            updateActiveTournament({ secondaryLogoUrl: url, emphasisLogos: nextLogos });
            if (liveMatch) {
              const idx = Math.max(0, nextLogos.indexOf(url));
              updateLiveMatch(prev => prev ? {
                ...prev,
                tvSettings: {
                  ...(prev.tvSettings || { style: 'horizontal' }),
                  emphasisLogos: nextLogos,
                  activeEmphasisLogoIndex: idx,
                  triggerInLogoTransition: Date.now(),
                },
              } : null);
            }
          }
          setTourneyLogoPickerTarget(null);
        }}
        onClose={() => setTourneyLogoPickerTarget(null)}
      />

      {/* HIGHLIGHT PICKER MODAL (MONSTER BLOCK / JUGADAS BUENAS) */}
      {showHighlightPicker && liveMatch && activeTournament && (() => {
        const fixture = activeTournament.fixtures?.find(f => f.id === liveMatch.matchId);
        const tA = activeTournament.teams.find(t => t.id === fixture?.teamAId);
        const tB = activeTournament.teams.find(t => t.id === fixture?.teamBId);
        if (!tA || !tB) return null;
        return (
          <HighlightPickerModal
            match={liveMatch}
            teamA={tA}
            teamB={tB}
            onUpdateMatch={(updates) => updateLiveMatch(prev => prev ? { ...prev, ...updates } : null)}
            onClose={() => setShowHighlightPicker(false)}
          />
        );
      })()}

        </Layout>
      </div>
    </>
  );
};

export default App;