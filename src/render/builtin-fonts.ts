import { BUNDLED_FONT_FILES } from '../core/theme/builtin'

let bundled: Promise<Uint8Array[]> | undefined

async function fetchFont(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Failed to fetch bundled font ${url}: ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

/**
 * Loads every bundled base family (Inter, Literata, Manrope) as bytes, once,
 * from same-origin assets only. The Typst worker loads these for every
 * compile, so built-in and workspace themes can all use them.
 */
export function loadBundledFonts(): Promise<Uint8Array[]> {
  bundled ??= Promise.all(BUNDLED_FONT_FILES.map(fetchFont)).catch(error => {
    bundled = undefined
    throw error
  })
  return bundled
}

/**
 * The pipeline's per-theme font hook. The Typst worker already loads all
 * bundled families for every theme, so built-in themes need no extra bytes;
 * returning them again would only duplicate fonts in the compiler.
 */
export async function loadBuiltinThemeFonts(_theme: string): Promise<Uint8Array[]> {
  return []
}
