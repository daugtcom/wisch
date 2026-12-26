import { expectEditorText, sourceEditor } from './editor'
import { expect, test, type Page } from './test'

async function readWorkspaceFile(page: Page, path: string): Promise<string | null> {
  return page.evaluate(async target => {
    try {
      const root = await navigator.storage.getDirectory()
      const workspaces = await root.getDirectoryHandle('workspaces')
      const workspace = await workspaces.getDirectoryHandle('default')
      const parts = target.split('/')
      let folder = workspace
      for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part)
      const file = await (await folder.getFileHandle(parts.at(-1)!)).getFile()
      return await file.text()
    } catch {
      return null
    }
  }, path)
}

async function writeWorkspaceFile(page: Page, path: string, content: string) {
  await page.evaluate(async ({ target, text }) => {
    const root = await navigator.storage.getDirectory()
    const workspaces = await root.getDirectoryHandle('workspaces', { create: true })
    const workspace = await workspaces.getDirectoryHandle('default', { create: true })
    const file = await workspace.getFileHandle(target, { create: true })
    const writable = await file.createWritable()
    await writable.write(text)
    await writable.close()
  }, { target: path, text: content })
}

test('workspace defaults are saved inline on Settings and apply to new documents', async ({ page }) => {
  await page.goto('/')
  await writeWorkspaceFile(page, 'wisch.json', JSON.stringify({ custom: { keep: true } }))
  await page.goto('/edit?ws=browser')
  await expect(page.getByRole('heading', { name: 'No document open' })).toBeVisible()
  await page.locator('.workspace-trigger').click()
  await page.getByRole('menuitem', { name: 'Settings…' }).click()
  await expect(page).toHaveURL(/\/settings\?ws=browser/)
  const panel = page.getByRole('region', { name: 'Workspace defaults' })
  await expect(panel.getByText('Stored in wisch.json', { exact: false })).toBeVisible()
  const save = panel.getByRole('button', { name: 'Save defaults' })
  await expect(save).toBeDisabled()

  await panel.getByRole('combobox', { name: 'Default theme' }).click()
  await page.getByRole('option', { name: 'modern' }).click()
  await panel.getByRole('combobox', { name: 'Default layout' }).click()
  await page.getByRole('option', { name: 'letter' }).click()
  await panel.getByRole('combobox', { name: 'Paper format' }).click()
  await page.getByRole('option', { name: 'US Letter (8.5 × 11 in)' }).click()
  await panel.getByRole('combobox', { name: 'Default document language' }).click()
  await page.getByRole('option', { name: 'Deutsch (Österreich)' }).click()
  await expect(panel.getByRole('status')).toHaveText('Unsaved changes')
  await save.click()
  await expect(panel.getByRole('status')).toHaveText('Defaults saved')
  await expect(save).toBeDisabled()

  // Keys Wisch does not edit survive the save.
  await expect.poll(async () => {
    const text = await readWorkspaceFile(page, 'wisch.json')
    return text ? JSON.parse(text) : null
  }).toEqual({ custom: { keep: true }, theme: 'modern', layout: 'letter', locale: 'de-AT', paper: 'letter' })

  await page.getByRole('link', { name: /Editor/ }).click()
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Document', exact: true }).click()
  // The editor is on screen, read-only, while the new file loads: text typed then is dropped.
  await expectEditorText(sourceEditor(page), '# Untitled\n\n')
  await sourceEditor(page).click()
  await page.keyboard.insertText('Hello')
  await expectEditorText(sourceEditor(page), /theme: modern/)
  await expectEditorText(sourceEditor(page), /layout: letter/)
  await expectEditorText(sourceEditor(page), /locale: de-AT/)

  await page.goto('/settings?ws=browser&tab=defaults')
  await expect(panel.getByRole('combobox', { name: 'Default theme' })).toContainText('modern')
  await expect(panel.getByRole('combobox', { name: 'Default layout' })).toContainText('letter')
  await expect(panel.getByRole('combobox', { name: 'Paper format' })).toContainText('US Letter')
  await expect(panel.getByRole('combobox', { name: 'Default document language' })).toContainText('Deutsch (Österreich)')
})

test('workspace defaults refuse to overwrite wisch.json changed outside Wisch', async ({ page }) => {
  await page.goto('/')
  await writeWorkspaceFile(page, 'wisch.json', JSON.stringify({ theme: 'classic' }))
  await page.goto('/settings?ws=browser')
  const panel = page.getByRole('region', { name: 'Workspace defaults' })
  await expect(panel.getByRole('combobox', { name: 'Default theme' })).toContainText('classic')
  await writeWorkspaceFile(page, 'wisch.json', JSON.stringify({ theme: 'compact', outside: 1 }))
  await panel.getByRole('combobox', { name: 'Default layout' }).click()
  await page.getByRole('option', { name: 'letter' }).click()
  await panel.getByRole('button', { name: 'Save defaults' }).click()
  await expect(panel.getByRole('alert')).toContainText('changed outside Wisch')
  expect(JSON.parse((await readWorkspaceFile(page, 'wisch.json'))!)).toEqual({ theme: 'compact', outside: 1 })

  // A second save after review goes through and keeps the outside key.
  await panel.getByRole('button', { name: 'Save defaults' }).click()
  await expect(panel.getByRole('status')).toHaveText('Defaults saved')
  expect(JSON.parse((await readWorkspaceFile(page, 'wisch.json'))!)).toEqual({ theme: 'classic', outside: 1, layout: 'letter' })
})
