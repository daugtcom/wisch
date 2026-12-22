import { analyzeSource, type DocumentAnalysis } from '../core/agent-commands'
import type { Diagnostic } from '../core/diagnostics'
import { parseDocument } from '../core/frontmatter'
import type { StorageProvider } from '../core/storage'
import type { WorkspaceIndex } from '../core/workspace'
import { frontmatterFieldLine, frontmatterTextOf } from './editor/frontmatter-lines'
import { placeholderMarks, type PlaceholderMark } from './editor/liquid'

export interface Problem {
  severity: 'error' | 'warning'
  message: string
  line?: number
  code?: string
}

export interface AnalyzedDocument {
  /** Title, then first heading, then filename. */
  label: string
  /** The render pipeline's analysis: settings, layout, computed data and Typst body. */
  analysis: DocumentAnalysis
  /** Every diagnostic, located on full-source lines where possible. */
  problems: Problem[]
  /** Errors that block PDF export. */
  blocking: Problem[]
  /** Output placeholders that resolve to a blank or unknown value. */
  placeholders: PlaceholderMark[]
}

// Settings problems point at the frontmatter key that selects them.
const SETTING_FIELDS: Record<string, string> = {
  'missing-profile': 'profile',
  'missing-theme': 'theme',
  'missing-layout': 'layout',
  'invalid-locale': 'locale',
}

/**
 * The editor's view of the render pipeline: analyses `source` as typed (not
 * as saved) against the workspace's profiles, themes and layouts, and maps
 * every diagnostic to a full-source line for the editor and status bar.
 */
export async function analyzeEditorSource(
  provider: StorageProvider,
  index: WorkspaceIndex | undefined,
  path: string,
  source: string,
  locale = 'en',
): Promise<AnalyzedDocument> {
  const result = await analyzeSource(provider, index, path, source, null, locale)
  if (!result.ok) throw new Error(result.error.message ?? `The document could not be analysed (${result.error.code}).`)
  const analysis = result.value
  const parsed = parseDocument(source, path.slice(path.lastIndexOf('/') + 1))
  const frontmatterText = frontmatterTextOf(source)

  const toProblem = (diagnostic: Diagnostic): Problem => {
    const location = diagnostic.location
    let line: number | undefined
    let field: string | undefined = SETTING_FIELDS[diagnostic.code]
    if (location && 'line' in location) line = location.line
    else if (location && 'field' in location) field = location.field
    if (line === undefined && field !== undefined) {
      line = frontmatterFieldLine(parsed.yamlDocument, frontmatterText, field)
    }
    const message = location && 'file' in location && !diagnostic.message.includes(location.file)
      ? `${location.file}: ${diagnostic.message}`
      : diagnostic.message
    return line === undefined
      ? { severity: diagnostic.severity, code: diagnostic.code, message }
      : { severity: diagnostic.severity, code: diagnostic.code, message, line }
  }

  return {
    label: parsed.label,
    analysis,
    problems: analysis.diagnostics.map(toProblem),
    blocking: analysis.blocking.map(toProblem),
    // Placeholder diagnostics already carry full-source lines.
    placeholders: placeholderMarks(source, 1, analysis.diagnostics.filter(d => d.source === 'placeholder')),
  }
}

/** A file name for new text: its label, made safe, with `.md`. */
export function fileNameFor(source: string) {
  const { label } = parseDocument(source, 'Untitled.md')
  const safe = label.replace(/[\\/:*?"<>|\0]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/^\.+/, '')
  return `${safe || 'Untitled'}.md`
}
