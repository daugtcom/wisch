import { readFile } from 'node:fs/promises'
import { test as base, expect, type Page, downloadName } from './test'
import { expectEditorText, fillPasteBox, sourceEditor } from './editor'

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

async function pasteDocument(page: Page, source: string) {
  await page.goto('/')
  await fillPasteBox(page, source)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page).toHaveURL(/\/edit\?/)
}

/** Reads a file from the browser workspace's OPFS tree. */
async function readOpfsFile(page: Page, path: string): Promise<string> {
  return page.evaluate(async path => {
    const root = await navigator.storage.getDirectory()
    const workspaces = await root.getDirectoryHandle('workspaces')
    const workspace = await workspaces.getDirectoryHandle('default')
    const parts = path.split('/')
    const name = parts.pop()!
    let dir = workspace
    for (const part of parts) dir = await dir.getDirectoryHandle(part)
    const handle = await dir.getFileHandle(name)
    return await (await handle.getFile()).text()
  }, path)
}

/**
 * Changes a file in the browser workspace behind the app's back, like another
 * tab or an external editor would, and announces the change on the workspace
 * BroadcastChannel that the provider watches.
 */
async function outsideWrite(page: Page, path: string, content: string) {
  await page.evaluate(async ({ filePath, text }) => {
    const root = await navigator.storage.getDirectory()
    const workspaces = await root.getDirectoryHandle('workspaces', { create: true })
    const workspace = await workspaces.getDirectoryHandle('default', { create: true })
    const parts = filePath.split('/')
    const name = parts.pop()!
    let dir = workspace
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true })
    const handle = await dir.getFileHandle(name, { create: true })
    const writable = await handle.createWritable()
    await writable.write(text)
    await writable.close()
  }, { filePath: path, text: content })
  await page.evaluate(filePath => {
    const channel = new BroadcastChannel('wisch:default')
    channel.postMessage([{ type: 'changed', path: filePath }])
    channel.close()
  }, path)
  // Waits outside the page, because some tests stop its clock.
  await page.waitForTimeout(80)
}

async function removeOpfsFile(page: Page, path: string) {
  await page.evaluate(async filePath => {
    const root = await navigator.storage.getDirectory()
    const workspaces = await root.getDirectoryHandle('workspaces')
    const workspace = await workspaces.getDirectoryHandle('default')
    const parts = filePath.split('/')
    const name = parts.pop()!
    let dir = workspace
    for (const part of parts) dir = await dir.getDirectoryHandle(part)
    await dir.removeEntry(name)
  }, path)
}

test('autosave saves after typing and records settings on the first valid save', async ({ page }) => {
  await pasteDocument(page, '# Hello\n\nBody\n')
  const editor = sourceEditor(page)
  await expectEditorText(editor, '# Hello\n\nBody\n')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()

  await editor.click()
  await editor.press('ControlOrMeta+End')
  // The state lasts about a second, so start watching before typing.
  const unsaved = page.getByText('Unsaved', { exact: true }).waitFor()
  await page.keyboard.type('x')
  await unsaved
  await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 5000 })

  const locale = await page.evaluate(() => navigator.language)
  const expected = `---\nprofile: null\ntheme: classic\nlayout: plain\nlocale: ${locale}\n---\n# Hello\n\nBody\nx`
  await expectEditorText(editor, expected)
  await expect.poll(() => readOpfsFile(page, 'Hello.md')).toBe(expected)
})

test('invalid frontmatter is saved without recording settings', async ({ page }) => {
  await pasteDocument(page, '---\ntitle: : bad\n---\n# Bad\n\nBody\n')
  const editor = sourceEditor(page)
  await expectEditorText(editor, '---\ntitle: : bad\n---\n# Bad\n\nBody\n')

  await editor.click()
  await editor.press('ControlOrMeta+End')
  await page.keyboard.type('x')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 5000 })

  const saved = await readOpfsFile(page, 'Bad.md')
  expect(saved).toBe('---\ntitle: : bad\n---\n# Bad\n\nBody\nx')
  expect(saved).not.toContain('profile:')
})

test('a clean outside change reloads with a notice', async ({ page }) => {
  await pasteDocument(page, '# Outside\n\nOriginal.\n')
  const editor = sourceEditor(page)
  await expectEditorText(editor, '# Outside\n\nOriginal.\n')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()

  await outsideWrite(page, 'Outside.md', '# Outside\n\nChanged elsewhere.\n')

  await expect(page.getByText('Updated outside Wisch', { exact: true })).toBeVisible()
  await expectEditorText(editor, '# Outside\n\nChanged elsewhere.\n')
})

