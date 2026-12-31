import { Player, PlayerRole, Team } from '../types';

export interface PlayerCardExportOptions {
  player: Player;
  team?: Pick<Team, 'name' | 'logoUrl' | 'color'>;
  tournamentName?: string;
  appLogoUrl?: string;
}

const CARD_W = 1080;
const CARD_H = 1350;

const loadImageSafe = (url?: string, useCrossOrigin = true): Promise<HTMLImageElement | null> => {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    if (useCrossOrigin && !url.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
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

const formatRoleSpanish = (role?: PlayerRole | string): string => {
  const r = String(role || '').toLowerCase();
  if (r.includes('armad') || r.includes('sett')) return 'ARMADOR';
  if (r.includes('opuest') || r.includes('oppo')) return 'OPUESTO';
  if (r.includes('centr') || r.includes('midd')) return 'CENTRAL';
  if (r.includes('liber')) return 'LÍBERO';
  if (r.includes('defen')) return 'DEFENSA';
  if (r.includes('punt') || r.includes('outs') || r.includes('recep')) return 'PUNTA';
  return String(role || 'JUGADOR').toUpperCase();
};

const computeAge = (birthDate?: string): number | null => {
  if (!birthDate) return null;
  const d = new Date(birthDate);
  if (Number.isNaN(d.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - d.getFullYear();
  const m = today.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < d.getDate())) age--;
  return age >= 0 && age < 110 ? age : null;
};

const wrapLines = (
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] => {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const test = `${current} ${words[i]}`;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length === maxLines - 1) break;
    }
  }
  if (lines.length < maxLines) {
    let last = current;
    if (lines.length === maxLines - 1 && words.length > 0) {
      const consumed = lines.join(' ').split(/\s+/).length + current.split(/\s+/).length;
      if (consumed < words.length) {
        while (last.length > 0 && ctx.measureText(`${last}...`).width > maxWidth) {
          last = last.slice(0, -1);
        }
        last = `${last.trimEnd()}...`;
      }
    }
    lines.push(last);
  }
  return lines;
};

const drawContainImage = (
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  alignBottom = false
) => {
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const scale = Math.min(boxW / iw, boxH / ih);
  const drawW = iw * scale;
  const drawH = ih * scale;
  const dx = boxX + (boxW - drawW) / 2;
  const dy = alignBottom ? boxY + boxH - drawH : boxY + (boxH - drawH) / 2;
  ctx.drawImage(img, dx, dy, drawW, drawH);
};

const safeFileName = (raw: string): string =>
  (raw || 'jugador')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase() || 'jugador';

