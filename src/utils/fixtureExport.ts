import { MatchFixture, Team, Tournament } from '../types';

const loadImageSafe = (url?: string): Promise<HTMLImageElement | null> => {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
};

const drawRoundedRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) => {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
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

const formatDateShort = (dateStr?: string): string => {
  const d = parseFixtureDate(dateStr);
  const day = String(d.getDate()).padStart(2, '0');
  const month = d.toLocaleString('es-ES', { month: 'short' }).replace('.', '').toUpperCase();
  return `${day} ${month}`;
};

export const downloadFixtureImage = async (
  tournament: Tournament,
  resolveTeam: (id: string, teams: Team[]) => { id: string; name: string; logoUrl?: string } | undefined
): Promise<void> => {
  const fixtures = tournament.fixtures || [];
  if (fixtures.length === 0) return;

  // Group fixtures preserving logical order
  const groupOrder: string[] = [];
  const grouped = new Map<string, MatchFixture[]>();

  fixtures.forEach((f) => {
    const g = (f.group || 'Partidos').trim();
    if (!grouped.has(g)) {
      grouped.set(g, []);
      groupOrder.push(g);
    }
    grouped.get(g)!.push(f);
  });

  // Sort phase order so Regular/Groups come before Knockout rounds
  const phaseRank = (name: string): number => {
    const n = name.toLowerCase();
    if (n.includes('octavo') || n === 'r16') return 50;
    if (n.includes('cuarto') || n === 'qf') return 60;
    if (n.includes('semi') || n === 'sf') return 70;
    if (n.includes('tercer') || n.includes('3er')) return 80;
    if (n.includes('final')) return 90;
    return 10;
  };
  groupOrder.sort((a, b) => {
    const ra = phaseRank(a);
    const rb = phaseRank(b);
    if (ra !== rb) return ra - rb;
    return a.localeCompare(b, 'es');
  });

  // Compute dynamic height
  const width = 1440;
  const paddingX = 72;
  const headerHeight = 166;
  const groupHeaderH = 44;
  const rowH = 82;
  const rowGap = 12;
  const groupGap = 28;
  const footerH = 68;

  let totalContentH = 0;
  groupOrder.forEach((g) => {
    const list = grouped.get(g) || [];
    totalContentH += groupHeaderH + list.length * (rowH + rowGap) + groupGap;
  });

  const height = Math.max(760, headerHeight + 36 + totalContentH + footerH);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Background gradient
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, '#070f1d');
  bgGrad.addColorStop(0.5, '#0d1b2e');
  bgGrad.addColorStop(1, '#081221');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Architectural subtle grid
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.055)';
  ctx.lineWidth = 1;
  for (let gx = 0; gx < width; gx += 80) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, height);
    ctx.stroke();
  }
  for (let gy = 0; gy < height; gy += 80) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();
  }

  // Top gold accent hairline
  const goldGrad = ctx.createLinearGradient(0, 0, width, 0);
  goldGrad.addColorStop(0, 'rgba(245,158,11,0.12)');
  goldGrad.addColorStop(0.5, 'rgba(245,158,11,0.95)');
  goldGrad.addColorStop(1, 'rgba(6,182,212,0.55)');
  ctx.fillStyle = goldGrad;
  ctx.fillRect(0, 0, width, 7);

  // Preload tournament logo and team logos
  const tourneyImg = await loadImageSafe(tournament.logoUrl);
  const uniqueLogos = new Map<string, string>();
  fixtures.forEach((f) => {
    const tA = resolveTeam(f.teamAId, tournament.teams);
    const tB = resolveTeam(f.teamBId, tournament.teams);
    if (tA?.id && tA?.logoUrl) uniqueLogos.set(tA.id, tA.logoUrl);
    if (tB?.id && tB?.logoUrl) uniqueLogos.set(tB.id, tB.logoUrl);
  });
  const logoImgs: Record<string, HTMLImageElement | null> = {};
  await Promise.all(
    Array.from(uniqueLogos.entries()).map(async ([id, url]) => {
      logoImgs[id] = await loadImageSafe(url);
    })
  );

  // Header logo
  if (tourneyImg) {
    ctx.save();
    drawRoundedRect(ctx, paddingX, 42, 88, 88, 18);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(245,158,11,0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.clip();
    ctx.drawImage(tourneyImg, paddingX + 8, 50, 72, 72);
    ctx.restore();
  } else {
    drawRoundedRect(ctx, paddingX, 42, 88, 88, 18);
    ctx.fillStyle = 'rgba(245,158,11,0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(245,158,11,0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#fbbf24';
    ctx.font = '900 34px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((tournament.name || 'TO').slice(0, 2).toUpperCase(), paddingX + 44, 87);
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#f59e0b';
  ctx.font = '800 18px sans-serif';
  const formatLabel =
    tournament.format === 'KNOCKOUT'
      ? 'FIXTURE OFICIAL · ELIMINACIÓN DIRECTA'
      : tournament.format === 'GROUPS'
        ? 'FIXTURE OFICIAL · FASE DE GRUPOS'
        : 'FIXTURE OFICIAL · CALENDARIO DE PARTIDOS';
  ctx.fillText(formatLabel, paddingX + 112, 72);

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 44px sans-serif';
  ctx.fillText((tournament.name || 'Torneo').toUpperCase().slice(0, 32), paddingX + 112, 118);

  // Right header metadata
  ctx.textAlign = 'right';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '700 17px sans-serif';
  const dateRange = `${formatDateShort(tournament.startDate)} – ${formatDateShort(tournament.endDate)}`;
  ctx.fillText(dateRange, width - paddingX, 78);
  ctx.fillStyle = '#38bdf8';
  ctx.font = '800 16px sans-serif';
  ctx.fillText(
    `${tournament.teams.length} EQUIPOS · ${fixtures.length} PARTIDOS`,
    width - paddingX,
    108
  );

  // Divider
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(paddingX, headerHeight - 8, width - paddingX * 2, 1.5);

  // Render each group & its match rows
  let cursorY = headerHeight + 28;
  const rowW = width - paddingX * 2;

  for (const groupName of groupOrder) {
    const list = grouped.get(groupName) || [];
    const isKnockout = phaseRank(groupName) >= 50;

    // Group section header pill bar
    drawRoundedRect(ctx, paddingX, cursorY, 8, 28, 4);
    ctx.fillStyle = isKnockout ? '#f59e0b' : '#06b6d4';
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isKnockout ? '#fbbf24' : '#67e8f9';
    ctx.font = '900 20px sans-serif';
    ctx.fillText(groupName.toUpperCase(), paddingX + 20, cursorY + 14);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#64748b';
    ctx.font = '700 14px sans-serif';
    ctx.fillText(
      `${list.length} ${list.length === 1 ? 'PARTIDO' : 'PARTIDOS'}`,
      width - paddingX,
      cursorY + 14
    );

    cursorY += groupHeaderH;

    for (const fix of list) {
      const teamA = resolveTeam(fix.teamAId, tournament.teams);
      const teamB = resolveTeam(fix.teamBId, tournament.teams);
      const isLive = fix.status === 'live';
      const isFinished = fix.status === 'finished';
      const winnerA = Boolean(fix.winnerId && fix.winnerId === fix.teamAId);
      const winnerB = Boolean(fix.winnerId && fix.winnerId === fix.teamBId);

      // Card container
      drawRoundedRect(ctx, paddingX, cursorY, rowW, rowH, 16);
      ctx.fillStyle = isLive ? 'rgba(127,29,29,0.28)' : 'rgba(17,28,48,0.9)';
      ctx.fill();
      ctx.strokeStyle = isLive
        ? '#ef4444'
        : isKnockout
          ? 'rgba(245,158,11,0.38)'
          : 'rgba(148,163,184,0.22)';
      ctx.lineWidth = isLive ? 2 : 1.5;
      ctx.stroke();

      // Left column: Date & Time badge
      drawRoundedRect(ctx, paddingX + 14, cursorY + 13, 152, rowH - 26, 12);
      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      ctx.fill();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '800 15px sans-serif';
      const dateHeader = fix.matchNumber ? `P${fix.matchNumber} · ${formatDateShort(fix.date)}` : formatDateShort(fix.date);
      ctx.fillText(dateHeader, paddingX + 90, fix.time ? cursorY + 31 : cursorY + rowH / 2);

      if (fix.time) {
        ctx.fillStyle = '#fbbf24';
        ctx.font = '900 16px monospace';
        ctx.fillText(`🕒 ${fix.time}`, paddingX + 90, cursorY + 53);
      }

      // Match center area
      const centerX = paddingX + 184 + (rowW - 320) / 2;
      const badgeSize = 42;
      const badgeY = cursorY + (rowH - badgeSize) / 2;
      const teamSideWidth = (rowW - 320 - 150) / 2;

      // Helper for team logo box
      const drawLogo = (id: string, name: string, bx: number) => {
        const img = logoImgs[id];
        drawRoundedRect(ctx, bx, badgeY, badgeSize, badgeSize, 10);
        ctx.fillStyle = 'rgba(255,255,255,0.07)';
        ctx.fill();
        if (img) {
          ctx.save();
          ctx.clip();
          ctx.drawImage(img, bx + 4, badgeY + 4, badgeSize - 8, badgeSize - 8);
          ctx.restore();
        } else {
          ctx.fillStyle = '#94a3b8';
          ctx.font = '800 14px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText((name || 'TB').slice(0, 2).toUpperCase(), bx + badgeSize / 2, badgeY + badgeSize / 2);
        }
      };

      // Team A (right-aligned toward center)
      const teamALogoX = centerX - 75 - badgeSize;
      drawLogo(fix.teamAId, teamA?.name || 'TBD', teamALogoX);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = winnerA ? '#fbbf24' : '#ffffff';
      ctx.font = `${winnerA ? '900' : '800'} 21px sans-serif`;
      const nameA = (teamA?.name || 'Por Definir').toUpperCase().slice(0, 22);
      ctx.fillText(nameA, teamALogoX - 16, cursorY + rowH / 2, teamSideWidth - badgeSize);

      // Center VS / Score box
      drawRoundedRect(ctx, centerX - 56, cursorY + 18, 112, rowH - 36, 12);
      ctx.fillStyle = isFinished
        ? 'rgba(245,158,11,0.18)'
        : isLive
          ? 'rgba(239,68,68,0.28)'
          : 'rgba(6,182,212,0.14)';
      ctx.fill();
      ctx.strokeStyle = isFinished
        ? 'rgba(245,158,11,0.45)'
        : isLive
          ? 'rgba(239,68,68,0.6)'
          : 'rgba(6,182,212,0.35)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isFinished ? '#fde68a' : '#f8fafc';
      ctx.font = '900 22px monospace';
      ctx.fillText(
        isFinished ? fix.resultString || '0-0' : 'VS',
        centerX,
        cursorY + rowH / 2
      );

      // Team B (left-aligned from center)
      const teamBLogoX = centerX + 75;
      drawLogo(fix.teamBId, teamB?.name || 'TBD', teamBLogoX);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = winnerB ? '#fbbf24' : '#ffffff';
      ctx.font = `${winnerB ? '900' : '800'} 21px sans-serif`;
      const nameB = (teamB?.name || 'Por Definir').toUpperCase().slice(0, 22);
      ctx.fillText(nameB, teamBLogoX + badgeSize + 16, cursorY + rowH / 2, teamSideWidth - badgeSize);

      // Right status pill
      const statusText = isLive ? 'EN VIVO' : isFinished ? 'FINAL' : 'PROGRAMADO';
      const statusColor = isLive ? '#f87171' : isFinished ? '#94a3b8' : '#38bdf8';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = statusColor;
      ctx.font = '800 13px sans-serif';
      ctx.fillText(statusText, width - paddingX - 20, cursorY + rowH / 2);

      cursorY += rowH + rowGap;
    }

    cursorY += groupGap;
  }

  // Footer
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(paddingX, height - footerH, width - paddingX * 2, 1);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#64748b';
  ctx.font = '600 15px sans-serif';
  ctx.fillText('JSport Braccini · Fixture Oficial del Torneo', paddingX, height - footerH / 2);
  ctx.textAlign = 'right';
  ctx.fillText(new Date().toLocaleDateString('es-ES'), width - paddingX, height - footerH / 2);

  const link = document.createElement('a');
  const slug = (tournament.name || 'torneo').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  link.download = `fixture-${slug || 'torneo'}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
};

const formatDateLongEs = (dateStr?: string): string => {
  const d = parseFixtureDate(dateStr);
  const weekday = d.toLocaleString('es-ES', { weekday: 'long' }).toUpperCase();
  const day = String(d.getDate()).padStart(2, '0');
  const month = d.toLocaleString('es-ES', { month: 'long' }).toUpperCase();
  return `${weekday} ${day} DE ${month}`;
};

export const getSortedDayDates = (fixtures: MatchFixture[]): string[] => {
  const set = new Set<string>();
  fixtures.forEach((f) => {
    const key = (f.date || '').slice(0, 10);
    if (key) set.add(key);
  });
  return Array.from(set).sort((a, b) => a.localeCompare(b));
};

export const sortFixturesForDay = (fixtures: MatchFixture[], dateStr: string): MatchFixture[] => {
  const target = dateStr.slice(0, 10);
  const list = fixtures
    .map((fix, idx) => ({ fix, idx }))
    .filter(({ fix }) => (fix.date || '').slice(0, 10) === target);

  list.sort((a, b) => {
    const na = typeof a.fix.matchNumber === 'number' && a.fix.matchNumber > 0 ? a.fix.matchNumber : Number.MAX_SAFE_INTEGER;
    const nb = typeof b.fix.matchNumber === 'number' && b.fix.matchNumber > 0 ? b.fix.matchNumber : Number.MAX_SAFE_INTEGER;
    if (na !== nb) return na - nb;
    const ta = a.fix.time || '99:99';
    const tb = b.fix.time || '99:99';
    if (ta !== tb) return ta.localeCompare(tb);
    return a.idx - b.idx;
  });

  return list.map(({ fix }) => fix);
};

export type DailyFlyerThemeId = 'broadcast' | 'corporate_gold' | 'vnl_electric' | 'arena_light';

export interface DailyFlyerOptions {
  headline?: string;
  subtitle?: string;
  footerText?: string;
  theme?: DailyFlyerThemeId;
}

interface FlyerPalette {
  bgTop: string;
  bgMid: string;
  bgBot: string;
  spotLeft: string;
  spotRight: string;
  primary: string;
  primarySoft: string;
  primaryText: string;
  accent: string;
  accentDark: string;
  accentSoft: string;
  accentText: string;
  textMain: string;
  textSub: string;
  textMuted: string;
  cardBgA: string;
  cardBgB: string;
  cardBgKoA: string;
  cardBgKoB: string;
  cardBorder: string;
  cardBorderKo: string;
  cardShadow: string;
  divider: string;
  gridLine: string;
  watermark: string;
  logoPlate: string;
  logoRing: string;
  vsBg: string;
  vsBorder: string;
  vsText: string;
  timeBg: string;
  timeBorder: string;
  timeText: string;
  isLight: boolean;
}

const FLYER_PALETTES: Record<DailyFlyerThemeId, FlyerPalette> = {
  broadcast: {
    bgTop: '#030914',
    bgMid: '#08172e',
    bgBot: '#040a16',
    spotLeft: 'rgba(6, 182, 212, 0.22)',
    spotRight: 'rgba(245, 158, 11, 0.20)',
    primary: '#06b6d4',
    primarySoft: 'rgba(6, 182, 212, 0.14)',
    primaryText: '#67e8f9',
    accent: '#f59e0b',
    accentDark: '#d97706',
    accentSoft: 'rgba(245, 158, 11, 0.16)',
    accentText: '#fde68a',
    textMain: '#ffffff',
    textSub: '#cbd5e1',
    textMuted: '#64748b',
    cardBgA: 'rgba(13, 28, 54, 0.90)',
    cardBgB: 'rgba(7, 17, 36, 0.94)',
    cardBgKoA: 'rgba(42, 28, 9, 0.92)',
    cardBgKoB: 'rgba(18, 13, 8, 0.96)',
    cardBorder: 'rgba(56, 189, 248, 0.30)',
    cardBorderKo: 'rgba(251, 191, 36, 0.62)',
    cardShadow: 'rgba(0, 0, 0, 0.42)',
    divider: 'rgba(148, 163, 184, 0.18)',
    gridLine: 'rgba(148, 163, 184, 0.055)',
    watermark: 'rgba(255, 255, 255, 0.032)',
    logoPlate: 'rgba(255, 255, 255, 0.07)',
    logoRing: 'rgba(255, 255, 255, 0.22)',
    vsBg: 'rgba(6, 182, 212, 0.15)',
    vsBorder: 'rgba(56, 189, 248, 0.55)',
    vsText: '#ffffff',
    timeBg: 'rgba(245, 158, 11, 0.14)',
    timeBorder: 'rgba(251, 191, 36, 0.48)',
    timeText: '#fde68a',
    isLight: false,
  },
  corporate_gold: {
    bgTop: '#070709',
    bgMid: '#121216',
    bgBot: '#070709',
    spotLeft: 'rgba(212, 175, 55, 0.20)',
    spotRight: 'rgba(255, 255, 255, 0.09)',
    primary: '#d4af37',
    primarySoft: 'rgba(212, 175, 55, 0.14)',
    primaryText: '#f3d98b',
    accent: '#f5d061',
    accentDark: '#b88a1e',
    accentSoft: 'rgba(245, 208, 97, 0.16)',
    accentText: '#fae8a4',
    textMain: '#fafaf9',
    textSub: '#d6d3d1',
    textMuted: '#78716c',
    cardBgA: 'rgba(28, 28, 34, 0.94)',
    cardBgB: 'rgba(18, 18, 22, 0.96)',
    cardBgKoA: 'rgba(46, 36, 14, 0.94)',
    cardBgKoB: 'rgba(20, 16, 10, 0.97)',
    cardBorder: 'rgba(212, 175, 55, 0.34)',
    cardBorderKo: 'rgba(245, 208, 97, 0.72)',
    cardShadow: 'rgba(0, 0, 0, 0.55)',
    divider: 'rgba(212, 175, 55, 0.24)',
    gridLine: 'rgba(212, 175, 55, 0.05)',
    watermark: 'rgba(212, 175, 55, 0.04)',
    logoPlate: 'rgba(255, 255, 255, 0.06)',
    logoRing: 'rgba(212, 175, 55, 0.38)',
    vsBg: 'rgba(212, 175, 55, 0.16)',
    vsBorder: 'rgba(245, 208, 97, 0.62)',
    vsText: '#fef3c7',
    timeBg: 'rgba(255, 255, 255, 0.07)',
    timeBorder: 'rgba(212, 175, 55, 0.50)',
    timeText: '#f5d061',
    isLight: false,
  },
  vnl_electric: {
    bgTop: '#06143b',
    bgMid: '#0d2666',
    bgBot: '#050f2e',
    spotLeft: 'rgba(249, 115, 22, 0.26)',
    spotRight: 'rgba(56, 189, 248, 0.24)',
    primary: '#f97316',
    primarySoft: 'rgba(249, 115, 22, 0.18)',
    primaryText: '#fdba74',
    accent: '#fb923c',
    accentDark: '#c2410c',
    accentSoft: 'rgba(251, 146, 60, 0.18)',
    accentText: '#ffedd5',
    textMain: '#ffffff',
    textSub: '#dbeafe',
    textMuted: '#93c5fd',
    cardBgA: 'rgba(13, 35, 92, 0.90)',
    cardBgB: 'rgba(7, 21, 58, 0.95)',
    cardBgKoA: 'rgba(74, 28, 10, 0.90)',
    cardBgKoB: 'rgba(28, 14, 26, 0.95)',
    cardBorder: 'rgba(96, 165, 250, 0.42)',
    cardBorderKo: 'rgba(251, 146, 60, 0.78)',
    cardShadow: 'rgba(2, 8, 28, 0.48)',
    divider: 'rgba(147, 197, 253, 0.25)',
    gridLine: 'rgba(255, 255, 255, 0.055)',
    watermark: 'rgba(255, 255, 255, 0.04)',
    logoPlate: 'rgba(255, 255, 255, 0.10)',
    logoRing: 'rgba(251, 146, 60, 0.42)',
    vsBg: 'rgba(249, 115, 22, 0.22)',
    vsBorder: 'rgba(253, 186, 116, 0.72)',
    vsText: '#ffffff',
    timeBg: 'rgba(249, 115, 22, 0.18)',
    timeBorder: 'rgba(253, 186, 116, 0.58)',
    timeText: '#ffedd5',
    isLight: false,
  },
  arena_light: {
    bgTop: '#f8fafc',
    bgMid: '#eef2f7',
    bgBot: '#e2e8f0',
    spotLeft: 'rgba(14, 165, 233, 0.14)',
    spotRight: 'rgba(245, 158, 11, 0.14)',
    primary: '#0284c7',
    primarySoft: 'rgba(2, 132, 199, 0.10)',
    primaryText: '#0369a1',
    accent: '#d97706',
    accentDark: '#b45309',
    accentSoft: 'rgba(217, 119, 6, 0.12)',
    accentText: '#92400e',
    textMain: '#0f172a',
    textSub: '#334155',
    textMuted: '#64748b',
    cardBgA: 'rgba(255, 255, 255, 0.96)',
    cardBgB: 'rgba(248, 250, 252, 0.96)',
    cardBgKoA: 'rgba(255, 251, 235, 0.98)',
    cardBgKoB: 'rgba(254, 243, 199, 0.85)',
    cardBorder: 'rgba(15, 23, 42, 0.12)',
    cardBorderKo: 'rgba(217, 119, 6, 0.55)',
    cardShadow: 'rgba(15, 23, 42, 0.08)',
    divider: 'rgba(15, 23, 42, 0.14)',
    gridLine: 'rgba(15, 23, 42, 0.045)',
    watermark: 'rgba(15, 23, 42, 0.032)',
    logoPlate: 'rgba(15, 23, 42, 0.05)',
    logoRing: 'rgba(15, 23, 42, 0.14)',
    vsBg: '#0f172a',
    vsBorder: '#0f172a',
    vsText: '#ffffff',
    timeBg: 'rgba(15, 23, 42, 0.06)',
    timeBorder: 'rgba(15, 23, 42, 0.16)',
    timeText: '#0f172a',
    isLight: true,
  },
};

const isKnockoutStageLabel = (groupName?: string): boolean => {
  const n = (groupName || '').toLowerCase();
  return (
    n.includes('octavo') ||
    n.includes('cuarto') ||
    n.includes('semi') ||
    n.includes('tercer') ||
    n.includes('3er') ||
    n.includes('final') ||
    n.includes('eliminatoria')
  );
};

// Draw crisp skewed chamfered pill (sports broadcast emblem)
const drawSkewedRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  skew = 12
) => {
  ctx.beginPath();
  ctx.moveTo(x + skew, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w - skew, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
};

// Draw crisp vector clock icon (never depends on OS emoji fonts)
const drawClockIcon = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string
) => {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 0.55);
  ctx.lineTo(cx, cy);
  ctx.lineTo(cx + r * 0.45, cy + r * 0.22);
  ctx.stroke();
  ctx.restore();
};

// Draw crisp vector location pin icon
const drawPinIcon = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string
) => {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy - r * 0.2, r * 0.72, Math.PI * 0.85, Math.PI * 2.15);
  ctx.lineTo(cx, cy + r * 1.15);
  ctx.closePath();
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, cy - r * 0.2, r * 0.26, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
};

// Smart centered text fitting for team names under large logos (balanced, never tiny or overpowering)
const drawTeamNameCentered = (
  ctx: CanvasRenderingContext2D,
  rawName: string,
  centerX: number,
  centerY: number,
  maxWidth: number,
  color: string,
  fontStack: string
) => {
  const name = (rawName || 'POR DEFINIR').trim().toUpperCase();
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;

  for (const sz of [22, 20, 18]) {
    ctx.font = `800 ${sz}px ${fontStack}`;
    if (ctx.measureText(name).width <= maxWidth) {
      ctx.fillText(name, centerX, centerY);
      ctx.restore();
      return;
    }
  }

  // Split balanced across 2 clean lines
  const words = name.split(/\s+/);
  let line1 = name;
  let line2 = '';
  if (words.length >= 2) {
    let bestDiff = Number.MAX_SAFE_INTEGER;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(' ');
      const b = words.slice(i).join(' ');
      const diff = Math.abs(a.length - b.length);
      if (diff < bestDiff) {
        bestDiff = diff;
        line1 = a;
        line2 = b;
      }
    }
  }

  ctx.font = `800 16px ${fontStack}`;
  if (line2) {
    ctx.fillText(line1, centerX, centerY - 9, maxWidth);
    ctx.fillText(line2, centerX, centerY + 10, maxWidth);
  } else {
    ctx.fillText(name, centerX, centerY, maxWidth);
  }
  ctx.restore();
};

// Smart centered headline/title fitting (allows up to 2 balanced lines if long)
const drawCenteredTitleFitted = (
  ctx: CanvasRenderingContext2D,
  rawText: string,
  centerX: number,
  centerY: number,
  maxWidth: number,
  sizes: number[],
  weight: string,
  color: string,
  fontStack: string
): number => {
  const text = (rawText || '').trim().toUpperCase();
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;

  for (const sz of sizes) {
    ctx.font = `${weight} ${sz}px ${fontStack}`;
    if (ctx.measureText(text).width <= maxWidth) {
      ctx.fillText(text, centerX, centerY);
      ctx.restore();
      return sz;
    }
  }

  const lastSz = sizes[sizes.length - 1] || 24;
  ctx.font = `${weight} ${lastSz}px ${fontStack}`;
  ctx.fillText(text, centerX, centerY, maxWidth);
  ctx.restore();
  return lastSz;
};

// Clean vector volleyball seam motif (athletic sports backdrop, zero text)
const drawVolleyballMotif = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  strokeColor: string,
  rotation: number,
  alpha: number
) => {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotation);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = Math.max(2.5, r * 0.018);

  // Outer sphere
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();

  // Inner curved classic 3-panel volleyball seams
  for (let i = 0; i < 3; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI * 2) / 3);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(r * 0.34, -r * 0.42, r * 0.08, -r);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(r * 0.62, -r * 0.14, r * 0.68, Math.PI * 0.72, Math.PI * 1.48);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(r * 0.85, -r * 0.25, r * 0.56, Math.PI * 0.75, Math.PI * 1.42);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
};

// Crisp diagonal geometric energy slashes on edges
const drawEdgeChevrons = (
  ctx: CanvasRenderingContext2D,
  width: number,
  y: number,
  color: string,
  alpha: number
) => {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 0; i < 4; i++) {
    const oy = y + i * 18;
    // Left chevron
    ctx.beginPath();
    ctx.moveTo(42, oy);
    ctx.lineTo(54, oy + 9);
    ctx.lineTo(42, oy + 18);
    ctx.stroke();
    // Right chevron
    ctx.beginPath();
    ctx.moveTo(width - 42, oy);
    ctx.lineTo(width - 54, oy + 9);
    ctx.lineTo(width - 42, oy + 18);
    ctx.stroke();
  }
  ctx.restore();
};

// Shared resolver ensuring Logo 1 and Logo 2 are distinct URLs
const resolveTournamentLogos = (tournament: Tournament) => {
  const logoMainUrl = tournament.logoUrl || tournament.emphasisLogos?.[0];
  const logoSecUrl =
    (tournament.secondaryLogoUrl && tournament.secondaryLogoUrl !== logoMainUrl
      ? tournament.secondaryLogoUrl
      : undefined) ||
    tournament.emphasisLogos?.find((u) => Boolean(u) && u !== logoMainUrl);
  return { logoMainUrl, logoSecUrl };
};

// Shared sports broadcast backdrop (zero background text, Logo 2 subtle watermark behind body)
const drawPosterBackdrop = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: FlyerPalette,
  logo1CenterY: number,
  bodyTopY: number,
  bodyH: number,
  logoSec: HTMLImageElement | null,
  cardW: number
) => {
  // Deep Arena Gradient Background
  const bg = ctx.createLinearGradient(0, 0, width * 0.35, height);
  bg.addColorStop(0, palette.bgTop);
  bg.addColorStop(0.5, palette.bgMid);
  bg.addColorStop(1, palette.bgBot);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Dramatic Overhead Stadium Spotlights (sweeping cones)
  const drawSpotBeam = (ox: number, oy: number, tx1: number, tx2: number, color: string) => {
    ctx.save();
    const g = ctx.createLinearGradient(ox, oy, (tx1 + tx2) / 2, height * 0.58);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(tx1, height * 0.58);
    ctx.lineTo(tx2, height * 0.58);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  drawSpotBeam(85, -40, -90, 580, palette.spotLeft);
  drawSpotBeam(width - 85, -40, width - 580, width + 90, palette.spotRight);

  // Stronger multi-layered hero spotlight halo directly behind LARGE Logo 1
  const heroOuterHalo = ctx.createRadialGradient(
    width / 2,
    logo1CenterY,
    28,
    width / 2,
    logo1CenterY,
    500
  );
  heroOuterHalo.addColorStop(0, palette.isLight ? 'rgba(255,255,255,0.92)' : 'rgba(255,255,255,0.28)');
  heroOuterHalo.addColorStop(0.34, palette.accentSoft);
  heroOuterHalo.addColorStop(0.65, palette.spotLeft);
  heroOuterHalo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = heroOuterHalo;
  ctx.fillRect(0, 0, width, 740);

  // Dynamic Diagonal Broadcast Speed Slashes (NO text watermarks)
  ctx.save();
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle =
      i % 2 === 0
        ? palette.gridLine
        : palette.isLight
          ? 'rgba(15,23,42,0.018)'
          : 'rgba(255,255,255,0.020)';
    ctx.beginPath();
    const bx = -140 + i * 280;
    ctx.moveTo(bx, 0);
    ctx.lineTo(bx + 92, 0);
    ctx.lineTo(bx - 210, height);
    ctx.lineTo(bx - 302, height);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Subtle geometric dot-matrix accent bands near upper corners
  ctx.save();
  ctx.fillStyle = palette.isLight ? 'rgba(15,23,42,0.07)' : 'rgba(255,255,255,0.07)';
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 5; col++) {
      ctx.beginPath();
      ctx.arc(72 + col * 18, 92 + row * 18, 1.8, 0, Math.PI * 2);
      ctx.arc(width - 72 - col * 18, 92 + row * 18, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // Crisp subtle volleyball net mesh spanning mid-arena (sporty indoor atmosphere, zero text)
  ctx.save();
  const netTopY = Math.max(430, bodyTopY - 125);
  const netH = 152;
  ctx.globalAlpha = 0.08;
  // Subtle mesh lines
  ctx.strokeStyle = '#93c5fd';
  ctx.lineWidth = 1.2;
  for (let gx = 40; gx <= width - 40; gx += 34) {
    ctx.beginPath();
    ctx.moveTo(gx, netTopY);
    ctx.lineTo(gx, netTopY + netH);
    ctx.stroke();
  }
  for (let gy = netTopY; gy <= netTopY + netH; gy += 28) {
    ctx.beginPath();
    ctx.moveTo(40, gy);
    ctx.lineTo(width - 40, gy);
    ctx.stroke();
  }
  // Top white/cyan net tape band & bottom cord
  ctx.globalAlpha = 0.14;
  ctx.fillStyle = palette.primaryText;
  ctx.fillRect(36, netTopY, width - 72, 6);
  ctx.fillRect(36, netTopY + netH - 2, width - 72, 2.5);
  // Subtle side net antennas (classic volleyball accent)
  ctx.globalAlpha = 0.22;
  ctx.fillStyle = palette.accent;
  ctx.fillRect(74, netTopY - 46, 3.5, netH + 54);
  ctx.fillRect(width - 78, netTopY - 46, 3.5, netH + 54);
  ctx.restore();

  // Crisp vector volleyball seam graphics + dynamic curved motion trails
  drawVolleyballMotif(ctx, -38, 300, 240, palette.accent, -0.35, 0.09);
  drawVolleyballMotif(ctx, width + 52, height * 0.44, 285, palette.primary, 0.48, 0.085);
  drawVolleyballMotif(ctx, -56, height - 310, 215, palette.primary, 0.2, 0.075);

  ctx.save();
  ctx.strokeStyle = palette.primary;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.09;
  // Upper-right dynamic spike speed arc
  ctx.beginPath();
  ctx.arc(width + 100, height * 0.44, 345, Math.PI * 0.72, Math.PI * 1.24);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(width + 100, height * 0.44, 382, Math.PI * 0.78, Math.PI * 1.18);
  ctx.stroke();
  // Lower-left dynamic arc
  ctx.strokeStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(-60, height - 310, 265, -Math.PI * 0.34, Math.PI * 0.14);
  ctx.stroke();
  ctx.restore();

  // Subtle angled accent chevrons along sides
  drawEdgeChevrons(ctx, width, bodyTopY + 34, palette.accent, 0.28);

  // Stylized Indoor Volleyball Court Perspective Geometry at bottom with soft zone fill
  ctx.save();
  const horizonY = height - 290;
  const botY = height - 18;
  const courtFill = ctx.createLinearGradient(0, horizonY, 0, botY);
  courtFill.addColorStop(0, 'rgba(6, 182, 212, 0.01)');
  courtFill.addColorStop(1, 'rgba(245, 158, 11, 0.075)');
  ctx.fillStyle = courtFill;
  ctx.beginPath();
  ctx.moveTo(190, horizonY);
  ctx.lineTo(width - 190, horizonY);
  ctx.lineTo(width + 130, botY);
  ctx.lineTo(-130, botY);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = palette.primary;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.19;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(width / 2, horizonY);
  ctx.lineTo(width / 2, botY);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(115, horizonY + 84);
  ctx.lineTo(width - 115, horizonY + 84);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(45, horizonY + 180);
  ctx.lineTo(width - 45, horizonY + 180);
  ctx.stroke();
  ctx.restore();

  // Subtle radial glow behind body zone + LOGO 2 subtle watermark
  const bodyCenterY = bodyTopY + bodyH / 2;
  const bodyGlow = ctx.createRadialGradient(
    width / 2,
    bodyCenterY,
    30,
    width / 2,
    bodyCenterY,
    Math.max(420, bodyH * 0.56)
  );
  bodyGlow.addColorStop(0, palette.primarySoft);
  bodyGlow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = bodyGlow;
  ctx.fillRect(0, Math.max(0, bodyTopY - 80), width, bodyH + 160);

  if (logoSec) {
    ctx.save();
    const maxWmW = Math.min(540, cardW * 0.58);
    const maxWmH = Math.min(540, Math.max(320, bodyH * 0.72));
    const ratio = Math.min(maxWmW / logoSec.width, maxWmH / logoSec.height);
    const dw = logoSec.width * ratio;
    const dh = logoSec.height * ratio;
    ctx.globalAlpha = palette.isLight ? 0.11 : 0.15;
    ctx.drawImage(logoSec, width / 2 - dw / 2, bodyCenterY - dh / 2, dw, dh);
    ctx.restore();
  }

  // Architectural Outer Frame & HUD Corner Brackets
  ctx.save();
  ctx.strokeStyle = palette.divider;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(24, 24, width - 48, height - 48);

  const bracketLen = 36;
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(24, 24 + bracketLen);
  ctx.lineTo(24, 24);
  ctx.lineTo(24 + bracketLen, 24);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(width - 24 - bracketLen, 24);
  ctx.lineTo(width - 24, 24);
  ctx.lineTo(width - 24, 24 + bracketLen);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(24, height - 24 - bracketLen);
  ctx.lineTo(24, height - 24);
  ctx.lineTo(24 + bracketLen, height - 24);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(width - 24 - bracketLen, height - 24);
  ctx.lineTo(width - 24, height - 24);
  ctx.lineTo(width - 24, height - 24 - bracketLen);
  ctx.stroke();
  ctx.restore();

  // Top Dual-Beam Metallic Accent Strip
  const topBar = ctx.createLinearGradient(0, 0, width, 0);
  topBar.addColorStop(0, palette.primary);
  topBar.addColorStop(0.5, palette.accent);
  topBar.addColorStop(1, palette.primary);
  ctx.fillStyle = topBar;
  ctx.fillRect(0, 0, width, 12);
  return topBar;
};

// Shared prominent Logo 1 + Tournament Name + Venue header section
const drawHeroLogoSection = (
  ctx: CanvasRenderingContext2D,
  width: number,
  cardW: number,
  palette: FlyerPalette,
  fontStack: string,
  tournamentName: string,
  logoMain: HTMLImageElement | null,
  logo1CenterY: number,
  logo1MaxW: number,
  logo1MaxH: number,
  tourneyNameY: number,
  venueText: string,
  venueY: number
) => {
  // Clean floating HUGE Logo 1 (no circular disc or ring)
  ctx.save();
  if (logoMain) {
    const ratio = Math.min(logo1MaxW / logoMain.width, logo1MaxH / logoMain.height);
    const dw = logoMain.width * ratio;
    const dh = logoMain.height * ratio;
    ctx.shadowColor = palette.isLight ? 'rgba(15, 23, 42, 0.28)' : 'rgba(0, 0, 0, 0.78)';
    ctx.shadowBlur = 36;
    ctx.shadowOffsetY = 14;
    ctx.drawImage(logoMain, width / 2 - dw / 2, logo1CenterY - dh / 2, dw, dh);
  } else {
    const boxSize = 220;
    ctx.shadowColor = palette.cardShadow;
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 12;
    drawRoundedRect(ctx, width / 2 - boxSize / 2, logo1CenterY - boxSize / 2, boxSize, boxSize, 42);
    ctx.fillStyle = palette.logoPlate;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = palette.accentText;
    ctx.font = `900 76px ${fontStack}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((tournamentName || 'VB').slice(0, 2).toUpperCase(), width / 2, logo1CenterY + 2);
  }
  ctx.restore();

  // Tournament Name with flanking metallic accent rules (prominent hero scale)
  const tourneyTitle = (tournamentName || 'CAMPEONATO DE VOLEIBOL').toUpperCase();
  ctx.save();
  if (!palette.isLight) {
    ctx.shadowColor = 'rgba(0,0,0,0.52)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 3;
  }
  const fittedTitleSz = drawCenteredTitleFitted(
    ctx,
    tourneyTitle,
    width / 2,
    tourneyNameY,
    cardW - 88,
    [44, 38, 34, 28],
    '900',
    palette.textMain,
    fontStack
  );
  ctx.restore();

  ctx.save();
  ctx.font = `900 ${fittedTitleSz}px ${fontStack}`;
  const measuredTitleW = Math.min(cardW - 140, ctx.measureText(tourneyTitle).width);
  const ruleGap = 20;
  const ruleW = Math.max(26, Math.min(92, (cardW - measuredTitleW) / 2 - ruleGap));
  if (ruleW > 24) {
    ctx.fillStyle = palette.accent;
    ctx.fillRect(width / 2 - measuredTitleW / 2 - ruleGap - ruleW, tourneyNameY - 1.5, ruleW, 3);
    ctx.fillRect(width / 2 + measuredTitleW / 2 + ruleGap, tourneyNameY - 1.5, ruleW, 3);
  }
  ctx.restore();

  // Optional Venue / Lugar pill
  if (venueText) {
    ctx.save();
    ctx.font = `800 22px ${fontStack}`;
    const dispVenue = venueText.toUpperCase();
    const subPillW = Math.min(cardW - 40, Math.max(260, ctx.measureText(dispVenue).width + 82));
    drawRoundedRect(ctx, width / 2 - subPillW / 2, venueY - 20, subPillW, 40, 20);
    ctx.fillStyle = palette.isLight ? 'rgba(15,23,42,0.06)' : 'rgba(255,255,255,0.08)';
    ctx.fill();
    ctx.strokeStyle = palette.divider;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const textW = Math.min(subPillW - 64, ctx.measureText(dispVenue).width);
    const startContentX = width / 2 - (textW + 26) / 2;
    drawPinIcon(ctx, startContentX + 7, venueY - 1, 8, palette.accent);
    ctx.fillStyle = palette.textSub;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(dispVenue, startContentX + 26, venueY + 1, subPillW - 64);
    ctx.restore();
  }
};

