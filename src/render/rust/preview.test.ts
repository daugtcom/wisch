import { describe, expect, it, vi } from 'vitest'
import { MemoryWorkspace } from '../../core/storage/memory'
import type { StorageProvider } from '../../core/storage/provider'
import { createRustPreview, type EngineInput, type EngineOutput, type FinishedOutput } from './preview'

const bytes = (text: string) => new TextEncoder().encode(text)
const REQUEST = { path: 'offer.md', source: '# Offer', locale: 'de-DE' }

const workspace = (files: Record<string, string>) => new MemoryWorkspace(files).open()

/** An engine that reads `needs` and asks for the ones it does not have. */
function setup(provider: StorageProvider, needs: string[]) {
  const run = vi.fn<(input: EngineInput, ticket?: number) => Promise<EngineOutput>>(async ({ files }) => {
    const missing = needs.filter(path => !files.has(path))
    if (missing.length > 0) return { missing }
    return {
      missing: [], read: needs, ms: 1, pdf: bytes('%PDF-'),
      report: { diagnostics: [], blocking: [], canExport: true, settings: { theme: 'classic', layout: 'plain' } },
    }
  })
  const preview = createRustPreview({ run }, provider, () => ['wisch.json', 'offer.md'], () => new Date(2026, 0, 2, 23, 30))
  const sent = () => run.mock.lastCall![0]
  return { preview, run, sent }
}

describe('the Rust preview adapter', () => {
  it('passes the source as typed, the local day and the paths', async () => {
    const { preview, sent } = setup(workspace({}), [])

    await preview(REQUEST)

    expect(sent()).toMatchObject({ ...REQUEST, today: '2026-01-02', paths: ['wisch.json', 'offer.md'] })
  })

  it('reads only what the engine asks for, not other large files or images', async () => {
    const provider = workspace({
      'wisch.json': '{}',
      '.assets/plan': 'image',
      'media/unused.png': 'x'.repeat(1_000_000),
      'scan.pdf': 'x'.repeat(1_000_000),
      '.git/objects/pack': 'x',
    })
    const read = vi.spyOn(provider, 'read')
    const list = vi.spyOn(provider, 'list')
    const { preview, sent } = setup(provider, ['wisch.json', '.assets/plan'])

    await preview(REQUEST)

    expect(read.mock.calls).toEqual([['wisch.json'], ['.assets/plan']])
    expect(list).not.toHaveBeenCalled()
    expect([...sent().files.keys()]).toEqual(['wisch.json', '.assets/plan'])
  })

  it('reads the last run\'s files up front, with their current content', async () => {
    const provider = workspace({ 'wisch.json': 'old' })
    const { preview, run, sent } = setup(provider, ['wisch.json'])
    await preview(REQUEST)
    await provider.write('wisch.json', bytes('new'))

    await preview(REQUEST)

    expect(run).toHaveBeenCalledTimes(3)
    expect(sent().files.get('wisch.json')).toEqual(bytes('new'))
  })

  it('reports a missing or vanished file as absent', async () => {
    const provider = workspace({ 'gone.png': 'x' })
    vi.spyOn(provider, 'read').mockImplementation(async path => {
      if (path === 'gone.png') throw new DOMException('vanished', 'NotFoundError')
      return { ok: false, error: { code: 'not-found', path } }
    })
    const { preview, sent } = setup(provider, ['gone.png', 'never.png'])

    await preview(REQUEST)

    expect([...sent().files]).toEqual([['gone.png', null], ['never.png', null]])
  })

  it('reads a briefly unreadable file again', async () => {
    const provider = workspace({ 'wisch.json': '{}' })
    const read = vi.spyOn(provider, 'read')
    read.mockRejectedValueOnce(new DOMException('changing', 'NotReadableError'))
    const { preview, sent } = setup(provider, ['wisch.json'])

    await preview(REQUEST)

    expect(sent().files.get('wisch.json')).toEqual(bytes('{}'))
  })

  it('fails, without defaults, while an existing file stays unreadable', async () => {
    const provider = workspace({ 'layouts/own.typ': 'x' })
    vi.spyOn(provider, 'read').mockRejectedValue(new DOMException('locked', 'NotReadableError'))
    const { preview, run } = setup(provider, ['layouts/own.typ'])

    await expect(preview(REQUEST)).rejects.toThrow('layouts/own.typ')
    expect(run.mock.calls.every(([input]) => !input.files.has('layouts/own.typ'))).toBe(true)
  })

  it('gives each preview a newer ticket, across workspaces, and exports none', async () => {
    const first = setup(workspace({}), [])
    const other = setup(workspace({}), [])

    await first.preview(REQUEST)
    await first.preview(REQUEST)
    await other.preview(REQUEST)
    const output: FinishedOutput = await other.preview(REQUEST, { keep: true })

    expect(output.report.canExport).toBe(true)
    const [one, two] = first.run.mock.calls.map(call => call[1]!)
    const [three, exported] = other.run.mock.calls.map(call => call[1])
    expect([two > one, three! > two, exported]).toEqual([true, true, undefined])
  })

  it('passes on the engine error', async () => {
    const preview = createRustPreview({ run: () => Promise.reject('unknown font') }, workspace({}), () => [])

    await expect(preview(REQUEST)).rejects.toBe('unknown font')
  })

  it('fails when the workspace cannot be read', async () => {
    const provider = workspace({})
    vi.spyOn(provider, 'read').mockResolvedValue({ ok: false, error: { code: 'permission-lost' } })
    const { preview } = setup(provider, ['wisch.json'])

    await expect(preview(REQUEST)).rejects.toThrow('permission-lost')
  })
})