test('an outside change while dirty shows both versions and keeps both as a copy', async ({ page }) => {
  await page.clock.install()
  await pasteDocument(page, '# Conflict\n\nMine start.\n')
  const editor = sourceEditor(page)
  await expectEditorText(editor, '# Conflict\n\nMine start.\n')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()

  // Stop the clock, so the outside change arrives before autosave.
  await page.clock.pauseAt(Date.now() + 1000)
  await editor.click()
  await editor.press('ControlOrMeta+End')
  await page.keyboard.type('MINE')
  await expect(page.getByText('Unsaved', { exact: true })).toBeVisible()

  await outsideWrite(page, 'Conflict.md', '# Conflict\n\nTHEIRS.\n')
  await page.clock.resume()

  const dialog = page.getByRole('dialog', { name: 'Changed outside Wisch' })
  await expect(dialog).toBeVisible()
  await expect(page.locator('.status-save')).toHaveText('Conflict')
  const mine = dialog.getByLabel('Your version')
  const theirs = dialog.getByLabel('Their version')
  await expect(mine).toHaveValue('# Conflict\n\nMine start.\nMINE')
  await expect(theirs).toHaveValue('# Conflict\n\nTHEIRS.\n')
  expect(await theirs.evaluate(element => (element as HTMLTextAreaElement).readOnly)).toBe(true)

  // The mine side is editable before choosing.
  await mine.fill('# Conflict\n\nMine start.\nMINE edited')

  await dialog.getByRole('button', { name: 'Keep both (save copy)' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await expectEditorText(editor, '# Conflict\n\nTHEIRS.\n')

  await expect.poll(() => readOpfsFile(page, 'Conflict.md')).toBe('# Conflict\n\nTHEIRS.\n')
  await expect.poll(() => readOpfsFile(page, 'Conflict (Wisch).md')).toBe('# Conflict\n\nMine start.\nMINE edited')
  await expect(
    page.getByRole('navigation', { name: 'Files' }).getByRole('link', { name: 'Conflict (Wisch).md' }),
  ).toBeVisible()
})

test('an unsaved draft survives a reload and opens in the conflict view', async ({ page }) => {
  await page.clock.install()
  await pasteDocument(page, '# Recovery\n\nOriginal.\n')
  const editor = sourceEditor(page)
  await expectEditorText(editor, '# Recovery\n\nOriginal.\n')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()

  await editor.click()
  await editor.press('ControlOrMeta+End')
  // Stop the clock, so autosave cannot write the file before the reload.
  await page.clock.pauseAt(Date.now() + 1000)
  await page.keyboard.type('draft')
  // The draft is kept in browser storage.
  await page.reload()
  await page.clock.resume()

  const dialog = page.getByRole('dialog', { name: 'Unsaved draft found' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel('Your version')).toHaveValue('# Recovery\n\nOriginal.\ndraft')
  await expect(dialog.getByLabel('Their version')).toHaveValue('# Recovery\n\nOriginal.\n')
  await dialog.getByRole('button', { name: 'Keep mine' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()

  const locale = await page.evaluate(() => navigator.language)
  const expected = `---\nprofile: null\ntheme: classic\nlayout: plain\nlocale: ${locale}\n---\n# Recovery\n\nOriginal.\ndraft`
  await expectEditorText(sourceEditor(page), expected)
  await expect.poll(() => readOpfsFile(page, 'Recovery.md')).toBe(expected)
  await expect.poll(() => page.evaluate(() => localStorage.getItem('wisch:recovery:Recovery.md'))).toBeNull()
})

test('a draft whose file is gone can be downloaded', async ({ browserName, page }) => {
  await page.clock.install()
  await pasteDocument(page, '# Gone\n\nOriginal.\n')
  const editor = sourceEditor(page)
  await expectEditorText(editor, '# Gone\n\nOriginal.\n')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()

  await editor.click()
  await editor.press('ControlOrMeta+End')
  // Stop the clock, so autosave cannot write the file before the reload.
  await page.clock.pauseAt(Date.now() + 1000)
  await page.keyboard.type('draft')
  // Keep the draft as a tab close would, then remove the file.
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await removeOpfsFile(page, 'Gone.md')
  await page.reload()
  await page.clock.resume()

  await expect(page.getByRole('heading', { name: 'This document no longer exists' })).toBeVisible()
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download draft' }).click()
  const download = await downloadPromise
  expect(downloadName(download, browserName)).toBe('Gone (recovered).md')
  expect(await readFile((await download.path())!, 'utf8')).toBe('# Gone\n\nOriginal.\ndraft')
})
