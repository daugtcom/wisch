import { expect, test as base, type Page } from './test'
import { expectEditorText, sourceEditor } from './editor'

const test = base.extend<{ errors: string[] }>({
  errors: async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`)
    })
    await use(errors)
    expect(errors).toEqual([])
  },
})

test.use({ viewport: { width: 1440, height: 1000 } })

const TOOLS = [
  'list_workspace', 'read_file', 'get_layout_fields', 'create_document',
  'set_field', 'replace_text', 'write_document', 'write_file',
  'validate', 'render_preview', 'save_version', 'prepare_export',
] as const

interface ToolResult<T = unknown> {
  ok: boolean
  value?: T
  error?: { code: string; currentVersionTag?: string | null }
}

/** Installs a fake WebMCP `navigator.modelContext` that records registered tools. */
async function installFakeModelContext(page: Page) {
  await page.addInitScript(() => {
    type RegisteredTool = {
      name: string
      execute: (input: unknown, options?: { signal?: AbortSignal }) => unknown
    }
    const registered = new Map<string, RegisteredTool>()
    const modelContext = {
      registerTool(tool: RegisteredTool, options?: { signal?: AbortSignal }) {
        registered.set(tool.name, tool)
        options?.signal?.addEventListener('abort', () => {
          if (registered.get(tool.name) === tool) registered.delete(tool.name)
        })
      },
    }
    Object.defineProperty(navigator, 'modelContext', { configurable: true, value: modelContext })
    Object.defineProperty(window, 'wischAgentFake', {
      configurable: true,
      value: {
        list: () => Array.from(registered.keys()),
        call: async (toolName: string, toolInput?: unknown) => {
          const tool = registered.get(toolName)
          if (!tool) throw new Error(`No WebMCP tool named ${toolName}`)
          return await tool.execute(toolInput ?? {}, { signal: new AbortController().signal })
        },
      },
    })
  })
}

function listTools(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const api = (window as unknown as { wischAgentFake: { list: () => string[] } }).wischAgentFake
    return api.list()
  })
}

function callTool<T = unknown>(page: Page, toolName: string, toolInput?: unknown): Promise<ToolResult<T>> {
  return page.evaluate(async args => {
    const api = (window as unknown as {
      wischAgentFake: { call: (name: string, input?: unknown) => Promise<unknown> }
    }).wischAgentFake
    return await api.call(args.toolName, args.toolInput) as { ok: boolean; value?: unknown; error?: unknown }
  }, { toolName, toolInput }).then(result => result as ToolResult<T>)
}

async function seedTemplate(page: Page) {
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const workspaces = await root.getDirectoryHandle('workspaces', { create: true })
    const workspace = await workspaces.getDirectoryHandle('default', { create: true })
    const templates = await workspace.getDirectoryHandle('templates', { create: true })
    const file = await templates.getFileHandle('letter.md', { create: true })
    const writable = await file.createWritable()
    await writable.write('---\ntitle: Agent letter\n---\nDear {{ recipient.name }},\n\nKind regards.\n')
    await writable.close()
  })
}

test('agent tools edit the open tab, prepare a PDF and undo the last edit', async ({ page }) => {
  await installFakeModelContext(page)
  await page.goto('/')
  await seedTemplate(page)
  await page.goto('/edit?ws=browser')

  // The bridge registers all 12 tools and the UI reports the connection.
  await expect(page.getByText('Agent connected', { exact: true })).toBeVisible()
  await expect.poll(async () => {
    const tools = await listTools(page)
    return TOOLS.every(tool => tools.includes(tool)) && tools.length === TOOLS.length
  }).toBe(true)

  // 1. create_document from the workspace template.
  const created = await callTool<{ path: string; versionTag: string }>(page, 'create_document', {
    path: 'agent-letter.md',
    baseVersionTag: null,
    template: 'letter',
  })
  expect(created).toMatchObject({ ok: true, value: { path: 'agent-letter.md' } })
  expect(created.value?.versionTag).toBeTruthy()

  // The created file is live in the workspace, so open it from Files.
  await page.getByRole('link', { name: 'agent-letter.md' }).click()
  await expect(page).toHaveURL(/doc=agent-letter\.md/)
  const editor = sourceEditor(page)
  await expectEditorText(editor, /Dear \{\{ recipient\.name \}\},/)
  await expectEditorText(editor, /Kind regards\./)

  // 2. set_field updates frontmatter, refreshes the editor and highlights the edit.
  const file = await callTool<{ content: string; versionTag: string }>(page, 'read_file', { path: 'agent-letter.md' })
  expect(file.ok).toBe(true)
  const setField = await callTool<{ path: string; versionTag: string }>(page, 'set_field', {
    path: 'agent-letter.md',
    baseVersionTag: file.value!.versionTag,
    field: 'recipient.name',
    value: 'Ms Berger',
  })
  expect(setField.ok).toBe(true)
  await expectEditorText(editor, /name: Ms Berger/)
  await expect(page.locator('.cm-agent-edit').first()).toBeVisible()

  // 3. replace_text updates the body with the new version tag.
  const replace = await callTool<{ path: string; versionTag: string; replaced: number }>(page, 'replace_text', {
    path: 'agent-letter.md',
    baseVersionTag: setField.value!.versionTag,
    find: 'Kind regards.',
    replace: 'Best regards.',
  })
  expect(replace).toMatchObject({ ok: true, value: { replaced: 1 } })
  await expectEditorText(editor, /Best regards\./)

  // A stale edit is rejected and leaves the editor untouched.
  const stale = await callTool(page, 'set_field', {
    path: 'agent-letter.md',
    baseVersionTag: file.value!.versionTag,
    field: 'title',
    value: 'Stale',
  })
  expect(stale).toMatchObject({ ok: false, error: { code: 'stale' } })
  await expectEditorText(editor, /Best regards\./)

  // 4. validate reports the document can be exported.
  const validated = await callTool<{ canExport: boolean; diagnostics: unknown[] }>(page, 'validate', {
    path: 'agent-letter.md',
  })
  expect(validated.ok).toBe(true)
  expect(validated.value?.canExport).toBe(true)

  // render_preview returns small JPEG page images as data URLs.
  const preview = await callTool<{ pageCount: number; pages: string[]; warnings: string[] }>(page, 'render_preview', {
    path: 'agent-letter.md',
  })
  expect(preview.ok).toBe(true)
  expect(preview.value!.pageCount).toBeGreaterThan(0)
  expect(preview.value!.pages.length).toBeGreaterThan(0)
  expect(preview.value!.pages.length).toBeLessThanOrEqual(6)
  expect(preview.value!.pages[0]).toMatch(/^data:image\/jpeg;base64,/)

  // 5. prepare_export makes a ready PDF and a visible Download button.
  const prepared = await callTool<{ path: string; pageCount: number; warnings: string[]; downloadReady: boolean }>(
    page,
    'prepare_export',
    { path: 'agent-letter.md' },
  )
  expect(prepared.ok).toBe(true)
  expect(prepared.value).toMatchObject({ path: 'agent-letter.md', downloadReady: true })
  const downloadButton = page.getByRole('button', { name: 'Download ready PDF' })
  await expect(downloadButton).toBeVisible()
  const downloading = page.waitForEvent('download')
  await downloadButton.click()
  const download = await downloading
  expect(download.suggestedFilename()).toMatch(/\.pdf$/)

  // The live Agent activity panel lists the recent calls.
  await page.getByRole('button', { name: 'Agent connected' }).click()
  await expect(page.getByRole('heading', { name: 'Agent activity' })).toBeVisible()
  const stats = page.locator('.agent-stats')
  await expect(stats).toContainText('Actions')
  await expect(stats).toContainText('Document edits')
  await expect(stats).toContainText('Failed')
  const activity = page.locator('.agent-activity')
  await expect(activity).toContainText('create_document')
  await expect(activity).toContainText('set_field')
  await expect(activity).toContainText('replace_text')
  await expect(activity).toContainText('validate')
  await expect(activity).toContainText('prepare_export')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('heading', { name: 'Agent activity' })).toBeHidden()

  // 6. Undo agent edit restores the source before the most recent edit.
  const history = async () => page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const workspaces = await root.getDirectoryHandle('workspaces')
    const workspace = await workspaces.getDirectoryHandle('default')
    const wisch = await workspace.getDirectoryHandle('.wisch')
    const historyRoot = await wisch.getDirectoryHandle('history')
    const index = JSON.parse(await (await (await historyRoot.getFileHandle('index.json')).getFile()).text())
    const folder = index['agent-letter.md']
    if (!folder) return { entries: [], sources: [] }
    const dir = await historyRoot.getDirectoryHandle(folder)
    const entries = JSON.parse(await (await (await dir.getFileHandle('entries.json')).getFile()).text()) as Array<{ kind: string; file: string }>
    const sources = await Promise.all(entries.map(async entry =>
      await (await (await dir.getFileHandle(entry.file)).getFile()).text()))
    return { entries, sources }
  })
  const beforeUndo = await history()
  await page.getByRole('button', { name: 'Undo agent edit' }).click()
  await expectEditorText(editor, /Kind regards\./)
  await expectEditorText(editor, /name: Ms Berger/)
  await expect(page.getByRole('button', { name: 'Undo agent edit' })).toHaveCount(0)
  const afterUndo = await history()
  expect(afterUndo.entries.length).toBeGreaterThanOrEqual(beforeUndo.entries.length)
  // History keeps the agent's version alongside the restored source.
  expect(afterUndo.sources.some(source => source.includes('Best regards.'))).toBe(true)

  // 7. A prepared PDF is not offered once the user edits the document.
  await callTool(page, 'prepare_export', { path: 'agent-letter.md' })
  await expect(downloadButton).toBeVisible()
  await editor.click()
  await page.keyboard.type('Typed by hand. ')
  await expect(downloadButton).toHaveCount(0)
})
