import { firstHeading, locateFrontmatter, parseFrontmatterYaml } from '../core/frontmatter/parse'
import type { Diagnostic } from '../core/frontmatter/types'
import { validateReservedFields } from '../core/frontmatter/validate'
import { markdownToTypst } from '../core/markdown'
import { CLASSIC_THEME, themeToTypst } from '../core/theme'

export interface Problem {
  severity: 'error' | 'warning'
  message: string
  line?: number
}

export interface AnalyzedDocument {
  /** Title, then first heading, then filename. */
  label: string
  /** Frontmatter as written, for the read-only fields summary. */
  fields: Record<string, unknown>
  typst: string
  problems: Problem[]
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
 * The shell's preview pipeline: frontmatter is read for the label and fields,
 * the body goes through the Markdown converter onto the built-in classic theme.
 * Placeholders, profiles and layouts are not applied yet.
 */
export function analyzeDocument(source: string, path: string): AnalyzedDocument {
  const diagnostics: Diagnostic[] = []
  const filename = path.slice(path.lastIndexOf('/') + 1)
  const region = locateFrontmatter(source, diagnostics, filename)
  let fields: Record<string, unknown> = {}
  if (region.hasFrontmatter && region.frontmatterText.trim()) {
    fields = parseFrontmatterYaml(region.frontmatterText, diagnostics, filename).data
  }
  const settings = validateReservedFields(fields, diagnostics, filename)
  const label = settings.title.trim() || firstHeading(region.bodyText) || filename.replace(/\.md$/i, '')

  const markdown = markdownToTypst(region.bodyText)
  const offset = region.bodyStartLine - 1
  const problems: Problem[] = [
    ...diagnostics.map(({ severity, message, line }) => ({ severity, message, line })),
    ...markdown.diagnostics.map(({ severity, message, line }) => ({
      severity, message, line: line === undefined ? undefined : line + offset,
    })),
  ]
  return { label, fields, typst: `${themeToTypst(CLASSIC_THEME)}${SIGNATURES}\n${markdown.typst}\n`, problems }
}

/** A file name for new text: its label, made safe, with `.md`. */
export function fileNameFor(source: string) {
  const { label } = analyzeDocument(source, 'Untitled.md')
  const safe = label.replace(/[\\/:*?"<>|\0]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/^\.+/, '')
  return `${safe || 'Untitled'}.md`
}
