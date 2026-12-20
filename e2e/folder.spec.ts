import { test as base, expect, type Page } from '@playwright/test'

// Playwright can't drive the native folder picker. A folder in the origin private
// file system stands in: its handle is real, survives IndexedDB and reports granted.
const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(() => {
      window.showDirectoryPicker = async () => {
        const root = await navigator.storage.getDirectory()
        return await root.getDirectoryHandle('workspace', { create: true }) as never
      }
    })
    await use(page)
    expect(errors).toEqual([])
  },
})

/** Writes a file the way Git or an agent would, outside Wisch. */
function outside(page: Page, path: string, text: string | null) {
  return page.evaluate(async ([path, text]) => {
    let directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('workspace', { create: true })
    const parts = path!.split('/')
    const name = parts.pop()!
    for (const part of parts) directory = await directory.getDirectoryHandle(part, { create: true })
    if (text === null) return directory.removeEntry(name)
    const writer = await (await directory.getFileHandle(name, { create: true })).createWritable()
    await writer.write(text)
    await writer.close()
  }, [path, text])
}

function disk(page: Page, path: string) {
  return page.evaluate(async path => {
    let directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('workspace')
    const parts = path.split('/')
    const name = parts.pop()!
    for (const part of parts) directory = await directory.getDirectoryHandle(part)
    return (await (await directory.getFileHandle(name)).getFile()).text()
  }, path)
}

async function open(page: Page, path: string) {
  await page.goto('/spike/folder')
  await page.getByRole('button', { name: 'Open folder' }).click()
  await page.getByRole('button', { name: path }).click()
}

test.beforeEach(async ({ page }) => {
  await page.goto('/spike/folder')
  await outside(page, 'bids/response.md', 'First draft')
  await outside(page, 'notes.md', 'Notes')
  await outside(page, 'node_modules/pkg/readme.md', 'Ignored')
  await outside(page, '.git/info.md', 'Ignored')
})

test('lists markdown files and saves an edit', async ({ page }) => {
  await page.goto('/spike/folder')
  await page.getByRole('button', { name: 'Open folder' }).click()
  await expect(page.getByRole('listitem')).toHaveText(['bids/response.md', 'notes.md'])
  await page.getByRole('button', { name: 'notes.md' }).click()
  await page.getByLabel('Wisch version').fill('Notes, edited')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => disk(page, 'notes.md')).toBe('Notes, edited')
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled()
})

test('reloads a clean file changed outside Wisch', async ({ page }) => {
  await open(page, 'bids/response.md')
  await outside(page, 'bids/response.md', 'Rewritten by an agent')
  await expect(page.getByRole('status')).toHaveText('Updated outside Wisch')
  await expect(page.getByLabel('Wisch version')).toHaveValue('Rewritten by an agent')
})

test('falls back to polling without FileSystemObserver', async ({ page }) => {
  await page.addInitScript(() => { delete window.FileSystemObserver })
  await open(page, 'bids/response.md')
  await outside(page, 'bids/response.md', 'Rewritten by an agent')
  await expect(page.getByLabel('Wisch version')).toHaveValue('Rewritten by an agent')
})

test('keeps the Wisch version when chosen in a conflict', async ({ page }) => {
  await open(page, 'notes.md')
  await page.getByLabel('Wisch version').fill('Edited in Wisch')
  await outside(page, 'notes.md', 'Edited by an agent')
  await page.getByRole('button', { name: 'Keep Wisch version' }).click()
  await expect.poll(() => disk(page, 'notes.md')).toBe('Edited in Wisch')
  await expect(page.getByLabel('Outside version')).toBeHidden()
})

test('keeps both versions when both sides changed', async ({ page }) => {
  await open(page, 'bids/response.md')
  await page.getByLabel('Wisch version').fill('Edited in Wisch')
  await outside(page, 'bids/response.md', 'Checked out by Git')
  await expect(page.getByLabel('Outside version')).toHaveText('Checked out by Git')
  await expect(page.getByLabel('Wisch version')).toHaveValue('Edited in Wisch')
  await page.getByRole('button', { name: 'Save Wisch copy' }).click()
  await expect(page.getByRole('heading', { name: 'bids/response (Wisch).md' })).toBeVisible()
  await expect(page.getByRole('listitem')).toHaveText(['bids/response (Wisch).md', 'bids/response.md', 'notes.md'])
})

test('restores the folder and recovery draft after a reload', async ({ page }) => {
  await open(page, 'notes.md')
  await page.getByLabel('Wisch version').fill('Unsaved')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'workspace', exact: true })).toBeVisible()
  // The recovered draft matched the disk base, so it was saved on reconnect.
  await expect(page.getByLabel('Wisch version')).toHaveValue('Unsaved')
  await expect.poll(() => disk(page, 'notes.md')).toBe('Unsaved')
})
