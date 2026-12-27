/**
 * The editor's view of a TypeScript check, for tests of the diagnostic
 * mapping that run without the engine's WASM. The app checks with the engine.
 */
import { analyzeSource } from '../core/agent-commands'
import type { StorageProvider } from '../core/storage'
import type { WorkspaceIndex } from '../core-wasm/workspace'
import { describeAnalysis, previewPathOf } from './preview-source'

export async function analyzeEditorSource(
  provider: StorageProvider,
  index: WorkspaceIndex | undefined,
  path: string,
  source: string,
  locale = 'en',
) {
  const result = await analyzeSource(provider, index, previewPathOf(path), source, null, locale)
  if (!result.ok) throw new Error(result.error.message ?? `The document could not be analysed (${result.error.code}).`)
  const { theme, layout } = result.value
  return describeAnalysis(path, { ...result.value, settings: { ...result.value.settings, theme: theme.id, layout: layout.id } })
}
