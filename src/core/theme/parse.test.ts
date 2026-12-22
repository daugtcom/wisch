import { describe, expect, it } from 'vitest'
import { BUILTIN_FONTS, DEFAULT_THEME, parseTheme, themeSchema } from './schema'

const validTheme = {
  name: 'Daugt',
  logo: 'logo.svg',
  colors: { text: '#1f2937', accent: '#165949', muted: '#6b7280' },
  fonts: {
    body: 'Barlow',
    heading: 'Inter',
    files: ['fonts/Barlow-Regular.ttf', 'fonts/Heading.otf'],
  },
  sizes: { body: 12, small: 9, h1: 28, h2: 18, h3: 14 },
  spacing: { paragraph: 4, margin: { top: 20, right: 18, bottom: 24, left: 16 } },
}

function pathsOf(diagnostics: { path: string }[]) {
  return diagnostics.map(diagnostic => diagnostic.path)
}

describe('parseTheme', () => {
  it('parses a complete valid theme', () => {
    expect(parseTheme(validTheme)).toEqual({ theme: validTheme, diagnostics: [] })
  })

  it('keeps the built-in fonts constant, with Inter as the default family', () => {
    expect(BUILTIN_FONTS).toEqual(['Inter', 'Literata', 'Manrope'])
    expect(DEFAULT_THEME.fonts).toEqual({ body: 'Inter', heading: 'Inter' })
  })

  it('keeps a legacy family name that is no longer bundled', () => {
    const { theme, diagnostics } = parseTheme({
      name: 'Legacy',
      fonts: { body: 'Atkinson Hyperlegible', heading: 'Atkinson Hyperlegible' },
    })
    expect(diagnostics).toEqual([])
    expect(theme.fonts).toEqual({ body: 'Atkinson Hyperlegible', heading: 'Atkinson Hyperlegible' })
  })

  it('fills every optional field with defaults', () => {
    const { theme, diagnostics } = parseTheme({ name: 'Classic' })
    expect(diagnostics).toEqual([])
    expect(theme).toEqual({
      ...DEFAULT_THEME,
      name: 'Classic',
    })
    expect(theme.logo).toBeUndefined()
    expect(theme.fonts.files).toBeUndefined()
  })

  it('normalizes relative asset paths', () => {
    const { theme, diagnostics } = parseTheme({
      name: 'Classic',
      logo: './assets/../logo.svg',
      fonts: {
        body: 'Barlow',
        heading: 'Barlow',
        files: ['fonts//Barlow-Regular.ttf', './fonts/../fonts/Heading.otf'],
      },
    })
    expect(diagnostics).toEqual([])
    expect(theme.logo).toBe('logo.svg')
    expect(theme.fonts).toEqual({
      body: 'Barlow',
      heading: 'Barlow',
      files: ['fonts/Barlow-Regular.ttf', 'fonts/Heading.otf'],
    })
  })

  it('accepts any non-empty font family name', () => {
    const { theme, diagnostics } = parseTheme({
      name: 'Classic',
      fonts: { body: 'Some Custom Family', heading: 'Another Family' },
    })
    expect(diagnostics).toEqual([])
    expect(theme.fonts).toEqual({ body: 'Some Custom Family', heading: 'Another Family' })
  })

  it('accepts an empty or missing font file list', () => {
    expect(parseTheme({ name: 'Classic', fonts: { files: [] } }).theme.fonts).toEqual({
      ...DEFAULT_THEME.fonts,
      files: [],
    })
    expect(parseTheme({ name: 'Classic', fonts: {} }).theme.fonts).toEqual(DEFAULT_THEME.fonts)
  })

  it('never throws on non-object input and reports the root', () => {
    for (const input of [undefined, null, 'x', 42, [], true]) {
      const { theme, diagnostics } = parseTheme(input)
      expect(theme).toEqual(DEFAULT_THEME)
      expect(diagnostics).toEqual([
        {
          severity: 'error',
          code: 'invalid-theme',
          message: 'theme must be a JSON object',
          path: '',
        },
      ])
    }
  })

  it('reports a missing name and falls back to the default', () => {
    const { theme, diagnostics } = parseTheme({})
    expect(theme.name).toBe(DEFAULT_THEME.name)
    expect(diagnostics).toEqual([
      { severity: 'error', code: 'missing-name', message: 'is required', path: 'name' },
    ])
  })

  it.each([
    ['blank', { name: '   ' }, 'invalid-name'],
    ['non-string', { name: 7 }, 'invalid-name'],
  ])('reports an invalid name (%s)', (_, input, code) => {
    const { theme, diagnostics } = parseTheme(input)
    expect(theme.name).toBe(DEFAULT_THEME.name)
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({ severity: 'error', code, path: 'name' })
    expect(diagnostics[0].message.length).toBeGreaterThan(0)
  })

  it.each([
    ['absolute', '/logo.svg'],
    ['escaping', '../logo.svg'],
    ['backslash', 'assets\\logo.svg'],
    ['non-string', 12],
  ])('reports an invalid logo (%s)', (_, logo) => {
    const { theme, diagnostics } = parseTheme({ name: 'Classic', logo })
    expect(theme.logo).toBeUndefined()
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({ severity: 'error', code: 'invalid-logo', path: 'logo' })
  })

  it.each(['text', 'accent', 'muted'] as const)('reports an invalid colors.%s field', field => {
    const { theme, diagnostics } = parseTheme({ name: 'Classic', colors: { [field]: 'green' } })
    expect(theme.colors).toEqual(DEFAULT_THEME.colors)
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({
      severity: 'error',
      code: 'invalid-color',
      path: `colors.${field}`,
    })
  })

  it.each([
    ['body', ''],
    ['body', 12],
    ['heading', '   '],
    ['heading', null],
  ] as const)('reports an invalid fonts.%s field (%j)', (field, value) => {
    const { theme, diagnostics } = parseTheme({ name: 'Classic', fonts: { [field]: value } })
    expect(theme.fonts).toEqual(DEFAULT_THEME.fonts)
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({
      severity: 'error',
      code: 'invalid-font',
      path: `fonts.${field}`,
    })
  })

  it('drops invalid font files with an invalid-font-file diagnostic', () => {
    const { theme, diagnostics } = parseTheme({
      name: 'Classic',
      fonts: {
        body: 'Barlow',
        heading: 'Barlow',
        files: [
          '/abs.ttf',
          '../up.ttf',
          'fonts\\win.ttf',
          './fonts/Barlow-Regular.ttf',
          'fonts/a.woff2',
          'fonts/b.woff',
          'fonts/noext',
          7,
          'fonts/Heading.otf',
        ],
      },
    })
    expect(theme.fonts).toEqual({
      body: 'Barlow',
      heading: 'Barlow',
      files: ['fonts/Barlow-Regular.ttf', 'fonts/Heading.otf'],
    })
    expect(pathsOf(diagnostics)).toEqual([
      'fonts.files[0]',
      'fonts.files[1]',
      'fonts.files[2]',
      'fonts.files[4]',
      'fonts.files[5]',
      'fonts.files[6]',
      'fonts.files[7]',
    ])
    expect(diagnostics.every(diagnostic => diagnostic.severity === 'error')).toBe(true)
    expect(diagnostics.every(diagnostic => diagnostic.code === 'invalid-font-file')).toBe(true)
    expect(diagnostics.every(diagnostic => diagnostic.message.length > 0)).toBe(true)
  })

  it('drops the font file list when it is not an array', () => {
    const { theme, diagnostics } = parseTheme({
      name: 'Classic',
      fonts: { files: 'fonts/Barlow-Regular.ttf' },
    })
    expect(theme.fonts.files).toBeUndefined()
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({
      severity: 'error',
      code: 'invalid-font-file',
      path: 'fonts.files',
    })
  })

  it.each(['body', 'small', 'h1', 'h2', 'h3'] as const)('reports an invalid sizes.%s field', field => {
    const { theme, diagnostics } = parseTheme({ name: 'Classic', sizes: { [field]: -1 } })
    expect(theme.sizes).toEqual(DEFAULT_THEME.sizes)
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({
      severity: 'error',
      code: 'invalid-size',
      path: `sizes.${field}`,
    })
  })

  it('rejects non-numeric sizes', () => {
    const { theme, diagnostics } = parseTheme({ name: 'Classic', sizes: { body: '11pt' } })
    expect(theme.sizes).toEqual(DEFAULT_THEME.sizes)
    expect(pathsOf(diagnostics)).toEqual(['sizes.body'])
  })

  it('reports invalid spacing fields', () => {
    const { theme, diagnostics } = parseTheme({
      name: 'Classic',
      spacing: { paragraph: -2, margin: { top: -1, right: 'wide', bottom: -3, left: null } },
    })
    expect(theme.spacing).toEqual(DEFAULT_THEME.spacing)
    expect(pathsOf(diagnostics)).toEqual([
      'spacing.paragraph',
      'spacing.margin.top',
      'spacing.margin.right',
      'spacing.margin.bottom',
      'spacing.margin.left',
    ])
    expect(diagnostics.every(diagnostic => diagnostic.code === 'invalid-spacing')).toBe(true)
  })

  it('reports non-object sections and falls back for the whole section', () => {
    const { theme, diagnostics } = parseTheme({
      name: 'Classic',
      colors: 'green',
      spacing: { paragraph: 4, margin: 10 },
    })
    expect(theme.colors).toEqual(DEFAULT_THEME.colors)
    expect(theme.spacing).toEqual({ paragraph: 4, margin: DEFAULT_THEME.spacing.margin })
    expect(diagnostics).toEqual([
      { severity: 'error', code: 'invalid-type', message: 'must be an object', path: 'colors' },
      { severity: 'error', code: 'invalid-type', message: 'must be an object', path: 'spacing.margin' },
    ])
  })

  it('keeps valid fields and reports every invalid field in one pass', () => {
    const { theme, diagnostics } = parseTheme({
      name: 'Mixed',
      logo: 'logo.svg',
      colors: { text: '#000000', accent: 'red', muted: '#ffffff' },
      fonts: {
        body: 'Barlow',
        heading: '  ',
        files: ['fonts/Barlow-Regular.ttf', 'fonts/Bad.woff2'],
      },
      sizes: { body: 10, small: 0, h1: 20, h2: 15, h3: 12 },
      spacing: { paragraph: 2, margin: { top: 10, right: 10, bottom: 10, left: 0.5 } },
    })
    expect(theme.colors).toEqual({ text: '#000000', accent: DEFAULT_THEME.colors.accent, muted: '#ffffff' })
    expect(theme.fonts).toEqual({
      body: 'Barlow',
      heading: DEFAULT_THEME.fonts.heading,
      files: ['fonts/Barlow-Regular.ttf'],
    })
    expect(theme.sizes).toEqual({ ...DEFAULT_THEME.sizes, body: 10, h1: 20, h2: 15, h3: 12 })
    expect(theme.spacing).toEqual({
      paragraph: 2,
      margin: { top: 10, right: 10, bottom: 10, left: 0.5 },
    })
    expect(pathsOf(diagnostics)).toEqual([
      'colors.accent',
      'fonts.heading',
      'fonts.files[1]',
      'sizes.small',
    ])
  })

  it('exposes a complete zod schema with the same defaults', () => {
    expect(themeSchema.parse(validTheme)).toEqual(validTheme)
    expect(themeSchema.parse({ name: 'Classic' })).toEqual({ ...DEFAULT_THEME, name: 'Classic' })
  })

  it('accepts missing sections and fields without diagnostics', () => {
    const { theme, diagnostics } = parseTheme({ name: 'Sparse', colors: { accent: '#123456' } })
    expect(diagnostics).toEqual([])
    expect(theme.colors).toEqual({ ...DEFAULT_THEME.colors, accent: '#123456' })
  })
})
