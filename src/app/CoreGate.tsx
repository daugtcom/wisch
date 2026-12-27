import { useEffect, useState, type ReactNode } from 'react'
import { isCoreLoaded, loadCore } from '../core-wasm'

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
  if (state === 'loading') return <p>Loading Wisch…</p>
  if (state === 'error') return <p role="alert">The Wisch core could not be loaded. Please reload the page.</p>
  return children
}
