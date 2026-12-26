import { describe, expect, it, vi } from 'vitest'
import { MemoryWorkspace } from '../../core/storage/memory'
import type { StorageProvider } from '../../core/storage/provider'
import { createEngineWorkspace, sameInputs, type EngineInput, type EngineOutput, type Ticket } from './workspace'

const bytes = (text: string) => new TextEncoder().encode(text)
const REQUEST = { path: 'offer.md', source: '# Offer', locale: 'de-DE' }

const workspace = (files: Record<string, string>) => new MemoryWorkspace(files).open()

const REPORT = {
  diagnostics: [], blocking: [], canExport: true, body: '', bodyStartLine: 1, markdown: '', lineMap: new Map(),
  layout: { declaration: { fields: {}, profile: {} } },
  settings: { profile: null, theme: 'classic', layout: 'plain', locale: 'de-DE', paper: 'a4' },
}

/** An engine that reads `needs` and asks for the ones it does not have. */
function setup(provider: StorageProvider, needs: string[]) {
  const run = vi.fn<(input: EngineInput, ticket?: Ticket) => Promise<EngineOutput>>(async ({ files, render }) => {
    const missing = needs.filter(path => !files.has(path))
    if (missing.length > 0) return { missing }
    return {
      missing: [], read: needs, ms: 1,
      report: { ...REPORT, ...(render ? { pageCount: 2 } : {}) },
      ...(render ? { pdf: bytes('%PDF-') } : {}),
    }
  })
  const engine = createEngineWorkspace({ run }, provider, () => ['wisch.json', 'offer.md'], () => new Date(2026, 0, 2, 23, 30))
  const sent = () => run.mock.lastCall![0]
  return { engine, run, sent }
}

describe('the engine workspace', () => {
  it('passes the source as typed, the local day and the paths', async () => {
    const { engine, sent } = setup(workspace({}), [])

    const analysis = await engine.analyze(REQUEST)

    expect(sent()).toMatchObject({ ...REQUEST, today: '2026-01-02', paths: ['wisch.json', 'offer.md'], render: false })
    expect(analysis).toMatchObject({ ...REQUEST, canExport: true })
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
    const { engine, sent } = setup(provider, ['wisch.json', '.assets/plan'])

    await engine.analyze(REQUEST)

    expect(read.mock.calls).toEqual([['wisch.json'], ['.assets/plan']])
    expect(list).not.toHaveBeenCalled()
    expect([...sent().files.keys()]).toEqual(['wisch.json', '.assets/plan'])
  })

  it('typesets from the files that were checked, without reading again', async () => {
    const provider = workspace({ 'wisch.json': 'checked' })
    const { engine, sent } = setup(provider, ['wisch.json'])
    const analysis = await engine.analyze(REQUEST)
    await provider.write('wisch.json', bytes('changed'))
    const read = vi.spyOn(provider, 'read')

    await expect(engine.render(analysis)).resolves.toEqual({ pdf: bytes('%PDF-'), pageCount: 2 })

    expect(read).not.toHaveBeenCalled()
    expect(sent()).toMatchObject({ render: true })
    expect(sent().files.get('wisch.json')).toEqual(bytes('checked'))
  })

  it('sees when the workspace changed between two analyses', async () => {
    const provider = workspace({ 'wisch.json': 'old' })
    const { engine } = setup(provider, ['wisch.json'])
    const first = await engine.analyze(REQUEST)
    expect(sameInputs(first, await engine.analyze(REQUEST))).toBe(true)

    await provider.write('wisch.json', bytes('new'))

    expect(sameInputs(first, await engine.analyze(REQUEST))).toBe(false)
  })

  it('reports a missing or vanished file as absent', async () => {
    const provider = workspace({ 'gone.png': 'x' })
    vi.spyOn(provider, 'read').mockImplementation(async path => {
      if (path === 'gone.png') throw new DOMException('vanished', 'NotFoundError')
      return { ok: false, error: { code: 'not-found', path } }
    })
    const { engine, sent } = setup(provider, ['gone.png', 'never.png'])

    await engine.analyze(REQUEST)

    expect([...sent().files]).toEqual([['gone.png', null], ['never.png', null]])
  })

  it('reads a briefly unreadable file again', async () => {
    const provider = workspace({ 'wisch.json': '{}' })
    vi.spyOn(provider, 'read').mockRejectedValueOnce(new DOMException('changing', 'NotReadableError'))
    const { engine, sent } = setup(provider, ['wisch.json'])

    await engine.analyze(REQUEST)

    expect(sent().files.get('wisch.json')).toEqual(bytes('{}'))
  })

  it('fails, without defaults, while an existing file stays unreadable', async () => {
    const provider = workspace({ 'layouts/own.typ': 'x' })
    vi.spyOn(provider, 'read').mockRejectedValue(new DOMException('locked', 'NotReadableError'))
    const { engine, run } = setup(provider, ['layouts/own.typ'])

    await expect(engine.analyze(REQUEST)).rejects.toThrow('layouts/own.typ')
    expect(run.mock.calls.every(([input]) => !input.files.has('layouts/own.typ'))).toBe(true)
  })

  it('ignores a stale read-ahead error but fails when the engine still needs the file', async () => {
    const provider = workspace({ 'old.png': 'x' })
    const needs = ['old.png']
    const { engine } = setup(provider, needs)
    await engine.analyze(REQUEST)
    vi.spyOn(provider, 'read').mockRejectedValue(new DOMException('locked', 'NotReadableError'))

    needs.length = 0
    await expect(engine.analyze(REQUEST)).resolves.toMatchObject({ canExport: true })

    needs.push('old.png')
    await expect(engine.analyze(REQUEST)).rejects.toThrow('old.png')
  })

  it('numbers the jobs of each workspace in its own lanes and none for exports', async () => {
    const { engine, run } = setup(workspace({}), [])

    await engine.analyze(REQUEST)
    const analysis = await engine.analyze(REQUEST)
    await engine.render(analysis)
    await engine.render(analysis, { keep: true })

    const [first, second, rendered, kept] = run.mock.calls.map(call => call[1])
    expect([first!.number, second!.number, rendered!.number, kept]).toEqual([1, 2, 1, undefined])
    expect(second!.lane).toBe(first!.lane)
    expect(rendered!.lane).not.toBe(first!.lane)
  })

  it('passes on engine errors and typesetting failures', async () => {
    const failing = createEngineWorkspace({ run: () => Promise.reject('unknown font') }, workspace({}), () => [])
    await expect(failing.analyze(REQUEST)).rejects.toBe('unknown font')

    const { engine, run } = setup(workspace({}), [])
    const analysis = await engine.analyze(REQUEST)
    run.mockResolvedValue({ missing: [], read: [], ms: 1, report: { ...REPORT, error: 'unknown variable' } })
    await expect(engine.render(analysis)).rejects.toThrow('unknown variable')
  })

  it('fails when the workspace cannot be read', async () => {
    const provider = workspace({})
    vi.spyOn(provider, 'read').mockResolvedValue({ ok: false, error: { code: 'permission-lost' } })
    const { engine } = setup(provider, ['wisch.json'])

    await expect(engine.analyze(REQUEST)).rejects.toThrow('permission-lost')
  })
})
