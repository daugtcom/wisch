import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { BUILTIN_THEMES } from '../settings/resolve'
import {
  BUILTIN_THEME_DEFINITIONS,
  BUILTIN_THEME_IDS,
  BUNDLED_FONT_FILES,
  CLASSIC_THEME,
  COMPACT_THEME,
  DEFAULT_BUILTIN_THEME,
  MODERN_THEME,
  isBuiltinTheme,
} from './builtin'
import { BUILTIN_FONTS, parseTheme } from './schema'

describe('built-in themes', () => {
  it('matches the built-in theme names in settings resolution', () => {
    expect(BUILTIN_THEME_IDS).toEqual(BUILTIN_THEMES)
    expect(DEFAULT_BUILTIN_THEME).toBe('classic')
    expect(isBuiltinTheme('modern')).toBe(true)
    expect(isBuiltinTheme('ocean')).toBe(false)
  })

  it.each(BUILTIN_THEME_IDS)('%s is a complete theme that parses as theme JSON without diagnostics', id => {
    const theme = BUILTIN_THEME_DEFINITIONS[id]
    const json = JSON.parse(JSON.stringify(theme))
    const parsed = parseTheme(json)
    expect(parsed.diagnostics).toEqual([])
    expect(parsed.theme).toEqual(theme)
    expect(theme.name.length).toBeGreaterThan(0)
  })

  it('defines the expected fonts, sizes and spacing', () => {
    expect(CLASSIC_THEME.fonts).toEqual({ body: 'Literata', heading: 'Literata' })
    expect(CLASSIC_THEME.sizes).toEqual({ body: 11, small: 9, h1: 22, h2: 15, h3: 12.5 })
    expect(CLASSIC_THEME.spacing).toEqual({
      paragraph: 3,
      margin: { top: 22, right: 22, bottom: 22, left: 22 },
    })

    expect(MODERN_THEME.fonts).toEqual({ body: 'Manrope', heading: 'Literata' })

    expect(COMPACT_THEME.fonts).toEqual({ body: 'Manrope', heading: 'Manrope' })
    expect(COMPACT_THEME.sizes).toEqual({ body: 9.5, small: 8, h1: 16, h2: 12, h3: 10.5 })
    expect(COMPACT_THEME.spacing).toEqual({
      paragraph: 1.6,
      margin: { top: 16, right: 16, bottom: 16, left: 16 },
    })

    for (const theme of Object.values(BUILTIN_THEME_DEFINITIONS)) {
      expect(theme.colors).toEqual({ text: '#1a1a1a', accent: '#263a2b', muted: '#526253' })
    }
  })

  it('bundles regular and bold files for every base family, Inter first', () => {
    expect(BUNDLED_FONT_FILES.map(url => url.split('/').pop())).toEqual([
      'Inter-Regular.ttf',
      'Inter-Bold.ttf',
      'Literata-Regular.ttf',
      'Literata-Bold.ttf',
      'Manrope-Regular.ttf',
      'Manrope-Bold.ttf',
    ])
    for (const family of BUILTIN_FONTS) {
      expect(BUNDLED_FONT_FILES.some(url => url.endsWith(`/${family}-Regular.ttf`))).toBe(true)
    }
    for (const url of BUNDLED_FONT_FILES) {
      if (url.startsWith('file:')) expect(existsSync(fileURLToPath(url))).toBe(true)
    }
  })

  it('uses only bundled families in built-in themes', () => {
    for (const theme of Object.values(BUILTIN_THEME_DEFINITIONS)) {
      expect(BUILTIN_FONTS).toContain(theme.fonts.body)
      expect(BUILTIN_FONTS).toContain(theme.fonts.heading)
    }
  })
})
