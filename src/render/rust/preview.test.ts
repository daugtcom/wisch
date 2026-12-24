import { describe, expect, it, vi } from 'vitest'
import { MemoryWorkspace } from '../../core/storage/memory'
import type { StorageProvider } from '../../core/storage/provider'
import { createRustPreview, type EngineInput, type EngineOutput } from './preview'

const bytes = (text: string) => new TextEncoder().encode(text)
const OUTPUT: EngineOutput = { pdf: bytes('%PDF-'), canExport: true, checkMs: 1, renderMs: 2 }
const REQUEST = { path: 'offer.md', source: '# Offer', locale: 'de-DE' }

const workspace = (files: Record<string, string>) => new MemoryWorkspace(files).open()

function setup(provider: StorageProvider) {
  const run = vi.fn<(input: EngineInput) => Promise<EngineOutput>>(async () => OUTPUT)
  const preview = createRustPreview({ run }, provider, () => new Date(2026, 0, 2, 23, 30))
  const sent = () => run.mock.lastCall![0]
  return { preview, run, sent }
}

describe('the Rust preview adapter', () => {
  it('passes the source as typed, the local day and only the files the engine reads', async () => {
    const provider = workspace({
      'wisch.json': '{}',
      'profiles/acme.json': '{}',
      'themes/brand/theme.json': '{}',
      'layouts/own.typ': '',
      'media/logo.png': 'png',
      'offer.md': '# Saved',
      'other.md': 'private',
      '.wisch/history/index.json': '{}',
    })
    const { preview, sent } = setup(provider)

    await expect(preview(REQUEST)).resolves.toBe(OUTPUT)

    expect(sent()).toMatchObject({ ...REQUEST, today: '2026-01-02' })
    expect([...sent().files.keys()].sort()).toEqual([
      'layouts/own.typ', 'media/logo.png', 'profiles/acme.json', 'themes/brand/theme.json', 'wisch.json',
    ])
  })

  it('reads a file again only after it changed, and forgets deleted files', async () => {
    const provider = workspace({ 'wisch.json': '{}', 'media/logo.png': 'old' })
    const { preview, sent } = setup(provider)
    await preview(REQUEST)
    const read = vi.spyOn(provider, 'read')

    await preview(REQUEST)
    expect(read).not.toHaveBeenCalled()

    await provider.write('media/logo.png', bytes('new'))
    await provider.delete('wisch.json')
    await preview(REQUEST)
    expect(read.mock.calls).toEqual([['media/logo.png']])
    expect([...sent().files]).toEqual([['media/logo.png', bytes('new')]])
  })

  it('passes on the engine error', async () => {
    const provider = workspace({})
    const preview = createRustPreview({ run: () => Promise.reject('unknown font') }, provider)

    await expect(preview(REQUEST)).rejects.toBe('unknown font')
  })

  it('fails when the workspace cannot be read', async () => {
    const provider = workspace({})
    vi.spyOn(provider, 'list').mockResolvedValue({ ok: false, error: { code: 'permission-lost' } })
    const { preview, run } = setup(provider)

    await expect(preview(REQUEST)).rejects.toThrow('permission-lost')
    expect(run).not.toHaveBeenCalled()
  })
})
