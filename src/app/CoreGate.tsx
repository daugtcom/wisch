import { useEffect, useState, type ReactNode } from 'react'
import { isCoreLoaded, loadCore } from '../core-wasm'
import { WischMark } from './WischMark'

/** For screens that call the core while rendering: shows them once it is there. */
export function CoreGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>(() => isCoreLoaded() ? 'ready' : 'loading')
  useEffect(() => {
    let mounted = true
    void loadCore().then(
      () => { if (mounted) setState('ready') },
      () => { if (mounted) setState('error') },
    )
    return () => { mounted = false }
  }, [])
  if (state === 'loading') {
    return (
      <div className="loading-screen" role="status" aria-live="polite">
        <span className="loading-mark" aria-hidden="true"><WischMark /></span>
        <p className="loading-text">Loading Wisch…</p>
      </div>
    )
  }
  if (state === 'error') {
    return (
      <div className="loading-screen" role="alert">
        <span className="loading-mark" aria-hidden="true"><WischMark /></span>
        <p className="loading-text">The Wisch core could not be loaded. Please reload the page.</p>
      </div>
    )
  }
  return children
}
