import React, { Suspense, lazy, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';

const App = lazy(() => import('./App.tsx'));
const VARTransmitter = lazy(() =>
  import('./components/VARTransmitter.tsx').then((m) => ({ default: m.VARTransmitter }))
);

function hasVarQueryParam(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('var') || params.get('var_code') || params.get('transmitter') || params.get('camCode')) return true;
    const hash = window.location.hash || '';
    if (/(?:var|var_code|transmitter|camCode)=/i.test(hash)) return true;
  } catch {}
  return false;
}

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Error inesperado al cargar la pantalla.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: '100vh',
            backgroundColor: '#060913',
            color: '#f8fafc',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            fontFamily: 'system-ui, sans-serif',
          }}
        >
          <div
            style={{
              maxWidth: '380px',
              width: '100%',
              backgroundColor: '#0f172a',
              border: '1px solid rgba(244,63,94,0.45)',
              borderRadius: '20px',
              padding: '24px',
              textAlign: 'center',
            }}
          >
            <h2 style={{ fontSize: '18px', fontWeight: 800, margin: '0 0 8px' }}>
              No se pudo iniciar la vista
            </h2>
            <p style={{ fontSize: '13px', color: '#cbd5e1', margin: '0 0 16px' }}>
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                width: '100%',
                padding: '12px',
                borderRadius: '12px',
                backgroundColor: '#06b6d4',
                color: '#020617',
                fontWeight: 800,
                border: 'none',
                cursor: 'pointer',
              }}
            >
              Reintentar
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const LoadingFallback = () => (
  <div
    style={{
      minHeight: '100vh',
      backgroundColor: '#060913',
      color: '#e2e8f0',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      fontFamily: 'system-ui, sans-serif',
      gap: '12px',
    }}
  >
    <div style={{ fontSize: '32px' }}>📹</div>
    <div style={{ fontSize: '13px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
      Cargando sistema...
    </div>
  </div>
);

const RootEntry: React.FC = () => {
  const [directVarMode, setDirectVarMode] = useState<boolean>(() => hasVarQueryParam());

  if (directVarMode) {
    return (
      <VARTransmitter
        onExit={() => {
          try {
            window.history.replaceState({}, '', window.location.pathname);
          } catch {}
          setDirectVarMode(false);
        }}
      />
    );
  }

  return <App />;
};

createRoot(document.getElementById('root')!).render(
  <RootErrorBoundary>
    <Suspense fallback={<LoadingFallback />}>
      <RootEntry />
    </Suspense>
  </RootErrorBoundary>
);
