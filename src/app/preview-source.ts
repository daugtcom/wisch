import { computeFormulas } from '../core/formulas'
import { parseDocument } from '../core/frontmatter'
import { markdownToTypst } from '../core/markdown'
import { fillPlaceholders } from '../core/placeholders'
import { CLASSIC_THEME, themeToTypst } from '../core/theme'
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
  /** Frontmatter as written, for the read-only fields summary. */
  fields: Record<string, unknown>
  typst: string
  problems: Problem[]
  /** Output placeholders that resolve to a blank or unknown value. */
  placeholders: PlaceholderMark[]
}

export interface AnalyzeOptions {
  profile?: Record<string, unknown> | null
  locale?: string
}

// Stand-in until layouts define signature blocks: a rule to sign on per signer.
const SIGNATURES = `#let wisch-signatures(signers) = grid(
  columns: (1fr,) * calc.max(signers.len(), 1),
  column-gutter: 12mm,
  ..signers.map(s => block(breakable: false)[
    #v(14mm)
    #line(length: 100%, stroke: 0.5pt)
    #if s.name != none [#s.name \\ ]
    #if s.role != none [#s.role \\ ]
    #if s.party != none [#s.party]
  ])
)
`

/**
 * The shell's preview and diagnostics pipeline: frontmatter is parsed, formulas
 * are computed, placeholders are filled and the resulting body is converted to
 * Typst on the built-in classic theme. Problems mirror the export gate:
 * frontmatter, formulas (located on their field line), placeholders, Liquid
 * template errors and Markdown problems, all with full-source line numbers.
 */
export function analyzeDocument(
  source: string,
  path: string,
  options: AnalyzeOptions = {},
): AnalyzedDocument {
  const filename = path.slice(path.lastIndexOf('/') + 1)
  const parsed = parseDocument(source, filename)
  const data = (parsed.data ?? {}) as Record<string, unknown>
  const formulas = computeFormulas(data)
  const computed = formulas.data
  const locale = options.locale ?? 'en'
  const fill = fillPlaceholders(
    parsed.body,
    { data: computed, profile: options.profile ?? null, locale },
    { mode: 'preview' },
  )
  const markdown = markdownToTypst(fill.markdown)
  const bodyOffset = parsed.bodyStartLine - 1
  const frontmatterText = frontmatterTextOf(source)

  const problems: Problem[] = []
  const seen = new Set<string>()
  const push = (severity: Problem['severity'], code: string, message: string, line?: number) => {
    const key = `${severity}\u0000${code}\u0000${line ?? ''}\u0000${message}`
    if (seen.has(key)) return
    seen.add(key)
    problems.push(line === undefined ? { severity, code, message } : { severity, code, message, line })
  }

  for (const diagnostic of parsed.diagnostics) {
    push(diagnostic.severity, diagnostic.code, diagnostic.message, diagnostic.line)
  }
  for (const diagnostic of formulas.diagnostics) {
    const line = frontmatterFieldLine(parsed.yamlDocument, frontmatterText, diagnostic.path)
    push(diagnostic.severity, diagnostic.code, diagnostic.message, line)
  }
  for (const diagnostic of fill.diagnostics) {
    const location = diagnostic.location
    const line = location && 'line' in location ? location.line + bodyOffset : undefined
    push(diagnostic.severity, diagnostic.code, diagnostic.message, line)
  }
  for (const diagnostic of markdown.diagnostics) {
    push(
      diagnostic.severity,
      diagnostic.code,
      diagnostic.message,
      diagnostic.line === undefined ? undefined : diagnostic.line + bodyOffset,
    )
  }

  const label = parsed.label
  const typst = `${themeToTypst(CLASSIC_THEME)}${SIGNATURES}\n${markdown.typst}\n`
  return {
    label,
    fields: data,
    typst,
    problems,
    placeholders: placeholderMarks(source, parsed.bodyStartLine, fill.diagnostics),
  }
}

/** A file name for new text: its label, made safe, with `.md`. */
export function fileNameFor(source: string) {
  const { label } = analyzeDocument(source, 'Untitled.md')
  const safe = label.replace(/[\\/:*?"<>|\0]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/^\.+/, '')
  return `${safe || 'Untitled'}.md`
}
