import { useCallback, useEffect, useState } from 'react'
import { currentCore, isBlankDate } from '../core-wasm'
import type { WorkspaceIndex } from '../core-wasm/workspace'
import type { EngineWorkspace } from '../render/engine/workspace'
import { describeAnalysis, previewPathOf, type AnalyzedDocument } from './preview-source'

/**
 * Checks `source` with the engine whenever it changes, and again when
 * workspace files change, so profile, theme and layout edits are live. Keeps
 * the previous analysis while the next one runs; `error` says why the current
 * one could not be made.
 */
export function useAnalysis(
  engine: EngineWorkspace,
  index: WorkspaceIndex,
  path: string,
  source: string | undefined,
): { analyzed: AnalyzedDocument | undefined; error: string | undefined; retry(): void } {
  const [analyzed, setAnalyzed] = useState<AnalyzedDocument>()
  const [error, setError] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => {
    setAnalyzed(undefined)
    setError(undefined)
    setAttempt(value => value + 1)
  }, [])

  useEffect(() => {
    if (source === undefined) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const locale = typeof navigator === 'undefined' ? 'en' : navigator.language
    let latest = 0
    const run = async () => {
      const current = ++latest
      try {
        const previewPath = await previewPathOf(path)
        const analysis = await engine.analyze({ path: previewPath, source, locale })
        const described = await describeAnalysis(path, analysis)
        if (cancelled || current !== latest) return
        setAnalyzed(described)
        setError(undefined)
        // Refresh untouched drafts at local midnight, including across DST changes.
        clearTimeout(timer)
        if (await isBlankDate((await currentCore().parseDocument(source, path)).data.date)) {
          const midnight = new Date()
          midnight.setHours(24, 0, 0, 0)
          timer = setTimeout(run, midnight.getTime() - Date.now())
        }
      } catch (failure) {
        if (cancelled || current !== latest) return
        console.warn('Wisch could not analyse the document.', failure)
        setError(failure instanceof Error ? failure.message : String(failure))
      }
    }
    void run()
    const stop = index.onChange((_, changedPath) => {
      // Saving the source or recording an export must not replace the PDF
      // underneath a click. Source edits already trigger the effect above.
      if (changedPath !== path && !changedPath.startsWith('.wisch/')) void run()
    })
    return () => {
      cancelled = true
      clearTimeout(timer)
      stop()
    }
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Retry the same source on request.
  }, [engine, index, path, source, attempt])

  return { analyzed, error, retry }
}
