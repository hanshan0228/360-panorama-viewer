import { Component, StrictMode, Suspense, lazy, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { initPostHog } from './utils/analytics'

initPostHog(import.meta.env.VITE_POSTHOG_KEY, import.meta.env.VITE_POSTHOG_HOST);

// Share pages are the only route that needs the 3D stack here; keep it out of every
// other page's initial download.
const SharedPanorama = lazy(() => import('./components/commercial/SharePanorama').then(module => ({ default: module.SharedPanorama })))

class BootErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: '24px', color: '#e8eff0', background: '#0b1115', minHeight: '100vh', fontFamily: 'sans-serif' }}>
          <h1 style={{ fontSize: '20px', marginBottom: '12px' }}>360 Panorama Viewer</h1>
          <p style={{ color: '#f87171', marginBottom: '16px' }}>{this.state.error.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid #30484b', background: '#111c22', color: '#9ee6d3', cursor: 'pointer' }}
          >
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const sharedId = window.location.pathname.match(/(?:^|\/)s\/([a-f0-9]{32})\/?$/)?.[1];

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BootErrorBoundary>
      <Suspense fallback={null}>{sharedId ? <SharedPanorama id={sharedId} /> : <App />}</Suspense>
    </BootErrorBoundary>
  </StrictMode>,
)
