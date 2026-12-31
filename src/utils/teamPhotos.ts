import { Player, Team } from '../types';

export const getTeamPhotosKey = (teamId: string): string => {
  const safeId = String(teamId || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 48);
  return `teamPhotos_${safeId}`;
};

export const extractTeamPhotoMap = (team: Team): Record<string, string> => {
  const out: Record<string, string> = {};
  (team.players || []).forEach((p) => {
    const url = p.profile?.photoUrl;
    if (typeof url === 'string' && url.trim().length > 0) {
      out[p.id] = url;
    }
  });
  return out;
};

export const withPlayerPhoto = (player: Player, photoUrl: string): Player => ({
  ...player,
  profile: {
    ...(player.profile || {}),
    bio: player.profile?.bio || '',
    height: player.profile?.height || 180,
    weight: player.profile?.weight || 75,
    achievements: player.profile?.achievements || [],
    photoUrl,
  },
});

export const applyPhotoMapToTeam = (
  team: Team,
  photoMap?: Record<string, string> | null
): Team => {
  if (!photoMap || typeof photoMap !== 'object') return team;
  let changed = false;
  const players = (team.players || []).map((p) => {
    const shardUrl = photoMap[p.id];
    const currentUrl = p.profile?.photoUrl || '';
    if (typeof shardUrl === 'string' && shardUrl.length > 0 && shardUrl !== currentUrl) {
      changed = true;
      return withPlayerPhoto(p, shardUrl);
    }
    return p;
  });
  return changed ? { ...team, players } : team;
};

export const mergePlayerPhotoFallback = (
  player: Player,
  teamPhotosByTeam: Record<string, Record<string, string>>
): Player => {
  if (player.profile?.photoUrl) return player;
  for (const map of Object.values(teamPhotosByTeam)) {
    const url = map?.[player.id];
    if (typeof url === 'string' && url.length > 0) {
      return withPlayerPhoto(player, url);
    }
  }
  return player;
};

export const stripInlinePlayerPhotos = (teams: Team[]): Team[] =>
  teams.map((t) => ({
    ...t,
    players: (t.players || []).map((p) =>
      p.profile?.photoUrl && p.profile.photoUrl.startsWith('data:')
        ? { ...p, profile: { ...p.profile, photoUrl: '' } }
        : p
    ),
  }));
