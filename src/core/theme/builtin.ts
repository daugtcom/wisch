import type { Theme } from './schema'

/** Ids of the themes shipped with Wisch; matches `BUILTIN_THEMES` in settings/resolve.ts. */
export const BUILTIN_THEME_IDS = ['classic', 'modern', 'compact'] as const

export type BuiltinThemeId = (typeof BUILTIN_THEME_IDS)[number]

/** The theme used when nothing selects one. */
export const DEFAULT_BUILTIN_THEME: BuiltinThemeId = 'classic'

const colors = { text: '#1a1a1a', accent: '#263a2b', muted: '#526253' }

export const CLASSIC_THEME: Theme = {
  name: 'Classic',
  colors: { ...colors },
  fonts: { body: 'Literata', heading: 'Literata' },
  sizes: { body: 11, small: 9, h1: 22, h2: 15, h3: 12.5 },
  spacing: { paragraph: 3, margin: { top: 22, right: 22, bottom: 22, left: 22 } },
}

export const MODERN_THEME: Theme = {
  name: 'Modern',
  colors: { ...colors },
  fonts: { body: 'Manrope', heading: 'Literata' },
  sizes: { body: 11, small: 9, h1: 23, h2: 15.5, h3: 12.5 },
  spacing: { paragraph: 3.2, margin: { top: 20, right: 20, bottom: 20, left: 20 } },
}

export const COMPACT_THEME: Theme = {
  name: 'Compact',
  colors: { ...colors },
  fonts: { body: 'Manrope', heading: 'Manrope' },
  sizes: { body: 9.5, small: 8, h1: 16, h2: 12, h3: 10.5 },
  spacing: { paragraph: 1.6, margin: { top: 16, right: 16, bottom: 16, left: 16 } },
}

export const BUILTIN_THEME_DEFINITIONS: Record<BuiltinThemeId, Theme> = {
  classic: CLASSIC_THEME,
  modern: MODERN_THEME,
  compact: COMPACT_THEME,
}

export function isBuiltinTheme(id: string): id is BuiltinThemeId {
  return (BUILTIN_THEME_IDS as readonly string[]).includes(id)
}

export function builtinTheme(id: BuiltinThemeId): Theme {
  return BUILTIN_THEME_DEFINITIONS[id]
}

// Bundled TTF assets. Literal URLs let Vite rewrite each file to a hashed,
// same-origin asset in production builds; nothing is fetched from the network.
const literataRegular = new URL('../../render/fonts/Literata-Regular.ttf', import.meta.url).href
const literataBold = new URL('../../render/fonts/Literata-Bold.ttf', import.meta.url).href
const manropeRegular = new URL('../../render/fonts/Manrope-Regular.ttf', import.meta.url).href
const manropeBold = new URL('../../render/fonts/Manrope-Bold.ttf', import.meta.url).href

/** URLs of the bundled font files each built-in theme needs for Typst. */
export const BUILTIN_THEME_FONT_FILES: Record<BuiltinThemeId, string[]> = {
  classic: [literataRegular, literataBold],
  modern: [manropeRegular, manropeBold, literataRegular, literataBold],
  compact: [manropeRegular, manropeBold],
}
