import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUILTIN_FONTS, BUNDLED_FONT_FILES } from './font-urls'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('bundled fonts', () => {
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
  })

  it('fetches every base family once, from the bundled URLs', async () => {
    const fetch = vi.fn<(url: string) => Promise<Response>>(async url => new Response(new Uint8Array([BUNDLED_FONT_FILES.indexOf(url)])))
    vi.stubGlobal('fetch', fetch)
    const { loadBundledFonts } = await import('./builtin-fonts')
    const first = await loadBundledFonts()
    const second = await loadBundledFonts()
    expect(second).toBe(first)
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([...BUNDLED_FONT_FILES])
    expect(first.map(bytes => bytes[0])).toEqual(BUNDLED_FONT_FILES.map((_, index) => index))
  })

  it('retries after a failed download', async () => {
    const fetch = vi.fn<(url: string) => Promise<Response>>(async () => new Response(null, { status: 404 }))
    vi.stubGlobal('fetch', fetch)
    const { loadBundledFonts } = await import('./builtin-fonts')
    await expect(loadBundledFonts()).rejects.toThrow('Failed to fetch bundled font')
    fetch.mockImplementation(async () => new Response(new Uint8Array([1])))
    await expect(loadBundledFonts()).resolves.toHaveLength(BUNDLED_FONT_FILES.length)
  })

  it('adds no per-theme bytes, since the worker loads every base family', async () => {
    const fetch = vi.fn<(url: string) => Promise<Response>>()
    vi.stubGlobal('fetch', fetch)
    const { loadBuiltinThemeFonts } = await import('./builtin-fonts')
    await expect(loadBuiltinThemeFonts('classic')).resolves.toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })
})
