import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { StorageProvider } from '../../storage'
import type { WorkspaceIndex } from '../../core-wasm/workspace'
import { describeAnalysis, type AnalyzedDocument } from '../preview-source'
import { engineWorkspace, indexPaths } from '../render'
import { usePreview, type PreviewState } from '../usePreview'
import { withOverrides, type OverrideContent } from './overlay'
import { SAMPLE_LETTER_PATH } from './sample'

export interface BrandPreview {
  container: React.RefObject<HTMLDivElement | null>
  state: PreviewState
  analyzed: AnalyzedDocument | undefined
}

/** One engine workspace for all drafts, so a newer draft replaces a waiting one. */
function draftWorkspace(provider: StorageProvider, index: WorkspaceIndex) {
  let drafts: Record<string, OverrideContent> = {}
  const engine = engineWorkspace(
    { read: path => withOverrides(provider, drafts).read(path) },
    () => [...new Set([...indexPaths(index)(), ...Object.keys(drafts)])],
  )
  return { engine, use: (next: Record<string, OverrideContent>) => { drafts = next } }
}

/**
 * Checks and typesets the Brand area's sample letter with the engine, with the editor's current draft files laid over the workspace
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
  const [failure, setFailure] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => {
    setAnalyzed(undefined)
    setFailure(undefined)
    setAttempt(value => value + 1)
  }, [])
  const firstRun = useRef(true)
  const drafted = useMemo(() => draftWorkspace(provider, index), [provider, index])
  useEffect(() => {
    let cancelled = false
    const run = async () => {
      drafted.use(overrides)
      if (!cancelled) setFailure(undefined)
      try {
        const analysis = await drafted.engine.analyze({ path: SAMPLE_LETTER_PATH, source: sample, locale: 'en' })
        const described = await describeAnalysis(SAMPLE_LETTER_PATH, analysis)
        if (!cancelled) setAnalyzed(described)
      } catch (error) {
        if (!cancelled) {
          setFailure(error instanceof Error ? error.message : String(error))
          console.warn('Wisch could not analyse the sample letter.', error)
        }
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
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Retry the same sample on request.
  }, [drafted, index, sample, overrides, attempt])

  const { container, state } = usePreview(drafted.engine, analyzed?.analysis, failure, retry)
  return { container, state, analyzed }
}
