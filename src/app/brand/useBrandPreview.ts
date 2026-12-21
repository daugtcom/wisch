import { useEffect, useRef, useState } from 'react'
import type { StorageProvider } from '../../core/storage'
import type { WorkspaceIndex } from '../../core/workspace'
import { analyzeEditorSource, type AnalyzedDocument } from '../preview-source'
import { usePreview, type PreviewState } from '../usePreview'
import { withOverrides, type OverrideContent } from './overlay'
import { SAMPLE_LETTER_PATH } from './sample'

export interface BrandPreview {
  container: React.RefObject<HTMLDivElement | null>
  state: PreviewState
  analyzed: AnalyzedDocument | undefined
}

/**
 * Analyses and renders the Brand area's sample letter through the real
 * pipeline, with the editor's current draft files laid over the workspace
 * provider. Draft changes re-render after a short pause so the preview keeps
 * up with typing; workspace changes re-run immediately.
 */
export function useBrandPreview(
  provider: StorageProvider,
  index: WorkspaceIndex,
  sample: string,
  overrides: Record<string, OverrideContent>,
): BrandPreview {
  const [analyzed, setAnalyzed] = useState<AnalyzedDocument>()
  const firstRun = useRef(true)

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      const overlay = withOverrides(provider, overrides)
      try {
        const result = await analyzeEditorSource(overlay, index, SAMPLE_LETTER_PATH, sample, 'en')
        if (!cancelled) setAnalyzed(result)
      } catch (error) {
        if (!cancelled) console.warn('Wisch could not analyse the sample letter.', error)
      }
    }
    // The first analysis runs right away; draft edits wait a moment.
    let timer: ReturnType<typeof setTimeout> | undefined
    if (firstRun.current) {
      firstRun.current = false
      void run()
    } else {
      timer = setTimeout(() => void run(), 90)
    }
    const stop = index.onChange(() => {
      clearTimeout(timer)
      void run()
    })
    return () => {
      cancelled = true
      clearTimeout(timer)
      stop()
    }
  }, [provider, index, sample, overrides])

  const { container, state } = usePreview(analyzed?.analysis)
  return { container, state, analyzed }
}
