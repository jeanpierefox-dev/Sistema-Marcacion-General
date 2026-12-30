
import React, { ReactNode, useState } from 'react';
import { User, UserRole } from '../types';

export const getRoleDisplayLabel = (role: UserRole): string => {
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
    case 'PLAYER':
      return 'Jugador';
    case 'VIEWER':
      return 'Espectador';
    default:
      return role;
  }
};

interface LayoutProps {
  children: ReactNode;
  currentUser: User;
  onLogout: () => void;
  onNavigate: (view: string) => void;
  currentView: string;
  isCloudConnected: boolean;
  onOpenCloudConfig: () => void;
  siteLogoUrl?: string;
  siteBgUrl?: string;
  onChangeOwnPassword?: (newPassword: string) => void;
}

// Corporate Hexagon Logo with stylized "J" (fallback when no custom site logo is set)
const AppLogo = ({ className = "w-8 h-8" }: { className?: string }) => (
  <svg viewBox="0 0 100 100" className={`${className}`} xmlns="http://www.w3.org/2000/svg">
     <defs>
        <linearGradient id="logoGradient" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#60a5fa" />
            <stop offset="100%" stopColor="#2563eb" />
        </linearGradient>
     </defs>
     <path d="M50 5 L90 25 L90 75 L50 95 L10 75 L10 25 Z" fill="url(#logoGradient)" />
     <path d="M60 30 L60 65 A15 15 0 0 1 30 65" fill="none" stroke="white" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round"/>
     <circle cx="65" cy="25" r="5" fill="white" />
  </svg>
);

