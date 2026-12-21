import { readFile } from 'node:fs/promises'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { EXAMPLE_PROFILE, SPEC_EXAMPLES } from '../src/core/pipeline/examples'
import { expectEditorText, sourceEditor } from './editor'
import { allowClipboard, test as base, expect, type Page } from './test'

/** Fails the test on page errors and console errors. */
const test = base.extend<{ errors: string[] }>({
  errors: async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await use(errors)
    expect(errors).toEqual([])
  },
})

test.use({ viewport: { width: 1440, height: 1000 } })

// Full three-browser runs share a machine; leave room for PDF rendering and downloads.
test.beforeEach(async () => {
  test.setTimeout(90000)
})

interface LaunchDocument {
  id: 'letter' | 'proposal' | 'agreement'
  title: string
  source: string
  /** Text that must be in the PDF of the pasted document. */
  expected: string[]
  /** Extra text pattern that must be in the PDF, for resolved references and similar. */
  pattern?: RegExp
  /** The edit an assistant makes in the Copy for AI round trip. */
  edit: { from: string; to: string; all?: boolean }
  /** Text in the source after the assistant edit, to wait for in the editor. */
  editedSource: RegExp
  /** Text that must be in the downloaded PDF after the assistant edit. */
  editedExpected: string[]
}

const DOCUMENTS: LaunchDocument[] = [
  {
    id: 'letter',
    title: 'Offer for Alex – internal review',
    source: SPEC_EXAMPLES['letter.md'],
    expected: ['Daugt GmbH', 'Hauptstraße 1', '2026-12-21', 'TO Alex', 'Dear Alex,'],
    edit: { from: '  name: Alex', to: '  name: Alex Carter' },
    editedSource: /name: Alex Carter/,
    editedExpected: ['Dear Alex Carter,'],
  },
  {
    id: 'proposal',
    title: 'Offer – website relaunch',
    source: SPEC_EXAMPLES['proposal.md'],
    expected: [
      'Offer – website relaunch',
      'Orchard & Co.',
      'Content review',
      'EUR 1,600',
      'Sam Novak',
      'Managing Director',
    ],
    edit: { from: 'EUR 1,600', to: 'EUR 1,750', all: true },
    editedSource: /EUR 1,750/,
    editedExpected: ['EUR 1,750', 'Sam Novak'],
  },
  {
    id: 'agreement',
    title: 'Mutual NDA',
    source: SPEC_EXAMPLES['agreement.md'],
    expected: [
      'Mutual NDA',
      'This agreement is made between Daugt GmbH',
      'and Orchard & Co., 1 Orchard Lane, Bristol.',
      'Confidentiality lasts 24 months.',
      'Term: 24 months',
    ],
    pattern: /see Section 1\./,
    edit: { from: 'term_months: 24', to: 'term_months: 36' },
    editedSource: /term_months: 36/,
    editedExpected: ['Confidentiality lasts 36 months.', 'Term: 36 months'],
  },
]

/** Writes the `daugt` profile into the browser workspace, then reloads the start screen. */
async function seedProfile(page: Page) {
  await page.goto('/')
  await page.evaluate(async profile => {
    const root = await navigator.storage.getDirectory()
    const workspaces = await root.getDirectoryHandle('workspaces', { create: true })
    const workspace = await workspaces.getDirectoryHandle('default', { create: true })
    const profiles = await workspace.getDirectoryHandle('profiles', { create: true })
    const file = await profiles.getFileHandle('daugt.json', { create: true })
    const writable = await file.createWritable()
    await writable.write(profile)
    await writable.close()
  }, EXAMPLE_PROFILE)
  await page.reload()
}

async function pasteDocument(page: Page, source: string) {
  await page.goto('/')
  await page.getByLabel('Paste text').fill(source)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page).toHaveURL(/\/edit\?/)
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 40000 })
}

async function downloadPdf(page: Page) {
  const button = page.getByRole('button', { name: 'Download PDF' })
  await expect(button).toBeEnabled({ timeout: 15000 })
  const saved = page.waitForEvent('download')
  await button.click()
  const download = await saved
  const path = await download.path()
  if (!path) throw new Error('The download did not produce a file')
  return { pdf: await readFile(path), filename: download.suggestedFilename() }
}

async function pdfText(pdf: Buffer) {
  const task = getDocument({ data: new Uint8Array(pdf), useSystemFonts: false })
  const document = await task.promise
  const pages: string[] = []
  for (let number = 1; number <= document.numPages; number++) {
    const { items } = await (await document.getPage(number)).getTextContent()
    pages.push(items.map(item => ('str' in item ? item.str : '')).join(' '))
  }
  await task.destroy()
  return pages.join(' ').replace(/\s+/g, ' ')
}

async function expectPdf(pdf: Buffer, expected: string[], pattern?: RegExp) {
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  const text = await pdfText(pdf)
  for (const part of expected) expect(text).toContain(part)
  if (pattern) expect(text).toMatch(pattern)
  expect(text).not.toContain('⟨')
}

