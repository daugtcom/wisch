import { allowClipboard, test as base, expect, type Page } from './test'
import { expectEditorText, sourceEditor } from './editor'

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

async function openExample(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Try an example' }).click()
  await expect(page.getByRole('heading', { name: 'Example letter' })).toBeVisible()
  await expectEditorText(sourceEditor(page), /Offer: website relaunch/)
}

test('Copy for AI puts the format guide and document on the clipboard', async ({ browserName, context, page, errors }) => {
  await allowClipboard(context, browserName)
  await openExample(page)

  await page.getByRole('button', { name: 'Copy' }).click()
  await page.getByRole('menuitem', { name: 'Copy for AI' }).click()
  await expect(page.getByText('Copied for AI')).toBeVisible()

  const copied = await page.evaluate(() => navigator.clipboard.readText())
  expect(copied).toContain('# Wisch format guide')
  expect(copied).toContain('# Current document: `Example letter.md`')
  expect(copied).toContain('Offer: website relaunch')
  expect(copied).toContain('Dear Ms Berger,')
  expect(copied).toContain('Reply format')

  await page.getByRole('button', { name: 'Copy' }).click()
  await page.getByRole('menuitem', { name: 'Copy Markdown' }).click()
  const markdown = await page.evaluate(() => navigator.clipboard.readText())
  expect(markdown).toMatch(/^---\ntitle: Example letter\n---\n# Offer: website relaunch/)
  expect(errors).toEqual([])
})

test('Copy as formatted text puts HTML and plain text on the clipboard', async ({ browserName, context, page, errors }) => {
  await allowClipboard(context, browserName)
  await openExample(page)

  await page.getByRole('button', { name: 'Copy' }).click()
  await page.getByRole('menuitem', { name: 'Copy as formatted text' }).click()
  await expect(page.getByText('Copied formatted text')).toBeVisible()

  const parts = await page.evaluate(async () => {
    const result: Record<string, string> = {}
    const items = await navigator.clipboard.read()
    for (const item of items) {
      for (const type of item.types) {
        result[type] = await (await item.getType(type)).text()
      }
    }
    return result
  })
  // WebKit adds inline styles to copied HTML.
  expect(parts['text/html']).toMatch(/<h1\b[^>]*>Offer: website relaunch<\/h1>/)
  expect(parts['text/html']).toContain('<table')
  expect(parts['text/plain']).toContain('Offer: website relaunch')
  expect(parts['text/plain']).toContain('Dear Ms Berger,')
  expect(parts['text/plain']).not.toContain('title: Example letter')
  expect(errors).toEqual([])
})

test('Paste from AI extracts, validates, replaces and records a history entry', async ({ page, errors }) => {
  await openExample(page)
  const source = sourceEditor(page)

  await page.getByRole('button', { name: 'Copy' }).click()
  await page.getByRole('menuitem', { name: 'Paste from AI' }).click()
  const dialog = page.getByRole('dialog', { name: 'Paste from AI' })
  await expect(dialog).toBeVisible()

  const answer = `Here is the updated document:

\`\`\`markdown
---
title: Example letter
---
# Offer: website relaunch

Dear Ms Berger,

This is the AI rewrite.
\`\`\`

Hope this helps.`
  await dialog.getByRole('textbox', { name: 'Assistant answer' }).fill(answer)
  await dialog.getByRole('button', { name: 'Validate' }).click()
  await expect(dialog.getByText('No problems found. Ready to replace the document.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Replace document' }).click()
  await expect(dialog).toBeHidden()

  const expected = '---\ntitle: Example letter\n---\n# Offer: website relaunch\n\nDear Ms Berger,\n\nThis is the AI rewrite.\n'
  await expectEditorText(source, expected)
  await expect(page.locator('.cm-agent-edit')).toBeVisible()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()

  await expect.poll(async () => page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const workspaces = await root.getDirectoryHandle('workspaces')
    const workspace = await workspaces.getDirectoryHandle('default')
    const wisch = await workspace.getDirectoryHandle('.wisch')
    const history = await wisch.getDirectoryHandle('history')
    const index = JSON.parse(await (await (await history.getFileHandle('index.json')).getFile()).text())
    const folder = index['Example letter.md']
    if (!folder) return []
    const dir = await history.getDirectoryHandle(folder)
    const entries = JSON.parse(await (await (await dir.getFileHandle('entries.json')).getFile()).text())
    return entries.map((entry: { kind: string }) => entry.kind)
  })).toContain('agent-edit')

  await source.press('ControlOrMeta+End')
  await page.keyboard.type('x')
  await expect(page.locator('.cm-agent-edit')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('Paste from AI shows validation diagnostics before replacing', async ({ page, errors }) => {
  await openExample(page)

  await page.getByRole('button', { name: 'Copy' }).click()
  await page.getByRole('menuitem', { name: 'Paste from AI' }).click()
  const dialog = page.getByRole('dialog', { name: 'Paste from AI' })
  await dialog.getByRole('textbox', { name: 'Assistant answer' }).fill('```markdown\n# Test\n\n::toc\n```')
  await dialog.getByRole('button', { name: 'Validate' }).click()
  await expect(dialog.getByRole('list', { name: 'Diagnostics' })).toContainText('Unknown directive "::toc"')
  await dialog.getByRole('button', { name: 'Replace document' }).click()
  await expect(dialog).toBeHidden()
  await expectEditorText(sourceEditor(page), '# Test\n\n::toc\n')
  expect(errors).toEqual([])
})

test('Set up for agents is hidden in the browser workspace', async ({ page, errors }) => {
  await openExample(page)
  await page.getByRole('button', { name: 'This browser' }).click()
  await expect(page.getByRole('menuitem', { name: 'Settings…' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Start screen' })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'About Wisch' })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Set up for agents' })).toHaveCount(0)
  expect(errors).toEqual([])
})