const renderCardCanvas = (
  opts: PlayerCardExportOptions,
  playerImg: HTMLImageElement | null,
  teamLogoImg: HTMLImageElement | null,
  appLogoImg: HTMLImageElement | null
): HTMLCanvasElement => {
  const { player, team, tournamentName } = opts;
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const accentHex = team?.color && /^#[0-9a-f]{6}$/i.test(team.color) ? team.color : '#1d4ed8';
  const profile = player.profile || { bio: '', height: 0, weight: 0, achievements: [], photoUrl: '' };
  const stats = player.stats || {
    points: 0,
    aces: 0,
    blocks: 0,
    errors: 0,
    matchesPlayed: 0,
    mvps: 0,
    yellowCards: 0,
    redCards: 0,
  };

  // Background gradient
  const bg = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
  bg.addColorStop(0, '#071022');
  bg.addColorStop(0.45, '#0b1b3a');
  bg.addColorStop(1, '#050a16');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // Subtle team-color ambient glow behind hero
  const glow = ctx.createRadialGradient(CARD_W * 0.5, 390, 40, CARD_W * 0.5, 390, 520);
  glow.addColorStop(0, `${accentHex}55`);
  glow.addColorStop(0.6, '#22d3ee18');
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, CARD_W, 820);

  // Crisp subtle diagonal stripes
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.035)';
  ctx.lineWidth = 2;
  for (let x = -CARD_H; x < CARD_W + CARD_H; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 260, CARD_H);
    ctx.stroke();
  }
  ctx.restore();

  // Outer frame border
  drawRoundedRect(ctx, 26, 26, CARD_W - 52, CARD_H - 52, 34);
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.35)';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Top accent bar
  const barGrad = ctx.createLinearGradient(26, 26, CARD_W - 26, 26);
  barGrad.addColorStop(0, '#22d3ee');
  barGrad.addColorStop(0.5, accentHex);
  barGrad.addColorStop(1, '#22d3ee');
  ctx.fillStyle = barGrad;
  drawRoundedRect(ctx, 26, 26, CARD_W - 52, 10, 5);
  ctx.fill();

  // Header left: team logo + team name + tournament name
  const padX = 72;
  let headerTextX = padX;
  if (teamLogoImg) {
    drawRoundedRect(ctx, padX, 66, 92, 92, 20);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 2;
    ctx.stroke();
    drawContainImage(ctx, teamLogoImg, padX + 10, 76, 72, 72);
    headerTextX = padX + 114;
  } else if (team?.name) {
    drawRoundedRect(ctx, padX, 66, 92, 92, 20);
    ctx.fillStyle = `${accentHex}cc`;
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 34px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(team.name.slice(0, 3).toUpperCase(), padX + 46, 114);
    headerTextX = padX + 114;
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#22d3ee';
  ctx.font = '800 20px system-ui, -apple-system, sans-serif';
  ctx.fillText('FICHA OFICIAL DEL JUGADOR', headerTextX, 74);

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 34px system-ui, -apple-system, sans-serif';
  const teamLabel = (team?.name || 'EQUIPO').toUpperCase();
  ctx.fillText(teamLabel.slice(0, 26), headerTextX, 102);

  if (tournamentName) {
    ctx.fillStyle = 'rgba(226, 232, 240, 0.78)';
    ctx.font = '700 18px system-ui, -apple-system, sans-serif';
    ctx.fillText(tournamentName.toUpperCase().slice(0, 40), headerTextX, 144);
  }

  // Header right: app/club logo if present
  if (appLogoImg) {
    drawContainImage(ctx, appLogoImg, CARD_W - padX - 84, 68, 84, 84);
  }

  // Hero container
  const heroY = 188;
  const heroH = 490;
  drawRoundedRect(ctx, padX, heroY, CARD_W - padX * 2, heroH, 32);
  const heroGrad = ctx.createLinearGradient(0, heroY, 0, heroY + heroH);
  heroGrad.addColorStop(0, 'rgba(15, 23, 42, 0.75)');
  heroGrad.addColorStop(1, 'rgba(2, 6, 23, 0.92)');
  ctx.fillStyle = heroGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Giant watermark jersey number
  ctx.save();
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillStyle = 'rgba(34, 211, 238, 0.12)';
  ctx.font = 'italic 900 280px system-ui, -apple-system, sans-serif';
  ctx.fillText(`#${player.number}`, CARD_W - padX - 30, heroY + 12);
  ctx.restore();

  // Player photo or clean monogram fallback
  if (playerImg) {
    ctx.save();
    drawRoundedRect(ctx, padX + 4, heroY + 4, CARD_W - padX * 2 - 8, heroH - 8, 28);
    ctx.clip();
    drawContainImage(ctx, playerImg, padX + 36, heroY + 18, 430, heroH - 18, true);
    ctx.restore();
  } else {
    drawRoundedRect(ctx, padX + 56, heroY + 70, 320, 350, 28);
    ctx.fillStyle = 'rgba(30, 41, 59, 0.85)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.35)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#22d3ee';
    ctx.font = '900 124px system-ui, -apple-system, sans-serif';
    ctx.fillText(`#${player.number}`, padX + 216, heroY + 230);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
    ctx.font = '700 20px system-ui, -apple-system, sans-serif';
    ctx.fillText('SIN FOTO', padX + 216, heroY + 340);
  }

  // Right side of hero: Number pill, Position, Name, Captain badge, Age
  const infoX = padX + 455;
  const infoMaxW = CARD_W - padX - infoX - 34;

  // Position badge
  const roleLabel = formatRoleSpanish(player.role);
  ctx.font = '900 22px system-ui, -apple-system, sans-serif';
  const roleW = Math.min(infoMaxW, ctx.measureText(roleLabel).width + 44);
  drawRoundedRect(ctx, infoX, heroY + 86, roleW, 48, 14);
  ctx.fillStyle = '#22d3ee';
  ctx.fill();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#061224';
  ctx.fillText(roleLabel, infoX + roleW / 2, heroY + 111);

  if (player.isCaptain) {
    const capX = infoX + roleW + 14;
    drawRoundedRect(ctx, capX, heroY + 86, 138, 48, 14);
    ctx.fillStyle = '#facc15';
    ctx.fill();
    ctx.fillStyle = '#111827';
    ctx.font = '900 20px system-ui, -apple-system, sans-serif';
    ctx.fillText('★ CAPITÁN', capX + 69, heroY + 111);
  }

  // Jersey number label
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#38bdf8';
  ctx.font = 'italic 900 54px system-ui, -apple-system, sans-serif';
  ctx.fillText(`#${player.number}`, infoX, heroY + 158);

  // Full Player Name (wrapped neatly)
  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 900 56px system-ui, -apple-system, sans-serif';
  const nameLines = wrapLines(ctx, (player.name || `Jugador ${player.number}`).toUpperCase(), infoMaxW, 3);
  nameLines.forEach((line, idx) => {
    ctx.fillText(line, infoX, heroY + 226 + idx * 62);
  });

  const age = computeAge(profile.birthDate);
  const subParts: string[] = [];
  if (age !== null) subParts.push(`${age} años`);
  if (profile.instagram) subParts.push(profile.instagram.startsWith('@') ? profile.instagram : `@${profile.instagram}`);
  if (subParts.length > 0) {
    const subY = heroY + 236 + nameLines.length * 62;
    ctx.fillStyle = 'rgba(203, 213, 225, 0.9)';
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(subParts.join('  ·  '), infoX, subY);
  }

  // Physical attributes grid (4 tiles)
  let cursorY = heroY + heroH + 34;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#22d3ee';
  ctx.font = '800 18px system-ui, -apple-system, sans-serif';
  ctx.fillText('DATOS FÍSICOS', padX, cursorY);
  cursorY += 32;

  const physItems = [
    { label: 'ESTATURA', value: profile.height ? `${profile.height} cm` : '-' },
    { label: 'PESO', value: profile.weight ? `${profile.weight} kg` : '-' },
    { label: 'ALC. ATAQUE', value: profile.spikeReach ? `${profile.spikeReach} cm` : '-' },
    { label: 'ALC. BLOQUEO', value: profile.blockReach ? `${profile.blockReach} cm` : '-' },
  ];
  const gap = 18;
  const totalInnerW = CARD_W - padX * 2;
  const physW = (totalInnerW - gap * 3) / 4;
  physItems.forEach((item, idx) => {
    const x = padX + idx * (physW + gap);
    drawRoundedRect(ctx, x, cursorY, physW, 114, 20);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '800 16px system-ui, -apple-system, sans-serif';
    ctx.fillText(item.label, x + physW / 2, cursorY + 24);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 36px system-ui, -apple-system, sans-serif';
    ctx.fillText(item.value, x + physW / 2, cursorY + 54);
  });
  cursorY += 146;

  // Statistics grid
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#22d3ee';
  ctx.font = '800 18px system-ui, -apple-system, sans-serif';
  ctx.fillText('ESTADÍSTICAS', padX, cursorY);
  cursorY += 32;

  const isSetter = String(player.role || '').toLowerCase().includes('armad');
  const isLibero = String(player.role || '').toLowerCase().includes('liber');
  const statItems: Array<{ label: string; value: number; highlight?: boolean }> = [
    { label: 'PUNTOS', value: stats.points || 0, highlight: true },
    { label: 'ACES', value: stats.aces || 0 },
    { label: 'BLOQUEOS', value: stats.blocks || 0 },
    { label: 'PARTIDOS', value: stats.matchesPlayed || 0 },
    { label: 'MVPs', value: stats.mvps || 0 },
  ];
  if (isSetter && typeof stats.setterPlays === 'number') {
    statItems.push({ label: 'ARMADOS', value: stats.setterPlays });
  } else if (isLibero) {
    statItems.push({ label: 'RECEP.', value: stats.liberoReceptions || 0 });
  }

  const statCount = statItems.length;
  const statGap = 14;
  const statW = (totalInnerW - statGap * (statCount - 1)) / statCount;
  statItems.forEach((st, idx) => {
    const x = padX + idx * (statW + statGap);
    drawRoundedRect(ctx, x, cursorY, statW, 122, 20);
    ctx.fillStyle = st.highlight ? 'rgba(34, 211, 238, 0.16)' : 'rgba(15, 23, 42, 0.72)';
    ctx.fill();
    ctx.strokeStyle = st.highlight ? 'rgba(34, 211, 238, 0.65)' : 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = st.highlight ? '#67e8f9' : '#94a3b8';
    ctx.font = '800 15px system-ui, -apple-system, sans-serif';
    ctx.fillText(st.label, x + statW / 2, cursorY + 24);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 44px system-ui, -apple-system, sans-serif';
    ctx.fillText(String(st.value), x + statW / 2, cursorY + 54);
  });
  cursorY += 156;

  // Bio section (if provided)
  if (profile.bio && profile.bio.trim()) {
    drawRoundedRect(ctx, padX, cursorY, totalInnerW, 120, 20);
    ctx.fillStyle = 'rgba(255,255,255,0.045)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#22d3ee';
    ctx.font = '800 15px system-ui, -apple-system, sans-serif';
    ctx.fillText('PERFIL / BIOGRAFÍA', padX + 24, cursorY + 18);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 22px system-ui, -apple-system, sans-serif';
    const bioLines = wrapLines(ctx, profile.bio.trim(), totalInnerW - 48, 2);
    bioLines.forEach((line, i) => {
      ctx.fillText(line, padX + 24, cursorY + 46 + i * 30);
    });
    cursorY += 140;
  }

  // Achievements section (if provided)
  const achievements = (profile.achievements || []).filter(Boolean);
  if (achievements.length > 0 && cursorY < CARD_H - 130) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#facc15';
    ctx.font = '800 16px system-ui, -apple-system, sans-serif';
    ctx.fillText('PREMIOS & LOGROS', padX, cursorY);
    cursorY += 28;

    let chipX = padX;
    let chipY = cursorY;
    ctx.font = '800 18px system-ui, -apple-system, sans-serif';
    for (const ach of achievements.slice(0, 6)) {
      const label = `🏆 ${ach.toUpperCase().slice(0, 28)}`;
      const w = ctx.measureText(label).width + 32;
      if (chipX + w > CARD_W - padX) {
        chipX = padX;
        chipY += 48;
        if (chipY > CARD_H - 120) break;
      }
      drawRoundedRect(ctx, chipX, chipY, w, 38, 12);
      ctx.fillStyle = 'rgba(250, 204, 21, 0.16)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#fde68a';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, chipX + 16, chipY + 20);
      chipX += w + 12;
    }
  }

  // Footer
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
  ctx.font = '700 17px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    tournamentName ? `JSPORT  ·  ${tournamentName.toUpperCase()}` : 'JSPORT  ·  SISTEMA DE VOLEIBOL',
    padX,
    CARD_H - 50
  );
  ctx.textAlign = 'right';
  ctx.fillText(new Date().toLocaleDateString('es-ES'), CARD_W - padX, CARD_H - 50);

  return canvas;
};

