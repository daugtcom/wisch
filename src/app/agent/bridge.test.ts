import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  agentCommandSchemas,
  type AgentResult,
  type ReadFileResult,
  type RenderOutput,
  type WriteResult,
} from '../../core-wasm/agent-commands'
import { listEntries } from '../../core-wasm/history'
import { MemoryWorkspace } from '../../storage'
import type { StorageProvider } from '../../storage'
import { createWorkspaceIndex } from '../../core-wasm/workspace'
import {
  createWebMcpBridge,
  findModelContext,
  type AgentEditEvent,
  type WebMcpBridge,
  type WebMcpModelContext,
  type WebMcpTool,
} from './bridge'

class FakeModelContext implements WebMcpModelContext {
  readonly tools = new Map<string, WebMcpTool>()

  registerTool(tool: WebMcpTool) {
    this.tools.set(tool.name, tool)
  }
}

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.()
})

function installFakeNavigator(fake: FakeModelContext) {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'modelContext')
  Object.defineProperty(navigator, 'modelContext', {
    value: fake,
    configurable: true,
    writable: true,
  })
  const cleanup = () => {
    if (descriptor) Object.defineProperty(navigator, 'modelContext', descriptor)
    else delete (navigator as Navigator & { modelContext?: unknown }).modelContext
  }
  cleanups.push(cleanup)
  return cleanup
}

const DEFAULT_DOC = '---\ntitle: Offer\n---\nHello world.\n'

interface SetupOptions {
  files?: Record<string, string>
  render?: () => RenderOutput | Promise<RenderOutput>
  fake?: FakeModelContext
  now?: () => Date
}

async function setup(options: SetupOptions = {}) {
  const workspace = new MemoryWorkspace(options.files ?? { 'doc.md': DEFAULT_DOC })
  const provider = workspace.open()
  const index = await createWorkspaceIndex(provider)
  const fake = options.fake ?? new FakeModelContext()
  if (!options.fake) installFakeNavigator(fake)
  let tick = 0
  const bridge = createWebMcpBridge({
    provider,
    index,
    browserLocale: 'en-GB',
    now: options.now ?? (() => new Date(Date.UTC(2026, 11, 21, 10, 0, tick++))),
    render: options.render ?? (async () => ({
      pdf: new TextEncoder().encode('%PDF-fake'),
      pageCount: 1,
      pages: [new Uint8Array([0xff, 0xd8, 0xff])],
      warnings: ['layout warning'],
    })),
  })
  await bridge.ready
  cleanups.push(() => {
    bridge.dispose()
    index.dispose()
  })
  return { workspace, provider, index, fake, bridge }
}

async function call<T>(fake: FakeModelContext, name: string, input: unknown): Promise<AgentResult<T>> {
  const tool = fake.tools.get(name)
  if (!tool) throw new Error(`Tool ${name} was not registered`)
  return await tool.execute(input, { signal: new AbortController().signal }) as AgentResult<T>
}

async function fileText(provider: StorageProvider, path: string) {
  const result = await provider.read(path)
  if (!result.ok) throw new Error(`read failed: ${result.error.code}`)
  return new TextDecoder().decode(result.value.bytes)
}

describe('WebMCP bridge registration', () => {
  it('feature-detects navigator.modelContext and registers all 12 tools with guide pointers', async () => {
    const { fake, bridge } = await setup()
    expect(findModelContext()).toBe(fake)
    const schemas = await agentCommandSchemas()
    expect([...fake.tools.keys()]).toEqual(schemas.map(schema => schema.name))

    for (const schema of schemas) {
      const tool = fake.tools.get(schema.name)!
      expect(tool.description.startsWith(schema.description)).toBe(true)
      expect(tool.description).toMatch(/format guide/i)
      expect(tool.description).toContain('baseVersionTag')
      expect(tool.inputSchema).toEqual(schema.inputSchema)
    }

    expect(bridge.getSnapshot().supported).toBe(true)
    expect(bridge.getSnapshot().connected).toBe(true)
  })

  it('also finds document.modelContext from the WebMCP research probe', () => {
    const fake = new FakeModelContext()
    expect(findModelContext({ document: { modelContext: fake } })).toBe(fake)
    expect(findModelContext({ document: {}, navigator: { modelContext: fake } })).toBe(fake)
    expect(findModelContext({ document: {}, navigator: {} })).toBeUndefined()
  })

  it('does nothing when WebMCP is unavailable', async () => {
    const workspace = new MemoryWorkspace({ 'doc.md': DEFAULT_DOC })
    const provider = workspace.open()
    const index = await createWorkspaceIndex(provider)
    const bridge = createWebMcpBridge({ provider, index, modelContext: null })
    await bridge.ready
    expect(bridge.getSnapshot()).toMatchObject({ supported: false, connected: false, activity: [], lastEdit: null })
    expect(() => bridge.dispose()).not.toThrow()
    index.dispose()
  })
})

