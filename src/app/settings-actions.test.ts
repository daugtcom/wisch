import { describe, expect, it } from 'vitest'
import { MemoryWorkspace, readText, type StorageProvider } from '../core/storage'
import { BUILTIN_LAYOUTS } from '../core/layouts'
import { copyBuiltinLayout, copyId, deleteBrandItem, duplicateBrandItem, renameBrandItem } from './settings-actions'

async function paths(provider: StorageProvider) {
  const listed = await provider.list()
  if (!listed.ok) throw new Error(listed.error.code)
  return listed.value.filter(entry => entry.kind === 'file').map(entry => entry.path).sort()
}

async function text(provider: StorageProvider, path: string) {
  const read = await readText(provider, path)
  return read.ok ? read.value.text : null
}

const THEME = `{\n  "name": "Studio",\n  "logo": "logo.svg",\n  "fonts": ["fonts/Body.ttf"]\n}\n`

describe('copyId', () => {
  it('counts up past taken copies and stays a valid id', () => {
    const taken = new Set(['acme-copy', 'acme-copy-2'])
    expect(copyId('acme', id => taken.has(id), 'profile')).toBe('acme-copy-3')
    expect(copyId('x'.repeat(64), () => false, 'profile')).toBe(`${'x'.repeat(59)}-copy`)
    expect(copyId('Studio Letter', () => false, 'layout')).toBe('studio-letter-copy')
  })
})

describe('duplicateBrandItem', () => {
  it('copies a profile byte for byte to a free id', async () => {
    const provider = new MemoryWorkspace({
      'profiles/acme.json': '{"name":"Acme"}',
      'profiles/acme-copy.json': '{"name":"Older copy"}',
    }).open()
    expect(await duplicateBrandItem(provider, 'profile', 'acme')).toEqual({ ok: true, id: 'acme-copy-2' })
    expect(await text(provider, 'profiles/acme-copy-2.json')).toBe('{"name":"Acme"}')
    expect(await text(provider, 'profiles/acme-copy.json')).toBe('{"name":"Older copy"}')
  })

  it('copies the whole theme folder and names the copy', async () => {
    const provider = new MemoryWorkspace({
      'themes/studio/theme.json': THEME,
      'themes/studio/logo.svg': '<svg/>',
      'themes/studio/fonts/Body.ttf': new Uint8Array([1, 2, 3]),
    }).open()
    expect(await duplicateBrandItem(provider, 'theme', 'studio')).toEqual({ ok: true, id: 'studio-copy' })
    expect(await paths(provider)).toContain('themes/studio-copy/fonts/Body.ttf')
    expect(await text(provider, 'themes/studio-copy/logo.svg')).toBe('<svg/>')
    expect(JSON.parse((await text(provider, 'themes/studio-copy/theme.json'))!)).toMatchObject({ name: 'Studio copy', logo: 'logo.svg' })
    expect(await text(provider, 'themes/studio/theme.json')).toBe(THEME)
  })
})

describe('copyBuiltinLayout', () => {
  it('writes the built-in source to the next free copy id and keeps existing copies', async () => {
    const provider = new MemoryWorkspace({ 'layouts/invoice-copy.typ': 'Mine' }).open()
    expect(await copyBuiltinLayout(provider, 'invoice')).toEqual({ ok: true, id: 'invoice-copy-2' })
    expect(await text(provider, 'layouts/invoice-copy-2.typ')).toBe(BUILTIN_LAYOUTS.invoice.source)
    expect(await text(provider, 'layouts/invoice-copy.typ')).toBe('Mine')
  })
})

describe('renameBrandItem', () => {
  it('moves a theme folder and updates references', async () => {
    const provider = new MemoryWorkspace({
      'themes/studio/theme.json': THEME,
      'themes/studio/fonts/Body.ttf': new Uint8Array([1]),
      'wisch.json': '{"theme": "studio"}\n',
      'letter.md': '---\ntheme: studio\n---\nHi\n',
    }).open()
    expect(await renameBrandItem(provider, 'theme', 'studio', 'house')).toEqual({ ok: true, id: 'house' })
    const files = await paths(provider)
    expect(files).toContain('themes/house/fonts/Body.ttf')
    expect(files.some(path => path.startsWith('themes/studio/'))).toBe(false)
    expect(await text(provider, 'wisch.json')).toBe('{"theme": "house"}\n')
    expect(await text(provider, 'letter.md')).toContain('theme: house')
    const listed = await provider.list()
    expect(listed.ok && listed.value.some(entry => entry.path === 'themes/studio')).toBe(false)
  })

  it('refuses built-in, taken and invalid ids', async () => {
    const provider = new MemoryWorkspace({
      'layouts/mine.typ': 'a',
      'layouts/other.typ': 'b',
    }).open()
    expect(await renameBrandItem(provider, 'layout', 'mine', 'letter')).toEqual({ ok: false, error: 'builtin-name' })
    expect(await renameBrandItem(provider, 'layout', 'mine', 'other')).toEqual({ ok: false, error: 'target-exists' })
    expect(await renameBrandItem(provider, 'layout', 'mine', '../x')).toEqual({ ok: false, error: 'invalid-name' })
    expect(await text(provider, 'layouts/mine.typ')).toBe('a')
  })
})

describe('deleteBrandItem', () => {
  it('removes the theme folder and leaves references alone', async () => {
    const provider = new MemoryWorkspace({
      'themes/studio/theme.json': THEME,
      'themes/studio/fonts/Body.ttf': new Uint8Array([1]),
      'themes/other/theme.json': THEME,
      'wisch.json': '{"theme": "studio"}\n',
    }).open()
    expect(await deleteBrandItem(provider, 'theme', 'studio')).toEqual({ ok: true, id: 'studio' })
    expect(await paths(provider)).toEqual(['themes/other/theme.json', 'wisch.json'])
    const listed = await provider.list()
    expect(listed.ok && listed.value.some(entry => entry.path.startsWith('themes/studio'))).toBe(false)
    expect(await text(provider, 'wisch.json')).toBe('{"theme": "studio"}\n')
  })
})
