import {
  normalizeDocumentPath,
  storageError,
  type AgentResult,
  type CheckedDocument,
  type RenderCallback,
} from '../../core-wasm/agent-commands'
import { readText, type StorageProvider } from '../../storage'
import type { Analysis } from '../../render/engine/workspace'
import { engineWorkspace, livePaths, pdfPreview } from '../render'

export const PREVIEW_IMAGE_WIDTH = 700
export const PREVIEW_MAX_PAGES = 6

/**
 * The agent commands' checker and renderer: the same engine as the editor, so
 * agents see the same problems and get the same PDF. PDF.js paints up to six
 * small JPEG page images for `render_preview`.
 */
export function createAgentEngine(provider: StorageProvider, locale: string) {
  const engine = engineWorkspace(provider, livePaths(provider))

  async function analyze(input: string): Promise<AgentResult<Analysis & CheckedDocument>> {
    const path = await normalizeDocumentPath(input)
    if (!path.ok) return path
    const read = await readText(provider, path.value)
    if (!read.ok) return { ok: false, error: storageError(read.error) }
    const analysis = await engine.analyze({ path: path.value, source: read.value.text, locale }, { keep: true })
    return { ok: true, value: { ...analysis, versionTag: read.value.versionTag } }
  }

  const render: RenderCallback = async analyzed => {
    // The commands pass on what `analyze` returned.
    const { pdf, pageCount } = await engine.render(analyzed as unknown as Analysis, { keep: true })
    const pages = await pdfPreview().pageImages(pdf.slice(), { width: PREVIEW_IMAGE_WIDTH, maxPages: PREVIEW_MAX_PAGES })
    return { pdf, pageCount, pages, warnings: [] }
  }

  return { analyze, render }
}