// Shared Corporate Broadcast Footer
const drawPosterFooter = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  padX: number,
  cardW: number,
  footerH: number,
  palette: FlyerPalette,
  fontStack: string,
  topBar: CanvasGradient,
  countText: string,
  leftLabel: string,
  rightText: string
) => {
  const footerTop = height - footerH;
  const fLineGrad = ctx.createLinearGradient(padX, 0, width - padX, 0);
  fLineGrad.addColorStop(0, palette.primary);
  fLineGrad.addColorStop(0.5, palette.accent);
  fLineGrad.addColorStop(1, palette.primary);
  ctx.fillStyle = fLineGrad;
  ctx.fillRect(padX, footerTop, cardW, 2.5);

  ctx.textBaseline = 'middle';
  const fMidY = footerTop + 46;

  ctx.font = `900 17px ${fontStack}`;
  const cW = ctx.measureText(countText).width + 32;
  drawRoundedRect(ctx, padX, fMidY - 17, cW, 34, 17);
  ctx.fillStyle = palette.primarySoft;
  ctx.fill();
  ctx.strokeStyle = palette.cardBorder;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = palette.primaryText;
  ctx.textAlign = 'center';
  ctx.fillText(countText, padX + cW / 2, fMidY + 1);

  ctx.textAlign = 'left';
  ctx.fillStyle = palette.textSub;
  ctx.font = `700 16px ${fontStack}`;
  ctx.fillText(leftLabel.toUpperCase(), padX + cW + 16, fMidY + 1);

  ctx.textAlign = 'right';
  ctx.fillStyle = palette.accentText;
  ctx.font = `800 16px ${fontStack}`;
  ctx.fillText(rightText.toUpperCase(), width - padX, fMidY + 1, cardW * 0.52);

  ctx.fillStyle = topBar;
  ctx.fillRect(0, height - 10, width, 10);
};

