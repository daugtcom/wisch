import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseDocument } from '../frontmatter'
import { markdownToTypst } from '../markdown'
import { parseTheme } from '../theme/schema'
import {
  canExport,
  collect,
  DIAGNOSTIC_CODES,
  fromFrontmatter,
  fromMarkdown,
  fromTheme,
  fromWorkspace,
  getDiagnosticInfo,
  isBlocking,
  type Diagnostic,
  type DiagnosticSource,
} from './index'

describe('adapters', () => {
  it('adapts frontmatter diagnostics with line or file locations', () => {
    const diagnostics = fromFrontmatter([
      {
        severity: 'error',
        code: 'malformed-yaml',
        message: 'bad yaml',
        line: 3,
        path: 'doc.md',
      },
      {
        severity: 'error',
        code: 'invalid-date',
        message: 'bad date',
        path: 'doc.md',
      },
    ])

    expect(diagnostics).toEqual([
      {
        severity: 'error',
        code: 'malformed-yaml',
        message: 'bad yaml',
        source: 'frontmatter',
        location: { line: 3 },
      },
      {
        severity: 'error',
        code: 'invalid-date',
        message: 'bad date',
        source: 'frontmatter',
        location: { file: 'doc.md' },
      },
    ])
  })

  it('adapts markdown diagnostics and adds the body start line offset', () => {
    const diagnostics = fromMarkdown(
      [
        { severity: 'warning', code: 'raw-html', message: 'html', line: 1 },
        { severity: 'error', code: 'broken-reference', message: 'ref', line: 4 },
      ],
      5,
    )

    expect(diagnostics).toEqual([
      {
        severity: 'warning',
        code: 'raw-html',
        message: 'html',
        source: 'markdown',
        location: { line: 5 },
      },
      {
        severity: 'error',
        code: 'broken-reference',
        message: 'ref',
        source: 'markdown',
        location: { line: 8 },
      },
    ])
  })

  it('offsets markdown line numbers by the parsed frontmatter body start line', () => {
    const parsed = parseDocument('---\ntitle: Offer\n---\n# Heading\n<div>raw</div>\n', 'doc.md')
    const markdown = markdownToTypst(parsed.body)
    const rawHtml = markdown.diagnostics.find(d => d.code === 'raw-html')
    expect(rawHtml?.line).toBe(2)

    const adapted = fromMarkdown([rawHtml!], parsed.bodyStartLine)
    expect(adapted[0].location).toEqual({ line: 5 })
  })

  it('adapts theme diagnostics; empty path means the theme file', () => {
    const parsed = parseTheme({
      name: 'Bad',
      colors: { accent: 'red' },
    })
    const diagnostics = fromTheme(parsed.diagnostics)
    const color = diagnostics.find(d => d.code === 'invalid-color')
    expect(color).toMatchObject({
      severity: 'error',
      code: 'invalid-color',
      source: 'theme',
      location: { field: 'colors.accent' },
    })

    const root = fromTheme([{ severity: 'error', code: 'invalid-theme', message: 'bad', path: '' }])
    expect(root[0]).toMatchObject({
      source: 'theme',
      location: { file: 'theme.json' },
    })
  })

  it('adapts workspace diagnostics and keeps suggestions', () => {
    const diagnostics = fromWorkspace([
      {
        severity: 'error',
        code: 'missing-profile',
        message: "No profile named 'daugt'.",
        suggestion: 'daugt-gmbh',
      },
      {
        severity: 'error',
        code: 'invalid-workspace-settings',
        message: 'wisch.json is not valid JSON.',
      },
    ])

    expect(diagnostics).toEqual([
      {
        severity: 'error',
        code: 'missing-profile',
        message: "No profile named 'daugt'.",
        source: 'workspace',
        suggestion: 'daugt-gmbh',
      },
      {
        severity: 'error',
        code: 'invalid-workspace-settings',
        message: 'wisch.json is not valid JSON.',
        source: 'workspace',
      },
    ])
  })
})

describe('collect', () => {
  const diagnostic = (overrides: Partial<Diagnostic>): Diagnostic => ({
    severity: 'error',
    code: 'formula-syntax',
    message: 'bad formula',
    source: 'formula',
    ...overrides,
  })

  it('removes identical duplicates across lists', () => {
    const shared = diagnostic({ location: { line: 2 } })
    const result = collect([shared], [shared, diagnostic({ location: { line: 2 } })])
    expect(result).toHaveLength(1)
  })

  it('keeps diagnostics that differ only in location or suggestion', () => {
    const result = collect([
      diagnostic({ location: { line: 2 } }),
      diagnostic({ location: { line: 3 } }),
      diagnostic({ location: { line: 2 }, suggestion: 'try this' }),
    ])
    expect(result).toHaveLength(3)
  })

  it('sorts errors before warnings, then by location', () => {
    const result = collect(
      [diagnostic({ severity: 'warning', code: 'raw-html', source: 'markdown', location: { line: 1 } })],
      [
        diagnostic({ location: { line: 9 } }),
        diagnostic({ location: { line: 3 } }),
        diagnostic({ location: { field: 'total' }, code: 'formula-unknown-field' }),
        diagnostic({ location: { line: 2 } }),
      ],
    )

    expect(result.map(d => [d.severity, d.location])).toEqual([
      ['error', { line: 2 }],
      ['error', { line: 3 }],
      ['error', { line: 9 }],
      ['error', { field: 'total' }],
      ['warning', { line: 1 }],
    ])
  })
})

