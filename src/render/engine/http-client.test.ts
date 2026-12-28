import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEngine } from './http-client'
import type { EngineInput } from './workspace'

const bytes = (text: string) => new TextEncoder().encode(text)
const base64 = (text: string) => btoa(text)

function input(overrides: Partial<EngineInput> = {}): EngineInput {
  return {
    paths: ['wisch.json', 'doc.md'],
    files: new Map(),
    path: 'doc.md',
    source: '# Hi',
    locale: 'en-GB',
    today: '2026-01-02',
    render: false,
    ...overrides,
  }
}

const REPORT = {
  missing: [],
  read: ['doc.md'],
  diagnostics: [],
  blocking: [],
  canExport: true,
  settings: { profile: null, theme: 'classic', layout: 'plain', locale: 'en-GB', paper: 'a4' },
  layout: { declaration: { fields: {}, profile: {} } },
  body: '# Hi',
  bodyStartLine: 1,
  markdown: '# Hi',
  lineMap: { 1: 1 },
}

interface Request {
  url: string
  body: {
    paths: string[]
    files: Record<string, string | null>
    path: string
    source: string
    locale: string
    today: string
    render: boolean
  }
  authorization: string | null
  contentType: string | null
}

beforeEach(() => {
  vi.stubGlobal('sessionStorage', { getItem: (key: string) => key === 'wisch:ui-token' ? 'secret' : null })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the HTTP engine client', () => {
  it('posts the files as base64 and maps the report, PDF and missing files', async () => {
    const requests: Request[] = []
    vi.stubGlobal('fetch', vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async (url, init) => {
      const request = JSON.parse(String(init.body)) as Request['body']
      const headers = init.headers as Record<string, string>
      requests.push({ url, body: request, authorization: headers.Authorization ?? null, contentType: headers['Content-Type'] ?? null })
      if (!('wisch.json' in request.files)) {
        return new Response(JSON.stringify({ missing: ['wisch.json'] }), { status: 200 })
      }
      return new Response(JSON.stringify({
        missing: [],
        report: { ...REPORT, pageCount: 2 },
        pdf: base64('%PDF-1.7'),
      }), { status: 200 })
    }))

    const ready = vi.fn<(ready: boolean) => void>()
    const engine = createEngine(ready)
    await Promise.resolve()
    expect(ready).toHaveBeenCalledWith(true)

    const missing = await engine.run(input({
      files: new Map([['doc.md', bytes('# Hi')], ['gone.md', null]]),
    }))
    expect(missing).toEqual({ missing: ['wisch.json'] })

    const done = await engine.run(input({
      render: true,
      files: new Map([['doc.md', bytes('# Hi')], ['wisch.json', bytes('{}')]]),
    }))
    expect(done).toMatchObject({
      missing: [],
      read: ['doc.md'],
      pdf: bytes('%PDF-1.7'),
      report: { pageCount: 2, lineMap: { 1: 1 }, canExport: true },
    })
    expect(typeof (done as { ms: number }).ms).toBe('number')
    expect(requests[0]).toMatchObject({
      url: '/api/engine/run',
      authorization: 'Bearer secret',
      contentType: 'application/json',
      body: {
        paths: ['wisch.json', 'doc.md'],
        files: { 'doc.md': base64('# Hi'), 'gone.md': null },
        path: 'doc.md',
        source: '# Hi',
        locale: 'en-GB',
        today: '2026-01-02',
        render: false,
      },
    })
    expect(requests[1].body.files).toEqual({ 'doc.md': base64('# Hi'), 'wisch.json': base64('{}') })
    expect(requests[1].body.render).toBe(true)
  })

  it('reports an engine problem string and a network failure', async () => {
    const fetch = vi.fn<() => Promise<Response>>(async () => new Response(JSON.stringify({ ok: false, error: 'unknown font' }), { status: 200 }))
    vi.stubGlobal('fetch', fetch)
    const engine = createEngine()
    await expect(engine.run(input())).rejects.toBe('unknown font')

    fetch.mockRejectedValueOnce(new TypeError('offline'))
    await expect(engine.run(input())).rejects.toThrow('The local engine could not be reached.')
  })

  it('only sends the newest waiting render of each lane and keeps exports', async () => {
    const resolvers: Array<(response: Response) => void> = []
    vi.stubGlobal('fetch', vi.fn<(url: string, init: RequestInit) => Promise<Response>>((_url, init) => new Promise<Response>(resolve => {
      resolvers.push(resolve)
      void init
    })))

    const engine = createEngine()
    const lane = {}
    const first = engine.run(input({ source: 'a' }), { lane, number: 1 })
    const stale = engine.run(input({ source: 'b' }), { lane, number: 2 })
    const kept = engine.run(input({ source: 'export' }))
    const newest = engine.run(input({ source: 'c' }), { lane, number: 3 })
    await expect(stale).rejects.toThrow('A newer render replaced this one.')

    const answer = (source: string) => new Response(JSON.stringify({
      missing: [],
      report: { ...REPORT, body: source },
    }), { status: 200 })
    for (const source of ['a', 'export', 'c']) {
      await vi.waitFor(() => expect(resolvers.length).toBeGreaterThan(0))
      resolvers.shift()!(answer(source))
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    const results = await Promise.all([first, kept, newest])
    expect(results.map(result => (result as { report: { body: string } }).report.body)).toEqual(['a', 'export', 'c'])
  })
})
