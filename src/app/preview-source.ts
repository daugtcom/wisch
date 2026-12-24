import { analyzeSource, type DocumentAnalysis } from '../core/agent-commands'
import type { Diagnostic } from '../core/diagnostics'
import { parseDocument } from '../core/frontmatter'
import { INVALID_LAYOUT_FIELDS_CODE } from '../core/layouts'
import type { StorageProvider } from '../core/storage'
import { classifyFile, type WorkspaceIndex } from '../core/workspace'
import { frontmatterFieldLine, frontmatterTextOf } from './editor/frontmatter-lines'
import { placeholderMarks, type PlaceholderMark } from './editor/liquid'
import type { Problem } from './problems'

export type { Problem } from './problems'

export interface AnalyzedDocument {
  /** Title, then first heading, then filename. */
  label: string
  /** The render pipeline's analysis: settings, layout, computed data and Typst body. */
  analysis: DocumentAnalysis
  /** Every diagnostic, located on full-source lines, fields or workspace files. */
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

// Frontmatter validation diagnostics carry only the filename; their code names the key.
const FRONTMATTER_FIELDS: Record<string, string> = {
  'invalid-profile': 'profile',
  'invalid-layout': 'layout',
  'invalid-locale': 'locale',
  'invalid-locale-type': 'locale',
  'invalid-title': 'title',
  'invalid-date': 'date',
  'invalid-template': 'template',
  'invalid-theme': 'theme',
}

/**
 * The pipeline reserves templates/. A template is previewed as a new root-level
 * document, without creating it or adding a provenance line.
 */
function previewPathOf(path: string) {
  return classifyFile(path).kind === 'template' ? path.slice(path.lastIndexOf('/') + 1) : path
}

/** Maps diagnostics of `source`, rendered with `theme` and `layout`, to problems of the editor. */
export function problemsIn(
  source: string,
  path: string,
  { theme, layout }: { theme: string; layout: string },
  diagnostics: readonly Diagnostic[],
): Problem[] {
  const previewPath = previewPathOf(path)
  const parsed = parseDocument(source, path.slice(path.lastIndexOf('/') + 1))
  const frontmatterText = frontmatterTextOf(source)
  const themeFile = `themes/${theme}/theme.json`
  const layoutFile = `layouts/${layout}.typ`

  const toProblem = (diagnostic: Diagnostic): Problem => {
    const location = diagnostic.location
    const diagnosticSource = diagnostic.source
    let line: number | undefined
    let field: string | undefined = diagnosticSource === 'settings'
      ? SETTING_FIELDS[diagnostic.code]
      : diagnosticSource === 'frontmatter'
        ? FRONTMATTER_FIELDS[diagnostic.code]
        : undefined
    let file: string | undefined
    let fileLine: number | undefined

    if (location && 'line' in location) {
      if (diagnosticSource === 'layout' && diagnostic.code === INVALID_LAYOUT_FIELDS_CODE) {
        // Layout declaration errors are lines in the layout file, not the document.
        file = layoutFile
        fileLine = location.line
      } else {
        line = location.line
      }
    } else if (location && 'field' in location) {
      field = location.field
      if (diagnosticSource === 'theme') file = themeFile
    } else if (location && 'file' in location) {
      if (diagnosticSource === 'frontmatter' && location.file === previewPath && field) {
        // Reserved-field diagnostics carry the document path; locate the key below.
      } else {
        file = location.file
      }
    }

    // Field diagnostics point at the frontmatter key when the document has it;
    // theme fields live in theme.json and profile fields in the profile file.
    const profileField = diagnosticSource === 'layout' && field?.startsWith('profile.') === true
    if (line === undefined && field !== undefined && diagnosticSource !== 'theme' && !profileField) {
      line = frontmatterFieldLine(parsed.yamlDocument, frontmatterText, field)
    }

    const message = location && 'file' in location && !diagnostic.message.includes(location.file)
      ? `${location.file}: ${diagnostic.message}`
      : diagnostic.message
    const problem: Problem = { severity: diagnostic.severity, code: diagnostic.code, source: diagnosticSource, message }
    if (line !== undefined) problem.line = line
    if (field !== undefined) problem.field = field
    if (file !== undefined) problem.file = file
    if (fileLine !== undefined) problem.fileLine = fileLine
    return problem
  }

  return diagnostics.map(toProblem)
}

/**
 * The editor's view of the render pipeline: analyses `source` as typed (not
 * as saved) against the workspace's profiles, themes and layouts, and maps
 * every diagnostic to a full-source line, a form field or a workspace file
 * for the editor, problems list and status bar.
 */
export async function analyzeEditorSource(
  provider: StorageProvider,
  index: WorkspaceIndex | undefined,
  path: string,
  source: string,
  locale = 'en',
): Promise<AnalyzedDocument> {
  const filename = path.slice(path.lastIndexOf('/') + 1)
  const result = await analyzeSource(provider, index, previewPathOf(path), source, null, locale)
  if (!result.ok) throw new Error(result.error.message ?? `The document could not be analysed (${result.error.code}).`)
  const analysis = result.value
  const settings = { theme: analysis.theme.id, layout: analysis.layout.id }

  return {
    label: parseDocument(source, filename).label,
    analysis,
    problems: problemsIn(source, path, settings, analysis.diagnostics),
    blocking: problemsIn(source, path, settings, analysis.blocking),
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
