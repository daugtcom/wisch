import { beforeEach, describe, expect, it } from 'vitest'
import { installCore, loadCore, markdownToHtml } from '.'
import type { Core } from './index'

type Sync<T> = T extends Promise<infer U> ? U : T
type SyncCore = {
  [K in keyof Core]: Core[K] extends (...args: infer A) => infer R ? (...args: A) => Sync<R> : never
}

describe('core-wasm facade', () => {
  let core: SyncCore
  let raw: Core

  beforeEach(async () => {
    raw = await loadCore()
    core = raw as unknown as SyncCore
  })

  it('routes app-facing calls through the installed backend', async () => {
    const replacement: Core = { ...raw, markdownToHtml: () => '<p>replacement</p>' }
    try {
      installCore(replacement)
      expect(await loadCore()).toBe(replacement)
      expect(markdownToHtml('ignored')).toBe('<p>replacement</p>')
    } finally {
      installCore(raw)
    }
  })

  describe('workspaceIdentity', () => {
    it('returns a workspace identity', () => {
      const parts = [
        [1, 2, 3],
        [4, 5, 6],
      ]
      expect(core.workspaceIdentity(parts)).toBeDefined()
    })
  })

  describe('computeFormulas', () => {
    it('computes formulas on valid JSON data', () => {
      const data = { items: [{ amount: 10 }, { amount: 20 }], total: '=sum(items, amount)' }
      const result = core.computeFormulas(data)
      expect(result.data.total).toBe(30)
      expect(result.diagnostics).toEqual([])
    })

    it('reports diagnostics for invalid formulas', () => {
      const data = { total: '=missing + 1' }
      const result = core.computeFormulas(data)
      expect(result.diagnostics).toHaveLength(1)
      expect(result.diagnostics[0].code).toBe('formula-unknown-field')
      expect(result.diagnostics[0].path).toBe('total')
    })

    it('computes nested formulas', () => {
      const data = {
        items: [
          { price: 10, quantity: 2 },
          { price: 5, quantity: 3 },
        ],
        total: '=sum(items, quantity * price)',
      }
      const result = core.computeFormulas(data)
      expect(result.data.total).toBe(35)
    })

    it('computes decimal arithmetic exactly', () => {
      const { data, diagnostics } = core.computeFormulas({ total: '=0.1 + 0.2' })
      expect(diagnostics).toEqual([])
      expect(data.total).toBe(0.3)
    })

    it('computes the spec invoice example', () => {
      const input = {
        items: [{ description: 'Website redesign', quantity: 24, unit_price: 150 }],
        tax_rate: 20,
        subtotal: '=sum(items, quantity * unit_price)',
        tax: '=round(subtotal * tax_rate / 100, 2)',
        total: '=subtotal + tax',
      }
      const { data, diagnostics } = core.computeFormulas(input)
      expect(diagnostics).toEqual([])
      expect(data.subtotal).toBe(3600)
      expect(data.tax).toBe(720)
      expect(data.total).toBe(4320)
    })
  })

  describe('markdownToHtml', () => {
    it('converts markdown to html', () => {
      const html = core.markdownToHtml('# Header\n\nText')
      expect(html).toContain('<h1>Header</h1>')
      expect(html).toContain('<p>Text</p>')
    })

    it('escapes code blocks', () => {
      const html = core.markdownToHtml('```\nconst x = 1\n```')
      expect(html).toContain('<pre><code>const x = 1</code></pre>')
    })
  })

  describe('markdownToTypst', () => {
    it('returns typst, diagnostics and lineMap', () => {
      const result = core.markdownToTypst('# Header\n\nText')
      expect(result.typst).toContain('Header')
      expect(result.diagnostics).toEqual([])
      expect(Object.keys(result.lineMap).length).toBeGreaterThan(0)
    })

    it('maps an empty document to an empty lineMap', () => {
      const result = core.markdownToTypst('')
      expect(result.typst).toBe('')
      expect(result.diagnostics).toEqual([])
      expect(result.lineMap).toEqual({})
    })
  })

  describe('parseLayoutFields', () => {
    it('serves built-in layout sources from the core', () => {
      expect(core.builtinLayoutIds()).toContain('letter')
      const source = core.builtinLayoutSource('letter')
      expect(source).toBeTruthy()
      expect(core.parseLayoutFields(source!).diagnostics).toEqual([])
      expect(core.builtinLayoutSource('missing')).toBeNull()
    })
    it('parses a declaration block', () => {
      const source = [
        '// ---',
        '// fields:',
        '//   recipient.name: { type: string, required: true }',
        '// ---',
        '= "body"',
      ].join('\n')
      const result = core.parseLayoutFields(source)
      expect(result.declaration).toHaveProperty('fields')
      expect(result.declaration).toHaveProperty('profile')
      expect(result.diagnostics).toEqual([])
    })

    it('returns diagnostics for an unclosed block', () => {
      const source = ['// ---', '// fields:', '//   a: string', '#pagebreak()'].join('\n')
      const result = core.parseLayoutFields(source)
      expect(result.diagnostics.length).toBeGreaterThan(0)
      expect(result.diagnostics[0].code).toBe('invalid-layout-fields')
    })
  })

  describe('validateAgainstLayout', () => {
    it('reports no problems for matching data', () => {
      const declaration = { fields: { name: { type: 'string' as const, required: true } }, profile: {} }
      const data = { name: 'Test' }
      const result = core.validateAgainstLayout(declaration, data, {})
      expect(Array.isArray(result)).toBe(true)
      expect(result).toHaveLength(0)
    })

    it('reports missing required fields', () => {
      const declaration = { fields: { name: { type: 'string' as const, required: true } }, profile: {} }
      const result = core.validateAgainstLayout(declaration, {}, {})
      expect(result.length).toBeGreaterThan(0)
      expect(result[0].code).toBe('missing-required-field')
    })
  })

  describe('validateProfile', () => {
    it('returns no problems for missing optional fields and valid values', () => {
      expect(core.validateProfile({ name: 'Daugt', bank: 'old text' })).toEqual([])
      expect(core.validateProfile({
        vat_id: 'ATU12345678',
        iban: 'AT61 1904 3002 3457 3201',
        bic: 'DEUTDEFF500',
      })).toEqual([])
    })

    it('reports invalid IBAN, BIC and VAT ID with clear messages', () => {
      const problems = core.validateProfile({
        iban: 'AT611904300234573202',
        bic: 'BAD',
        vat_id: 'ATU123',
      })
      expect(problems.map(problem => problem.path).sort()).toEqual(['bic', 'iban', 'vat_id'])
      expect(problems.find(problem => problem.path === 'iban')?.message).toContain('Invalid IBAN')
      expect(problems.find(problem => problem.path === 'bic')?.message).toContain('Invalid BIC')
      expect(problems.find(problem => problem.path === 'vat_id')?.message).toContain('Invalid VAT ID')
    })
  })

  describe('isCalendarDate', () => {
    it('accepts valid dates', () => {
      expect(core.isCalendarDate('2024-01-01')).toBe(true)
      expect(core.isCalendarDate('2024-12-31')).toBe(true)
      expect(core.isCalendarDate('2024-02-29')).toBe(true)
    })

    it('rejects invalid dates', () => {
      expect(core.isCalendarDate('2024-13-01')).toBe(false)
      expect(core.isCalendarDate('2024-02-30')).toBe(false)
      expect(core.isCalendarDate('2023-02-29')).toBe(false)
      expect(core.isCalendarDate('not-a-date')).toBe(false)
    })

    it('rejects non-string values', () => {
      expect(core.isCalendarDate(123)).toBe(false)
      expect(core.isCalendarDate(null)).toBe(false)
    })
  })

  describe('isBlankDate', () => {
    it('is true for empty and whitespace strings', () => {
      expect(core.isBlankDate('')).toBe(true)
      expect(core.isBlankDate('   ')).toBe(true)
    })

    it('is false for non-empty strings', () => {
      expect(core.isBlankDate('test')).toBe(false)
      expect(core.isBlankDate('2024-01-01')).toBe(false)
    })

    it('is true for null/undefined', () => {
      expect(core.isBlankDate(null)).toBe(true)
      expect(core.isBlankDate(undefined)).toBe(true)
    })
  })

  describe('withDocumentDates', () => {
    it('keeps a valid date and adds currentDate', () => {
      const data = { date: '2024-01-01' }
      const result = core.withDocumentDates(data, '2024-06-15')
      expect(result.date).toBe('2024-01-01')
      expect(result.currentDate).toBe('2024-01-01')
    })

    it('fills a blank date with today', () => {
      const result = core.withDocumentDates({ date: '' }, '2024-06-15')
      expect(result.date).toBe('2024-06-15')
      expect(result.currentDate).toBe('2024-06-15')
    })
  })

  describe('paper formats', () => {
    it('returns the formats', () => {
      expect(core.paperFormats()).toEqual(['a4', 'letter'])
      expect(core.isPaperFormat('a4')).toBe(true)
      expect(core.isPaperFormat('letter')).toBe(true)
      expect(core.isPaperFormat('a5')).toBe(false)
    })

    it('returns typst names', () => {
      expect(core.typstPaper('a4')).toBe('a4')
      expect(core.typstPaper('letter')).toBe('us-letter')
    })
  })

  describe('defaultTheme', () => {
    it('returns the default theme object', () => {
      const result = core.defaultTheme()
      expect(result.name).toBe('Untitled')
      expect(result.colors.text).toBe('#1a1a1a')
      expect(result.fonts.body).toBe('Inter')
    })
  })

  describe('parseTheme', () => {
    it('parses a valid theme', () => {
      const source = { name: 'Custom', colors: { text: '#000000' } }
      const result = core.parseTheme(source)
      expect(result.theme.name).toBe('Custom')
      expect(result.theme.colors.text).toBe('#000000')
      expect(result.diagnostics).toEqual([])
    })

    it('reports diagnostics for invalid colors', () => {
      const source = { name: 'Custom', colors: { text: 'not-a-color' } }
      const result = core.parseTheme(source)
      expect(result.theme.colors.text).toBe('#1a1a1a')
      expect(result.diagnostics.length).toBeGreaterThan(0)
    })
  })

  describe('isBuiltinTheme', () => {
    it('recognises the built-in themes', () => {
      expect(core.isBuiltinTheme('classic')).toBe(true)
      expect(core.isBuiltinTheme('modern')).toBe(true)
      expect(core.isBuiltinTheme('compact')).toBe(true)
      expect(core.isBuiltinTheme('unknown')).toBe(false)
      expect(core.isBuiltinTheme(42)).toBe(false)
    })
  })

  describe('builtinTheme', () => {
    it('lists the built-in themes', () => {
      expect(core.builtinThemeIds()).toEqual(['classic', 'modern', 'compact'])
    })
    it('returns theme JSON for built-in themes', () => {
      const classic = core.builtinTheme('classic')
      expect(classic).not.toBeNull()
      expect(classic!.name).toBe('Classic')
    })

    it('returns null for unknown theme', () => {
      expect(core.builtinTheme('unknown')).toBeNull()
    })
  })
})
