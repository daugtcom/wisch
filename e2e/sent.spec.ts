import { expectEditorText, sourceEditor } from './editor'
import { test as base, expect, type Page } from './test'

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

async function readWorkspaceFile(page: Page, path: string): Promise<string> {
  return page.evaluate(async filePath => {
    const parts = filePath.split('/')
    let folder = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('workspaces')).getDirectoryHandle('default')
    for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part)
    const file = await (await folder.getFileHandle(parts.at(-1)!)).getFile()
    return file.text()
  }, path)
}

async function pasteDocument(page: Page, source: string) {
  await page.goto('/')
  await page.getByLabel('Paste text').fill(source)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page).toHaveURL(/\/edit\?/)
}

test.describe('desktop', () => {
  test.use({ viewport: { width: 1440, height: 1000 } })

  test('marks the example as sent with a note and keeps the sent chip after reload', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Try an example' }).click()
    await expect(page).toHaveURL(/\/edit\?/)
    await expect(page.getByRole('button', { name: 'Download PDF' })).toBeEnabled({ timeout: 15000 })
    await expect(page.locator('.status-sent')).toHaveCount(0)

    await page.getByRole('button', { name: 'Mark as sent' }).click()
    const dialog = page.getByRole('dialog', { name: 'Mark as sent' })
    await expect(dialog).toBeVisible()
    const note = dialog.getByLabel('Note (optional)')
    const date = dialog.getByLabel('Date sent')
    await expect(note).toBeFocused()
    await expect(date).toHaveValue(await page.evaluate(() => {
      const now = new Date()
      const month = String(now.getMonth() + 1).padStart(2, '0')
      const day = String(now.getDate()).padStart(2, '0')
      return `${now.getFullYear()}-${month}-${day}`
    }))
    // The browser workspace has no folder to export next to.
    await expect(dialog.getByLabel('Also save the PDF next to the document')).toHaveCount(0)

    await note.fill('Sent to Stadt Wien')
    await date.fill('2026-12-19')
    await dialog.getByRole('button', { name: 'Mark as sent' }).click()
    await expect(dialog).toBeHidden()

    const chip = page.locator('.status-sent')
    await expect(chip).toHaveText('Sent 2026-12-19')
    await expect(chip).toHaveAttribute('title', 'Sent to Stadt Wien')

    // History has the sent entry with the note, chosen date and document source.
    const index = JSON.parse(await readWorkspaceFile(page, '.wisch/history/index.json'))
    const folder = index['Example letter.md']
    expect(typeof folder).toBe('string')
    const entries = JSON.parse(await readWorkspaceFile(page, `.wisch/history/${folder}/entries.json`))
    const sent = entries.find((entry: { kind: string }) => entry.kind === 'sent')
    expect(sent).toMatchObject({ kind: 'sent', name: 'Sent to Stadt Wien', note: 'Sent to Stadt Wien' })
    const localDate = await page.evaluate(createdAt => {
      const value = new Date(createdAt)
      const month = String(value.getMonth() + 1).padStart(2, '0')
      const day = String(value.getDate()).padStart(2, '0')
      return `${value.getFullYear()}-${month}-${day}`
    }, sent.createdAt)
    expect(localDate).toBe('2026-12-19')
    const source = await readWorkspaceFile(page, `.wisch/history/${folder}/${sent.file}`)
    expect(source).toContain('# Offer: website relaunch')
    expect(source).toMatch(/^date: 2026-12-19$/m)
    expect(await readWorkspaceFile(page, 'Example letter.md')).toBe(source)
    expect(entries).not.toContainEqual(expect.objectContaining({ kind: 'agent-edit' }))

    // Saving the PDF is not offered; no PDF was written into history.
    const historyFiles = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory()
      const workspace = await (await root.getDirectoryHandle('workspaces')).getDirectoryHandle('default')
      const history = await workspace.getDirectoryHandle('.wisch').then(dir => dir.getDirectoryHandle('history'))
      const names: string[] = []
      for await (const [name, handle] of history.entries()) {
        if (handle.kind === 'file') names.push(name)
        else {
          for await (const [child] of handle.entries()) names.push(`${name}/${child}`)
        }
      }
      return names
    })
    expect(historyFiles.some(name => name.endsWith('.pdf'))).toBe(false)

    await page.reload()
    await expect(page.locator('.status-sent')).toHaveText('Sent 2026-12-19')
  })

  test('saves pending edits before recording the sent entry', async ({ page }) => {
    await pasteDocument(page, '# Note\n\nHello\n')
    const editor = sourceEditor(page)
    await expectEditorText(editor, '# Note\n\nHello\n')
    await editor.click()
    await editor.press('ControlOrMeta+End')
    await page.keyboard.type('Again')

    // No wait for autosave: confirming saves the pending edit first.
    await page.getByRole('button', { name: 'Mark as sent' }).click()
    const dialog = page.getByRole('dialog', { name: 'Mark as sent' })
    await dialog.getByLabel('Note (optional)').fill('Sent right away')
    await dialog.getByRole('button', { name: 'Mark as sent' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('.status-sent')).toBeVisible()

    const index = JSON.parse(await readWorkspaceFile(page, '.wisch/history/index.json'))
    const path = Object.keys(index).find(key => key.startsWith('Note'))!
    const entries = JSON.parse(await readWorkspaceFile(page, `.wisch/history/${index[path]}/entries.json`))
    const sent = entries.find((entry: { kind: string }) => entry.kind === 'sent')
    const source = await readWorkspaceFile(page, `.wisch/history/${index[path]}/${sent.file}`)
    expect(source).toContain('Again')
    expect(await readWorkspaceFile(page, path)).toBe(source)
  })
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('marks a document as sent from the phone layout', async ({ page }) => {
    await pasteDocument(page, '# Note\n\nHello\n')
    const trigger = page.getByRole('button', { name: 'Mark as sent' })
    await expect(trigger).toBeVisible()
    await expect(page.locator('.label-narrow')).toBeVisible()
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: 'Mark as sent' })
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('Note (optional)').fill('Sent from phone')
    await dialog.getByRole('button', { name: 'Mark as sent' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('.status-sent')).toHaveText(/^Sent \d{4}-\d{2}-\d{2}$/)
  })
})
