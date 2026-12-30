
import React, { useState } from 'react';
import { User, UserRole, Team, Tournament } from '../types';
import { ImageSelectorModal } from './ImageSelectorModal';

interface UserManagementProps {
  users: User[];
  teams: Team[];
  tournaments: Tournament[];
  currentUser: User;
  siteLogoUrl?: string;
  onUpdateSiteLogo?: (url: string) => void;
  siteBgUrl?: string;
  onUpdateSiteBg?: (url: string) => void;
  onAddUser: (user: User) => void;
  onDeleteUser: (userId: string) => void;
  onUpdateUser: (user: User) => void;
  onSystemReset?: () => void;
}

const getRoleLabel = (role: UserRole): string => {
  switch (role) {
    case 'ADMIN':
      return 'Administrador';
    case 'CLUB':
      return 'Club / Empresa';
    case 'MAIN_REFEREE':
      return 'Árbitro General';
    case 'REFEREE':
      return 'Árbitro de Piso';
    case 'COACH_A':
    case 'COACH_B':
      return 'Entrenador';
    default:
      return role;
  }
};

export const UserManagement: React.FC<UserManagementProps> = ({
  users,
  teams,
  tournaments,
  currentUser,
  siteLogoUrl,
  onUpdateSiteLogo,
  siteBgUrl,
  onUpdateSiteBg,
  onAddUser,
  onDeleteUser,
  onUpdateUser,
  onSystemReset,
}) => {
  const isSuperAdmin = currentUser.role === 'ADMIN';
  const isClubUser = currentUser.role === 'CLUB';

  const [newUser, setNewUser] = useState({
    username: '',
    password: '',
    role: (isSuperAdmin ? 'CLUB' : 'COACH_A') as UserRole,
    organizationName: '',
    ownerId: '',
    linkedTeamId: '',
    allowedTournamentIds: [] as string[],
  });

  const [passwordModalUser, setPasswordModalUser] = useState<User | null>(null);
  const [newPass, setNewPass] = useState('');
  const [showAllPasswords, setShowAllPasswords] = useState(false);
  const [revealedPasswordIds, setRevealedPasswordIds] = useState<Record<string, boolean>>({});
  const [editModalUser, setEditModalUser] = useState<User | null>(null);
  const [editUsername, setEditUsername] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editLinkedTeamId, setEditLinkedTeamId] = useState('');
  const [editError, setEditError] = useState('');
  const [accessModalUser, setAccessModalUser] = useState<User | null>(null);
  const [accessDraftIds, setAccessDraftIds] = useState<string[]>([]);
  const [showSiteLogoModal, setShowSiteLogoModal] = useState(false);
  const [bgUrlInput, setBgUrlInput] = useState('');
  const [showBgUrlBox, setShowBgUrlBox] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createSuccess, setCreateSuccess] = useState('');

  const handleUploadCustomBg = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !onUpdateSiteBg) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      const rawData = reader.result as string;
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_W = 1280;
        let width = img.width;
        let height = img.height;
        if (width > MAX_W) {
          height = Math.round((height * MAX_W) / width);
          width = MAX_W;
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const compressed = canvas.toDataURL('image/jpeg', 0.68);
          onUpdateSiteBg(compressed);
        } else {
          onUpdateSiteBg(rawData);
        }
      };
      img.onerror = () => onUpdateSiteBg(rawData);
      img.src = rawData;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  if (!isSuperAdmin && !isClubUser) {
    return (
      <div className="py-20 text-center text-slate-400 font-bold uppercase tracking-widest text-xs">
        Solo el Administrador General o un Club/Empresa puede gestionar usuarios.
      </div>
    );
  }

  const clubAccounts = users.filter((u) => u.role === 'CLUB');

  // Admin sees all non-legacy-viewer/player users; Club sees ONLY its own sub-users
  const visibleUsers = users.filter((u) => {
    if (u.role === 'VIEWER' || u.role === 'PLAYER') return false;
    if (isSuperAdmin) return true;
    return (
      u.id !== currentUser.id &&
      u.role !== 'ADMIN' &&
      u.role !== 'CLUB' &&
      (u.ownerId === currentUser.id || u.createdBy === currentUser.id)
    );
  });

  // Teams & tournaments scoped consistently: Club sees its own; Admin/legacy sub-users see non-Club records
  const clubOwnerIds = new Set(clubAccounts.map((c) => c.id));
  const filterByOwnerScope = <T extends { ownerId?: string }>(items: T[], targetOwnerId?: string): T[] => {
    if (isClubUser) return items.filter((item) => item.ownerId === currentUser.id);
    if (targetOwnerId && clubOwnerIds.has(targetOwnerId)) {
      return items.filter((item) => item.ownerId === targetOwnerId);
    }
    return items.filter((item) => !item.ownerId || !clubOwnerIds.has(item.ownerId));
  };
  const effectiveOwnerId = isClubUser ? currentUser.id : newUser.ownerId || '';
  const selectableTeamsForNew = filterByOwnerScope(teams, effectiveOwnerId);
  const selectableTournamentsForNew = filterByOwnerScope(tournaments, effectiveOwnerId);

  const toggleNewUserTournament = (tournamentId: string) => {
    setNewUser((prev) => {
      const exists = prev.allowedTournamentIds.includes(tournamentId);
      return {
        ...prev,
        allowedTournamentIds: exists
          ? prev.allowedTournamentIds.filter((id) => id !== tournamentId)
          : [...prev.allowedTournamentIds, tournamentId],
      };
    });
  };

  const toggleAccessDraftTournament = (tournamentId: string) => {
    setAccessDraftIds((prev) =>
      prev.includes(tournamentId) ? prev.filter((id) => id !== tournamentId) : [...prev, tournamentId]
    );
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError('');
    setCreateSuccess('');
    const cleanName = newUser.username.trim();
    const cleanPassword = newUser.password.trim();
    if (!cleanName || !cleanPassword) {
      setCreateError('Ingresa un nombre de usuario y una contraseña válidos.');
      return;
    }
    if (users.some((u) => u.username.toLowerCase() === cleanName.toLowerCase())) {
      setCreateError(`Ya existe un usuario con el nombre "${cleanName}".`);
      return;
    }

    const userId = `u-${Date.now()}`;
    const resolvedRole: UserRole = isClubUser
      ? newUser.role === 'ADMIN' || newUser.role === 'CLUB'
        ? 'COACH_A'
        : newUser.role
      : newUser.role;

    const user: User = {
      id: userId,
      username: cleanName,
      password: cleanPassword,
      role: resolvedRole,
      createdBy: currentUser.id,
    };

    if (resolvedRole === 'CLUB') {
      user.ownerId = userId;
      if (newUser.organizationName.trim()) {
        user.organizationName = newUser.organizationName.trim();
      }
    } else if (isClubUser) {
      user.ownerId = currentUser.id;
    } else if (newUser.ownerId) {
      user.ownerId = newUser.ownerId;
    }

    if (resolvedRole === 'COACH_A' || resolvedRole === 'COACH_B') {
      if (newUser.linkedTeamId) {
        user.linkedTeamId = newUser.linkedTeamId;
      }
      user.allowedTournamentIds = [...newUser.allowedTournamentIds];
    }

    onAddUser(user);
    setCreateSuccess(`Usuario "${cleanName}" (${getRoleLabel(resolvedRole)}) creado correctamente.`);
    setNewUser({
      username: '',
      password: '',
      role: isSuperAdmin ? 'CLUB' : 'COACH_A',
      organizationName: '',
      ownerId: '',
      linkedTeamId: '',
      allowedTournamentIds: [],
    });
  };

  const handleSavePassword = () => {
    if (passwordModalUser && newPass) {
      onUpdateUser({ ...passwordModalUser, password: newPass });
      setPasswordModalUser(null);
      setNewPass('');
    }
  };

  const handleOpenEditUser = (user: User) => {
    setEditModalUser(user);
    setEditUsername(user.username);
    setEditPassword('');
    setEditLinkedTeamId(user.linkedTeamId || '');
    setEditError('');
  };

  const handleSaveEditUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editModalUser) return;
    const trimmedUsername = editUsername.trim();
    if (!trimmedUsername) {
      setEditError('El usuario de ingreso no puede estar vacío.');
      return;
    }
    const duplicate = users.some(
      (u) => u.id !== editModalUser.id && u.username.toLowerCase() === trimmedUsername.toLowerCase()
    );
    if (duplicate) {
      setEditError('Ya existe otro usuario con ese nombre de ingreso.');
      return;
    }

    const updated: User = {
      ...editModalUser,
      username: trimmedUsername,
      ...(editPassword.trim() ? { password: editPassword.trim() } : {}),
    };

    if (editModalUser.role === 'COACH_A' || editModalUser.role === 'COACH_B') {
      if (editLinkedTeamId) {
        updated.linkedTeamId = editLinkedTeamId;
      } else {
        delete updated.linkedTeamId;
      }
    }

    onUpdateUser(updated);
    setEditModalUser(null);
    setEditUsername('');
    setEditPassword('');
    setEditLinkedTeamId('');
    setEditError('');
  };

  const handleOpenAccessModal = (user: User) => {
    const existing = Array.isArray(user.allowedTournamentIds)
      ? user.allowedTournamentIds
      : tournaments
          .filter((t) => (t.teams || []).some((tm) => tm.id === user.linkedTeamId))
          .map((t) => t.id);
    setAccessDraftIds(existing);
    setAccessModalUser(user);
  };

  const handleSaveAccess = () => {
    if (!accessModalUser) return;
    onUpdateUser({
      ...accessModalUser,
      allowedTournamentIds: [...accessDraftIds],
    });
    setAccessModalUser(null);
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4">
      <div className="flex flex-wrap justify-between items-end gap-3 border-b border-white/10 pb-2">
        <div>
          <h2 className="text-3xl font-black text-white uppercase italic tracking-tighter">
            {isSuperAdmin ? (
              <>Panel <span className="text-vnl-accent">Administrador</span></>
            ) : (
              <>Usuarios · <span className="text-vnl-accent">{currentUser.organizationName || currentUser.username}</span></>
            )}
          </h2>
          <p className="text-xs text-slate-300 mt-1">
            {isSuperAdmin
              ? 'Supervisión global de clubes/empresas, torneos, equipos, usuarios y contraseñas.'
              : 'Crea y administra los entrenadores y árbitros de tu club o empresa.'}
          </p>
        </div>
      </div>

      {/* ADMIN-ONLY: SYSTEM OVERVIEW STATS */}
      {isSuperAdmin && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-corp-panel/90 border border-sky-200/15 rounded-xl p-4">
            <div className="text-[10px] font-black text-slate-300 uppercase tracking-widest">Clubes / Empresas</div>
            <div className="text-2xl font-black text-sky-300 mt-1">{clubAccounts.length}</div>
          </div>
          <div className="bg-corp-panel/90 border border-sky-200/15 rounded-xl p-4">
            <div className="text-[10px] font-black text-slate-300 uppercase tracking-widest">Torneos Totales</div>
            <div className="text-2xl font-black text-emerald-300 mt-1">{tournaments.length}</div>
          </div>
          <div className="bg-corp-panel/90 border border-sky-200/15 rounded-xl p-4">
            <div className="text-[10px] font-black text-slate-300 uppercase tracking-widest">Equipos Totales</div>
            <div className="text-2xl font-black text-amber-300 mt-1">{teams.length}</div>
          </div>
          <div className="bg-corp-panel/90 border border-sky-200/15 rounded-xl p-4">
            <div className="text-[10px] font-black text-slate-300 uppercase tracking-widest">Usuarios Totales</div>
            <div className="text-2xl font-black text-white mt-1">{visibleUsers.length}</div>
          </div>
        </div>
      )}

      {/* SITE LOGO & CUSTOM BACKGROUND CONFIGURATION (Global for Admin, personal for Club) */}
      {(isSuperAdmin || isClubUser) && (onUpdateSiteLogo || onUpdateSiteBg) && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {onUpdateSiteLogo && (
            <div className="bg-corp-panel/85 backdrop-blur border border-sky-200/15 rounded-2xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-xl">
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-16 h-16 rounded-xl bg-black/45 border border-white/15 flex items-center justify-center overflow-hidden p-1.5 shrink-0">
                  {siteLogoUrl ? (
                    <img src={siteLogoUrl} alt={isSuperAdmin ? 'Logo de la página' : 'Logo de tu club'} className="w-full h-full object-contain" />
                  ) : (
                    <span className="text-2xl">🏐</span>
                  )}
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-black text-vnl-accent uppercase tracking-widest">
                    {isSuperAdmin ? 'Logo de la Página' : 'Logo de tu Club'}
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {isSuperAdmin
                      ? 'Solo el Administrador puede cambiar el logo principal del sistema.'
                      : 'Solo visible en tu usuario; no cambia el logo general del sistema.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setShowSiteLogoModal(true)}
                  className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl bg-vnl-accent hover:bg-cyan-400 text-black font-black text-xs uppercase tracking-wider transition min-h-[42px]"
                >
                  {siteLogoUrl ? 'Cambiar' : 'Colocar Logo'}
                </button>
                {siteLogoUrl && (
                  <button
                    type="button"
                    onClick={() => onUpdateSiteLogo('')}
                    className="px-3.5 py-2.5 rounded-xl bg-red-500/15 hover:bg-red-500/30 border border-red-500/35 text-red-300 font-bold text-xs uppercase tracking-wider transition min-h-[42px]"
                    title="Quitar logo personalizado"
                  >
                    Quitar
                  </button>
                )}
              </div>
            </div>
          )}

          {onUpdateSiteBg && (
            <div className="bg-corp-panel/85 backdrop-blur border border-sky-200/15 rounded-2xl p-5 flex flex-col gap-3 shadow-xl">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4 min-w-0">
                  <div className="w-20 h-14 rounded-xl border border-white/15 overflow-hidden shrink-0 relative bg-[#0a1b36]">
                    {siteBgUrl ? (
                      <>
                        <img src={siteBgUrl} alt="Fondo actual" className="w-full h-full object-cover" />
                        <div className="absolute inset-0 bg-[#0b2144]/55" />
                      </>
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-[#0d254a] via-[#0a1b36] to-[#071429] flex items-center justify-center text-[9px] font-black text-sky-300/70 uppercase text-center px-1">
                        Azul Marino
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-black text-vnl-accent uppercase tracking-widest">
                      {isSuperAdmin ? 'Fondo de la Página' : 'Fondo de tu Club'}
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {isSuperAdmin
                        ? 'Solo el Administrador puede subir una imagen propia (con velo sutil azul marino).'
                        : 'Solo visible en tu usuario; no cambia el fondo general del sistema.'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
                  <label className="flex-1 sm:flex-none text-center px-3.5 py-2.5 rounded-xl bg-vnl-accent hover:bg-cyan-400 text-black font-black text-xs uppercase tracking-wider transition min-h-[42px] flex items-center justify-center cursor-pointer">
                    Subir
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleUploadCustomBg}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowBgUrlBox((v) => !v)}
                    className="px-3 py-2.5 rounded-xl bg-slate-700/90 hover:bg-slate-600 border border-sky-200/35 text-white font-bold text-xs uppercase tracking-wider transition min-h-[42px]"
                  >
                    URL
                  </button>
                  {siteBgUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateSiteBg('');
                        setShowBgUrlBox(false);
                      }}
                      className="px-3 py-2.5 rounded-xl bg-red-500/15 hover:bg-red-500/30 border border-red-500/35 text-red-300 font-bold text-xs uppercase tracking-wider transition min-h-[42px]"
                      title="Volver al fondo sutil azul marino"
                    >
                      Quitar
                    </button>
                  )}
                </div>
              </div>
              {showBgUrlBox && (
                <div className="flex gap-2 pt-1">
                  <input
                    type="url"
                    value={bgUrlInput}
                    onChange={(e) => setBgUrlInput(e.target.value)}
                    placeholder="https://ejemplo.com/mi-fondo.jpg"
                    className="flex-1 px-3 py-2 rounded-lg bg-black/40 border border-white/15 text-xs text-white focus:border-vnl-accent outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = bgUrlInput.trim();
                      if (clean) {
                        onUpdateSiteBg(clean);
                        setBgUrlInput('');
                        setShowBgUrlBox(false);
                      }
                    }}
                    className="px-4 py-2 rounded-lg bg-vnl-accent hover:bg-cyan-400 text-black font-black text-xs uppercase"
                  >
                    Aplicar
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Create User Form */}
        <div className="lg:col-span-1 space-y-6">
          <div className="bg-vnl-panel/90 backdrop-blur p-6 border border-white/10 rounded-2xl relative overflow-hidden group">
            <div className="absolute top-0 right-0 w-20 h-20 bg-vnl-accent/5 rounded-full blur-xl -mr-10 -mt-10 pointer-events-none" />

            <h3 className="font-bold text-sm text-vnl-accent uppercase tracking-widest mb-6">
              Crear Nuevo Usuario
            </h3>
            <form onSubmit={handleCreate} className="space-y-4 relative z-10">
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Usuario</label>
                <input
                  type="text"
                  value={newUser.username}
                  onChange={(e) => {
                    setNewUser({ ...newUser, username: e.target.value });
                    if (createError) setCreateError('');
                    if (createSuccess) setCreateSuccess('');
                  }}
                  className="w-full p-3 bg-black/40 border border-white/10 rounded-lg text-sm text-white font-bold focus:border-vnl-accent focus:ring-1 focus:ring-vnl-accent outline-none transition"
                  placeholder="Nombre de usuario"
                  required
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Contraseña</label>
                <input
                  type="text"
                  value={newUser.password}
                  onChange={(e) => {
                    setNewUser({ ...newUser, password: e.target.value });
                    if (createError) setCreateError('');
                    if (createSuccess) setCreateSuccess('');
                  }}
                  className="w-full p-3 bg-black/40 border border-white/10 rounded-lg text-sm text-white font-bold focus:border-vnl-accent focus:ring-1 focus:ring-vnl-accent outline-none transition"
                  placeholder="Contraseña"
                  required
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-300 uppercase mb-1">Rol</label>
                <select
                  value={newUser.role}
                  onChange={(e) => {
                    setNewUser({
                      ...newUser,
                      role: e.target.value as UserRole,
                      linkedTeamId: '',
                      allowedTournamentIds: [],
                    });
                    if (createError) setCreateError('');
                    if (createSuccess) setCreateSuccess('');
                  }}
                  className="w-full p-3 bg-slate-900 border border-white/20 rounded-lg text-sm text-white font-bold focus:border-vnl-accent focus:ring-1 focus:ring-vnl-accent outline-none transition"
                >
                  {isSuperAdmin && <option className="bg-slate-900 text-white" value="CLUB">Club / Empresa (Usuario General)</option>}
                  <option className="bg-slate-900 text-white" value="COACH_A">Entrenador (Coach)</option>
                  <option className="bg-slate-900 text-white" value="MAIN_REFEREE">Árbitro General (Control)</option>
                  <option className="bg-slate-900 text-white" value="REFEREE">Árbitro de Piso (Rotaciones)</option>
                  {isSuperAdmin && <option className="bg-slate-900 text-white" value="ADMIN">Administrador</option>}
                </select>
              </div>

              {/* CLUB / EMPRESA display name when ADMIN creates a general user */}
              {isSuperAdmin && newUser.role === 'CLUB' && (
                <div>
                  <label className="block text-[10px] font-bold text-slate-300 uppercase mb-1">
                    Nombre del Club / Empresa
                  </label>
                  <input
                    type="text"
                    value={newUser.organizationName}
                    onChange={(e) => setNewUser({ ...newUser, organizationName: e.target.value })}
                    className="w-full p-3 bg-black/40 border border-white/15 rounded-lg text-sm text-white font-bold focus:border-vnl-accent focus:ring-1 focus:ring-vnl-accent outline-none transition"
                    placeholder="Ej. Club Los Andes / Liga Empresarial"
                  />
                </div>
              )}

              {/* Optional Club/Empresa assignment when ADMIN creates a sub-user */}
              {isSuperAdmin && (newUser.role === 'COACH_A' || newUser.role === 'MAIN_REFEREE' || newUser.role === 'REFEREE') && clubAccounts.length > 0 && (
                <div>
                  <label className="block text-[10px] font-bold text-slate-300 uppercase mb-1">
                    Pertenece a Club / Empresa
                  </label>
                  <select
                    value={newUser.ownerId}
                    onChange={(e) =>
                      setNewUser({
                        ...newUser,
                        ownerId: e.target.value,
                        linkedTeamId: '',
                        allowedTournamentIds: [],
                      })
                    }
                    className="w-full p-3 bg-black/40 border border-white/15 rounded-lg text-sm text-white font-bold focus:border-vnl-accent focus:ring-1 focus:ring-vnl-accent outline-none transition appearance-none"
                  >
                    <option value="">Sistema Principal (Admin)</option>
                    {clubAccounts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.organizationName || c.username}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Conditional Linking based on Coach Role */}
              {(newUser.role === 'COACH_A' || newUser.role === 'COACH_B') && (
                <>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-300 uppercase mb-1">
                      Vincular a Equipo
                    </label>
                    <select
                      value={newUser.linkedTeamId}
                      onChange={(e) => setNewUser({ ...newUser, linkedTeamId: e.target.value })}
                      className="w-full p-3 bg-black/40 border border-white/15 rounded-lg text-sm text-white font-bold focus:border-vnl-accent focus:ring-1 focus:ring-vnl-accent outline-none transition appearance-none"
                      required={selectableTeamsForNew.length > 0}
                    >
                      <option value="">Seleccionar Equipo...</option>
                      {selectableTeamsForNew.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-[10px] font-bold text-slate-300 uppercase">
                        Torneos Permitidos ({newUser.allowedTournamentIds.length})
                      </label>
                      {selectableTournamentsForNew.length > 0 && (
                        <div className="flex gap-2 text-[9px] font-black uppercase">
                          <button
                            type="button"
                            onClick={() =>
                              setNewUser((prev) => ({
                                ...prev,
                                allowedTournamentIds: selectableTournamentsForNew.map((t) => t.id),
                              }))
                            }
                            className="text-cyan-300 hover:text-white"
                          >
                            Todos
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setNewUser((prev) => ({ ...prev, allowedTournamentIds: [] }))
                            }
                            className="text-slate-400 hover:text-white"
                          >
                            Ninguno
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="bg-black/40 border border-white/10 rounded-lg p-2.5 space-y-1.5 max-h-40 overflow-y-auto">
                      {selectableTournamentsForNew.map((t) => {
                        const checked = newUser.allowedTournamentIds.includes(t.id);
                        return (
                          <label
                            key={t.id}
                            className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg border cursor-pointer transition text-xs font-bold ${
                              checked
                                ? 'bg-cyan-500/15 border-cyan-400/45 text-white'
                                : 'bg-white/[0.02] border-white/5 text-slate-400 hover:text-white'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleNewUserTournament(t.id)}
                              className="accent-cyan-400 w-4 h-4 shrink-0"
                            />
                            {t.logoUrl && (
                              <img src={t.logoUrl} alt="" className="w-5 h-5 object-contain shrink-0" />
                            )}
                            <span className="truncate">{t.name}</span>
                          </label>
                        );
                      })}
                      {selectableTournamentsForNew.length === 0 && (
                        <p className="text-[10px] text-slate-500 text-center py-2 font-bold uppercase">
                          Aún no hay torneos creados
                        </p>
                      )}
                    </div>
                  </div>
                </>
              )}

              {createError && (
                <div className="bg-red-500/15 border border-red-400/40 text-red-200 px-3 py-2.5 rounded-lg text-xs font-bold">
                  {createError}
                </div>
              )}

              {createSuccess && (
                <div className="bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 px-3 py-2.5 rounded-lg text-xs font-bold">
                  {createSuccess}
                </div>
              )}

              <button
                type="submit"
                className="w-full bg-vnl-accent hover:bg-cyan-400 text-black font-black py-3 rounded-lg uppercase tracking-widest text-xs shadow-[0_0_15px_rgba(6,182,212,0.3)] transition transform hover:scale-[1.02]"
              >
                Crear Usuario
              </button>
            </form>
          </div>

          {/* DANGER ZONE - ADMIN ONLY */}
          {isSuperAdmin && onSystemReset && (
            <div className="bg-red-900/10 p-6 border border-red-500/30 rounded-2xl relative overflow-hidden">
              <h3 className="font-black text-xs text-red-500 uppercase tracking-widest mb-2">
                Zona de Peligro
              </h3>
              <p className="text-[10px] text-red-400 mb-4 font-bold">
                Esta acción borrará todos los datos de la nube (Torneos, Equipos, Partidos) y restablecerá el sistema.
              </p>
              <button
                onClick={onSystemReset}
                className="w-full bg-red-600/80 hover:bg-red-600 text-white font-black py-3 rounded-lg uppercase tracking-widest text-xs shadow-lg transition flex items-center justify-center gap-2"
              >
                ⚠️ Factory Reset
              </button>
            </div>
          )}
        </div>

        {/* User List */}
        <div className="lg:col-span-2">
          <div className="bg-vnl-panel/90 backdrop-blur border border-white/10 rounded-2xl overflow-hidden relative">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-blue-600 to-vnl-accent" />

            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-black/40 text-slate-300 uppercase font-bold text-[10px] tracking-widest border-b border-white/10">
                  <tr>
                    <th className="px-5 py-4">Usuario</th>
                    {isSuperAdmin && (
                      <th className="px-5 py-4">
                        <div className="flex items-center gap-2">
                          <span>Contraseña</span>
                          <button
                            type="button"
                            onClick={() => {
                              setShowAllPasswords((prev) => !prev);
                              setRevealedPasswordIds({});
                            }}
                            className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-slate-700/90 hover:bg-slate-600 text-sky-200 border border-sky-200/25 transition"
                            title={showAllPasswords ? 'Ocultar todas las contraseñas' : 'Mostrar todas las contraseñas'}
                          >
                            {showAllPasswords ? 'Ocultar' : 'Ver todas'}
                          </button>
                        </div>
                      </th>
                    )}
                    <th className="px-5 py-4">Rol y Acceso</th>
                    <th className="px-5 py-4">Creado Por</th>
                    <th className="px-5 py-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {visibleUsers.map((user) => {
                    const creator = users.find((u) => u.id === user.createdBy);
                    const isCoachUser = user.role === 'COACH_A' || user.role === 'COACH_B';
                    const allowedNames = isCoachUser
                      ? Array.isArray(user.allowedTournamentIds)
                        ? user.allowedTournamentIds
                            .map((id) => tournaments.find((t) => t.id === id)?.name)
                            .filter((n): n is string => Boolean(n))
                        : null
                      : null;

                    return (
                      <tr key={user.id} className="hover:bg-white/5 transition duration-150">
                        <td className="px-5 py-4">
                          <div className="font-bold text-white">{user.username}</div>
                          {user.role === 'CLUB' && user.organizationName && (
                            <div className="text-[10px] text-sky-300 font-bold">{user.organizationName}</div>
                          )}
                        </td>
                        {isSuperAdmin && (
                          <td className="px-5 py-4">
                            {(() => {
                              const isVisible = showAllPasswords || Boolean(revealedPasswordIds[user.id]);
                              return (
                                <div className="flex items-center gap-2">
                                  <span className={`font-mono text-xs ${isVisible ? 'text-amber-200 font-bold' : 'text-slate-400 tracking-widest'}`}>
                                    {isVisible ? (user.password || '—') : '••••••'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (showAllPasswords) {
                                        setShowAllPasswords(false);
                                        const next: Record<string, boolean> = {};
                                        visibleUsers.forEach((u) => {
                                          if (u.id !== user.id) next[u.id] = true;
                                        });
                                        setRevealedPasswordIds(next);
                                      } else {
                                        setRevealedPasswordIds((prev) => ({ ...prev, [user.id]: !prev[user.id] }));
                                      }
                                    }}
                                    className="text-slate-300 hover:text-white transition p-1 rounded hover:bg-white/10"
                                    title={isVisible ? 'Ocultar contraseña' : 'Ver contraseña'}
                                  >
                                    {isVisible ? (
                                      <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
                                    ) : (
                                      <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                                    )}
                                  </button>
                                </div>
                              );
                            })()}
                          </td>
                        )}
                        <td className="px-5 py-4">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={`px-2 py-0.5 text-[9px] font-black uppercase tracking-wider border rounded ${
                                user.role === 'ADMIN'
                                  ? 'bg-purple-900/40 text-purple-200 border-purple-400/40'
                                  : user.role === 'CLUB'
                                    ? 'bg-cyan-900/45 text-cyan-200 border-cyan-400/45'
                                    : user.role === 'REFEREE'
                                      ? 'bg-yellow-900/35 text-yellow-200 border-yellow-400/35'
                                      : user.role === 'MAIN_REFEREE'
                                        ? 'bg-emerald-900/35 text-emerald-200 border-emerald-400/35'
                                        : 'bg-blue-900/35 text-blue-200 border-blue-400/35'
                              }`}
                            >
                              {getRoleLabel(user.role)}
                            </span>
                            {isSuperAdmin && user.role !== 'ADMIN' && user.role !== 'CLUB' && user.ownerId && (() => {
                              const ownerClub = users.find((u) => u.id === user.ownerId);
                              return ownerClub ? (
                                <span className="text-[9px] font-bold text-sky-300 bg-sky-500/15 border border-sky-400/30 px-1.5 py-0.5 rounded">
                                  Club: {ownerClub.organizationName || ownerClub.username}
                                </span>
                              ) : null;
                            })()}
                            {isSuperAdmin && user.role === 'CLUB' && (() => {
                              const clubTourneys = tournaments.filter((t) => t.ownerId === user.id).length;
                              const clubTeams = teams.filter((t) => t.ownerId === user.id).length;
                              const clubUsers = users.filter((u) => u.ownerId === user.id && u.id !== user.id).length;
                              return (
                                <span className="text-[9px] font-bold text-slate-300">
                                  {clubTourneys} torneos · {clubTeams} equipos · {clubUsers} usuarios
                                </span>
                              );
                            })()}
                            {user.linkedTeamId &&
                              (() => {
                                const linkedTeam = teams.find((t) => t.id === user.linkedTeamId);
                                return linkedTeam ? (
                                  <span className="text-[10px] font-bold text-cyan-300 truncate max-w-[180px]">
                                    ★ {linkedTeam.name}
                                  </span>
                                ) : null;
                              })()}
                            {isCoachUser && (
                              <div className="flex flex-wrap gap-1 mt-0.5 max-w-[240px]">
                                {allowedNames === null ? (
                                  <span className="text-[9px] font-bold text-slate-400">
                                    Por equipo asignado
                                  </span>
                                ) : allowedNames.length === 0 ? (
                                  <span className="text-[9px] font-bold text-amber-300 bg-amber-500/10 border border-amber-400/25 px-1.5 py-0.5 rounded">
                                    Sin torneos asignados
                                  </span>
                                ) : (
                                  allowedNames.map((name) => (
                                    <span
                                      key={name}
                                      className="text-[9px] font-bold text-emerald-200 bg-emerald-500/15 border border-emerald-400/30 px-1.5 py-0.5 rounded truncate max-w-[150px]"
                                    >
                                      {name}
                                    </span>
                                  ))
                                )}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="px-5 py-4 text-slate-500 text-xs font-mono">
                          {creator ? creator.username : 'SYSTEM'}
                        </td>
                        <td className="px-5 py-4 text-right">
                          <div className="flex justify-end items-center gap-3">
                            {isCoachUser && (
                              <button
                                onClick={() => handleOpenAccessModal(user)}
                                className="text-emerald-300 hover:text-white font-bold text-xs uppercase"
                                title="Asignar torneos permitidos"
                              >
                                Torneos
                              </button>
                            )}
                            <button
                              onClick={() => handleOpenEditUser(user)}
                              className="text-sky-300 hover:text-white font-bold text-xs uppercase"
                              title="Editar usuario de ingreso"
                            >
                              Editar
                            </button>
                            <button
                              onClick={() => {
                                setPasswordModalUser(user);
                                setNewPass('');
                              }}
                              className="text-vnl-accent hover:text-white font-bold text-xs uppercase"
                              title="Cambiar Contraseña"
                            >
                              Pass
                            </button>
                            {user.username !== 'admin' && user.id !== currentUser.id && (
                              <button
                                onClick={() => onDeleteUser(user.id)}
                                className="text-red-500 hover:text-red-400 font-bold text-xs uppercase"
                              >
                                Del
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {visibleUsers.length === 0 && (
              <div className="p-8 text-center text-slate-500 font-bold uppercase tracking-widest text-xs">
                No hay usuarios registrados
              </div>
            )}
          </div>
        </div>
      </div>

      {/* SITE LOGO PICKER MODAL */}
      {onUpdateSiteLogo && (
        <ImageSelectorModal
          isOpen={showSiteLogoModal}
          title="Logo Principal de la Página"
          currentImage={siteLogoUrl}
          targetType="general"
          onSelectImage={(url) => {
            onUpdateSiteLogo(url);
            setShowSiteLogoModal(false);
          }}
          onClose={() => setShowSiteLogoModal(false)}
        />
      )}

      {/* ASSIGN TOURNAMENTS MODAL FOR COACH */}
      {accessModalUser && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 backdrop-blur-sm p-4">
          <div className="bg-vnl-panel border border-white/20 rounded-2xl p-6 shadow-2xl w-full max-w-md space-y-4">
            <div>
              <h3 className="font-black text-white text-lg uppercase italic">
                Torneos Permitidos
              </h3>
              <p className="text-xs text-slate-400 font-bold mt-0.5">
                Entrenador: <span className="text-vnl-accent">{accessModalUser.username}</span>
              </p>
            </div>

            {(() => {
              const modalTourneys = filterByOwnerScope(tournaments, accessModalUser.ownerId);
              return (
                <>
                  <div className="flex justify-end gap-3 text-[10px] font-black uppercase">
                    <button
                      type="button"
                      onClick={() => setAccessDraftIds(modalTourneys.map((t) => t.id))}
                      className="text-cyan-300 hover:text-white"
                    >
                      Marcar todos
                    </button>
                    <button
                      type="button"
                      onClick={() => setAccessDraftIds([])}
                      className="text-slate-400 hover:text-white"
                    >
                      Quitar todos
                    </button>
                  </div>

                  <div className="bg-black/40 border border-white/10 rounded-xl p-3 space-y-2 max-h-64 overflow-y-auto">
                    {modalTourneys.map((t) => {
                      const checked = accessDraftIds.includes(t.id);
                      return (
                        <label
                          key={t.id}
                          className={`flex items-center gap-3 px-3 py-2.5 rounded-lg border cursor-pointer transition text-xs font-bold ${
                            checked
                              ? 'bg-emerald-500/15 border-emerald-400/45 text-white'
                              : 'bg-white/[0.02] border-white/5 text-slate-400 hover:text-white'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleAccessDraftTournament(t.id)}
                            className="accent-emerald-400 w-4 h-4 shrink-0"
                          />
                          {t.logoUrl && (
                            <img src={t.logoUrl} alt="" className="w-6 h-6 object-contain shrink-0" />
                          )}
                          <span className="truncate">{t.name}</span>
                        </label>
                      );
                    })}
                    {modalTourneys.length === 0 && (
                      <p className="text-xs text-slate-500 text-center py-4 font-bold uppercase">
                        No hay torneos disponibles
                      </p>
                    )}
                  </div>
                </>
              );
            })()}

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setAccessModalUser(null)}
                className="px-4 py-2 text-slate-400 hover:text-white font-bold uppercase text-xs transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveAccess}
                className="px-6 py-2 bg-vnl-accent text-black font-black rounded-lg uppercase text-xs hover:bg-cyan-400 transition"
              >
                Guardar Acceso
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EDIT USER MODAL */}
      {editModalUser && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSaveEditUser}
            className="bg-vnl-panel border border-white/20 rounded-2xl p-6 shadow-2xl w-full max-w-sm space-y-4"
          >
            <div>
              <h3 className="font-black text-white text-lg uppercase italic">Editar Usuario</h3>
              <p className="text-xs text-slate-300 font-bold mt-0.5">
                Rol: <span className="text-vnl-accent">{getRoleLabel(editModalUser.role)}</span>
              </p>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-300 uppercase mb-1">
                Usuario de ingreso
              </label>
              <input
                type="text"
                value={editUsername}
                onChange={(e) => {
                  setEditUsername(e.target.value);
                  if (editError) setEditError('');
                }}
                className="w-full p-3 bg-black/40 border border-white/15 rounded-lg text-sm text-white font-bold focus:border-vnl-accent focus:outline-none"
                placeholder="Ej. jsport"
                autoFocus
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-300 uppercase mb-1">
                Nueva contraseña (opcional)
              </label>
              <input
                type="text"
                value={editPassword}
                onChange={(e) => setEditPassword(e.target.value)}
                className="w-full p-3 bg-black/40 border border-white/15 rounded-lg text-sm text-white font-bold focus:border-vnl-accent focus:outline-none"
                placeholder="Dejar vacío para mantener"
              />
            </div>

            {(editModalUser.role === 'COACH_A' || editModalUser.role === 'COACH_B') && (() => {
              const editTeamsPool = filterByOwnerScope(teams, editModalUser.ownerId);
              return (
                <div>
                  <label className="block text-[10px] font-bold text-slate-300 uppercase mb-1">
                    Equipo asignado
                  </label>
                  <select
                    value={editLinkedTeamId}
                    onChange={(e) => setEditLinkedTeamId(e.target.value)}
                    className="w-full p-3 bg-black/40 border border-white/15 rounded-lg text-sm text-white font-bold focus:border-vnl-accent focus:outline-none"
                  >
                    <option value="">Sin equipo asignado</option>
                    {editTeamsPool.map((team) => (
                      <option key={team.id} value={team.id}>
                        {team.name}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })()}

            {editError && (
              <div className="bg-red-500/15 border border-red-400/35 text-red-200 px-3 py-2 rounded-lg text-xs font-bold">
                {editError}
              </div>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setEditModalUser(null);
                  setEditError('');
                }}
                className="px-4 py-2 text-slate-300 hover:text-white font-bold uppercase text-xs transition"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-6 py-2 bg-vnl-accent text-black font-black rounded-lg uppercase text-xs hover:bg-cyan-400 transition"
              >
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CHANGE PASSWORD MODAL */}
      {passwordModalUser && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 backdrop-blur-sm p-4">
          <div className="bg-vnl-panel border border-white/20 rounded-2xl p-6 shadow-2xl w-80">
            <h3 className="font-black text-white text-lg mb-4 uppercase italic">Cambiar Contraseña</h3>
            <p className="text-xs text-slate-400 mb-6 font-bold">
              Usuario: <span className="text-vnl-accent">{passwordModalUser.username}</span>
            </p>
            <div className="mb-6">
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                Nueva Contraseña
              </label>
              <input
                type="text"
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                className="w-full p-3 bg-black/40 border border-white/10 rounded-lg text-sm text-white font-bold focus:border-vnl-accent focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setPasswordModalUser(null)}
                className="px-4 py-2 text-slate-400 hover:text-white font-bold uppercase text-xs transition"
              >
                Cancelar
              </button>
              <button
                onClick={handleSavePassword}
                className="px-6 py-2 bg-vnl-accent text-black font-black rounded-lg uppercase text-xs hover:bg-cyan-400 transition"
              >
                Guardar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
