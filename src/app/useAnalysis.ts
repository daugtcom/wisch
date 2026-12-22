import { useEffect, useState } from 'react'
import type { StorageProvider } from '../core/storage'
import type { WorkspaceIndex } from '../core/workspace'
import { analyzeEditorSource, type AnalyzedDocument } from './preview-source'

/**
 * Analyses `source` with the render pipeline whenever it changes, and again
 * when workspace files change, so profile, theme and layout edits are live.
 * Keeps the previous analysis while the next one runs.
 */
export function useAnalysis(
  provider: StorageProvider,
  index: WorkspaceIndex,
  path: string,
  source: string | undefined,
): AnalyzedDocument | undefined {
  const [analyzed, setAnalyzed] = useState<AnalyzedDocument>()

  useEffect(() => {
    if (source === undefined) return
    let cancelled = false
    const locale = typeof navigator === 'undefined' ? 'en' : navigator.language
    const run = () => analyzeEditorSource(provider, index, path, source, locale).then(
      next => { if (!cancelled) setAnalyzed(next) },
      error => { if (!cancelled) console.warn('Wisch could not analyse the document.', error) },
    )
    void run()
    const stop = index.onChange((_, changedPath) => {
      // Saving the source or recording an export must not replace the PDF
      // underneath a click. Source edits already trigger the effect above.
      if (changedPath !== path && !changedPath.startsWith('.wisch/')) void run()
    })
    return () => {
      cancelled = true
      stop()
    }
  }, [provider, index, path, source])

  return analyzed
}