const triggerPngDownload = (canvas: HTMLCanvasElement, fileName: string) => {
  const dataUrl = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

export const downloadPlayerCard = async (options: PlayerCardExportOptions): Promise<void> => {
  const [playerImg, teamLogoImg, appLogoImg] = await Promise.all([
    loadImageSafe(options.player.profile?.photoUrl),
    loadImageSafe(options.team?.logoUrl),
    loadImageSafe(options.appLogoUrl),
  ]);

  const fileName = `ficha_${safeFileName(options.team?.name || '')}_${options.player.number}_${safeFileName(options.player.name)}.png`;

  try {
    const canvas = renderCardCanvas(options, playerImg, teamLogoImg, appLogoImg);
    triggerPngDownload(canvas, fileName);
  } catch {
    // Retry without potentially cross-origin-tainted external images so the download always succeeds
    const safePlayer = options.player.profile?.photoUrl?.startsWith('data:') ? playerImg : null;
    const safeTeamLogo = options.team?.logoUrl?.startsWith('data:') ? teamLogoImg : null;
    const safeAppLogo = options.appLogoUrl?.startsWith('data:') ? appLogoImg : null;
    const fallbackCanvas = renderCardCanvas(options, safePlayer, safeTeamLogo, safeAppLogo);
    triggerPngDownload(fallbackCanvas, fileName);
  }
};