/** Pulls the document source out of the clipboard payload written by "Copy for AI". */
function documentFromCopyForAi(copied: string): string {
  const marker = /# Current document: `[^`]+`[\s\S]*?\n```markdown\r?\n/
  const match = marker.exec(copied)
  if (!match) throw new Error('Copy for AI did not include the document block')
  const start = match.index + match[0].length
  const end = copied.indexOf('```', start)
  if (end < 0) throw new Error('The document block in Copy for AI is not closed')
  return copied.slice(start, end)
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

interface ToolResult<T = unknown> {
  ok: boolean
  value?: T
  error?: { code: string; message?: string }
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

for (const doc of DOCUMENTS) {
  test(`${doc.id}: pasted text becomes a downloaded PDF`, async ({ page }) => {
    await seedProfile(page)
    await pasteDocument(page, doc.source)
    await expect(page.getByRole('status').filter({ hasText: /problem/ })).toHaveCount(0)

    const { pdf } = await downloadPdf(page)
    await expectPdf(pdf, doc.expected, doc.pattern)
  })

  test(`${doc.id}: Copy for AI round trip updates the preview and downloads`, async ({ browserName, context, page }) => {
    await allowClipboard(context, browserName)
    await seedProfile(page)
    await pasteDocument(page, doc.source)

    await page.getByRole('button', { name: 'Copy' }).click()
    await page.getByRole('menuitem', { name: 'Copy for AI' }).click()
    await expect(page.getByText('Copied for AI')).toBeVisible()

    const copied = await page.evaluate(() => navigator.clipboard.readText())
    expect(copied).toContain('# Wisch format guide')
    expect(copied).toContain('# Current document: `')
    const document = documentFromCopyForAi(copied)
    expect(document).toBe(doc.source)

    // Simulate an assistant answering with the edited document in a Markdown block.
    expect(document).toContain(doc.edit.from)
    const edited = doc.edit.all
      ? document.split(doc.edit.from).join(doc.edit.to)
      : document.replace(doc.edit.from, doc.edit.to)
    expect(edited).not.toBe(document)
    const answer = [
      'Here is the updated document:',
      '',
      '```markdown',
      edited.trimEnd(),
      '```',
      '',
      'I changed the requested value and left the rest as it was.',
    ].join('\n')

    const rendersBefore = await page.evaluate(() => performance.getEntriesByName('wisch:render').length)
    const pageOne = page.locator('.page[data-page="1"] canvas')
    await expect(pageOne).toBeVisible()
    const before = await pageOne.screenshot()

    await page.getByRole('button', { name: 'Copy' }).click()
    await page.getByRole('menuitem', { name: 'Paste from AI' }).click()
    const dialog = page.getByRole('dialog', { name: 'Paste from AI' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('textbox', { name: 'Assistant answer' }).fill(answer)
    await dialog.getByRole('button', { name: 'Validate' }).click()
    await expect(dialog.getByText('No problems found. Ready to replace the document.')).toBeVisible({ timeout: 15000 })
    await dialog.getByRole('button', { name: 'Replace document' }).click()
    await expect(dialog).toBeHidden()

    await expectEditorText(sourceEditor(page), doc.editedSource)
    await expect.poll(() => page.evaluate(() => performance.getEntriesByName('wisch:render').length), { timeout: 30000 })
      .toBeGreaterThan(rendersBefore)
    await expect.poll(async () => {
      try {
        const after = await page.locator('.page[data-page="1"] canvas').screenshot()
        return Buffer.compare(after, before) !== 0
      } catch {
        // The preview swaps page canvases while it re-renders; try again next tick.
        return false
      }
    }, { timeout: 30000 }).toBe(true)

    const { pdf } = await downloadPdf(page)
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    const text = await pdfText(pdf)
    for (const part of doc.editedExpected) expect(text).toContain(part)
    expect(text).not.toContain('⟨')
  })
}

test.describe('WebMCP test bridge', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'The WebMCP test bridge runs in Chromium only.')

  for (const doc of DOCUMENTS) {
    test(`${doc.id}: create_document, write_document and prepare_export download a PDF`, async ({ page }) => {
      await installFakeModelContext(page)
      await seedProfile(page)
      await page.goto('/edit?ws=browser')
      await expect(page.getByText('Agent connected', { exact: true })).toBeVisible({ timeout: 15000 })
      await expect.poll(async () => {
        const tools = await listTools(page)
        return ['create_document', 'write_document', 'prepare_export'].every(tool => tools.includes(tool))
      }).toBe(true)

      const path = `${doc.id}.md`
      const created = await callTool<{ path: string; versionTag: string }>(page, 'create_document', {
        path,
        baseVersionTag: null,
        title: doc.title,
      })
      expect(created).toMatchObject({ ok: true, value: { path } })
      expect(created.value?.versionTag).toBeTruthy()

      const written = await callTool<{ path: string; versionTag: string }>(page, 'write_document', {
        path,
        baseVersionTag: created.value!.versionTag,
        content: doc.source,
      })
      expect(written).toMatchObject({ ok: true, value: { path } })

      // Open the document the agent wrote, so the prepared PDF is offered for it.
      await page.getByRole('link', { name: path }).click()
      await expect(page).toHaveURL(new RegExp(`doc=${doc.id}\\.md`))
      await expectEditorText(sourceEditor(page), new RegExp(`title: ${doc.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))

      const prepared = await callTool<{ path: string; pageCount: number; warnings: string[]; downloadReady: boolean }>(
        page,
        'prepare_export',
        { path },
      )
      expect(prepared).toMatchObject({ ok: true, value: { path, downloadReady: true } })

      const downloadButton = page.getByRole('button', { name: 'PDF ready — Download' })
      await expect(downloadButton).toBeVisible()
      const downloading = page.waitForEvent('download')
      await downloadButton.click()
      const download = await downloading
      const downloadPath = await download.path()
      if (!downloadPath) throw new Error('The download did not produce a file')
      const pdf = await readFile(downloadPath)
      await expectPdf(pdf, doc.expected, doc.pattern)
    })
  }
})
