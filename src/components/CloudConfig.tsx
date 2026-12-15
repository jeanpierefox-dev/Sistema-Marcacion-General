import React, { useState, useEffect, useRef } from 'react';
import {
  testConnection,
  resetCloudData,
  getCloudSyncStatus,
  getShareableOrigins,
  CloudSyncStatus,
} from '../services/cloud';
import { User } from '../types';
import firebaseConfig from '../../firebase-applet-config.json';

interface CloudConfigProps {
  onClose: () => void;
  onConnected?: () => void;
  currentUser?: User | null;
}

export const CloudConfig: React.FC<CloudConfigProps> = ({ onClose, onConnected, currentUser }) => {
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string; quotaPaused?: boolean } | null>(null);
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>(() => getCloudSyncStatus());
  const [copied, setCopied] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetMessage, setResetMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const isAdmin = currentUser?.role === 'ADMIN';
  const { currentOrigin, sharedOrigin, isDevPreview } = getShareableOrigins();
  const shareableUrl = sharedOrigin || currentOrigin || window.location.origin;

  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;

  useEffect(() => {
    let active = true;
    const refreshStatus = () => {
      if (active) setSyncStatus(getCloudSyncStatus());
    };
    refreshStatus();
    const timer = setInterval(refreshStatus, 1500);

    testConnection().then((res) => {
      if (!active) return;
      setTestResult({
        success: res.success,
        quotaPaused: res.quotaPaused,
        message: res.message || (res.success ? 'Conectado en tiempo real' : 'Error de conexión'),
      });
      refreshStatus();
      if (res.success && onConnectedRef.current) onConnectedRef.current();
    });

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const handleTestConnection = async () => {
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = await testConnection();
      setTestResult({
        success: res.success,
        quotaPaused: res.quotaPaused,
        message: res.message || (res.success ? 'Conexión verificada en tiempo real.' : 'No se pudo conectar.'),
      });
      setSyncStatus(getCloudSyncStatus());
      if (res.success && onConnected) onConnected();
    } catch (err: any) {
      setTestResult({
        success: false,
        message: err.message || 'Error al conectar con la base de datos.',
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleCopyLink = () => {
    navigator.clipboard.writeText(shareableUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleResetData = async () => {
    if (!isAdmin) return;
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }

    setIsResetting(true);
    setResetMessage(null);
    try {
      await resetCloudData([{ id: 'admin', username: 'admin', password: '1234', role: 'ADMIN' }]);
      setConfirmReset(false);
      setResetMessage({
        ok: true,
        text: 'Datos restablecidos correctamente (usuario admin / 1234).',
      });
    } catch (e: any) {
      setResetMessage({
        ok: false,
        text: 'Error al restablecer: ' + (e?.message || 'Error desconocido'),
      });
    } finally {
      setIsResetting(false);
    }
  };

  const quotaPaused = syncStatus.firestoreQuotaPaused || Boolean(testResult?.quotaPaused);

  return (
    <div className="fixed inset-0 bg-black/85 z-[100] flex items-center justify-center p-4 backdrop-blur-md">
      <div className="bg-corp-panel border border-white/10 rounded-2xl shadow-2xl p-6 md:p-8 w-full max-w-lg max-h-[90vh] overflow-y-auto relative animate-in fade-in zoom-in-95 duration-200">

        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-white/10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-xl">
              ☁️
            </div>
            <div>
              <h2 className="text-lg font-bold text-white tracking-wide">Sincronización en Tiempo Real</h2>
              <p className="text-xs text-slate-400">WebSocket directo entre dispositivos + Cloud Firestore</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-2 rounded-lg hover:bg-white/5 transition"
            aria-label="Cerrar"
          >
            ✕
          </button>
        </div>

        {/* Cloud & WebSocket Status Card */}
        <div className="my-5 p-4 rounded-xl bg-black/30 border border-white/5 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Canal en Vivo (WebSocket)</span>
            <div
              className={`flex items-center gap-2 px-2.5 py-1 rounded-full border text-xs font-medium ${
                syncStatus.wsConnected
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  syncStatus.wsConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                }`}
              ></span>
              {syncStatus.wsConnected ? 'WebSocket Conectado' : 'Reconectando / Respaldo HTTP'}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs font-mono pt-1">
            <div className="bg-white/5 p-2.5 rounded-lg border border-white/5">
              <div className="text-[10px] text-slate-500 uppercase font-sans font-bold">Proyecto</div>
              <div className="text-slate-200 truncate font-semibold" title={firebaseConfig.projectId}>
                {firebaseConfig.projectId}
              </div>
            </div>
            <div className="bg-white/5 p-2.5 rounded-lg border border-white/5">
              <div className="text-[10px] text-slate-500 uppercase font-sans font-bold">Nube Firestore</div>
              <div className={`truncate font-semibold ${quotaPaused ? 'text-amber-300' : 'text-emerald-300'}`}>
                {quotaPaused ? 'Cuota Diaria Alcanzada' : 'Activa (Lectura y Escritura)'}
              </div>
            </div>
          </div>

          {quotaPaused && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 space-y-1.5 leading-relaxed">
              <div className="font-bold text-amber-300">⚠️ Límite diario de escrituras gratuitas en Firestore alcanzado</div>
              <p>
                La cuota gratuita diaria se reinicia automáticamente a la medianoche (hora del Pacífico). Mientras tanto, la sincronización en vivo entre dispositivos sigue funcionando al instante por el canal WebSocket del servidor.
              </p>
              <a
                href={syncStatus.upgradeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block text-blue-300 hover:text-blue-200 underline font-semibold"
              >
                Ver o actualizar cuota en Firebase Console →
              </a>
            </div>
          )}

          {testResult && (
            <div
              className={`p-3 rounded-lg text-xs font-medium flex items-center gap-2 ${
                testResult.success
                  ? testResult.quotaPaused
                    ? 'bg-amber-500/10 border border-amber-500/20 text-amber-200'
                    : 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-300'
                  : 'bg-rose-500/10 border border-rose-500/20 text-rose-300'
              }`}
            >
              <span>{testResult.success ? (testResult.quotaPaused ? '⚠️' : '✓') : '⚠️'}</span>
              <span>{testResult.message}</span>
            </div>
          )}

          <button
            onClick={handleTestConnection}
            disabled={isTesting}
            className="w-full py-2.5 px-4 bg-white/5 hover:bg-white/10 active:scale-[0.99] border border-white/10 rounded-lg text-xs font-semibold text-slate-200 transition flex items-center justify-center gap-2"
          >
            {isTesting ? (
              <>
                <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                <span>Comprobando conexión...</span>
              </>
            ) : (
              <>
                <span>🔄</span>
                <span>Probar Conexión</span>
              </>
            )}
          </button>
        </div>

        {/* Multi-Device Connection Section */}
        <div className="space-y-3 pt-2">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <span>📱</span>
            <h3>Ingresar desde otros dispositivos</h3>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            Abre este mismo enlace en cada teléfono, tableta o computadora (árbitro, mesa de control, TV/OBS o público) para mantener los puntos, rotaciones y torneos sincronizados al instante:
          </p>

          <div className="flex gap-2">
            <input
              readOnly
              value={shareableUrl}
              className="flex-1 bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-blue-300 select-all outline-none focus:border-corp-accent"
            />
            <button
              onClick={handleCopyLink}
              className={`px-4 py-2 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                copied
                  ? 'bg-emerald-600 text-white'
                  : 'bg-corp-accent hover:bg-corp-accent-hover text-white shadow-md'
              }`}
            >
              <span>{copied ? '✓ Copiado' : 'Copiar'}</span>
            </button>
          </div>

          {isDevPreview && (
            <p className="text-[11px] text-slate-400">
              Nota: Estás en vista previa de desarrollo; el enlace copiado apunta a la URL compartida pública para que otros dispositivos puedan abrirlo sin cuenta de desarrollador.
            </p>
          )}

          <div className="bg-blue-500/10 border border-blue-500/20 rounded-xl p-3.5 space-y-2 text-xs text-slate-300">
            <div className="font-semibold text-blue-400 flex items-center gap-1.5">
              <span>💡</span>
              <span>Acceso para cada rol:</span>
            </div>
            <ul className="space-y-1 pl-4 list-disc text-slate-300">
              <li><strong>Administrador / Mesa:</strong> Inicia sesión con <code className="bg-black/30 px-1 py-0.5 rounded text-blue-300">admin</code> / <code className="bg-black/30 px-1 py-0.5 rounded text-blue-300">1234</code> para crear torneos y controlar el partido.</li>
              <li><strong>Árbitro en Cancha:</strong> Inicia sesión con la cuenta de árbitro asignada para marcar puntos y cambios desde el móvil.</li>
              <li><strong>Cámara VAR Móvil:</strong> En la pantalla de login pulsa "Conectar Celular (Cámara VAR)".</li>
              <li><strong>Espectador / TV OBS:</strong> Abre el link para ver la transmisión o marcador en vivo sin necesidad de login.</li>
            </ul>
          </div>
        </div>

        {/* Admin Danger Zone */}
        {isAdmin && (
          <div className="mt-6 pt-4 border-t border-white/10 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-slate-300">Zona de Administración</div>
                <div className="text-[11px] text-slate-500">Reiniciar datos del torneo en la nube</div>
              </div>
              <div className="flex items-center gap-2">
                {confirmReset && (
                  <button
                    onClick={() => setConfirmReset(false)}
                    disabled={isResetting}
                    className="px-2.5 py-1.5 bg-white/5 hover:bg-white/10 text-slate-300 rounded-lg text-xs font-semibold transition"
                  >
                    Cancelar
                  </button>
                )}
                <button
                  onClick={handleResetData}
                  disabled={isResetting}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                    confirmReset
                      ? 'bg-rose-600 hover:bg-rose-500 text-white border-rose-400'
                      : 'bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border-rose-500/30'
                  }`}
                >
                  {isResetting ? 'Reiniciando...' : confirmReset ? 'Confirmar Reinicio' : 'Restablecer Nube'}
                </button>
              </div>
            </div>
            {resetMessage && (
              <div
                className={`p-2.5 rounded-lg text-xs ${
                  resetMessage.ok
                    ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-300'
                    : 'bg-rose-500/10 border border-rose-500/20 text-rose-300'
                }`}
              >
                {resetMessage.text}
              </div>
            )}
          </div>
        )}

        <div className="mt-6 text-center">
          <button
            onClick={onClose}
            className="w-full py-3 bg-white/10 hover:bg-white/15 text-white font-bold rounded-lg text-xs uppercase tracking-wider transition"
          >
            Listo / Continuar
          </button>
        </div>

      </div>
    </div>
  );
};
