/**
 * URLs of the bundled font files for the `BUILTIN_FONTS` families.
 * Loaded for every render whatever the theme.
 * Literal URLs let Vite rewrite each file to a hashed, same-origin asset in production builds.
 */
export const BUILTIN_FONTS = ['Inter', 'Literata', 'Manrope'] as const

export const BUNDLED_FONT_FILES: readonly string[] = [
  new URL('./fonts/Inter-Regular.ttf', import.meta.url).href,
  new URL('./fonts/Inter-Bold.ttf', import.meta.url).href,
  new URL('./fonts/Literata-Regular.ttf', import.meta.url).href,
  new URL('./fonts/Literata-Bold.ttf', import.meta.url).href,
  new URL('./fonts/Manrope-Regular.ttf', import.meta.url).href,
  new URL('./fonts/Manrope-Bold.ttf', import.meta.url).href,
]
