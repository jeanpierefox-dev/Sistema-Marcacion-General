import React, { useState } from 'react';
import { Player, PlayerProfileDetails, Team, User, PlayerRole } from '../types';
import { ImageSelectorModal } from './ImageSelectorModal';
import {
  isAnimatedGifDataUrl,
  processUploadedImageFile,
  removeImageBackground,
} from '../utils/imageUtils';
import { downloadPlayerCard } from '../utils/playerCardExport';

interface ProfileEditorProps {
  player: Player;
  currentUser: User;
  team?: Pick<Team, 'name' | 'logoUrl' | 'color'>;
  tournamentName?: string;
  appLogoUrl?: string;
  canEditOverride?: boolean;
  onSave: (updatedPlayer: Player) => void;
  onClose: () => void;
}

export const ProfileEditor: React.FC<ProfileEditorProps> = ({
  player,
  currentUser,
  team,
  tournamentName,
  appLogoUrl,
  canEditOverride,
  onSave,
  onClose,
}) => {
  // Allow ADMIN to edit, the player themselves, or the coach of the player's team
  const canEdit =
    canEditOverride !== undefined
      ? canEditOverride
      : currentUser.role === 'ADMIN' || currentUser.linkedPlayerId === player.id;
  
  const [formData, setFormData] = useState<PlayerProfileDetails>(player.profile || {
    bio: '',
    height: 180,
    weight: 75,
    achievements: [],
    photoUrl: ''
  });
  const [name, setName] = useState(player.name || '');
  const [role, setRole] = useState<PlayerRole>(player.role || PlayerRole.OutsideHitter);
  const [isCaptain, setIsCaptain] = useState(player.isCaptain || false);
  const [jerseyNumber, setJerseyNumber] = useState(player.number || 1);
  const [showImageModal, setShowImageModal] = useState(false);
  const [originalPhotoUrl, setOriginalPhotoUrl] = useState<string>(player.profile?.photoUrl || '');
  const [isProcessingPhoto, setIsProcessingPhoto] = useState(false);
  const [photoMsg, setPhotoMsg] = useState<string | null>(null);
  const [bgTolerance, setBgTolerance] = useState<number>(58);
  const [hasRemovedBg, setHasRemovedBg] = useState<boolean>(false);
  const [isDownloadingCard, setIsDownloadingCard] = useState<boolean>(false);

  const handleDownloadCard = async () => {
    setIsDownloadingCard(true);
    try {
      await downloadPlayerCard({
        player: {
          ...player,
          name: name.trim() || `Jugador ${jerseyNumber}`,
          number: jerseyNumber || 1,
          role,
          isCaptain,
          profile: {
            ...formData,
            photoUrl: formData.photoUrl || '',
          },
        },
        team,
        tournamentName,
        appLogoUrl,
      });
    } finally {
      setIsDownloadingCard(false);
    }
  };

  const handleChange = (field: keyof PlayerProfileDetails, value: any) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleImageUploadDirect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoMsg(null);
    setHasRemovedBg(false);
    setIsProcessingPhoto(true);
    try {
      const result = await processUploadedImageFile(file, 320);
      handleChange('photoUrl', result.url);
      setOriginalPhotoUrl(result.url);
      if (result.warning) {
        setPhotoMsg(result.warning);
      } else if (result.isGif) {
        setPhotoMsg('GIF animado cargado correctamente.');
      }
    } catch (err: any) {
      setPhotoMsg(err?.message || 'No se pudo cargar la imagen.');
    } finally {
      setIsProcessingPhoto(false);
      e.target.value = '';
    }
  };

  const handleRemovePlayerBg = async (toleranceOverride?: number) => {
    const sourceUrl = originalPhotoUrl || formData.photoUrl;
    if (!sourceUrl) return;
    setPhotoMsg(null);
    setIsProcessingPhoto(true);
    try {
      const usedTolerance = typeof toleranceOverride === 'number' ? toleranceOverride : bgTolerance;
      const result = await removeImageBackground(sourceUrl, usedTolerance, 360);
      handleChange('photoUrl', result.url);
      setHasRemovedBg(true);
      if (result.alreadyTransparent) {
        setPhotoMsg('Esta imagen ya tiene fondo transparente.');
      } else if (isAnimatedGifDataUrl(sourceUrl)) {
        setPhotoMsg('Fondo removido (imagen fija). Pulsa "Original" si quieres conservar el GIF animado.');
      }
    } catch (err: any) {
      setPhotoMsg(err?.message || 'No se pudo quitar el fondo de la foto.');
    } finally {
      setIsProcessingPhoto(false);
    }
  };

  const handleRestoreOriginalPhoto = () => {
    if (!originalPhotoUrl) return;
    handleChange('photoUrl', originalPhotoUrl);
    setHasRemovedBg(false);
    setPhotoMsg(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      ...player,
      name: name.trim() || `Jugador ${jerseyNumber}`,
      number: jerseyNumber || 1,
      role: role,
      isCaptain: isCaptain,
      profile: {
        ...formData,
        photoUrl: formData.photoUrl || '',
      }
    });
  };

  return (
    <>
      <div className="fixed inset-0 bg-black/90 z-[120] flex items-center justify-center p-3 sm:p-6 overflow-y-auto backdrop-blur-md animate-in fade-in duration-200">
        <form 
          onSubmit={handleSubmit}
          className="bg-vnl-panel border border-white/20 rounded-2xl shadow-[0_0_50px_rgba(0,0,0,0.8)] w-full max-w-3xl flex flex-col max-h-[92vh] overflow-hidden"
        >
          {/* Top Bar */}
          <div className="p-3.5 sm:p-5 border-b border-white/10 flex justify-between items-center gap-2 bg-black/40 shrink-0">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-vnl-accent/20 border border-vnl-accent/40 flex items-center justify-center text-vnl-accent text-lg shrink-0">
                👤
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-xl font-black text-white uppercase italic tracking-tighter truncate">
                  {canEdit ? 'Editar Perfil del Jugador' : 'Ficha del Jugador'}
                </h2>
                <span className="text-[10px] sm:text-[11px] text-slate-400 font-bold uppercase tracking-wider block truncate">
                  #{player.number} · {player.name}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleDownloadCard}
                disabled={isDownloadingCard}
                className="px-3 sm:px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black uppercase text-[11px] tracking-wider transition shadow-[0_0_15px_rgba(16,185,129,0.35)] flex items-center gap-1.5 min-h-[38px] active:scale-95 disabled:opacity-50"
                title="Descargar ficha del jugador en imagen PNG"
              >
                <span>📥</span>
                <span>{isDownloadingCard ? 'Generando...' : 'Descargar Ficha'}</span>
              </button>
              <button 
                type="button" 
                onClick={onClose} 
                className="w-9 h-9 rounded-lg bg-white/5 hover:bg-white/15 text-slate-400 hover:text-white flex items-center justify-center text-lg font-bold transition active:scale-95"
                aria-label="Cerrar modal"
              >
                ✕
              </button>
            </div>
          </div>

          {/* Scrollable Form Body */}
          <div className="flex-grow overflow-y-auto p-4 sm:p-6 space-y-6">
            <div className="flex flex-col md:flex-row gap-6">
              
              {/* Left Column: Photo & Career Stats */}
              <div className="w-full md:w-1/3 flex flex-col items-center">
                <div 
                  onClick={() => canEdit && setShowImageModal(true)}
                  className={`w-32 h-32 sm:w-36 sm:h-36 rounded-2xl overflow-hidden shadow-2xl mb-4 border-2 border-white/20 relative group ${canEdit ? 'cursor-pointer hover:border-vnl-accent' : ''}`}
                  style={{
                    backgroundImage:
                      'linear-gradient(45deg, #1e293b 25%, transparent 25%), linear-gradient(-45deg, #1e293b 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1e293b 75%), linear-gradient(-45deg, transparent 75%, #1e293b 75%)',
                    backgroundSize: '14px 14px',
                    backgroundPosition: '0 0, 0 7px, 7px -7px, -7px 0',
                    backgroundColor: '#0f172a',
                  }}
                >
                  {formData.photoUrl ? (
                    <img
                      src={formData.photoUrl}
                      alt={name}
                      className="w-full h-full object-contain object-bottom"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 px-2 text-center">
                      <span className="text-3xl mb-1 opacity-70">👤</span>
                      <span className="text-[10px] font-black uppercase tracking-wider text-amber-300">
                        Sin foto
                      </span>
                    </div>
                  )}
                  {canEdit && (
                    <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center opacity-0 group-hover:opacity-100 transition backdrop-blur-xs">
                      <span className="text-xl mb-1">📷</span>
                      <span className="text-vnl-accent text-[11px] font-black uppercase tracking-wider">
                        {formData.photoUrl ? 'Cambiar Foto' : 'Subir Foto'}
                      </span>
                    </div>
                  )}
                </div>
                {canEdit && formData.photoUrl && formData.photoUrl !== (player.profile?.photoUrl || '') && (
                  <p className="text-[10px] font-bold text-emerald-300 text-center -mt-2 mb-3">
                    Foto cargada · pulsa &ldquo;Guardar Perfil&rdquo;
                  </p>
                )}
                {canEdit && !formData.photoUrl && (
                  <p className="text-[10px] font-bold text-amber-300/90 text-center -mt-2 mb-3">
                    No tiene foto guardada para el VS
                  </p>
                )}
                
                {canEdit ? (
                  <div className="w-full space-y-2 mb-4">
                    <button
                      type="button"
                      onClick={() => setShowImageModal(true)}
                      className="w-full py-2.5 px-3 rounded-xl bg-vnl-accent/20 hover:bg-vnl-accent/30 border border-vnl-accent/40 text-vnl-accent font-bold text-xs uppercase tracking-wider transition flex items-center justify-center gap-2 min-h-[44px]"
                    >
                      <span>📸</span>
                      <span>Subir / Galería / GIF</span>
                    </button>
                    <div className="relative">
                      <input 
                        type="file" 
                        accept="image/*,.gif"
                        id="playerFileDirect"
                        className="hidden"
                        onChange={handleImageUploadDirect}
                      />
                      <label 
                        htmlFor="playerFileDirect"
                        className="block w-full py-2 px-3 text-center rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white text-[10px] font-bold uppercase tracking-wider transition cursor-pointer border border-white/10"
                      >
                        {isProcessingPhoto ? 'Procesando...' : 'Imagen sola o GIF desde PC/Celular'}
                      </label>
                    </div>
                    {formData.photoUrl && (
                      <div className="space-y-1.5 pt-0.5">
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleRemovePlayerBg()}
                            disabled={isProcessingPhoto}
                            className="flex-1 py-2 px-2.5 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/35 border border-indigo-400/40 text-indigo-200 text-[10px] font-black uppercase tracking-wider transition flex items-center justify-center gap-1 disabled:opacity-50"
                          >
                            <span>🪄</span>
                            <span>Quitar fondo</span>
                          </button>
                          {hasRemovedBg && (
                            <button
                              type="button"
                              onClick={handleRestoreOriginalPhoto}
                              disabled={isProcessingPhoto}
                              className="py-2 px-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-slate-200 text-[10px] font-black uppercase tracking-wider transition"
                              title="Restaurar imagen original"
                            >
                              ↺
                            </button>
                          )}
                        </div>
                        {hasRemovedBg && (
                          <div className="flex items-center gap-2 px-1">
                            <span className="text-[9px] font-bold text-slate-400 uppercase shrink-0">
                              Ajuste: {bgTolerance}
                            </span>
                            <input
                              type="range"
                              min={20}
                              max={130}
                              step={5}
                              value={bgTolerance}
                              onChange={(e) => setBgTolerance(Number(e.target.value))}
                              onMouseUp={(e) => handleRemovePlayerBg(Number((e.target as HTMLInputElement).value))}
                              onTouchEnd={(e) => handleRemovePlayerBg(Number((e.target as HTMLInputElement).value))}
                              className="flex-1 accent-indigo-400 h-1.5 cursor-pointer"
                            />
                          </div>
                        )}
                      </div>
                    )}
                    {photoMsg && (
                      <p className="text-[10px] text-amber-300 text-center leading-snug px-1">
                        {photoMsg}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="text-center mb-4">
                    <h3 className="text-xl font-black text-white flex items-center justify-center gap-2 uppercase italic tracking-tighter">
                      {player.name}
                      {player.isCaptain && <span className="bg-yellow-400 text-black text-[10px] px-1.5 py-0.5 rounded font-black tracking-widest shadow-[0_0_10px_yellow]" title="Capitán">C</span>}
                    </h3>
                    <div className="inline-block bg-vnl-accent text-black px-3 py-1 rounded text-xs font-black mt-2 uppercase tracking-wider">
                      #{player.number} {player.role}
                    </div>
                  </div>
                )}

                {/* Career Stats Grid */}
                <div className="bg-black/40 border border-white/10 rounded-xl w-full p-4">
                  <h4 className="text-[10px] font-bold text-slate-400 uppercase mb-3 border-b border-white/5 pb-1 tracking-widest text-center">
                    Estadísticas del Jugador
                  </h4>
                  <div className="grid grid-cols-2 gap-3 text-center">
                    <div className="p-2 bg-white/5 rounded-lg">
                      <div className="text-xl font-mono text-white font-black">{player.stats?.points || 0}</div>
                      <div className="text-[9px] text-slate-400 font-bold uppercase tracking-widest">Puntos</div>
                    </div>
                    <div className="p-2 bg-white/5 rounded-lg">
                      <div className="text-xl font-mono text-cyan-400 font-black">{player.stats?.matchesPlayed || 0}</div>
                      <div className="text-[9px] text-slate-400 font-bold uppercase tracking-widest">Partidos</div>
                    </div>
                    <div className="p-2 bg-white/5 rounded-lg">
                      <div className="text-xl font-mono text-emerald-400 font-black">{player.stats?.blocks || 0}</div>
                      <div className="text-[9px] text-slate-400 font-bold uppercase tracking-widest">Bloqueos</div>
                    </div>
                    <div className="p-2 bg-white/5 rounded-lg">
                      <div className="text-xl font-mono text-yellow-400 font-black">{player.stats?.mvps || 0}</div>
                      <div className="text-[9px] text-slate-400 font-bold uppercase tracking-widest">MVP</div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: Editable Details */}
              <div className="w-full md:w-2/3 space-y-4">
                {canEdit && (
                  <div className="space-y-4 bg-black/30 p-4 rounded-xl border border-white/10">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Nombre Completo</label>
                      <input 
                        type="text" 
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        className="w-full p-3 bg-black/50 border border-white/15 rounded-xl text-white font-bold text-sm focus:border-vnl-accent outline-none"
                        placeholder="Ej: Carlos Silva"
                        required
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">N° Camiseta</label>
                        <input 
                          type="number" 
                          min="1"
                          max="99"
                          value={jerseyNumber}
                          onChange={(e) => setJerseyNumber(parseInt(e.target.value) || 1)}
                          className="w-full p-3 bg-black/50 border border-white/15 rounded-xl text-white font-bold text-sm focus:border-vnl-accent outline-none text-center"
                          required
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Posición de Juego</label>
                        <select 
                          value={role} 
                          onChange={(e) => setRole(e.target.value as PlayerRole)}
                          className="w-full p-3 bg-black/50 border border-white/15 rounded-xl text-white font-bold text-sm focus:border-vnl-accent outline-none"
                        >
                          {Object.values(PlayerRole)
                            .filter((r) => r !== PlayerRole.DefensiveSpecialist || role === PlayerRole.DefensiveSpecialist)
                            .map((r) => (
                            <option key={r} value={r} className="bg-slate-900 text-white">{r}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 p-3 bg-white/5 rounded-xl cursor-pointer hover:bg-white/10 transition">
                      <input 
                        type="checkbox" 
                        id="isCaptainCheck"
                        checked={isCaptain} 
                        onChange={(e) => setIsCaptain(e.target.checked)}
                        className="w-5 h-5 accent-vnl-accent rounded cursor-pointer"
                      />
                      <label htmlFor="isCaptainCheck" className="font-bold text-xs text-white uppercase tracking-wider cursor-pointer">
                        ⭐ Designar como Capitán del Equipo
                      </label>
                    </div>
                  </div>
                )}

                {/* Physical and Reach details */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="bg-black/30 p-3 rounded-xl border border-white/10">
                    <label className="block text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1">Altura</label>
                    {canEdit ? (
                      <div className="flex items-center">
                        <input 
                          type="number" 
                          value={formData.height || ''} 
                          onChange={(e) => handleChange('height', parseInt(e.target.value) || 0)} 
                          className="w-full p-2 bg-black/50 border border-white/15 rounded-lg text-white font-bold text-sm focus:border-vnl-accent outline-none text-center" 
                          placeholder="185"
                        />
                        <span className="text-xs text-slate-400 ml-1">cm</span>
                      </div>
                    ) : (
                      <div className="font-mono font-bold text-white text-sm">{formData.height || '-'} cm</div>
                    )}
                  </div>
                  <div className="bg-black/30 p-3 rounded-xl border border-white/10">
                    <label className="block text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1">Peso</label>
                    {canEdit ? (
                      <div className="flex items-center">
                        <input 
                          type="number" 
                          value={formData.weight || ''} 
                          onChange={(e) => handleChange('weight', parseInt(e.target.value) || 0)} 
                          className="w-full p-2 bg-black/50 border border-white/15 rounded-lg text-white font-bold text-sm focus:border-vnl-accent outline-none text-center" 
                          placeholder="78"
                        />
                        <span className="text-xs text-slate-400 ml-1">kg</span>
                      </div>
                    ) : (
                      <div className="font-mono font-bold text-white text-sm">{formData.weight || '-'} kg</div>
                    )}
                  </div>
                  <div className="bg-black/30 p-3 rounded-xl border border-white/10">
                    <label className="block text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1">Alcance Ataque</label>
                    {canEdit ? (
                      <div className="flex items-center">
                        <input 
                          type="number" 
                          value={formData.spikeReach || ''} 
                          onChange={(e) => handleChange('spikeReach', parseInt(e.target.value) || 0)} 
                          className="w-full p-2 bg-black/50 border border-white/15 rounded-lg text-white font-bold text-sm focus:border-vnl-accent outline-none text-center" 
                          placeholder="310"
                        />
                        <span className="text-xs text-slate-400 ml-1">cm</span>
                      </div>
                    ) : (
                      <div className="font-mono font-bold text-white text-sm">{formData.spikeReach || '-'} cm</div>
                    )}
                  </div>
                  <div className="bg-black/30 p-3 rounded-xl border border-white/10">
                    <label className="block text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-1">Alcance Bloqueo</label>
                    {canEdit ? (
                      <div className="flex items-center">
                        <input 
                          type="number" 
                          value={formData.blockReach || ''} 
                          onChange={(e) => handleChange('blockReach', parseInt(e.target.value) || 0)} 
                          className="w-full p-2 bg-black/50 border border-white/15 rounded-lg text-white font-bold text-sm focus:border-vnl-accent outline-none text-center" 
                          placeholder="295"
                        />
                        <span className="text-xs text-slate-400 ml-1">cm</span>
                      </div>
                    ) : (
                      <div className="font-mono font-bold text-white text-sm">{formData.blockReach || '-'} cm</div>
                    )}
                  </div>
                </div>

                {/* Biography */}
                <div className="bg-black/30 p-4 rounded-xl border border-white/10">
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Biografía y Trayectoria</label>
                  {canEdit ? (
                    <textarea 
                      rows={3}
                      value={formData.bio || ''} 
                      onChange={(e) => handleChange('bio', e.target.value)} 
                      className="w-full p-3 bg-black/50 border border-white/15 rounded-xl text-white text-xs focus:border-vnl-accent outline-none resize-none"
                      placeholder="Trayectoria deportiva, clubes anteriores, logros destacados..."
                    />
                  ) : (
                    <p className="text-xs text-slate-300 italic">{formData.bio || 'Sin biografía registrada.'}</p>
                  )}
                </div>

                {/* Achievements */}
                <div className="bg-black/30 p-4 rounded-xl border border-white/10">
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Premios & Logros</label>
                  {canEdit ? (
                    <div>
                      <input 
                        type="text" 
                        value={(formData.achievements || []).join(', ')} 
                        onChange={(e) => handleChange('achievements', e.target.value.split(',').map(s => s.trim()).filter(Boolean))} 
                        className="w-full p-3 bg-black/50 border border-white/15 rounded-xl text-white text-xs focus:border-vnl-accent outline-none"
                        placeholder="Ej: Campeón 2025, Mejor Armador 2024 (separar por comas)"
                      />
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {(formData.achievements || []).length > 0 ? (
                        formData.achievements.map((ach, i) => (
                          <span key={i} className="bg-yellow-500/20 text-yellow-300 text-[10px] px-2.5 py-1 rounded-lg border border-yellow-500/30 font-bold uppercase tracking-wider">
                            🏆 {ach}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-slate-500">Sin logros registrados</span>
                      )}
                    </div>
                  )}
                </div>

              </div>
            </div>
          </div>

          {/* Sticky Modal Footer with Visible, High-Touch Action Buttons */}
          <div className="p-4 sm:p-5 border-t border-white/10 bg-black/60 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
            <div className="flex items-center gap-2">
              <button 
                type="button"
                onClick={onClose} 
                className="px-4 sm:px-5 py-3 rounded-xl bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white font-bold uppercase text-xs tracking-wider transition min-h-[44px]"
              >
                Cerrar
              </button>
              <button
                type="button"
                onClick={handleDownloadCard}
                disabled={isDownloadingCard}
                className="px-4 sm:px-5 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black uppercase text-xs tracking-wider transition shadow-[0_0_18px_rgba(16,185,129,0.35)] min-h-[44px] flex items-center gap-2 disabled:opacity-50"
              >
                <span>📥</span>
                <span>{isDownloadingCard ? 'Generando...' : 'Descargar Ficha'}</span>
              </button>
            </div>
            {canEdit && (
              <button 
                type="submit" 
                className="px-6 sm:px-8 py-3 rounded-xl bg-vnl-accent hover:bg-cyan-400 text-black font-black uppercase text-xs tracking-wider transition shadow-[0_0_20px_rgba(6,182,212,0.4)] min-h-[44px] active:scale-95"
              >
                Guardar Perfil
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Embedded Image Selector for Player Photo */}
      <ImageSelectorModal
        isOpen={showImageModal}
        title="Foto / GIF / Avatar del Jugador"
        currentImage={formData.photoUrl}
        targetType="player"
        onSelectImage={(url) => {
          handleChange('photoUrl', url);
          setOriginalPhotoUrl(url);
          setHasRemovedBg(false);
          setPhotoMsg(null);
        }}
        onClose={() => setShowImageModal(false)}
      />
    </>
  );
};
