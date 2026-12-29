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

export interface DailyFlyerOptions {
  headline?: string;
  subtitle?: string;
}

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

const drawFlyerCanvas = async (
  tournament: Tournament,
  dateStr: string,
  dayIndex: number,
  resolveTeam: (id: string, teams: Team[]) => { id: string; name: string; logoUrl?: string } | undefined,
  options: DailyFlyerOptions = {}
): Promise<HTMLCanvasElement> => {
  const dayMatches = sortFixturesForDay(tournament.fixtures || [], dateStr);
  const width = 1080;
  const padX = 56;
  const cardW = width - padX * 2;
  const headerH = options.subtitle?.trim() ? 316 : 278;
  const rowH = 128;
  const rowGap = 18;
  const footerH = 88;
  const bodyH = Math.max(220, dayMatches.length * (rowH + rowGap) - rowGap);
  const height = Math.max(1080, headerH + 34 + bodyH + 40 + footerH);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  // Deep broadcast poster background
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#040b18');
  bg.addColorStop(0.45, '#0b1c36');
  bg.addColorStop(1, '#050d1e');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Ambient lighting glows
  const glowCyan = ctx.createRadialGradient(width * 0.14, 140, 20, width * 0.14, 140, 440);
  glowCyan.addColorStop(0, 'rgba(6, 182, 212, 0.24)');
  glowCyan.addColorStop(1, 'rgba(6, 182, 212, 0)');
  ctx.fillStyle = glowCyan;
  ctx.fillRect(0, 0, width, height);

  const glowGold = ctx.createRadialGradient(width * 0.88, height * 0.18, 20, width * 0.88, height * 0.18, 420);
  glowGold.addColorStop(0, 'rgba(245, 158, 11, 0.20)');
  glowGold.addColorStop(1, 'rgba(245, 158, 11, 0)');
  ctx.fillStyle = glowGold;
  ctx.fillRect(0, 0, width, height);

  // Subtle geometric court lines in background
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
  ctx.lineWidth = 2;
  ctx.strokeRect(32, 32, width - 64, height - 64);
  ctx.beginPath();
  ctx.arc(width / 2, headerH * 0.55, 260, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Top gradient bar
  const topBar = ctx.createLinearGradient(0, 0, width, 0);
  topBar.addColorStop(0, '#06b6d4');
  topBar.addColorStop(0.5, '#fbbf24');
  topBar.addColorStop(1, '#06b6d4');
  ctx.fillStyle = topBar;
  ctx.fillRect(0, 0, width, 10);

  // Load logos
  const [logoMain, logoSec] = await Promise.all([
    loadImageSafe(tournament.logoUrl),
    loadImageSafe(tournament.secondaryLogoUrl || tournament.emphasisLogos?.[1]),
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

  // Draw tournament logos in header corners
  const drawHeaderLogo = (img: HTMLImageElement | null, x: number, y: number, size: number, fallbackText: string) => {
    ctx.save();
    drawRoundedRect(ctx, x, y, size, size, 22);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(251,191,36,0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();
    if (img) {
      ctx.clip();
      const pad = 10;
      const ratio = Math.min((size - pad * 2) / img.width, (size - pad * 2) / img.height);
      const dw = img.width * ratio;
      const dh = img.height * ratio;
      ctx.drawImage(img, x + (size - dw) / 2, y + (size - dh) / 2, dw, dh);
    } else {
      ctx.fillStyle = '#fbbf24';
      ctx.font = '900 32px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fallbackText, x + size / 2, y + size / 2);
    }
    ctx.restore();
  };

  drawHeaderLogo(logoMain, padX, 48, 92, (tournament.name || 'VB').slice(0, 2).toUpperCase());
  if (logoSec) {
    drawHeaderLogo(logoSec, width - padX - 92, 48, 92, 'JS');
  }

  // Center Header Titles
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#38bdf8';
  ctx.font = '900 22px sans-serif';
  ctx.fillText((tournament.name || 'CAMPEONATO').toUpperCase(), width / 2, 82, width - padX * 2 - 220);

  // Big Day Pill
  const dayLabel = `DÍA ${dayIndex + 1}`;
  drawRoundedRect(ctx, width / 2 - 96, 102, 192, 46, 23);
  ctx.fillStyle = '#f59e0b';
  ctx.fill();
  ctx.fillStyle = '#040b18';
  ctx.font = '900 26px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(dayLabel, width / 2, 126);

  // Headline & Date
  const headline = (options.headline?.trim() || 'PROGRAMACIÓN OFICIAL').toUpperCase();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 44px sans-serif';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(headline, width / 2, 206, cardW);

  ctx.fillStyle = '#fde68a';
  ctx.font = '800 24px sans-serif';
  ctx.fillText(formatDateLongEs(dateStr), width / 2, 246, cardW);

  if (options.subtitle?.trim()) {
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '700 20px sans-serif';
    ctx.fillText(options.subtitle.trim(), width / 2, 286, cardW);
  }

  // Divider line
  const divGrad = ctx.createLinearGradient(padX, 0, width - padX, 0);
  divGrad.addColorStop(0, 'rgba(6,182,212,0.1)');
  divGrad.addColorStop(0.5, 'rgba(251,191,36,0.8)');
  divGrad.addColorStop(1, 'rgba(6,182,212,0.1)');
  ctx.fillStyle = divGrad;
  ctx.fillRect(padX, headerH - 4, cardW, 2);

  // Match Cards
  let y = headerH + 30;
  dayMatches.forEach((fix, idx) => {
    const matchNum = typeof fix.matchNumber === 'number' && fix.matchNumber > 0 ? fix.matchNumber : idx + 1;
    const isKo = isKnockoutStageLabel(fix.group);
    const isFinished = fix.status === 'finished';
    const isLive = fix.status === 'live';
    const teamA = resolveTeam(fix.teamAId, tournament.teams);
    const teamB = resolveTeam(fix.teamBId, tournament.teams);

    // Card surface
    drawRoundedRect(ctx, padX, y, cardW, rowH, 20);
    const cardGrad = ctx.createLinearGradient(padX, y, padX + cardW, y + rowH);
    cardGrad.addColorStop(0, isKo ? 'rgba(42, 28, 8, 0.92)' : 'rgba(12, 28, 56, 0.92)');
    cardGrad.addColorStop(1, isKo ? 'rgba(22, 16, 8, 0.95)' : 'rgba(9, 20, 40, 0.95)');
    ctx.fillStyle = cardGrad;
    ctx.fill();
    ctx.strokeStyle = isLive
      ? '#ef4444'
      : isKo
        ? 'rgba(251, 191, 36, 0.58)'
        : 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = isLive ? 3 : 2;
    ctx.stroke();

    // Top metadata bar inside card: Match Number badge + Stage + Time
    const badgeW = 92;
    drawRoundedRect(ctx, padX + 16, y + 14, badgeW, 32, 10);
    ctx.fillStyle = isKo ? '#f59e0b' : '#06b6d4';
    ctx.fill();
    ctx.fillStyle = '#040b18';
    ctx.font = '900 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`P${matchNum}`, padX + 16 + badgeW / 2, y + 30);

    // Group / Stage label
    ctx.textAlign = 'left';
    ctx.fillStyle = isKo ? '#fcd34d' : '#7dd3fc';
    ctx.font = '800 17px sans-serif';
    ctx.fillText((fix.group || 'PARTIDO').toUpperCase(), padX + 122, y + 30, cardW * 0.45);

    // Time or Status on top right
    ctx.textAlign = 'right';
    if (fix.time) {
      ctx.fillStyle = '#fbbf24';
      ctx.font = '900 20px monospace';
      ctx.fillText(`🕒 ${fix.time}`, padX + cardW - 22, y + 30);
    } else {
      ctx.fillStyle = isLive ? '#f87171' : isFinished ? '#94a3b8' : '#64748b';
      ctx.font = '800 15px sans-serif';
      ctx.fillText(isLive ? 'EN VIVO' : isFinished ? 'FINALIZADO' : 'HORA POR CONFIRMAR', padX + cardW - 22, y + 30);
    }

    // Subtle internal separator
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(padX + 18, y + 54, cardW - 36, 1);

    // Teams Row (lower half of card)
    const rowMidY = y + 90;
    const centerX = width / 2;
    const logoSz = 48;

    const drawTeamLogo = (id: string, name: string, lx: number) => {
      const img = logoMap[id];
      ctx.save();
      drawRoundedRect(ctx, lx, rowMidY - logoSz / 2, logoSz, logoSz, 12);
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      if (img) {
        ctx.clip();
        const pad = 4;
        const ratio = Math.min((logoSz - pad * 2) / img.width, (logoSz - pad * 2) / img.height);
        const dw = img.width * ratio;
        const dh = img.height * ratio;
        ctx.drawImage(img, lx + (logoSz - dw) / 2, rowMidY - dh / 2, dw, dh);
      } else {
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '900 15px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText((name || 'TB').slice(0, 2).toUpperCase(), lx + logoSz / 2, rowMidY);
      }
      ctx.restore();
    };

    // Center VS pill
    const vsW = 92;
    drawRoundedRect(ctx, centerX - vsW / 2, rowMidY - 21, vsW, 42, 12);
    ctx.fillStyle = isFinished ? 'rgba(245,158,11,0.2)' : 'rgba(6,182,212,0.16)';
    ctx.fill();
    ctx.strokeStyle = isFinished ? 'rgba(251,191,36,0.55)' : 'rgba(56,189,248,0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = isFinished ? '#fde68a' : '#ffffff';
    ctx.font = '900 22px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isFinished ? fix.resultString || '0-0' : 'VS', centerX, rowMidY + 1);

    const maxNameW = cardW / 2 - vsW / 2 - logoSz - 52;

    // Team A
    const aLogoX = centerX - vsW / 2 - 18 - logoSz;
    drawTeamLogo(fix.teamAId, teamA?.name || 'TBD', aLogoX);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = fix.winnerId === fix.teamAId ? '#fbbf24' : '#ffffff';
    ctx.font = '900 26px sans-serif';
    ctx.fillText((teamA?.name || 'Por Definir').toUpperCase(), aLogoX - 16, rowMidY + 1, maxNameW);

    // Team B
    const bLogoX = centerX + vsW / 2 + 18;
    drawTeamLogo(fix.teamBId, teamB?.name || 'TBD', bLogoX);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = fix.winnerId === fix.teamBId ? '#fbbf24' : '#ffffff';
    ctx.font = '900 26px sans-serif';
    ctx.fillText((teamB?.name || 'Por Definir').toUpperCase(), bLogoX + logoSz + 16, rowMidY + 1, maxNameW);

    y += rowH + rowGap;
  });

  // Footer
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(padX, height - footerH, cardW, 1.5);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '800 18px sans-serif';
  ctx.fillText(
    `${dayMatches.length} ${dayMatches.length === 1 ? 'PARTIDO PROGRAMADO' : 'PARTIDOS PROGRAMADOS'}`,
    padX,
    height - footerH / 2
  );
  ctx.textAlign = 'right';
  ctx.fillStyle = '#38bdf8';
  ctx.font = '800 18px sans-serif';
  ctx.fillText('LLEGAR CON ANTICIPACIÓN · BUEN PARTIDO', width - padX, height - footerH / 2);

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