describe('WebMCP bridge tool execution', () => {
  it('executes set_field, updates the file and history, and records activity and the undo source', async () => {
    const { fake, bridge, provider } = await setup()
    const edits = vi.fn<(edit: AgentEditEvent) => void>()
    bridge.subscribeEdits(edits)

    const read = await call<ReadFileResult>(fake, 'read_file', { path: 'doc.md' })
    expect(read.ok).toBe(true)
    if (!read.ok) return

    const result = await call<WriteResult>(fake, 'set_field', {
      path: 'doc.md',
      baseVersionTag: read.value.versionTag,
      field: 'recipient.name',
      value: 'Alex',
    })
    expect(result.ok).toBe(true)

    const text = await fileText(provider, 'doc.md')
    expect(text).toContain('recipient:')
    expect(text).toContain('name: Alex')
    expect(text).toContain('Hello world.')

    const history = await listEntries(provider, 'doc.md')
    expect(history.ok).toBe(true)
    if (history.ok) expect(history.value[0]).toMatchObject({ kind: 'agent-edit' })

    const snapshot = bridge.getSnapshot()
    expect(snapshot.lastEdit).toMatchObject({
      path: 'doc.md',
      before: DEFAULT_DOC,
      after: text,
      tool: 'set_field',
    })
    expect(snapshot.activity[0]).toMatchObject({ tool: 'set_field', status: 'ok', path: 'doc.md' })
    expect(edits).toHaveBeenCalledWith({ path: 'doc.md', before: DEFAULT_DOC, after: text, tool: 'set_field' })
  })

  it('aborts a tool call whose signal is already aborted', async () => {
    const { fake, bridge, provider } = await setup()
    const controller = new AbortController()
    controller.abort()
    const tool = fake.tools.get('set_field')!
    await expect(tool.execute({
      path: 'doc.md',
      baseVersionTag: 'm1',
      field: 'title',
      value: 'Never',
    }, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(await fileText(provider, 'doc.md')).toBe(DEFAULT_DOC)
    expect(bridge.getSnapshot().lastEdit).toBeNull()
    expect(bridge.getSnapshot().activity).toEqual([])
  })

  it('rejects a stale version tag without changing the file', async () => {
    const { fake, bridge, provider } = await setup()
    const result = await call<WriteResult>(fake, 'set_field', {
      path: 'doc.md',
      baseVersionTag: 'stale-tag',
      field: 'title',
      value: 'Changed',
    })
    expect(result).toMatchObject({ ok: false, error: { code: 'stale' } })
    if (!result.ok) expect(typeof result.error.currentVersionTag).toBe('string')
    expect(await fileText(provider, 'doc.md')).toBe(DEFAULT_DOC)
    expect(bridge.getSnapshot().lastEdit).toBeNull()
    expect(bridge.getSnapshot().activity[0]).toMatchObject({
      tool: 'set_field',
      status: 'error',
      message: 'stale',
    })
  })

  it('returns preview page data URLs and keeps the prepared PDF for download', async () => {
    const { fake, bridge } = await setup()
    const preview = await call<{ pageCount: number; pages: string[]; warnings: string[] }>(
      fake,
      'render_preview',
      { path: 'doc.md' },
    )
    expect(preview.ok).toBe(true)
    if (preview.ok) {
      expect(preview.value.pageCount).toBe(1)
      expect(preview.value.warnings).toEqual(['layout warning'])
      expect(preview.value.pages[0]).toMatch(/^data:image\/jpeg;base64,/)
    }

    const exported = await call<Record<string, unknown>>(fake, 'prepare_export', { path: 'doc.md' })
    expect(exported.ok).toBe(true)
    if (exported.ok) {
      expect(exported.value).toMatchObject({ path: 'doc.md', pageCount: 1, warnings: ['layout warning'], downloadReady: true })
      expect('pdf' in exported.value).toBe(false)
    }
    const prepared = bridge.getSnapshot().preparedExport
    expect(prepared?.path).toBe('doc.md')
    expect(prepared?.source).toBe(DEFAULT_DOC)
    expect(new TextDecoder().decode(prepared?.pdf)).toBe('%PDF-fake')
    expect(bridge.getSnapshot().activity[0]).toMatchObject({ tool: 'prepare_export', status: 'ok' })
  })

  it('drops the prepared PDF once a file it may depend on changes', async () => {
    const { fake, bridge, workspace } = await setup()
    const other = workspace.open()
    await call(fake, 'prepare_export', { path: 'doc.md' })

    // The document itself is compared by its text in the workbench.
    const doc = await other.read('doc.md')
    if (!doc.ok) throw new Error('read failed')
    await other.write('doc.md', new TextEncoder().encode('Changed.\n'), doc.value.versionTag)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(bridge.getSnapshot().preparedExport).not.toBeNull()

    await other.write('wisch.json', new TextEncoder().encode('{}'), null)
    await vi.waitFor(() => expect(bridge.getSnapshot().preparedExport).toBeNull())
  })

  it('offers no PDF when the workspace changes while it is made', async () => {
    let change = async () => {}
    const { fake, bridge, workspace, index } = await setup({
      render: async () => {
        await change()
        return { pdf: new TextEncoder().encode('%PDF-old'), pageCount: 1, pages: [], warnings: [] }
      },
    })
    change = async () => {
      const seen = new Promise<void>(resolve => { index.onChange(() => resolve()) })
      await workspace.open().write('wisch.json', new TextEncoder().encode('{}'), null)
      await seen
    }

    const result = await call(fake, 'prepare_export', { path: 'doc.md' })
    expect(result).toMatchObject({ ok: true, value: { downloadReady: false } })
    expect(bridge.getSnapshot().preparedExport).toBeNull()
  })

  describe('across midnight', () => {
    afterEach(() => vi.useRealTimers())

    it('drops the prepared PDF when the day ends', async () => {
      let clock = new Date(2026, 11, 21, 23, 59, 59)
      const { fake, bridge } = await setup({ now: () => clock })
      vi.useFakeTimers()
      await call(fake, 'prepare_export', { path: 'doc.md' })
      expect(bridge.getSnapshot().preparedExport?.day).toBe('2026-12-21')

      clock = new Date(2026, 11, 22, 0, 0, 0)
      vi.advanceTimersByTime(1000)
      expect(bridge.getSnapshot().preparedExport).toBeNull()
    })

    it('refuses yesterday\'s PDF when the timer is late', async () => {
      let clock = new Date(2026, 11, 21, 23, 0)
      const { fake, bridge } = await setup({ now: () => clock })
      await call(fake, 'prepare_export', { path: 'doc.md' })
      expect(bridge.expirePreparedExport()).toBe(false)

      // The computer slept past midnight.
      clock = new Date(2026, 11, 22, 8, 0)
      expect(bridge.expirePreparedExport()).toBe(true)
      expect(bridge.getSnapshot().preparedExport).toBeNull()
    })

    it('offers no PDF that was made across midnight', async () => {
      let clock = new Date(2026, 11, 21, 23, 59, 59)
      const { fake, bridge } = await setup({
        now: () => clock,
        render: () => {
          clock = new Date(2026, 11, 22, 0, 0, 1)
          return { pdf: new TextEncoder().encode('%PDF-old'), pageCount: 1, pages: [], warnings: [] }
        },
      })
      const result = await call(fake, 'prepare_export', { path: 'doc.md' })
      expect(result).toMatchObject({ ok: true, value: { downloadReady: false } })
      expect(bridge.getSnapshot().preparedExport).toBeNull()
    })
  })

  it('undoes the most recent agent edit with the current tag and records history', async () => {
    const { fake, bridge, provider } = await setup()
    const read = await call<ReadFileResult>(fake, 'read_file', { path: 'doc.md' })
    if (!read.ok) throw new Error('read failed')
    const first = await call<WriteResult>(fake, 'set_field', {
      path: 'doc.md',
      baseVersionTag: read.value.versionTag,
      field: 'title',
      value: 'First',
    })
    if (!first.ok) throw new Error('first edit failed')
    const afterFirst = await fileText(provider, 'doc.md')
    const second = await call<WriteResult>(fake, 'replace_text', {
      path: 'doc.md',
      baseVersionTag: first.value.versionTag,
      find: 'Hello world.',
      replace: 'Goodbye world.',
    })
    expect(second.ok).toBe(true)
    expect(await fileText(provider, 'doc.md')).toContain('Goodbye world.')

    const undo = await bridge.undoLastEdit()
    expect(undo).toEqual({ ok: true })
    expect(await fileText(provider, 'doc.md')).toBe(afterFirst)
    expect(bridge.getSnapshot().lastEdit).toBeNull()
    expect(bridge.getSnapshot().activity[0]).toMatchObject({ tool: 'undo', status: 'ok', path: 'doc.md' })

    const history = await listEntries(provider, 'doc.md')
    expect(history.ok).toBe(true)
    if (history.ok) {
      // created + set_field agent-edit + replace_text agent-edit + undo agent-edit
      expect(history.value.filter(entry => entry.kind === 'agent-edit').length).toBeGreaterThanOrEqual(3)
    }
  })
})

// Keep the type import used for clarity when extending the tests.
export type { WebMcpBridge }
