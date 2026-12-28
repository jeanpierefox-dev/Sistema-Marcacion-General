import React, { useState } from 'react';

interface StreamGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  matchUrl: string;
  baseUrl?: string;
  matchId?: string;
}

const safeCopyText = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
};

export const StreamGuideModal: React.FC<StreamGuideModalProps> = ({
  isOpen,
  onClose,
  matchUrl,
  baseUrl,
  matchId,
}) => {
  const [activeTab, setActiveTab] = useState<'vmix' | 'pc' | 'mobile'>('vmix');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!isOpen) return null;

  const origin =
    baseUrl ||
    (typeof window !== 'undefined' ? window.location.origin : '');
  const matchSuffix = matchId ? `&view=${encodeURIComponent(matchId)}` : '';

  const vmixOverlayHorizontalUrl = `${origin}/?vmix=overlay${matchSuffix}`;
  const vmixOverlayVerticalUrl = `${origin}/?vmix=overlay&orientation=vertical${matchSuffix}`;
  const vmixOverlayGreenUrl = `${origin}/?vmix=overlay&chroma=green${matchSuffix}`;
  const vmixControlUrl = `${origin}/?vmix=control`;

  const handleCopy = async (key: string, url: string) => {
    await safeCopyText(url);
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2000);
  };

  const renderCopyRow = (
    key: string,
    label: string,
    subtitle: string,
    url: string,
    accentClass: string,
    badge?: string
  ) => {
    const isCopied = copiedKey === key;
    return (
      <div className="bg-slate-800/70 border border-white/10 rounded-xl p-3 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-white font-bold text-sm">{label}</h4>
              {badge && (
                <span className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded ${accentClass}`}>
                  {badge}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => handleCopy(key, url)}
            className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition cursor-pointer ${
              isCopied
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-white/10 hover:bg-white/20 text-white'
            }`}
          >
            {isCopied ? '✓ Copiado' : 'Copiar'}
          </button>
        </div>
        <div className="bg-black/50 px-2.5 py-2 rounded-lg border border-white/10">
          <code className="text-[11px] text-cyan-300 break-all block leading-snug">{url}</code>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div className="bg-slate-900 border border-white/10 rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="bg-gradient-to-r from-blue-700 via-indigo-700 to-purple-700 p-5 sm:p-6">
          <div className="flex justify-between items-center mb-4">
            <h2 className="text-xl sm:text-2xl font-black text-white uppercase italic tracking-wider flex items-center gap-2.5">
              <span>🎥</span>
              <span>Transmitir / vMix</span>
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="text-white/80 hover:text-white hover:bg-white/20 rounded-full p-2 transition cursor-pointer"
              aria-label="Cerrar"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>

          {/* Tabs */}
          <div className="flex gap-1.5 bg-black/25 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setActiveTab('vmix')}
              className={`flex-1 py-2 px-2 rounded-lg text-xs sm:text-sm font-black uppercase tracking-wide transition cursor-pointer ${
                activeTab === 'vmix'
                  ? 'bg-white text-indigo-700 shadow-sm'
                  : 'text-white/75 hover:text-white hover:bg-white/10'
              }`}
            >
              🎥 vMix Profesional
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('pc')}
              className={`flex-1 py-2 px-2 rounded-lg text-xs sm:text-sm font-bold uppercase tracking-wide transition cursor-pointer ${
                activeTab === 'pc'
                  ? 'bg-white text-purple-700 shadow-sm'
                  : 'text-white/75 hover:text-white hover:bg-white/10'
              }`}
            >
              💻 Studio / OBS
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('mobile')}
              className={`flex-1 py-2 px-2 rounded-lg text-xs sm:text-sm font-bold uppercase tracking-wide transition cursor-pointer ${
                activeTab === 'mobile'
                  ? 'bg-white text-purple-700 shadow-sm'
                  : 'text-white/75 hover:text-white hover:bg-white/10'
              }`}
            >
              📱 Móvil
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 text-slate-300">
          {activeTab === 'vmix' && (
            <div className="space-y-4 animate-in fade-in duration-200">
              <div className="bg-blue-500/10 border border-blue-400/25 p-3.5 rounded-xl text-xs sm:text-sm text-blue-100">
                Conecta esta app en <strong>vMix</strong> usando entradas <strong>Web Browser</strong>. El overlay sale con <strong>fondo transparente real (canal alfa)</strong>, sin botones ni inicio de sesión, sincronizado en tiempo real con el panel de control.
              </div>

              <div className="space-y-2.5">
                {renderCopyRow(
                  'vmix-h',
                  'Overlay Transparente Horizontal',
                  'Entrada Web Browser 1920 × 1080 · Sin fondo negro, listo para superponer en Overlay 1–4.',
                  vmixOverlayHorizontalUrl,
                  'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30',
                  'Recomendado'
                )}
                {renderCopyRow(
                  'vmix-v',
                  'Overlay Transparente Vertical',
                  'Entrada Web Browser 1080 × 1920 · Para transmisiones verticales (TikTok / Reels / Shorts).',
                  vmixOverlayVerticalUrl,
                  'bg-cyan-500/20 text-cyan-300 border border-cyan-400/30',
                  'Vertical'
                )}
                {renderCopyRow(
                  'vmix-chroma',
                  'Overlay con Fondo Verde Chroma',
                  'Por si usas Color Key en vez de transparencia alfa.',
                  vmixOverlayGreenUrl,
                  'bg-green-500/20 text-green-300 border border-green-400/30',
                  'Chroma'
                )}
                {renderCopyRow(
                  'vmix-ctrl',
                  'Panel de Control para vMix',
                  'Ábrelo en una entrada Web Browser o segunda pantalla para manejar puntos, desafíos, jugadas y MVP.',
                  vmixControlUrl,
                  'bg-amber-500/20 text-amber-300 border border-amber-400/30',
                  'Control'
                )}
              </div>

              <div className="space-y-3 pt-1">
                <h3 className="text-white font-bold text-sm uppercase tracking-wide border-b border-white/10 pb-2">
                  Configuración rápida en vMix
                </h3>

                <div className="flex gap-3">
                  <div className="w-7 h-7 rounded-full bg-indigo-600 flex items-center justify-center font-black text-white text-xs shrink-0">1</div>
                  <div>
                    <h4 className="text-white font-bold text-sm">Añade el Overlay como Web Browser</h4>
                    <p className="text-xs text-slate-400 mt-0.5">
                      En vMix pulsa <strong>Add Input → Web Browser</strong>, pega la URL del <strong>Overlay Transparente</strong> y pon <strong>1920 × 1080</strong> (o <strong>1080 × 1920</strong> si es vertical).
                    </p>
                  </div>
                </div>

                <div className="flex gap-3">
                  <div className="w-7 h-7 rounded-full bg-indigo-600 flex items-center justify-center font-black text-white text-xs shrink-0">2</div>
                  <div>
                    <h4 className="text-white font-bold text-sm">Activa la capa Overlay (1, 2, 3 o 4)</h4>
                    <p className="text-xs text-slate-400 mt-0.5">
                      El fondo ya es transparente por canal alfa; solo pulsa el botón <strong>1</strong> en la entrada para superponer el marcador sobre tu cámara principal.
                    </p>
                  </div>
                </div>

                <div className="flex gap-3">
                  <div className="w-7 h-7 rounded-full bg-indigo-600 flex items-center justify-center font-black text-white text-xs shrink-0">3</div>
                  <div>
                    <h4 className="text-white font-bold text-sm">Abre el Panel de Control</h4>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Copia la URL del <strong>Panel de Control</strong> y ábrela en otra entrada Web Browser (click derecho → <em>Show</em>) o en un navegador/tablet aparte. Inicia sesión con tu cuenta de mesa o administrador.
                    </p>
                  </div>
                </div>

                <div className="flex gap-3">
                  <div className="w-7 h-7 rounded-full bg-indigo-600 flex items-center justify-center font-black text-white text-xs shrink-0">4</div>
                  <div>
                    <h4 className="text-white font-bold text-sm">Controla todo en vivo</h4>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Cada punto, desafío, rotación, transición, marcador digital o premiación MVP se actualiza al instante en la capa de vMix.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'pc' && (
            <div className="space-y-4 animate-in fade-in duration-200">
              <div className="bg-slate-800/50 p-4 rounded-xl border border-white/5">
                <p className="text-sm">
                  Para transmitir en PC, usa <strong>TikTok Live Studio</strong> o <strong>OBS Studio</strong> con el overlay transparente o fondo verde chroma.
                </p>
              </div>

              <div className="space-y-3">
                {renderCopyRow(
                  'obs-alpha',
                  'URL Overlay Transparente (OBS / Studio)',
                  'Añade una fuente "Navegador" (Browser Source) y pega este enlace.',
                  vmixOverlayHorizontalUrl,
                  'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30',
                  'Horizontal'
                )}
                {renderCopyRow(
                  'obs-vertical',
                  'URL Overlay Vertical (1080 × 1920)',
                  'Ideal para TikTok Live Studio y formatos verticales.',
                  vmixOverlayVerticalUrl,
                  'bg-cyan-500/20 text-cyan-300 border border-cyan-400/30',
                  'Vertical'
                )}
                {renderCopyRow(
                  'obs-current',
                  'URL de la sesión actual',
                  'Enlace directo al partido que estás viendo ahora.',
                  matchUrl,
                  'bg-purple-500/20 text-purple-300 border border-purple-400/30'
                )}
              </div>
            </div>
          )}

          {activeTab === 'mobile' && (
            <div className="space-y-4 animate-in fade-in duration-200">
              <div className="bg-slate-800/50 p-4 rounded-xl border border-white/5">
                <p className="text-sm">
                  ¿No tienes PC? Usa <strong>Prism Live Studio</strong> (gratis) en tu celular para transmitir con el marcador superpuesto.
                </p>
              </div>

              <div className="space-y-3">
                <div className="flex gap-3">
                  <div className="w-7 h-7 rounded-full bg-orange-500 flex items-center justify-center font-bold text-white text-xs shrink-0">1</div>
                  <div>
                    <h4 className="text-white font-bold text-sm">Descarga Prism Live Studio</h4>
                    <p className="text-xs text-slate-400 mt-0.5">Disponible en App Store (iOS) y Google Play (Android).</p>
                  </div>
                </div>
                <div className="flex gap-3">
                  <div className="w-7 h-7 rounded-full bg-orange-500 flex items-center justify-center font-bold text-white text-xs shrink-0">2</div>
                  <div>
                    <h4 className="text-white font-bold text-sm">Conecta tu cuenta</h4>
                    <p className="text-xs text-slate-400 mt-0.5">Vincula TikTok, YouTube o Facebook dentro de la app.</p>
                  </div>
                </div>
                <div className="flex gap-3">
                  <div className="w-7 h-7 rounded-full bg-orange-500 flex items-center justify-center font-bold text-white text-xs shrink-0">3</div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-white font-bold text-sm mb-2">Añade Widget → Web / URL</h4>
                    {renderCopyRow(
                      'mobile-url',
                      'Overlay Vertical Transparente',
                      'Pega esta URL en el widget web de tu móvil.',
                      vmixOverlayVerticalUrl,
                      'bg-orange-500/20 text-orange-300 border border-orange-400/30',
                      'Móvil'
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Tips */}
          <div className="bg-yellow-500/10 border border-yellow-500/20 p-3.5 rounded-xl">
            <h4 className="text-yellow-400 font-bold text-xs uppercase mb-1.5">💡 Consejos para transmisión profesional</h4>
            <ul className="list-disc list-inside text-xs space-y-1 text-yellow-100/80">
              <li>Si ves borde oscuro en vMix, usa la opción <strong>Fondo Verde Chroma</strong> y aplica <em>Color Key</em>.</li>
              <li>En vMix, usa la tasa de fotogramas del proyecto (30 o 60 fps) y evita minimizar la entrada de control si usas pestañas del navegador.</li>
              <li>Conecta ambos equipos (control y PC con vMix) a internet estable (Ethernet o WiFi 5G).</li>
            </ul>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-900 border-t border-white/10 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="bg-white text-slate-950 font-black px-6 py-2 rounded-lg text-sm uppercase tracking-wider hover:bg-slate-200 transition cursor-pointer"
          >
            Entendido
          </button>
        </div>
      </div>
    </div>
  );
};