// Helper: balanced team logo crest with radial glow for both Fixture and Groups cards
const drawProminentTeamCrest = (
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null | undefined,
  name: string,
  cx: number,
  cy: number,
  logoSize: number,
  isHighlighted: boolean,
  palette: FlyerPalette,
  fontStack: string
) => {
  ctx.save();
  const halo = ctx.createRadialGradient(cx, cy, 8, cx, cy, logoSize * 0.72);
  halo.addColorStop(
    0,
    isHighlighted
      ? palette.accentSoft
      : palette.isLight
        ? 'rgba(255,255,255,0.68)'
        : 'rgba(255,255,255,0.11)'
  );
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, logoSize * 0.72, 0, Math.PI * 2);
  ctx.fill();

  const radius = Math.round(logoSize * 0.22);
  drawRoundedRect(ctx, cx - logoSize / 2, cy - logoSize / 2, logoSize, logoSize, radius);
  ctx.fillStyle = palette.isLight ? 'rgba(255,255,255,0.92)' : 'rgba(255,255,255,0.09)';
  ctx.fill();
  ctx.strokeStyle = isHighlighted ? palette.accent : palette.logoRing;
  ctx.lineWidth = isHighlighted ? 3 : 1.8;
  ctx.stroke();

  if (img) {
    ctx.clip();
    const pad = Math.max(5, Math.round(logoSize * 0.07));
    const ratio = Math.min((logoSize - pad * 2) / img.width, (logoSize - pad * 2) / img.height);
    const dw = img.width * ratio;
    const dh = img.height * ratio;
    ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
  } else {
    ctx.fillStyle = palette.textSub;
    ctx.font = `900 ${Math.round(logoSize * 0.30)}px ${fontStack}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((name || 'TB').slice(0, 2).toUpperCase(), cx, cy + 1);
  }
  ctx.restore();
};

const drawFlyerCanvas = async (
  tournament: Tournament,
  dateStr: string,
  dayIndex: number,
  resolveTeam: (id: string, teams: Team[]) => { id: string; name: string; logoUrl?: string } | undefined,
  options: DailyFlyerOptions = {}
): Promise<HTMLCanvasElement> => {
  const palette = FLYER_PALETTES.broadcast;
  const dayMatches = sortFixturesForDay(tournament.fixtures || [], dateStr);
  const venueText = options.subtitle?.trim() || '';
  const hasVenue = Boolean(venueText);

  const width = 1080;
  const padX = 56;
  const cardW = width - padX * 2;
  // Compact centered match cards so the sporty volleyball background shines around them
  const matchCardW = 840;
  const matchPadX = (width - matchCardW) / 2;

  // Larger top hero section + BIGGER Programación Oficial headline
  const logo1TopY = 50;
  const logo1MaxW = 470;
  const logo1MaxH = 285;
  const logo1CenterY = logo1TopY + logo1MaxH / 2;

  const tourneyNameY = logo1TopY + logo1MaxH + 48;
  const venueY = tourneyNameY + 52;
  const jornadaY = hasVenue ? venueY + 38 : tourneyNameY + 46;
  const dateY = jornadaY + 64;
  const headlineY = dateY + 72;
  const headerBottomY = headlineY + 38;

  // Compact sleek match cards with BIG prominent VS team logos
  const rowH = 180;
  const rowGap = 12;
  const bodyTopY = headerBottomY + 22;
  const bodyH = Math.max(220, dayMatches.length * (rowH + rowGap) - rowGap);
  const footerH = 104;
  const height = Math.max(1350, bodyTopY + bodyH + 44 + footerH);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const fontStack = '"Montserrat", "Inter", system-ui, -apple-system, sans-serif';

  // 1. Preload Logos
  const { logoMainUrl, logoSecUrl } = resolveTournamentLogos(tournament);
  const [logoMain, logoSec] = await Promise.all([
    loadImageSafe(logoMainUrl),
    loadImageSafe(logoSecUrl),
  ]);

  const uniqueTeamLogos = new Map<string, string>();
  dayMatches.forEach((f) => {
    const tA = resolveTeam(f.teamAId, tournament.teams);
    const tB = resolveTeam(f.teamBId, tournament.teams);
    if (tA?.id && tA.logoUrl) uniqueTeamLogos.set(tA.id, tA.logoUrl);
    if (tB?.id && tB.logoUrl) uniqueTeamLogos.set(tB.id, tB.logoUrl);
  });
  const logoMap: Record<string, HTMLImageElement | null> = {};
  await Promise.all(
    Array.from(uniqueTeamLogos.entries()).map(async ([id, url]) => {
      logoMap[id] = await loadImageSafe(url);
    })
  );

  // 2. Shared Backdrop (with Logo 2 watermark, spotlights, volleyball seams, ZERO text watermarks)
  const topBar = drawPosterBackdrop(
    ctx,
    width,
    height,
    palette,
    logo1CenterY,
    bodyTopY,
    bodyH,
    logoSec,
    cardW
  );

  // 3. Shared Hero Header: EXTRA LARGE Logo 1 -> Tournament Name -> Venue
  drawHeroLogoSection(
    ctx,
    width,
    cardW,
    palette,
    fontStack,
    tournament.name,
    logoMain,
    logo1CenterY,
    logo1MaxW,
    logo1MaxH,
    tourneyNameY,
    venueText,
    venueY
  );

  // 4. La Jornada + Fecha
  const dayPillW = 310;
  const dayPillH = 54;
  const dayPillX = width / 2 - dayPillW / 2;
  ctx.save();
  ctx.shadowColor = palette.cardShadow;
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  drawSkewedRect(ctx, dayPillX, jornadaY, dayPillW, dayPillH, 16);
  const badgeGrad = ctx.createLinearGradient(dayPillX, jornadaY, dayPillX + dayPillW, jornadaY + dayPillH);
  badgeGrad.addColorStop(0, palette.accent);
  badgeGrad.addColorStop(1, palette.accentDark);
  ctx.fillStyle = badgeGrad;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = palette.isLight ? '#ffffff' : '#050b16';
  ctx.font = `900 28px ${fontStack}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`JORNADA · DÍA ${dayIndex + 1}`, width / 2, jornadaY + dayPillH / 2 + 1);
  ctx.restore();

  const dateText = formatDateLongEs(dateStr);
  ctx.save();
  ctx.font = `800 21px ${fontStack}`;
  const datePillW = Math.min(cardW, Math.max(320, ctx.measureText(dateText).width + 64));
  drawRoundedRect(ctx, width / 2 - datePillW / 2, dateY, datePillW, 38, 19);
  ctx.fillStyle = palette.primarySoft;
  ctx.fill();
  ctx.strokeStyle = palette.cardBorder;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = palette.primaryText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(dateText, width / 2, dateY + 20, datePillW - 24);
  ctx.restore();

  // 5. Larger Bold Title: Programación Oficial
  const headline = (options.headline?.trim() || 'PROGRAMACIÓN OFICIAL').toUpperCase();
  ctx.save();
  if (!palette.isLight) {
    ctx.shadowColor = 'rgba(0,0,0,0.58)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 4;
  }
  drawCenteredTitleFitted(
    ctx,
    headline,
    width / 2,
    headlineY,
    cardW - 40,
    [46, 40, 35, 30],
    '900',
    palette.textMain,
    fontStack
  );
  ctx.restore();

  const hlBarGrad = ctx.createLinearGradient(width / 2 - 170, 0, width / 2 + 170, 0);
  hlBarGrad.addColorStop(0, 'rgba(0,0,0,0)');
  hlBarGrad.addColorStop(0.25, palette.primary);
  hlBarGrad.addColorStop(0.5, palette.accent);
  hlBarGrad.addColorStop(0.75, palette.primary);
  hlBarGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = hlBarGrad;
  ctx.fillRect(width / 2 - 170, headlineY + 29, 340, 3);

  // 6. COMPACT FIXTURE CARDS — Highlight BIG Team Logos with Balanced Names BELOW
  let y = bodyTopY;
  dayMatches.forEach((fix, idx) => {
    const matchNum = typeof fix.matchNumber === 'number' && fix.matchNumber > 0 ? fix.matchNumber : idx + 1;
    const isKo = isKnockoutStageLabel(fix.group);
    const isFinished = fix.status === 'finished';
    const isLive = fix.status === 'live';
    const teamA = resolveTeam(fix.teamAId, tournament.teams);
    const teamB = resolveTeam(fix.teamBId, tournament.teams);
    const aWon = Boolean(fix.winnerId && fix.winnerId === fix.teamAId);
    const bWon = Boolean(fix.winnerId && fix.winnerId === fix.teamBId);

    // Subtle frosted card surface (lets Logo 2 delicately show behind & between cards)
    ctx.save();
    ctx.globalAlpha = palette.isLight ? 0.88 : 0.82;
    ctx.shadowColor = palette.cardShadow;
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 7;
    drawRoundedRect(ctx, matchPadX, y, matchCardW, rowH, 18);
    const cardGrad = ctx.createLinearGradient(matchPadX, y, matchPadX + matchCardW, y + rowH);
    cardGrad.addColorStop(0, isKo ? palette.cardBgKoA : palette.cardBgA);
    cardGrad.addColorStop(1, isKo ? palette.cardBgKoB : palette.cardBgB);
    ctx.fillStyle = cardGrad;
    ctx.fill();
    ctx.restore();

    ctx.save();
    drawRoundedRect(ctx, matchPadX, y, matchCardW, rowH, 18);
    ctx.strokeStyle = isLive ? '#ef4444' : isKo ? palette.cardBorderKo : palette.cardBorder;
    ctx.lineWidth = isLive ? 3 : 2;
    ctx.stroke();

    ctx.clip();
    ctx.fillStyle = isLive ? '#ef4444' : isKo ? palette.accent : palette.primary;
    ctx.fillRect(matchPadX, y, 7, rowH);
    const sheen = ctx.createLinearGradient(matchPadX, y, matchPadX, y + 44);
    sheen.addColorStop(0, palette.isLight ? 'rgba(255,255,255,0.65)' : 'rgba(255,255,255,0.08)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(matchPadX, y, matchCardW, 44);
    ctx.restore();

    // Compact Top Metadata Strip: P# pill + Group/Stage + Time/Status pill
    const pillX = matchPadX + 20;
    const pillY = y + 7;
    const pillW = 70;
    const pillH = 23;
    drawSkewedRect(ctx, pillX, pillY, pillW, pillH, 7);
    ctx.fillStyle = isLive ? '#ef4444' : isKo ? palette.accent : palette.primary;
    ctx.fill();
    ctx.fillStyle = isLive ? '#ffffff' : palette.isLight ? '#ffffff' : '#040b18';
    ctx.font = `900 14px ${fontStack}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`P${matchNum}`, pillX + pillW / 2, pillY + pillH / 2 + 1);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isKo ? palette.accentText : palette.primaryText;
    ctx.font = `800 15px ${fontStack}`;
    ctx.fillText((fix.group || 'PARTIDO').toUpperCase(), pillX + pillW + 12, pillY + pillH / 2 + 1, matchCardW * 0.48);

    if (fix.time) {
      const timeLabel = `${fix.time} HRS`;
      ctx.font = `900 14px monospace`;
      const tW = Math.max(110, ctx.measureText(timeLabel).width + 36);
      const tX = matchPadX + matchCardW - 18 - tW;
      drawRoundedRect(ctx, tX, pillY, tW, pillH, 12);
      ctx.fillStyle = palette.timeBg;
      ctx.fill();
      ctx.strokeStyle = palette.timeBorder;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      drawClockIcon(ctx, tX + 15, pillY + pillH / 2, 5.8, palette.timeText);
      ctx.fillStyle = palette.timeText;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(timeLabel, tX + 27, pillY + pillH / 2 + 1);
    } else {
      const statusLabel = isLive ? 'EN VIVO' : isFinished ? 'FINALIZADO' : 'HORA POR CONFIRMAR';
      const statusColor = isLive ? '#ef4444' : isFinished ? palette.accentText : palette.textMuted;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = statusColor;
      ctx.font = `800 12px ${fontStack}`;
      ctx.fillText(statusLabel, matchPadX + matchCardW - 18, pillY + pillH / 2 + 1);
    }

    ctx.fillStyle = palette.divider;
    ctx.fillRect(matchPadX + 18, y + 36, matchCardW - 36, 1);

    // Compact matchup row with BIG prominent VS team logos
    const centerX = width / 2;
    const teamAX = matchPadX + matchCardW * 0.255;
    const teamBX = matchPadX + matchCardW * 0.745;
    const logoSize = 104;
    const logoCenterY = y + 92;
    const nameCenterY = y + 162;
    const maxNameW = matchCardW * 0.37;

    drawProminentTeamCrest(ctx, logoMap[fix.teamAId], teamA?.name || 'TBD', teamAX, logoCenterY, logoSize, aWon, palette, fontStack);
    drawTeamNameCentered(ctx, teamA?.name || 'Por Definir', teamAX, nameCenterY, maxNameW, aWon ? palette.accent : palette.textMain, fontStack);

    const vsW = 96;
    const vsH = 44;
    ctx.save();
    drawSkewedRect(ctx, centerX - vsW / 2, logoCenterY - vsH / 2, vsW, vsH, 11);
    ctx.fillStyle = isFinished ? palette.accent : isLive ? '#ef4444' : palette.vsBg;
    ctx.fill();
    ctx.strokeStyle = isFinished ? palette.accent : isLive ? '#fca5a5' : palette.vsBorder;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = isFinished ? (palette.isLight ? '#ffffff' : '#050b16') : isLive ? '#ffffff' : palette.vsText;
    ctx.font = `900 24px ${fontStack}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isFinished ? fix.resultString || '0-0' : 'VS', centerX, logoCenterY + 1);
    ctx.restore();

    if (isLive || isFinished) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isLive ? '#f87171' : palette.accentText;
      ctx.font = `900 12px ${fontStack}`;
      ctx.fillText(isLive ? '● EN VIVO' : 'FINAL', centerX, nameCenterY);
      ctx.restore();
    }

    drawProminentTeamCrest(ctx, logoMap[fix.teamBId], teamB?.name || 'TBD', teamBX, logoCenterY, logoSize, bWon, palette, fontStack);
    drawTeamNameCentered(ctx, teamB?.name || 'Por Definir', teamBX, nameCenterY, maxNameW, bWon ? palette.accent : palette.textMain, fontStack);

    y += rowH + rowGap;
  });

  // 7. Footer
  drawPosterFooter(
    ctx,
    width,
    height,
    padX,
    cardW,
    footerH,
    palette,
    fontStack,
    topBar,
    `${dayMatches.length} ${dayMatches.length === 1 ? 'PARTIDO' : 'PARTIDOS'}`,
    headline,
    options.footerText?.trim() || 'LLEGAR 15 MIN ANTES · BUEN PARTIDO'
  );

  return canvas;
};

