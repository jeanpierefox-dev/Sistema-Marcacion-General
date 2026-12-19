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
      ctx.fillText(formatDateShort(fix.date), paddingX + 90, fix.time ? cursorY + 31 : cursorY + rowH / 2);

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