// Backdrop: admin custom photo on Inicio/Torneos/Equipos, or navy blue volleyball court on all other views
export const VolleyballBackdrop: React.FC<{ siteBgUrl?: string; showCourt?: boolean }> = ({ siteBgUrl, showCourt = false }) => {
  if (siteBgUrl) {
    return (
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0" aria-hidden="true">
        <div
          className="absolute inset-0 bg-contain bg-center bg-no-repeat"
          style={{ backgroundImage: `url("${siteBgUrl}")` }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#081833]/82 via-[#0e2c5c]/70 to-[#174080]/68" />
      </div>
    );
  }

  if (!showCourt) return null;

  return (
    <div className="fixed inset-0 pointer-events-none overflow-hidden z-0 voley-court-bg" aria-hidden="true">
      <div className="absolute inset-0 voley-broadcast-grid opacity-100" />
      <div className="absolute -top-28 -left-24 w-[520px] h-[520px] bg-gradient-to-br from-sky-400/12 via-blue-500/5 to-transparent rotate-12 blur-3xl" />
      <div className="absolute -top-28 -right-24 w-[480px] h-[480px] bg-gradient-to-bl from-blue-600/14 via-indigo-700/5 to-transparent -rotate-12 blur-3xl" />

      {/* Subtle volleyball emblem */}
      <svg
        viewBox="0 0 500 500"
        className="absolute -right-28 top-6 w-[440px] h-[440px] sm:w-[560px] sm:h-[560px] opacity-[0.065]"
        fill="none"
      >
        <defs>
          <linearGradient id="vbBallGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#7dd3fc" stopOpacity="0.95" />
            <stop offset="60%" stopColor="#60a5fa" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.25" />
          </linearGradient>
        </defs>
        <circle cx="250" cy="250" r="236" stroke="url(#vbBallGrad)" strokeWidth="1" strokeDasharray="3 10" />
        <circle cx="250" cy="250" r="205" stroke="url(#vbBallGrad)" strokeWidth="2" />
        <path d="M250 45 C182 128 182 204 250 250 C318 296 318 372 250 455" stroke="url(#vbBallGrad)" strokeWidth="1.6" />
        <path d="M68 152 C145 162 198 198 250 250" stroke="url(#vbBallGrad)" strokeWidth="1.5" />
        <path d="M432 152 C355 162 302 198 250 250" stroke="url(#vbBallGrad)" strokeWidth="1.5" />
        <path d="M68 348 C145 338 198 302 250 250" stroke="url(#vbBallGrad)" strokeWidth="1.5" />
        <path d="M432 348 C355 338 302 302 250 250" stroke="url(#vbBallGrad)" strokeWidth="1.5" />
      </svg>

      {/* Subtle perspective volleyball court lines */}
      <svg
        viewBox="0 0 1440 340"
        preserveAspectRatio="none"
        className="absolute bottom-0 inset-x-0 w-full h-[210px] sm:h-[265px] opacity-90"
      >
        <defs>
          <linearGradient id="courtOuterGlow" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(37, 99, 235, 0)" />
            <stop offset="100%" stopColor="rgba(30, 64, 175, 0.14)" />
          </linearGradient>
          <linearGradient id="horizonLine" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="transparent" />
            <stop offset="30%" stopColor="rgba(125, 211, 252, 0.18)" />
            <stop offset="50%" stopColor="rgba(147, 197, 253, 0.28)" />
            <stop offset="70%" stopColor="rgba(125, 211, 252, 0.18)" />
            <stop offset="100%" stopColor="transparent" />
          </linearGradient>
        </defs>
        <polygon points="0,340 1440,340 1120,128 320,128" fill="url(#courtOuterGlow)" />
        <line x1="120" y1="128" x2="1320" y2="128" stroke="url(#horizonLine)" strokeWidth="1.1" />
        <g fill="none">
          <polygon points="210,340 1230,340 990,140 450,140" stroke="rgba(191, 219, 254, 0.12)" strokeWidth="1.4" />
          <line x1="720" y1="140" x2="720" y2="340" stroke="rgba(125, 211, 252, 0.15)" strokeWidth="1.4" strokeDasharray="8 8" />
          <line x1="366" y1="205" x2="1074" y2="205" stroke="rgba(125, 211, 252, 0.16)" strokeWidth="1.2" />
          <line x1="296" y1="264" x2="1144" y2="264" stroke="rgba(147, 197, 253, 0.09)" strokeWidth="1" />
        </g>
      </svg>

      <div className="absolute inset-0 voley-vignette" />
      <div className="absolute top-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-sky-400/45 to-transparent" />
    </div>
  );
};

export const Layout: React.FC<LayoutProps> = ({ 
  children, 
  currentUser, 
  onLogout, 
  onNavigate, 
  currentView,
  isCloudConnected,
  onOpenCloudConfig,
  siteLogoUrl,
  siteBgUrl,
  onChangeOwnPassword,
}) => {
  const isAdmin = currentUser.role === 'ADMIN';
  const isClub = currentUser.role === 'CLUB';
  const canManageUsers = isAdmin || isClub;
  const isCoach = currentUser.role === 'COACH_A' || currentUser.role === 'COACH_B';
  // Admin custom background image is ONLY displayed on Inicio, Torneos, and Equipos
  const isCustomBgView = currentView === 'home' || currentView === 'lobby' || currentView === 'teams';

  const [showOwnPassModal, setShowOwnPassModal] = useState(false);
  const [ownCurrentPass, setOwnCurrentPass] = useState('');
  const [ownNewPass, setOwnNewPass] = useState('');
  const [ownConfirmPass, setOwnConfirmPass] = useState('');
  const [ownPassError, setOwnPassError] = useState('');
  const [ownPassSuccess, setOwnPassSuccess] = useState(false);

  const handleOpenOwnPassModal = () => {
    setOwnCurrentPass('');
    setOwnNewPass('');
    setOwnConfirmPass('');
    setOwnPassError('');
    setOwnPassSuccess(false);
    setShowOwnPassModal(true);
  };

  const handleSubmitOwnPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onChangeOwnPassword) return;
    if (currentUser.password && ownCurrentPass !== currentUser.password) {
      setOwnPassError('La contraseña actual es incorrecta.');
      return;
    }
    const trimmedNew = ownNewPass.trim();
    if (!trimmedNew) {
      setOwnPassError('Ingresa una nueva contraseña.');
      return;
    }
    if (trimmedNew !== ownConfirmPass.trim()) {
      setOwnPassError('Las contraseñas no coinciden.');
      return;
    }
    onChangeOwnPassword(trimmedNew);
    setOwnPassError('');
    setOwnPassSuccess(true);
    setTimeout(() => {
      setShowOwnPassModal(false);
      setOwnPassSuccess(false);
    }, 900);
  };

  // Helper for Nav Items
  const NavItem = ({ view, label, icon, isMobile = false }: { view: string, label: string, icon: React.ReactNode, isMobile?: boolean }) => {
    const isActive = currentView === view;
    
    if (isMobile) {
        return (
            <button 
                onClick={() => onNavigate(view)}
                className={`flex-1 flex flex-col items-center justify-center py-3 transition-all duration-300 relative ${isActive ? 'text-white' : 'text-slate-200 hover:text-white'}`}
            >
                <div className={`mb-1 transition-transform ${isActive ? 'scale-110 text-corp-accent' : ''}`}>{icon}</div>
                <span className={`text-[10px] font-medium tracking-wide ${isActive ? 'font-bold' : ''}`}>{label}</span>
                {isActive && <div className="absolute top-0 w-12 h-0.5 bg-corp-accent shadow-[0_0_8px_rgba(59,130,246,0.8)]"></div>}
            </button>
        );
    }

    return (
        <button 
          onClick={() => onNavigate(view)}
          className={`relative flex items-center gap-2 px-4 py-2 rounded-md transition-all font-medium text-sm ${
            isActive 
              ? 'bg-corp-accent text-white shadow-md border border-sky-200/40' 
              : 'text-slate-100 bg-white/15 border border-white/25 hover:text-white hover:bg-white/25'
          }`}
        >
          <span className="text-lg">{icon}</span>
          <span>{label}</span>
        </button>
    );
  };

  // Icons
  const Icons = {
      Home: <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>,
      Trophy: <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55-.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>,
      Users: <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>,
      Shield: <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>,
      Logout: <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/></svg>
  };

  return (
    <div className={`min-h-screen flex flex-col font-sans text-slate-100 selection:bg-corp-accent selection:text-white overflow-x-hidden relative ${isCustomBgView ? 'voley-app-bg' : 'voley-court-bg'}`}>
      <VolleyballBackdrop siteBgUrl={isCustomBgView ? siteBgUrl : undefined} showCourt={!isCustomBgView} />

      {/* --- DESKTOP & MOBILE TOP BAR --- */}
      <header className="bg-[#081427]/88 border-b border-sky-200/15 shadow-[0_6px_28px_rgba(3,10,24,0.45)] sticky top-0 z-50 backdrop-blur-xl h-14 md:h-16">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-full flex justify-between items-center gap-2">
            
            {/* Brand */}
            <div className="flex items-center gap-2.5 cursor-pointer group min-w-0" onClick={() => onNavigate('home')}>
              <div className="bg-white/5 p-1 rounded-lg group-hover:bg-white/10 transition duration-300 shrink-0 flex items-center justify-center">
                  {siteLogoUrl ? (
                    <img src={siteLogoUrl} alt="Logo" className="w-9 h-9 md:w-10 md:h-10 object-contain" />
                  ) : (
                    <AppLogo className="w-9 h-9 md:w-10 md:h-10" />
                  )}
              </div>
              <div className="flex flex-col justify-center min-w-0">
                <h1 className="text-sm sm:text-lg font-bold tracking-tight text-white leading-none truncate">JSPORT <span className="text-corp-accent">BRACCINI</span></h1>
                <span className="hidden sm:block text-[10px] text-slate-400 font-medium uppercase tracking-widest leading-none mt-1">Vóley Management</span>
              </div>
            </div>

            {/* Desktop Navigation — Admin sees Admin; Club/Empresa sees Usuarios */}
            <nav className="hidden md:flex items-center h-full gap-2 ml-10">
               <NavItem view="home" label="Inicio" icon={Icons.Home} />
               <NavItem view="lobby" label="Torneos" icon={Icons.Trophy} />
               <NavItem view="teams" label="Equipos" icon={Icons.Users} />
               {canManageUsers && <NavItem view="users" label={isAdmin ? 'Admin' : 'Usuarios'} icon={Icons.Shield} />}
            </nav>

            {/* Right Actions */}
            <div className="flex items-center gap-2 sm:gap-4 ml-auto shrink-0">

               {/* Cloud Indicator */}
               <button 
                 onClick={onOpenCloudConfig}
                 title="Conexión en la Nube y Dispositivos"
                 className={`flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-full border text-[10px] font-bold uppercase tracking-widest transition hover:opacity-80 ${
                     isCloudConnected 
                     ? 'border-green-500/20 bg-green-500/10 text-green-400' 
                     : 'border-red-500/20 bg-red-500/10 text-red-400'
                 }`}
               >
                  <div className={`w-1.5 h-1.5 rounded-full ${isCloudConnected ? 'bg-green-500 animate-pulse' : 'bg-red-500'}`}></div>
                  <span className="hidden sm:inline">{isCloudConnected ? 'NUBE ACTIVA' : 'OFFLINE'}</span>
               </button>

               {/* Profile */}
               <div className="flex items-center gap-2 sm:gap-3 pl-2 sm:pl-4 border-l border-white/10">
                   <div className="text-right hidden sm:block">
                       <div className="text-xs font-semibold text-white">{currentUser.username}</div>
                       <div className="text-[10px] text-slate-300 font-medium">{getRoleDisplayLabel(currentUser.role)}</div>
                   </div>
                   <div className="w-8 h-8 bg-corp-accent rounded-full flex items-center justify-center font-bold text-xs text-white shadow-lg ring-2 ring-[#091526]">
                       {currentUser.username[0].toUpperCase()}
                   </div>
                   {(isCoach || isClub) && onChangeOwnPassword && (
                     <button
                       onClick={handleOpenOwnPassModal}
                       className="text-sky-200 hover:text-white bg-slate-700/80 hover:bg-slate-600 border border-sky-200/30 rounded-lg transition min-w-[36px] min-h-[36px] flex items-center justify-center"
                       title="Cambiar mi contraseña"
                     >
                       <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21 2-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg>
                     </button>
                   )}
                   <button 
                     onClick={onLogout} 
                     className="text-slate-300 hover:text-white transition min-w-[36px] min-h-[36px] flex items-center justify-center"
                     title="Cerrar Sesión"
                   >
                      {Icons.Logout}
                   </button>
               </div>
            </div>
        </div>
      </header>

      {/* --- MAIN CONTENT --- */}
      <main className="flex-grow p-2.5 sm:p-6 md:p-8 max-w-7xl mx-auto w-full relative z-10 pb-24 md:pb-8">
        {children}
      </main>

      {/* --- MOBILE BOTTOM BAR --- */}
      <div className="md:hidden fixed bottom-0 left-0 w-full bg-[#081427]/94 backdrop-blur-xl border-t border-sky-200/15 z-40 shadow-[0_-8px_28px_rgba(3,10,24,0.55)]">
          <div className="flex justify-around items-center px-1 min-h-[54px]">
               <NavItem isMobile view="home" label="Inicio" icon={Icons.Home} />
               <NavItem isMobile view="lobby" label="Torneos" icon={Icons.Trophy} />
               <NavItem isMobile view="teams" label="Equipos" icon={Icons.Users} />
               {canManageUsers && <NavItem isMobile view="users" label={isAdmin ? 'Admin' : 'Usuarios'} icon={Icons.Shield} />}
          </div>
      </div>

      {/* --- COACH SELF CHANGE PASSWORD MODAL --- */}
      {showOwnPassModal && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[90] backdrop-blur-sm p-4">
          <form
            onSubmit={handleSubmitOwnPassword}
            className="bg-vnl-panel border border-sky-200/25 rounded-2xl p-6 shadow-2xl w-full max-w-sm space-y-4"
          >
            <div>
              <h3 className="font-black text-white text-lg uppercase italic">Cambiar mi Contraseña</h3>
              <p className="text-xs text-slate-300 font-bold mt-0.5">
                Usuario: <span className="text-vnl-accent">{currentUser.username}</span>
              </p>
            </div>

            {currentUser.password && (
              <div>
                <label className="block text-[10px] font-bold text-slate-300 uppercase mb-1">
                  Contraseña actual
                </label>
                <input
                  type="password"
                  value={ownCurrentPass}
                  onChange={(e) => {
                    setOwnCurrentPass(e.target.value);
                    if (ownPassError) setOwnPassError('');
                  }}
                  className="w-full p-3 bg-black/40 border border-white/15 rounded-lg text-sm text-white font-bold focus:border-vnl-accent focus:outline-none"
                  placeholder="••••••••"
                  autoFocus
                />
              </div>
            )}

            <div>
              <label className="block text-[10px] font-bold text-slate-300 uppercase mb-1">
                Nueva contraseña
              </label>
              <input
                type="password"
                value={ownNewPass}
                onChange={(e) => {
                  setOwnNewPass(e.target.value);
                  if (ownPassError) setOwnPassError('');
                }}
                className="w-full p-3 bg-black/40 border border-white/15 rounded-lg text-sm text-white font-bold focus:border-vnl-accent focus:outline-none"
                placeholder="••••••••"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-300 uppercase mb-1">
                Confirmar nueva contraseña
              </label>
              <input
                type="password"
                value={ownConfirmPass}
                onChange={(e) => {
                  setOwnConfirmPass(e.target.value);
                  if (ownPassError) setOwnPassError('');
                }}
                className="w-full p-3 bg-black/40 border border-white/15 rounded-lg text-sm text-white font-bold focus:border-vnl-accent focus:outline-none"
                placeholder="••••••••"
              />
            </div>

            {ownPassError && (
              <div className="bg-red-500/15 border border-red-400/35 text-red-200 px-3 py-2 rounded-lg text-xs font-bold">
                {ownPassError}
              </div>
            )}

            {ownPassSuccess && (
              <div className="bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 px-3 py-2 rounded-lg text-xs font-bold text-center">
                Contraseña actualizada correctamente.
              </div>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowOwnPassModal(false)}
                className="px-4 py-2 text-slate-300 hover:text-white font-bold uppercase text-xs transition"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={ownPassSuccess}
                className="px-6 py-2 bg-vnl-accent text-black font-black rounded-lg uppercase text-xs hover:bg-cyan-400 transition disabled:opacity-60"
              >
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}

    </div>
  );
};
