import { expectEditorText, sourceEditor } from './editor'
import { expect, test, type Page } from './test'

/** Writes to the stand-in folder without telling Wisch, as another program would. */
async function writeOutside(page: Page, source: string) {
  await page.evaluate(async text => {
    const root = await navigator.storage.getDirectory()
    const folder = await root.getDirectoryHandle('picked-folder', { create: true })
    const writable = await (await folder.getFileHandle('Letter.md', { create: true })).createWritable()
    await writable.write(text)
    await writable.close()
  }, source)
}

test('a change made outside Wisch in an open folder reaches the floating preview', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Folders and Document Picture-in-Picture are Chromium-only')
  // The native picker cannot be automated, so a private folder stands in for the one the user picks.
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle('picked-folder', { create: true })
  })
  await page.goto('/')
  await writeOutside(page, '# Letter\n\nOne page.\n')
  await page.getByRole('button', { name: 'Open local folder' }).click()
  await page.getByRole('link', { name: 'Letter.md' }).click()
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })
  await page.getByRole('button', { name: 'Open in picture-in-picture' }).click()

  const floatingPages = () => page.evaluate(() =>
    window.documentPictureInPicture.window?.document.querySelectorAll('.page').length ?? 0)
  await expect.poll(floatingPages).toBe(1)

  await writeOutside(page, '# Letter\n\nOne page.\n\n::pagebreak\n\nNow there are two.\n')
  await expect.poll(floatingPages, { timeout: 10000 }).toBe(2)
  await expectEditorText(sourceEditor(page), /Now there are two\./)
})
