import React, { useState } from 'react';
import { Tournament, Team, MatchFixture } from '../types';
import { Download, Trophy, Calendar, Shield } from 'lucide-react';

interface BracketProps {
  tournament: Tournament;
  resolveTeam: (id: string, teams: Team[]) => any | undefined;
}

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

export const TournamentBracket: React.FC<BracketProps> = ({ tournament, resolveTeam }) => {
  const [isDownloading, setIsDownloading] = useState(false);

  const fixtures = tournament.fixtures || [];
  const roundOf16 = fixtures.filter((f) => {
    const g = (f.group || '').toLowerCase();
    return g.includes('octavo') || g === 'r16';
  });
  const quarterfinals = fixtures.filter((f) => {
    const g = (f.group || '').toLowerCase();
    return g.includes('cuarto') || g === 'qf';
  });
  const semifinals = fixtures.filter((f) => {
    const g = (f.group || '').toLowerCase();
    return g.includes('semifinal') || g === 'sf' || g.includes('semi');
  });
  const thirdPlace = fixtures.filter((f) => {
    const g = (f.group || '').toLowerCase();
    return g.includes('tercer') || g.includes('3er');
  });
  const finals = fixtures.filter((f) => {
    const g = (f.group || '').toLowerCase();
    return (g === 'final' || g.includes('gran final')) && !g.includes('semi') && !g.includes('cuarto') && !g.includes('octavo');
  });

  const parseScores = (match?: MatchFixture) => {
    if (!match?.resultString) return { scoreA: '-', scoreB: '-' };
    const pts = match.resultString.split('-').map((s) => s.trim());
    if (pts.length === 2) return { scoreA: pts[0] || '0', scoreB: pts[1] || '0' };
    return { scoreA: '-', scoreB: '-' };
  };

  const handleDownloadBracket = async () => {
    setIsDownloading(true);
    try {
      const hasR16 = roundOf16.length > 0;
      const width = hasR16 ? 2040 : 1600;
      const height = hasR16 ? 1240 : 940;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // 1. Background editorial gradient
      const bgGrad = ctx.createLinearGradient(0, 0, width, height);
      bgGrad.addColorStop(0, '#070f1d');
      bgGrad.addColorStop(0.55, '#0d1b2e');
      bgGrad.addColorStop(1, '#081221');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);

      // Subtle architectural grid lines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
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
      const goldLineGrad = ctx.createLinearGradient(0, 0, width, 0);
      goldLineGrad.addColorStop(0, 'rgba(212,175,55,0.1)');
      goldLineGrad.addColorStop(0.5, 'rgba(245,158,11,0.95)');
      goldLineGrad.addColorStop(1, 'rgba(212,175,55,0.1)');
      ctx.fillStyle = goldLineGrad;
      ctx.fillRect(0, 0, width, 6);

      // Load tournament logo & team logos
      const tourneyImg = await loadImageSafe(tournament.logoUrl);
      const uniqueTeams = new Map<string, any>();
      [...roundOf16, ...quarterfinals, ...semifinals, ...thirdPlace, ...finals].forEach((m) => {
        const tA = resolveTeam(m.teamAId, tournament.teams);
        const tB = resolveTeam(m.teamBId, tournament.teams);
        if (tA?.id && tA?.logoUrl) uniqueTeams.set(tA.id, tA.logoUrl);
        if (tB?.id && tB?.logoUrl) uniqueTeams.set(tB.id, tB.logoUrl);
      });
      const teamImgs: Record<string, HTMLImageElement | null> = {};
      await Promise.all(
        Array.from(uniqueTeams.entries()).map(async ([id, url]) => {
          teamImgs[id] = await loadImageSafe(url);
        })
      );

      // 2. Header with Tournament Logo
      if (tourneyImg) {
        ctx.save();
        drawRoundedRect(ctx, 72, 42, 84, 84, 16);
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(245,158,11,0.45)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.clip();
        ctx.drawImage(tourneyImg, 80, 50, 68, 68);
        ctx.restore();
      } else {
        drawRoundedRect(ctx, 72, 42, 84, 84, 16);
        ctx.fillStyle = 'rgba(245,158,11,0.15)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(245,158,11,0.5)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#fbbf24';
        ctx.font = 'bold 36px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tournament.name.substring(0, 2).toUpperCase(), 114, 85);
      }

      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#f59e0b';
      ctx.font = '700 18px sans-serif';
      ctx.fillText('CUADRO OFICIAL DE ELIMINATORIAS', 178, 68);

      ctx.fillStyle = '#ffffff';
      ctx.font = '900 44px sans-serif';
      ctx.fillText(tournament.name.toUpperCase().slice(0, 34), 178, 114);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 18px sans-serif';
      const dateSpan = `${parseFixtureDate(tournament.startDate).toLocaleDateString('es-ES')} · ${parseFixtureDate(tournament.endDate).toLocaleDateString('es-ES')}`;
      ctx.fillText(dateSpan, width - 72, 88);

      // Divider
      ctx.fillStyle = 'rgba(255,255,255,0.1)';
      ctx.fillRect(72, 148, width - 144, 1);

      const drawMatchCardCanvas = (
        x: number,
        y: number,
        w: number,
        h: number,
        match: MatchFixture | undefined,
        title: string,
        isFinalCard: boolean
      ) => {
        const teamA = match ? resolveTeam(match.teamAId, tournament.teams) : undefined;
        const teamB = match ? resolveTeam(match.teamBId, tournament.teams) : undefined;
        const { scoreA, scoreB } = parseScores(match);

        // Card container
        drawRoundedRect(ctx, x, y, w, h, 18);
        if (isFinalCard) {
          const cardGrad = ctx.createLinearGradient(x, y, x, y + h);
          cardGrad.addColorStop(0, '#18243a');
          cardGrad.addColorStop(1, '#0d1524');
          ctx.fillStyle = cardGrad;
          ctx.fill();
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        } else {
          ctx.fillStyle = '#111c30';
          ctx.fill();
          ctx.strokeStyle = match?.status === 'live' ? '#38bdf8' : 'rgba(148,163,184,0.28)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }

        // Top band
        ctx.save();
        drawRoundedRect(ctx, x, y, w, isFinalCard ? 92 : 42, 18);
        ctx.clip();
        ctx.fillStyle = isFinalCard ? 'rgba(245,158,11,0.14)' : 'rgba(255,255,255,0.04)';
        ctx.fillRect(x, y, w, isFinalCard ? 92 : 42);
        ctx.restore();

        if (isFinalCard) {
          // Draw tournament logo inside Gran Final header!
          const logoSize = 58;
          const logoX = x + 22;
          const logoY = y + 17;
          if (tourneyImg) {
            ctx.save();
            drawRoundedRect(ctx, logoX, logoY, logoSize, logoSize, 12);
            ctx.fillStyle = 'rgba(0,0,0,0.45)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(245,158,11,0.55)';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.clip();
            ctx.drawImage(tourneyImg, logoX + 5, logoY + 5, logoSize - 10, logoSize - 10);
            ctx.restore();
          } else {
            drawRoundedRect(ctx, logoX, logoY, logoSize, logoSize, 12);
            ctx.fillStyle = 'rgba(245,158,11,0.2)';
            ctx.fill();
            ctx.fillStyle = '#fbbf24';
            ctx.font = 'bold 22px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('🏆', logoX + logoSize / 2, logoY + logoSize / 2);
          }

          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.fillStyle = '#fbbf24';
          ctx.font = '800 15px sans-serif';
          ctx.fillText(title, logoX + logoSize + 16, y + 40);
          ctx.fillStyle = '#e2e8f0';
          ctx.font = '600 14px sans-serif';
          ctx.fillText(tournament.name.slice(0, 28), logoX + logoSize + 16, y + 62);
        } else {
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = match?.status === 'live' ? '#38bdf8' : '#cbd5e1';
          ctx.font = '800 14px sans-serif';
          ctx.fillText(title, x + 18, y + 22);
          if (match?.date || match?.time) {
            ctx.textAlign = 'right';
            ctx.fillStyle = '#94a3b8';
            ctx.font = '600 12px sans-serif';
            const datePart = match?.date ? parseFixtureDate(match.date).toLocaleDateString('es-ES') : '';
            const timePart = match?.time ? ` ${match.time}` : '';
            ctx.fillText(`${datePart}${timePart}`.trim(), x + w - 18, y + 22);
          }
        }

        const startRowsY = y + (isFinalCard ? 108 : 54);
        const rowHeight = isFinalCard ? 66 : 56;

        const drawTeamRow = (rowIdx: number, team: any, score: string, isWinner: boolean) => {
          const ry = startRowsY + rowIdx * rowHeight;
          if (rowIdx === 1) {
            ctx.fillStyle = 'rgba(255,255,255,0.08)';
            ctx.fillRect(x + 16, ry - 4, w - 32, 1);
          }
          if (isWinner) {
            drawRoundedRect(ctx, x + 10, ry, w - 20, rowHeight - 8, 10);
            ctx.fillStyle = isFinalCard ? 'rgba(245,158,11,0.16)' : 'rgba(56,189,248,0.14)';
            ctx.fill();
          }

          // Team logo or initials
          const img = team?.id ? teamImgs[team.id] : null;
          const badgeS = 36;
          const bx = x + 22;
          const by = ry + (rowHeight - 8 - badgeS) / 2;
          drawRoundedRect(ctx, bx, by, badgeS, badgeS, 8);
          ctx.fillStyle = 'rgba(255,255,255,0.07)';
          ctx.fill();
          if (img) {
            ctx.save();
            ctx.clip();
            ctx.drawImage(img, bx + 3, by + 3, badgeS - 6, badgeS - 6);
            ctx.restore();
          } else {
            ctx.fillStyle = '#94a3b8';
            ctx.font = 'bold 14px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText((team?.name || 'TBD').substring(0, 2).toUpperCase(), bx + badgeS / 2, by + badgeS / 2);
          }

          // Team name
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = isWinner ? '#ffffff' : team ? '#e2e8f0' : '#64748b';
          ctx.font = `${isWinner ? '800' : '600'} ${isFinalCard ? '20px' : '17px'} sans-serif`;
          ctx.fillText((team?.name || 'Por Definir').slice(0, 22), bx + badgeS + 14, ry + (rowHeight - 8) / 2);

          // Score
          ctx.textAlign = 'right';
          ctx.fillStyle = isWinner ? (isFinalCard ? '#fbbf24' : '#38bdf8') : '#94a3b8';
          ctx.font = `900 ${isFinalCard ? '24px' : '20px'} monospace`;
          ctx.fillText(score, x + w - 24, ry + (rowHeight - 8) / 2);
        };

        drawTeamRow(0, teamA, scoreA, Boolean(match?.winnerId && match.winnerId === match.teamAId));
        drawTeamRow(1, teamB, scoreB, Boolean(match?.winnerId && match.winnerId === match.teamBId));

        if (isFinalCard && match?.winnerId) {
          const champ = resolveTeam(match.winnerId, tournament.teams);
          if (champ) {
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#fbbf24';
            ctx.font = '800 15px sans-serif';
            ctx.fillText(`CAMPEÓN OFICIAL: ${champ.name.toUpperCase()}`, x + w / 2, y + h - 22);
          }
        }
      };

      // Layout columns dynamically
      const hasQF = quarterfinals.length > 0;
      const r16X = 72;
      const qfX = hasR16 ? 480 : 80;
      const sfX = hasR16 ? 940 : hasQF ? 520 : 140;
      const finalX = hasR16 ? 1460 : hasQF ? 1040 : 880;
      const cardW = hasQF ? 400 : 500;
      const finalW = hasQF ? 460 : 560;

      if (hasR16) {
        ctx.textAlign = 'left';
        ctx.fillStyle = '#94a3b8';
        ctx.font = '800 16px sans-serif';
        ctx.fillText('OCTAVOS DE FINAL', r16X, 198);
        roundOf16.slice(0, 8).forEach((of, idx) => {
          drawMatchCardCanvas(r16X, 214 + idx * 124, 340, 114, of, `OCTAVO ${idx + 1}`, false);
        });
      }

      if (hasQF) {
        ctx.textAlign = 'left';
        ctx.fillStyle = '#94a3b8';
        ctx.font = '800 16px sans-serif';
        ctx.fillText('CUARTOS DE FINAL', qfX, 198);
        const qfStep = hasR16 ? 248 : 172;
        const qfStartY = hasR16 ? 256 : 218;
        quarterfinals.slice(0, 4).forEach((qf, idx) => {
          drawMatchCardCanvas(qfX, qfStartY + idx * qfStep, hasR16 ? 380 : 340, 154, qf, `CUARTO ${idx + 1}`, false);
        });
      }

      const sf1Y = hasR16 ? 350 : 260;
      const sf2Y = hasR16 ? 760 : 550;
      const sfH = 176;

      if (semifinals.length > 0) {
        ctx.textAlign = 'left';
        ctx.fillStyle = '#94a3b8';
        ctx.font = '800 16px sans-serif';
        ctx.fillText('SEMIFINALES', sfX, sf1Y - 36);
        drawMatchCardCanvas(sfX, sf1Y, cardW, sfH, semifinals[0], 'SEMIFINAL 1', false);
        if (semifinals.length > 1) {
          drawMatchCardCanvas(sfX, sf2Y, cardW, sfH, semifinals[1], 'SEMIFINAL 2', false);
        }

        // Connector lines from SF -> Gran Final
        const midX = sfX + cardW + (finalX - (sfX + cardW)) / 2;
        const sf1MidY = sf1Y + sfH / 2;
        const sf2MidY = semifinals.length > 1 ? sf2Y + sfH / 2 : sf1MidY;
        const finalMidY = (sf1MidY + sf2MidY) / 2;

        ctx.strokeStyle = 'rgba(245, 158, 11, 0.5)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(sfX + cardW, sf1MidY);
        ctx.lineTo(midX, sf1MidY);
        if (semifinals.length > 1) {
          ctx.lineTo(midX, sf2MidY);
          ctx.moveTo(sfX + cardW, sf2MidY);
          ctx.lineTo(midX, sf2MidY);
        }
        ctx.moveTo(midX, finalMidY);
        ctx.lineTo(finalX, finalMidY);
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.fillStyle = '#fbbf24';
        ctx.font = '800 16px sans-serif';
        ctx.fillText('CAMPEONATO · GRAN FINAL', finalX, finalMidY - 165);
        drawMatchCardCanvas(finalX, finalMidY - 142, finalW, 284, finals[0], 'GRAN FINAL OFICIAL', true);

        if (thirdPlace[0]) {
          drawMatchCardCanvas(finalX, finalMidY + 170, finalW, 170, thirdPlace[0], 'TERCER PUESTO', false);
        }
      } else {
        // Direct Final (2 teams)
        const centerFinalX = Math.round((width - 620) / 2);
        const centerFinalY = 300;
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fbbf24';
        ctx.font = '800 20px sans-serif';
        ctx.fillText('CAMPEONATO · GRAN FINAL DIRECTA', width / 2, centerFinalY - 30);
        drawMatchCardCanvas(centerFinalX, centerFinalY, 620, 310, finals[0], 'GRAN FINAL OFICIAL', true);
      }

      // Footer
      ctx.textAlign = 'left';
      ctx.fillStyle = '#64748b';
      ctx.font = '600 14px sans-serif';
      ctx.fillText('JSport Braccini · Cuadro Oficial de Torneos', 72, height - 28);

      const link = document.createElement('a');
      const slug = tournament.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      link.download = `bracket-${slug || 'torneo'}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    } catch (err) {
      console.error('Error exporting bracket PNG:', err);
    } finally {
      setIsDownloading(false);
    }
  };

  const renderMatchCard = (match: MatchFixture | undefined, label: string, isFinal = false) => {
    const teamA = match ? resolveTeam(match.teamAId, tournament.teams) : undefined;
    const teamB = match ? resolveTeam(match.teamBId, tournament.teams) : undefined;
    const { scoreA, scoreB } = parseScores(match);
    const isLive = match?.status === 'live';
    const isFinished = match?.status === 'finished';
    const winnerA = Boolean(match?.winnerId && match.winnerId === match.teamAId);
    const winnerB = Boolean(match?.winnerId && match.winnerId === match.teamBId);
    const championTeam = match?.winnerId ? resolveTeam(match.winnerId, tournament.teams) : null;

    return (
      <div
        className={`relative rounded-2xl transition-all overflow-hidden ${
          isFinal
            ? 'bg-gradient-to-b from-[#172236] to-[#0c1422] border-2 border-amber-400/70 shadow-[0_18px_45px_rgba(245,158,11,0.15)] w-full min-w-[270px] sm:min-w-[310px]'
            : 'bg-[#101a2c] border border-slate-700/70 shadow-lg w-full min-w-[240px] sm:min-w-[270px]'
        }`}
      >
        {/* Header del Partido */}
        {isFinal ? (
          <div className="bg-amber-500/10 border-b border-amber-400/30 px-4 py-3 flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-black/40 border border-amber-400/40 flex items-center justify-center shrink-0 overflow-hidden p-1">
              {tournament.logoUrl ? (
                <img
                  src={tournament.logoUrl}
                  alt={tournament.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              ) : (
                <Trophy className="w-6 h-6 text-amber-400" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-black uppercase tracking-widest text-amber-400">
                  {label}
                </span>
                {isLive && (
                  <span className="text-[10px] font-bold text-red-400 uppercase tracking-wider">
                    En Vivo
                  </span>
                )}
              </div>
              <div className="text-xs font-bold text-slate-200 truncate">{tournament.name}</div>
            </div>
          </div>
        ) : (
          <div className="bg-white/[0.03] border-b border-white/10 px-3.5 py-2 flex items-center justify-between text-[11px]">
            <span className="font-bold uppercase tracking-wider text-slate-300">{label}</span>
            <span className="text-slate-400 font-medium tabular-nums">
              {isLive ? (
                <span className="text-sky-400 font-bold">En Curso</span>
              ) : isFinished ? (
                'Finalizado'
              ) : match?.date || match?.time ? (
                <>
                  {match?.date ? parseFixtureDate(match.date).toLocaleDateString('es-ES', { day: '2-digit', month: 'short' }) : ''}
                  {match?.time ? <span className="ml-1.5 text-amber-300 font-bold">{match.time}</span> : null}
                </>
              ) : (
                'Pendiente'
              )}
            </span>
          </div>
        )}

        {/* Filas de Equipos */}
        <div className="p-2.5 space-y-1.5">
          {[
            { team: teamA, score: scoreA, isWinner: winnerA },
            { team: teamB, score: scoreB, isWinner: winnerB },
          ].map((row, idx) => (
            <div
              key={idx}
              className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl transition ${
                row.isWinner
                  ? isFinal
                    ? 'bg-amber-500/15 border border-amber-400/35'
                    : 'bg-sky-500/15 border border-sky-400/30'
                  : 'bg-black/25 border border-white/5'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-slate-800/90 border border-white/10 flex items-center justify-center shrink-0 overflow-hidden p-0.5">
                  {row.team?.logoUrl ? (
                    <img
                      src={row.team.logoUrl}
                      alt={row.team.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <span className="text-xs font-black text-slate-400">
                      {(row.team?.name || 'TB').substring(0, 2).toUpperCase()}
                    </span>
                  )}
                </div>
                <span
                  className={`text-sm truncate ${
                    row.isWinner
                      ? 'font-black text-white'
                      : row.team
                      ? 'font-semibold text-slate-200'
                      : 'font-medium text-slate-500 italic'
                  }`}
                >
                  {row.team?.name || 'Por Definir'}
                </span>
              </div>
              <span
                className={`text-lg font-mono font-black tabular-nums shrink-0 ${
                  row.isWinner ? (isFinal ? 'text-amber-400' : 'text-sky-400') : 'text-slate-400'
                }`}
              >
                {row.score}
              </span>
            </div>
          ))}
        </div>

        {/* Pie de Campeón en Gran Final */}
        {isFinal && championTeam && (
          <div className="bg-amber-500/15 border-t border-amber-400/30 px-4 py-2 text-center">
            <span className="text-[11px] font-black uppercase tracking-widest text-amber-300">
              Campeón: {championTeam.name}
            </span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="w-full rounded-2xl bg-[#091221] border border-slate-800 overflow-hidden shadow-2xl">
      {/* Encabezado Elegante & Botón de Descarga */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-5 py-4 bg-[#0d182b] border-b border-slate-800">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-12 h-12 rounded-xl bg-slate-900 border border-amber-400/35 flex items-center justify-center shrink-0 overflow-hidden p-1.5">
            {tournament.logoUrl ? (
              <img
                src={tournament.logoUrl}
                alt={tournament.name}
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
            ) : (
              <Shield className="w-6 h-6 text-amber-400" />
            )}
          </div>
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-black text-white tracking-tight truncate">
              Llaves Eliminatorias · {tournament.name}
            </h3>
            <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5">
              <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="tabular-nums">
                {parseFixtureDate(tournament.startDate).toLocaleDateString('es-ES')} –{' '}
                {parseFixtureDate(tournament.endDate).toLocaleDateString('es-ES')}
              </span>
            </div>
          </div>
        </div>

        <button
          onClick={handleDownloadBracket}
          disabled={isDownloading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-[0.98] text-slate-950 font-black text-xs uppercase tracking-wider shadow-md transition whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          <Download className="w-4 h-4" />
          <span>{isDownloading ? 'Generando PNG...' : 'Descargar Llaves (PNG)'}</span>
        </button>
      </div>

      {/* Árbol del Bracket */}
      <div className="overflow-x-auto p-5 sm:p-8">
        <div className="flex items-center gap-8 sm:gap-12 min-w-max mx-auto justify-start lg:justify-center">
          {/* Octavos de Final (si existen) */}
          {roundOf16.length > 0 && (
            <div className="flex flex-col gap-4 shrink-0">
              <div className="text-xs font-bold uppercase tracking-widest text-slate-400 px-1">
                Octavos de Final
              </div>
              {roundOf16.map((of, idx) => (
                <div key={of.id || idx}>{renderMatchCard(of, `Octavo ${idx + 1}`)}</div>
              ))}
            </div>
          )}

          {/* Cuartos de Final (si existen) */}
          {quarterfinals.length > 0 && (
            <div className="flex flex-col gap-5 shrink-0">
              <div className="text-xs font-bold uppercase tracking-widest text-slate-400 px-1">
                Cuartos de Final
              </div>
              {quarterfinals.map((qf, idx) => (
                <div key={qf.id || idx}>{renderMatchCard(qf, `Cuarto ${idx + 1}`)}</div>
              ))}
            </div>
          )}

          {/* Semifinales */}
          {semifinals.length > 0 && (
            <>
              <div className="flex flex-col gap-10 relative shrink-0">
                <div className="text-xs font-bold uppercase tracking-widest text-slate-400 px-1 -mb-6">
                  Semifinales
                </div>
                <div className="relative flex items-center">
                  {renderMatchCard(semifinals[0], 'Semifinal 1')}
                  <div className="hidden sm:block w-8 h-px bg-amber-400/40"></div>
                </div>
                {semifinals.length > 1 && (
                  <>
                    <div className="relative flex items-center">
                      {renderMatchCard(semifinals[1], 'Semifinal 2')}
                      <div className="hidden sm:block w-8 h-px bg-amber-400/40"></div>
                    </div>
                    <div className="hidden sm:block absolute right-0 top-[26%] bottom-[21%] w-px bg-amber-400/40"></div>
                  </>
                )}
              </div>

              {/* Conector hacia la Gran Final */}
              <div className="hidden sm:flex items-center -ml-12">
                <div className="w-8 h-px bg-amber-400/50"></div>
              </div>
            </>
          )}

          {/* Gran Final & 3er Puesto */}
          <div className="flex flex-col gap-6 shrink-0 items-center">
            <div className="text-xs font-black uppercase tracking-widest text-amber-400 px-1 -mb-3">
              Campeonato · Gran Final
            </div>
            {renderMatchCard(finals[0], 'Gran Final', true)}
            {thirdPlace[0] && (
              <div className="w-full pt-2">
                {renderMatchCard(thirdPlace[0], 'Tercer Puesto', false)}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
