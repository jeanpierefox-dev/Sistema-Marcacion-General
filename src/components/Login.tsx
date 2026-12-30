
import React, { useState } from 'react';
import { User } from '../types';
import { VolleyballBackdrop } from './Layout';

interface LoginProps {
  onLogin: (user: User) => void;
  users: User[];
  isCloudConnected: boolean; 
  onOpenCloudConfig: () => void;
  siteLogoUrl?: string;
  siteBgUrl?: string;
}

const AppLogoLarge = () => (
    <svg viewBox="0 0 100 100" className="w-24 h-24 sm:w-28 sm:h-28 mx-auto mb-6" xmlns="http://www.w3.org/2000/svg">
       <defs>
          <linearGradient id="logoGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#60a5fa" />
              <stop offset="100%" stopColor="#2563eb" />
          </linearGradient>
       </defs>
       <path d="M50 5 L90 25 L90 75 L50 95 L10 75 L10 25 Z" fill="url(#logoGrad)" />
       <path d="M60 30 L60 65 A15 15 0 0 1 30 65" fill="none" stroke="white" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round"/>
       <circle cx="65" cy="25" r="5" fill="white" />
    </svg>
);

export const Login: React.FC<LoginProps> = ({ onLogin, users, isCloudConnected, onOpenCloudConfig, siteLogoUrl, siteBgUrl }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUsername = username.trim();
    const foundUser = users.find(
      u => u.username.trim() === cleanUsername && u.password === password && u.role !== 'VIEWER' && u.role !== 'PLAYER'
    );
    if (foundUser) {
        onLogin(foundUser);
    } else {
        setError('Credenciales incorrectas.');
    }
  };

  return (
    <div className={`min-h-screen flex flex-col items-center justify-center relative overflow-hidden p-4 sm:p-6 ${siteBgUrl ? 'voley-app-bg' : 'voley-court-bg'}`}>
      <VolleyballBackdrop siteBgUrl={siteBgUrl} showCourt={!siteBgUrl} />

      <button 
        onClick={onOpenCloudConfig}
        className="absolute top-4 right-4 sm:top-6 sm:right-6 text-slate-400 hover:text-corp-accent transition z-20 p-2"
        title="Configuración de Nube"
      >
        <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
        </svg>
      </button>

      <div className="w-full max-w-md relative z-10 animate-in fade-in slide-in-from-bottom-4 duration-700">
        
        <div className="text-center mb-6 sm:mb-8">
          {siteLogoUrl ? (
            <img
              src={siteLogoUrl}
              alt="Logo"
              className="w-28 h-28 sm:w-32 sm:h-32 mx-auto mb-5 object-contain drop-shadow-[0_12px_28px_rgba(0,0,0,0.5)]"
            />
          ) : (
            <AppLogoLarge />
          )}
          <h1 className="text-2xl font-bold tracking-tight text-white mb-1">Bienvenido a JSport <span className="text-corp-accent">Braccini</span></h1>
          <p className="text-slate-400 text-sm">Sistema de Gestión de Vóley</p>
        </div>

        <div className="bg-corp-panel/70 backdrop-blur-xl border border-sky-200/10 rounded-2xl shadow-2xl p-6 sm:p-8">
            <form onSubmit={handleLogin} className="space-y-4 sm:space-y-5">
            <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-300 uppercase tracking-wide">Usuario</label>
                <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full px-4 py-3 bg-black/30 border border-white/10 rounded-lg text-white text-sm focus:border-corp-accent focus:bg-black/45 focus:ring-1 focus:ring-corp-accent outline-none transition-all placeholder-slate-500"
                    placeholder="Ingrese su ID"
                />
            </div>
            <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-300 uppercase tracking-wide">Contraseña</label>
                <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-4 py-3 bg-black/30 border border-white/10 rounded-lg text-white text-sm focus:border-corp-accent focus:bg-black/45 focus:ring-1 focus:ring-corp-accent outline-none transition-all placeholder-slate-500"
                    placeholder="••••••••"
                />
            </div>

            {error && (
                <div className="bg-red-500/10 border border-red-500/20 text-red-400 p-3 rounded-lg text-xs font-medium text-center">
                {error}
                </div>
            )}

            <button
                type="submit"
                className="w-full bg-corp-accent hover:bg-corp-accent-hover text-white font-bold py-3.5 rounded-lg shadow-lg shadow-blue-500/20 transition-all transform active:scale-[0.98] mt-2 text-sm uppercase tracking-wide min-h-[46px]"
                disabled={!username || !password}
            >
                Iniciar Sesión
            </button>
            </form>
            
             <div className="mt-6 pt-4 border-t border-white/10 flex justify-between items-center text-xs text-slate-400">
                 <div className="flex items-center gap-2">
                     <div className={`w-1.5 h-1.5 rounded-full ${isCloudConnected ? 'bg-green-500' : 'bg-slate-600'}`}></div>
                     <span>{isCloudConnected ? 'Cloud Sync On' : 'Modo Local'}</span>
                 </div>
                 <span>v2.5 Enterprise</span>
            </div>
        </div>
      </div>
    </div>
  );
};
