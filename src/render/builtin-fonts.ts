import { BUILTIN_THEME_FONT_FILES, isBuiltinTheme } from '../core/theme/builtin'

const cache = new Map<string, Promise<Uint8Array>>()

function fetchFont(url: string) {
  let bytes = cache.get(url)
  if (!bytes) {
    bytes = (async () => {
      const response = await fetch(url)
      if (!response.ok) throw new Error(`Failed to fetch bundled font ${url}: ${response.status}`)
      return new Uint8Array(await response.arrayBuffer())
    })()
    cache.set(url, bytes)
    bytes.catch(() => cache.delete(url))
  }
  return bytes
}

/**
 * Loads the bundled font files for a built-in theme as bytes, from same-origin
 * assets only. Unknown ids (workspace themes) load no built-in fonts.
 */
export async function loadBuiltinThemeFonts(theme: string): Promise<Uint8Array[]> {
  if (!isBuiltinTheme(theme)) return []
  return Promise.all(BUILTIN_THEME_FONT_FILES[theme].map(fetchFont))
}
