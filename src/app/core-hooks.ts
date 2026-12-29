/**
 * React helpers for core queries that must be synchronous in render on the
 * hosted WASM build but are asynchronous over the local HTTP core.
 */
import { useEffect, useRef, useState } from 'react'
import { currentCore, type Awaitable } from '../core-wasm'

export interface CoreQueryOptions {
  /** Keep showing the previous result while a newer query runs. */
  keepPrevious?: boolean
}

function sameDeps(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value, index) => Object.is(value, b[index]))
}

/**
 * Runs `query` whenever `deps` change. On the synchronous WASM backend it is
 * computed during render and memoized by `deps` (so object results keep their
 * identity for effects), exactly like the old `useMemo` calls. Over HTTP it is
 * started in an effect and the latest completed value is returned; pass
 * `keepPrevious` to avoid flicker between keystrokes.
 */
export function useCoreQuery<T>(
  deps: readonly unknown[],
  query: () => Awaitable<T>,
  options: CoreQueryOptions = {},
): T | undefined {
  const core = currentCore()
  const sync = core.synchronous === true
  const [state, setState] = useState<{ deps: readonly unknown[]; value: T }>()
  const sequence = useRef(0)
  const lastDeps = useRef<readonly unknown[]>(undefined)

  // Runs after every render (no dependency list); it starts an HTTP query only
  // when the caller's dependencies changed since the last run.
  useEffect(() => {
    if (sync) return
    if (lastDeps.current !== undefined && sameDeps(lastDeps.current, deps)) return
    lastDeps.current = deps
    const current = ++sequence.current
    void Promise.resolve(query()).then(value => {
      if (current !== sequence.current) return
      setState({ deps, value })
    }, error => {
      console.warn('A core query failed.', error)
    })
  })

  useEffect(() => () => {
    sequence.current += 1
    lastDeps.current = undefined
  }, [])

  if (sync) {
    if (state !== undefined && sameDeps(state.deps, deps)) return state.value
    const value = query() as T
    setState({ deps, value })
    return value
  }
  if (!state) return undefined
  if (sameDeps(state.deps, deps)) return state.value
  return options.keepPrevious ? state.value : undefined
}
