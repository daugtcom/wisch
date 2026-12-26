import { expectEditorText, sourceEditor } from './editor'
import { expect, test } from './test'

test('hosted folder drafts survive same-tab navigation without crossing folders or reloads', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'The folder picker is only available in Chromium')
  await page.clock.install()
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory()
      const parent = await root.getDirectoryHandle(sessionStorage.getItem('pick') ?? 'first')
      return parent.getDirectoryHandle('letters')
    }
  })
  await page.goto('/start')
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    for (const name of ['first', 'second']) {
      const parent = await root.getDirectoryHandle(name, { create: true })
      const folder = await parent.getDirectoryHandle('letters', { create: true })
      const file = await folder.getFileHandle('Letter.md', { create: true })
      const writable = await file.createWritable()
      await writable.write(`# Letter\n\n${name} folder.\n`)
      await writable.close()
    }
    // Older builds stored hosted drafts by path alone.
    localStorage.setItem('wisch:recovery:Letter.md', JSON.stringify({ path: 'Letter.md', source: 'Unattributed draft' }))
    localStorage.setItem('wisch:recents', JSON.stringify([
      { kind: 'document', workspace: 'browser', path: 'Letter.md', label: 'Unattributed recent' },
    ]))
  })

  const editor = sourceEditor(page)
  const picker = page.getByRole('button', { name: 'Open local folder' })
  const recent = page.getByRole('region', { name: 'Recent' })
  const start = page.getByRole('link', { name: 'Wisch', exact: true })
  const timeOrigin = await page.evaluate(() => performance.timeOrigin)
  await picker.click()
  await page.getByRole('link', { name: 'Letter.md' }).click()
  await expectEditorText(editor, '# Letter\n\nfirst folder.\n')
  const firstUrl = page.url()
  await editor.click()
  await editor.press('ControlOrMeta+End')
  await page.clock.pauseAt(Date.now() + 1000)
  await page.keyboard.type('Private first folder draft.')
  await expect(page.getByText('Unsaved', { exact: true })).toBeVisible()
  await start.click()
  await expect(page).toHaveURL(/\/start$/)
  await page.clock.resume()
  await expect(recent.getByRole('link')).toHaveCount(1) // The folder shortcut remains.
  await page.evaluate(() => sessionStorage.setItem('pick', 'second'))
  await picker.click()
  await page.getByRole('link', { name: 'Letter.md' }).click()
  await expectEditorText(editor, '# Letter\n\nsecond folder.\n')
  await expect(page.getByRole('dialog', { name: 'Unsaved draft found' })).toHaveCount(0)
  const secondUrl = page.url()
  expect(secondUrl).not.toBe(firstUrl)

  await start.click()
  await expect(recent.getByRole('link')).toHaveCount(2)
  const firstWorkspace = new URL(firstUrl).searchParams.get('ws')
  const firstShortcut = recent.locator(`a[href*="ws=${firstWorkspace}"]`)
  await firstShortcut.click()
  await page.getByRole('link', { name: 'Letter.md' }).click()
  const recovery = page.getByRole('dialog', { name: 'Unsaved draft found' })
  await expect(recovery.getByLabel('Your version')).toHaveValue('# Letter\n\nfirst folder.\nPrivate first folder draft.')
  await expect(recovery.getByLabel('Their version')).toHaveValue('# Letter\n\nfirst folder.\n')

  // Leave the offer unanswered, so the draft is still held when the folder is replaced.
  // The dialog is modal: go back through the history, without reloading.
  await page.goBack()
  await page.goBack()
  await expect(page).toHaveURL(/\/start$/)
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const parent = await root.getDirectoryHandle('first')
    await parent.removeEntry('letters', { recursive: true })
    const folder = await parent.getDirectoryHandle('letters', { create: true })
    const writable = await (await folder.getFileHandle('Letter.md', { create: true })).createWritable()
    await writable.write('# Letter\n\nReplacement folder.\n')
    await writable.close()
  })
  await page.evaluate(() => sessionStorage.setItem('pick', 'first'))
  await picker.click()
  await page.getByRole('link', { name: 'Letter.md' }).click()
  await expectEditorText(editor, '# Letter\n\nReplacement folder.\n')
  expect(page.url()).toBe(firstUrl) // File System Access still identifies the same locator.
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin)
  await expect(recovery).toHaveCount(0)
  expect(await page.evaluate(() => Object.values(localStorage).join('\n'))).not.toContain('Private first folder draft.')

  await editor.click()
  await editor.press('ControlOrMeta+End')
  await page.clock.pauseAt(Date.now() + 1000)
  await page.keyboard.type('Unsaved replacement edit.')
  await expect(page.getByText('Unsaved', { exact: true })).toBeVisible()
  await page.reload()
  await page.clock.resume()
  await expectEditorText(editor, '# Letter\n\nReplacement folder.\n')
  await expect(recovery).toHaveCount(0)
})