// =============================================================================
// GROUPS FLYER (same modern broadcast sports style as the Daily Fixture Flyer)
// =============================================================================

export interface TournamentGroupEntry {
  name: string;
  teamIds: string[];
}

export const getSortedTournamentGroups = (tournament: Tournament): TournamentGroupEntry[] => {
  const entries = Object.entries(tournament.groups || {})
    .filter(([, ids]) => Array.isArray(ids) && ids.length > 0)
    .map(([name, teamIds]) => ({ name: name.trim(), teamIds }));

  entries.sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
  return entries;
};

export interface GroupsFlyerOptions {
  headline?: string;
  subtitle?: string;
  footerText?: string;
  theme?: DailyFlyerThemeId;
}

const drawGroupsFlyerCanvas = async (
  tournament: Tournament,
  resolveTeam: (id: string, teams: Team[]) => { id: string; name: string; logoUrl?: string } | undefined,
  options: GroupsFlyerOptions = {}
): Promise<HTMLCanvasElement> => {
  const palette = FLYER_PALETTES.broadcast;
  const groups = getSortedTournamentGroups(tournament);
  const venueText = options.subtitle?.trim() || '';
  const hasVenue = Boolean(venueText);

  const width = 1080;
  const padX = 56;
  const cardW = width - padX * 2;
  const groupsTotalW = 900;
  const groupsPadX = (width - groupsTotalW) / 2;
  const colGap = 20;
  const rowGap = 16;

  // Same larger top hero proportions as Daily Flyer
  const logo1TopY = 50;
  const logo1MaxW = 470;
  const logo1MaxH = 285;
  const logo1CenterY = logo1TopY + logo1MaxH / 2;

  const tourneyNameY = logo1TopY + logo1MaxH + 48;
  const venueY = tourneyNameY + 52;
  const badgeY = hasVenue ? venueY + 38 : tourneyNameY + 46;
  const headlineY = badgeY + 86;
  const headerBottomY = headlineY + 38;

  // Layout groups into symmetrical compact rows (2 per row; lone final group spans full width)
  interface PlannedGroupRow {
    items: Array<{ group: TournamentGroupEntry; x: number; w: number; cols: number; logoSz: number; tileH: number; rows: number }>;
    rowH: number;
  }

  const groupHeaderBarH = 50;
  const innerPadBottom = 14;
  const innerPadTop = 14;
  const tileGapY = 12;

  const makeItemSpec = (group: TournamentGroupEntry, x: number, w: number, isWide: boolean) => {
    const count = Math.max(1, group.teamIds.length);
    const cols = isWide ? Math.min(4, Math.max(2, count)) : 2;
    const rows = Math.ceil(count / cols);
    const logoSz = isWide ? (cols >= 4 ? 96 : 104) : 92;
    const tileH = logoSz + 42; // big logo + balanced team name below
    return { group, x, w, cols, logoSz, tileH, rows };
  };

  const plannedRows: PlannedGroupRow[] = [];
  for (let i = 0; i < groups.length; i += 2) {
    const g1 = groups[i];
    const g2 = groups[i + 1];
    if (g2) {
      const halfW = (groupsTotalW - colGap) / 2;
      const item1 = makeItemSpec(g1, groupsPadX, halfW, false);
      const item2 = makeItemSpec(g2, groupsPadX + halfW + colGap, halfW, false);
      const maxTilesH = Math.max(
        item1.rows * item1.tileH + (item1.rows - 1) * tileGapY,
        item2.rows * item2.tileH + (item2.rows - 1) * tileGapY
      );
      plannedRows.push({
        items: [item1, item2],
        rowH: groupHeaderBarH + innerPadTop + maxTilesH + innerPadBottom,
      });
    } else {
      const item = makeItemSpec(g1, groupsPadX, groupsTotalW, true);
      const tilesH = item.rows * item.tileH + (item.rows - 1) * tileGapY;
      plannedRows.push({
        items: [item],
        rowH: groupHeaderBarH + innerPadTop + tilesH + innerPadBottom,
      });
    }
  }

  const bodyTopY = headerBottomY + 26;
  const bodyH =
    plannedRows.length > 0
      ? plannedRows.reduce((acc, r) => acc + r.rowH, 0) + (plannedRows.length - 1) * rowGap
      : 280;
  const footerH = 112;
  const height = Math.max(1350, bodyTopY + bodyH + 54 + footerH);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const fontStack = '"Montserrat", "Inter", system-ui, -apple-system, sans-serif';

  // Preload Logos
  const { logoMainUrl, logoSecUrl } = resolveTournamentLogos(tournament);
  const [logoMain, logoSec] = await Promise.all([
    loadImageSafe(logoMainUrl),
    loadImageSafe(logoSecUrl),
  ]);

  const uniqueTeamLogos = new Map<string, string>();
  groups.forEach((g) => {
    g.teamIds.forEach((tid) => {
      const t = resolveTeam(tid, tournament.teams);
      if (t?.id && t.logoUrl) uniqueTeamLogos.set(t.id, t.logoUrl);
    });
  });
  const logoMap: Record<string, HTMLImageElement | null> = {};
  await Promise.all(
    Array.from(uniqueTeamLogos.entries()).map(async ([id, url]) => {
      logoMap[id] = await loadImageSafe(url);
    })
  );

  // Shared Backdrop with Logo 2 subtle watermark
  const topBar = drawPosterBackdrop(
    ctx,
    width,
    height,
    palette,
    logo1CenterY,
    bodyTopY,
    bodyH,
    logoSec,
    cardW
  );

  // Shared Hero Header: EXTRA LARGE Logo 1 -> Tournament Name -> Venue
  drawHeroLogoSection(
    ctx,
    width,
    cardW,
    palette,
    fontStack,
    tournament.name,
    logoMain,
    logo1CenterY,
    logo1MaxW,
    logo1MaxH,
    tourneyNameY,
    venueText,
    venueY
  );

  // Skewed Metallic Phase Badge
  const badgeW = 304;
  const badgeH = 50;
  const badgeX = width / 2 - badgeW / 2;
  ctx.save();
  ctx.shadowColor = palette.cardShadow;
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  drawSkewedRect(ctx, badgeX, badgeY, badgeW, badgeH, 15);
  const badgeGrad = ctx.createLinearGradient(badgeX, badgeY, badgeX + badgeW, badgeY + badgeH);
  badgeGrad.addColorStop(0, palette.accent);
  badgeGrad.addColorStop(1, palette.accentDark);
  ctx.fillStyle = badgeGrad;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = palette.isLight ? '#ffffff' : '#050b16';
  ctx.font = `900 26px ${fontStack}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FASE DE GRUPOS', width / 2, badgeY + badgeH / 2 + 1);
  ctx.restore();

  // Larger bold title matching Daily Flyer
  const headline = (options.headline?.trim() || 'CONFORMACIÓN OFICIAL').toUpperCase();
  ctx.save();
  if (!palette.isLight) {
    ctx.shadowColor = 'rgba(0,0,0,0.58)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 4;
  }
  drawCenteredTitleFitted(
    ctx,
    headline,
    width / 2,
    headlineY,
    cardW - 40,
    [46, 40, 35, 30],
    '900',
    palette.textMain,
    fontStack
  );
  ctx.restore();

  const hlBarGrad = ctx.createLinearGradient(width / 2 - 170, 0, width / 2 + 170, 0);
  hlBarGrad.addColorStop(0, 'rgba(0,0,0,0)');
  hlBarGrad.addColorStop(0.25, palette.primary);
  hlBarGrad.addColorStop(0.5, palette.accent);
  hlBarGrad.addColorStop(0.75, palette.primary);
  hlBarGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = hlBarGrad;
  ctx.fillRect(width / 2 - 170, headlineY + 29, 340, 3);

  // Render Group Cards (identical frosted broadcast card style)
  let totalTeams = 0;
  let cursorY = bodyTopY;

  plannedRows.forEach((pRow, rowIdx) => {
    pRow.items.forEach((item, colIdx) => {
      const { group, x, w, cols, logoSz, tileH } = item;
      const cardH = pRow.rowH;
      const useAccent = (rowIdx * 2 + colIdx) % 2 === 1;
      totalTeams += group.teamIds.length;

      // Frosted card surface (shows subtle Logo 2 behind & between)
      ctx.save();
      ctx.globalAlpha = palette.isLight ? 0.88 : 0.82;
      ctx.shadowColor = palette.cardShadow;
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 8;
      drawRoundedRect(ctx, x, cursorY, w, cardH, 22);
      const cardGrad = ctx.createLinearGradient(x, cursorY, x + w, cursorY + cardH);
      cardGrad.addColorStop(0, useAccent ? palette.cardBgKoA : palette.cardBgA);
      cardGrad.addColorStop(1, useAccent ? palette.cardBgKoB : palette.cardBgB);
      ctx.fillStyle = cardGrad;
      ctx.fill();
      ctx.restore();

      ctx.save();
      drawRoundedRect(ctx, x, cursorY, w, cardH, 22);
      ctx.strokeStyle = useAccent ? palette.cardBorderKo : palette.cardBorder;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.clip();
      // Left vertical accent rail
      ctx.fillStyle = useAccent ? palette.accent : palette.primary;
      ctx.fillRect(x, cursorY, 8, cardH);
      // Specular sheen
      const sheen = ctx.createLinearGradient(x, cursorY, x, cursorY + 60);
      sheen.addColorStop(0, palette.isLight ? 'rgba(255,255,255,0.65)' : 'rgba(255,255,255,0.08)');
      sheen.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sheen;
      ctx.fillRect(x, cursorY, w, 60);
      ctx.restore();

      // Group Card Header: skewed metallic group badge + team count pill
      const gTitle = group.name.toUpperCase();
      ctx.save();
      ctx.font = `900 22px ${fontStack}`;
      const gBadgeW = Math.min(w - 150, Math.max(138, ctx.measureText(gTitle).width + 44));
      const gBadgeH = 36;
      const gBadgeX = x + 22;
      const gBadgeY = cursorY + 14;
      drawSkewedRect(ctx, gBadgeX, gBadgeY, gBadgeW, gBadgeH, 10);
      ctx.fillStyle = useAccent ? palette.accent : palette.primary;
      ctx.fill();
      ctx.fillStyle = palette.isLight ? '#ffffff' : '#040b18';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(gTitle, gBadgeX + gBadgeW / 2, gBadgeY + gBadgeH / 2 + 1, gBadgeW - 18);

      const countLbl = `${group.teamIds.length} ${group.teamIds.length === 1 ? 'EQ.' : 'EQUIPOS'}`;
      ctx.font = `800 14px ${fontStack}`;
      const pillW = ctx.measureText(countLbl).width + 24;
      drawRoundedRect(ctx, x + w - 20 - pillW, gBadgeY + 4, pillW, 28, 14);
      ctx.fillStyle = palette.isLight ? 'rgba(15,23,42,0.06)' : 'rgba(255,255,255,0.08)';
      ctx.fill();
      ctx.fillStyle = useAccent ? palette.accentText : palette.primaryText;
      ctx.fillText(countLbl, x + w - 20 - pillW / 2, gBadgeY + 18);
      ctx.restore();

      // Divider rule
      ctx.fillStyle = palette.divider;
      ctx.fillRect(x + 22, cursorY + groupHeaderBarH, w - 44, 1);

      // Team Tiles Grid (big prominent logo + balanced team name below)
      const innerX = x + 22;
      const innerW = w - 44;
      const tileStartY = cursorY + groupHeaderBarH + innerPadTop;
      const teamCount = group.teamIds.length;
      const totalRows = Math.ceil(teamCount / cols);

      // Center grid vertically if sibling card is taller
      const contentH = totalRows * tileH + Math.max(0, totalRows - 1) * tileGapY;
      const availH = cardH - groupHeaderBarH - innerPadTop - innerPadBottom;
      const verticalOffset = Math.max(0, (availH - contentH) / 2);

      for (let r = 0; r < totalRows; r++) {
        const startIdx = r * cols;
        const rowIds = group.teamIds.slice(startIdx, startIdx + cols);
        const rowItems = rowIds.length;
        const tileW = innerW / cols;
        // Center incomplete last row horizontally!
        const rowOffsetX = ((cols - rowItems) * tileW) / 2;

        rowIds.forEach((tid, ci) => {
          const team = resolveTeam(tid, tournament.teams);
          const cx = innerX + rowOffsetX + ci * tileW + tileW / 2;
          const cyTop = tileStartY + verticalOffset + r * (tileH + tileGapY);
          const logoCY = cyTop + logoSz / 2 + 2;
          const nameCY = cyTop + logoSz + 27;

          drawProminentTeamCrest(
            ctx,
            logoMap[tid],
            team?.name || 'TBD',
            cx,
            logoCY,
            logoSz,
            false,
            palette,
            fontStack
          );

          drawTeamNameCentered(
            ctx,
            team?.name || 'Por Definir',
            cx,
            nameCY,
            tileW - 14,
            palette.textMain,
            fontStack
          );
        });
      }
    });

    cursorY += pRow.rowH + rowGap;
  });

  // Footer
  drawPosterFooter(
    ctx,
    width,
    height,
    padX,
    cardW,
    footerH,
    palette,
    fontStack,
    topBar,
    `${groups.length} ${groups.length === 1 ? 'GRUPO' : 'GRUPOS'}`,
    `${totalTeams} EQUIPOS PARTICIPANTES`,
    options.footerText?.trim() || 'SORTEO Y CONFORMACIÓN OFICIAL'
  );

  return canvas;
};

export const renderDailyFlyerDataUrl = async (
  tournament: Tournament,
  dateStr: string,
  dayIndex: number,
  resolveTeam: (id: string, teams: Team[]) => { id: string; name: string; logoUrl?: string } | undefined,
  options: DailyFlyerOptions = {}
): Promise<string> => {
  const canvas = await drawFlyerCanvas(tournament, dateStr, dayIndex, resolveTeam, options);
  return canvas.toDataURL('image/png');
};

export const downloadDailyFlyerImage = async (
  tournament: Tournament,
  dateStr: string,
  dayIndex: number,
  resolveTeam: (id: string, teams: Team[]) => { id: string; name: string; logoUrl?: string } | undefined,
  options: DailyFlyerOptions = {}
): Promise<void> => {
  const canvas = await drawFlyerCanvas(tournament, dateStr, dayIndex, resolveTeam, options);
  const link = document.createElement('a');
  const slug = (tournament.name || 'torneo').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  link.download = `flyer-${slug || 'torneo'}-dia-${dayIndex + 1}-${dateStr}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
};

