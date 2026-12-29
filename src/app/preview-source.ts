import type { Diagnostic } from '../diagnostics'
import { currentCore, INVALID_LAYOUT_FIELDS_CODE } from '../core-wasm'
import { analyzeSource } from '../core-wasm/agent-commands'
import { classifyFile } from '../core-wasm/workspace'
import type { StorageProvider } from '../storage'
import type { Analysis } from '../render/engine/workspace'
import { placeholderMarks, type PlaceholderMark } from './editor/liquid'
import type { Problem } from './problems'

export type { Problem } from './problems'

/** What a check of a document must report to be shown in the editor. */
export interface CheckedSource {
  source: string
  diagnostics: Diagnostic[]
  blocking: Diagnostic[]
  settings: { theme: string; layout: string }
}

export interface AnalyzedDocument<Check extends CheckedSource = Analysis> {
  /** Title, then first heading, then filename. */
  label: string
  /** The engine's analysis: settings, layout fields, problems and the filled body. */
  analysis: Check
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
 * The engine reserves templates/. A template is previewed as a new root-level
 * document, without creating it or adding a provenance line.
 */
export async function previewPathOf(path: string): Promise<string> {
  return (await classifyFile(path)).kind === 'template' ? path.slice(path.lastIndexOf('/') + 1) : path
}

/** Maps diagnostics of `source`, rendered with `theme` and `layout`, to problems of the editor. */
export async function problemsIn(
  source: string,
  path: string,
  { theme, layout }: { theme: string; layout: string },
  diagnostics: readonly Diagnostic[],
): Promise<Problem[]> {
  const previewPath = await previewPathOf(path)
  const themeFile = `themes/${theme}/theme.json`
  const layoutFile = `layouts/${layout}.typ`

  const toProblem = async (diagnostic: Diagnostic): Promise<Problem> => {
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
      line = await currentCore().frontmatterFieldLine(source, field) ?? undefined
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

  return await Promise.all(diagnostics.map(toProblem))
}

/**
 * The editor's view of a check of `source` as typed (not as saved): maps every
 * diagnostic to a full-source line, a form field or a workspace file for the
 * editor, problems list and status bar.
 */
export async function describeAnalysis<Check extends CheckedSource>(path: string, analysis: Check): Promise<AnalyzedDocument<Check>> {
  const { source, settings, diagnostics, blocking } = analysis
  const label = (await currentCore().parseDocument(source, path.slice(path.lastIndexOf('/') + 1))).label
  return {
    label,
    analysis,
    problems: await problemsIn(source, path, settings, diagnostics),
    blocking: await problemsIn(source, path, settings, blocking),
    // Placeholder diagnostics already carry full-source lines.
    placeholders: placeholderMarks(source, 1, diagnostics.filter(d => d.source === 'placeholder')),
  }
}

/** Checks unsaved editor source through the Rust pipeline, as the editor does. */
export async function analyzeEditorSource(
  provider: StorageProvider,
  _index: unknown,
  path: string,
  source: string,
  locale = 'en',
) {
  const result = await analyzeSource(provider, await previewPathOf(path), source, { browserLocale: locale })
  if (!result.ok) {
    throw new Error(result.error.message ?? `The document could not be analysed (${result.error.code}).`)
  }
  return await describeAnalysis(path, result.value)
}

/** A file name for new text: its label, made safe, with `.md`. */
export async function fileNameFor(source: string) {
  const { label } = await currentCore().parseDocument(source, 'Untitled.md')
  const safe = label.replace(/[\\/:*?"<>|\0]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/^\.+/, '')
  return `${safe || 'Untitled'}.md`
}