describe('canExport', () => {
  const warning: Diagnostic = {
    severity: 'warning',
    code: 'raw-html',
    message: 'Raw HTML',
    source: 'markdown',
    location: { line: 1 },
  }
  const error: Diagnostic = {
    severity: 'error',
    code: 'broken-reference',
    message: 'Missing reference',
    source: 'markdown',
    location: { line: 3 },
  }

  it('allows export with warnings only', () => {
    expect(canExport([warning])).toEqual({ ok: true })
    expect(canExport([])).toEqual({ ok: true })
  })

  it('blocks export and lists every blocking error', () => {
    const second: Diagnostic = {
      severity: 'error',
      code: 'missing-required-field',
      message: 'Missing recipient',
      source: 'layout',
      location: { field: 'recipient' },
    }
    const result = canExport([warning, error, second])
    expect(result).toEqual({ ok: false, blocking: [error, second] })
  })

  it('treats unknown codes as blocking only when severity is error', () => {
    const unknownError: Diagnostic = {
      severity: 'error',
      code: 'not-in-registry',
      message: 'unknown',
      source: 'workspace',
    }
    const unknownWarning: Diagnostic = { ...unknownError, severity: 'warning' }
    expect(isBlocking(unknownError)).toBe(true)
    expect(isBlocking(unknownWarning)).toBe(false)
    expect(canExport([unknownWarning])).toEqual({ ok: true })
    expect(canExport([unknownError])).toEqual({ ok: false, blocking: [unknownError] })
  })

  it('supports a diagnostic from every source', () => {
    const sources: DiagnosticSource[] = [
      'frontmatter',
      'settings',
      'formula',
      'placeholder',
      'markdown',
      'layout',
      'theme',
      'media',
      'workspace',
    ]
    const oneOfEach = sources.map(
      (source): Diagnostic => ({
        severity: source === 'markdown' ? 'warning' : 'error',
        code: source === 'markdown' ? 'raw-html' : 'unknown-source-check',
        message: source,
        source,
        location: { line: 1 },
      }),
    )
    const result = canExport(oneOfEach)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.blocking).toHaveLength(8)
  })
})

describe('DIAGNOSTIC_CODES', () => {
  it('includes the codes implied by the specs and existing modules', () => {
    const required = [
      'missing-closing-frontmatter',
      'empty-frontmatter',
      'malformed-yaml',
      'frontmatter-not-mapping',
      'invalid-profile',
      'invalid-theme',
      'invalid-layout',
      'invalid-locale-type',
      'invalid-locale',
      'invalid-title',
      'invalid-date',
      'invalid-template',
      'missing-name',
      'invalid-name',
      'invalid-logo',
      'invalid-color',
      'invalid-font',
      'invalid-font-file',
      'invalid-size',
      'invalid-spacing',
      'invalid-type',
      'invalid-workspace-settings',
      'missing-profile',
      'missing-theme',
      'missing-layout',
      'missing-template',
      'formula-syntax',
      'formula-unknown-field',
      'formula-not-a-number',
      'formula-cycle',
      'formula-division-by-zero',
      'formula-unknown-function',
      'formula-bad-arguments',
      'blank-placeholder',
      'unknown-placeholder',
      'missing-required-field',
      'wrong-field-type',
      'missing-media',
      'missing-font',
      'remote-media',
      'broken-reference',
      'duplicate-label',
      'raw-html',
      'unknown-directive',
    ]
    for (const code of required) {
      expect(getDiagnosticInfo(code), code).toBeDefined()
    }
  })

  it('marks exactly the error codes as blocking export', () => {
    for (const [code, info] of Object.entries(DIAGNOSTIC_CODES)) {
      expect(info.blocksExport, code).toBe(info.severity === 'error')
    }
  })

  it('documents every code in docs/spec/diagnostics.md', () => {
    const docs = readFileSync(
      new URL('../../../docs/spec/diagnostics.md', import.meta.url),
      'utf8',
    )
    for (const code of Object.keys(DIAGNOSTIC_CODES)) {
      expect(docs, `missing docs for ${code}`).toContain(`\`${code}\``)
    }
  })
})