export const shareDailyFlyerImage = async (
  tournament: Tournament,
  dateStr: string,
  dayIndex: number,
  resolveTeam: (id: string, teams: Team[]) => { id: string; name: string; logoUrl?: string } | undefined,
  options: DailyFlyerOptions = {}
): Promise<boolean> => {
  if (typeof navigator === 'undefined' || !navigator.share) return false;
  const canvas = await drawFlyerCanvas(tournament, dateStr, dayIndex, resolveTeam, options);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
  if (!blob) return false;
  const slug = (tournament.name || 'torneo').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const file = new File([blob], `flyer-${slug || 'torneo'}-dia-${dayIndex + 1}.png`, { type: 'image/png' });
  const canShareFiles = (navigator as any).canShare ? (navigator as any).canShare({ files: [file] }) : true;
  if (!canShareFiles) return false;
  await navigator.share({
    title: `${tournament.name} - Día ${dayIndex + 1}`,
    text: `Programación de partidos - Día ${dayIndex + 1} (${formatDateLongEs(dateStr)})`,
    files: [file],
  });
  return true;
};

export const renderGroupsFlyerDataUrl = async (
  tournament: Tournament,
  resolveTeam: (id: string, teams: Team[]) => { id: string; name: string; logoUrl?: string } | undefined,
  options: GroupsFlyerOptions = {}
): Promise<string> => {
  const canvas = await drawGroupsFlyerCanvas(tournament, resolveTeam, options);
  return canvas.toDataURL('image/png');
};

export const downloadGroupsFlyerImage = async (
  tournament: Tournament,
  resolveTeam: (id: string, teams: Team[]) => { id: string; name: string; logoUrl?: string } | undefined,
  options: GroupsFlyerOptions = {}
): Promise<void> => {
  const canvas = await drawGroupsFlyerCanvas(tournament, resolveTeam, options);
  const link = document.createElement('a');
  const slug = (tournament.name || 'torneo').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  link.download = `flyer-grupos-${slug || 'torneo'}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
};

export const shareGroupsFlyerImage = async (
  tournament: Tournament,
  resolveTeam: (id: string, teams: Team[]) => { id: string; name: string; logoUrl?: string } | undefined,
  options: GroupsFlyerOptions = {}
): Promise<boolean> => {
  if (typeof navigator === 'undefined' || !navigator.share) return false;
  const canvas = await drawGroupsFlyerCanvas(tournament, resolveTeam, options);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
  if (!blob) return false;
  const slug = (tournament.name || 'torneo').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const file = new File([blob], `flyer-grupos-${slug || 'torneo'}.png`, { type: 'image/png' });
  const canShareFiles = (navigator as any).canShare ? (navigator as any).canShare({ files: [file] }) : true;
  if (!canShareFiles) return false;
  await navigator.share({
    title: `${tournament.name} - Fase de Grupos`,
    text: `Conformación oficial de grupos - ${tournament.name}`,
    files: [file],
  });
  return true;
};

