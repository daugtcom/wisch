import { fillPasteBox } from './editor'
import { expect, test, type Page } from './test'

async function choose(page: Page, label: string, item: string) {
  await page.getByRole('button', { name: label, exact: true }).click()
  await page.getByRole('menuitem', { name: item, exact: true }).click()
}

async function createDocument(page: Page, source = '# Offer\n\nFirst draft') {
  await page.goto('/start')
  await fillPasteBox(page, source)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page.locator('.statusbar')).toBeVisible()
}

test('templates can be duplicated, renamed into a folder, and deleted', async ({ page }) => {
  await createDocument(page)
  await choose(page, 'Actions for Offer.md', 'Save as template')
  await page.getByLabel('Template name').fill('letter')
  await page.getByRole('button', { name: 'Save as template' }).click()
  await expect(page.getByRole('button', { name: 'Actions for templates/letter.md', exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'letter.md' }).click({ button: 'right' })
  for (const name of ['Rename', 'Duplicate', 'Delete']) {
    await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible()
  }
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click()
  await expect(page).toHaveURL(/doc=templates%2Fletter(\+|%20)copy\.md/)
  await expect(page.getByRole('link', { name: 'letter copy.md' })).toHaveAttribute('aria-current', 'page')

  await choose(page, 'Actions for templates/letter copy.md', 'Rename')
  await page.getByLabel('Template name').fill('letters/copy')
  await page.getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(page).toHaveURL(/doc=templates%2Fletters%2Fcopy\.md/)
  await expect(page.getByRole('link', { name: 'copy.md' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('link', { name: 'letter.md' })).toBeVisible()

  await choose(page, 'Actions for templates/letters/copy.md', 'Delete')
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'No document open' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('link', { name: 'copy.md' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'letter.md' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Offer.md' })).toBeVisible()
})

test('folders can be created, renamed, filled by moving a document, and deleted', async ({ page }) => {
  await createDocument(page)

  await page.getByRole('button', { name: 'New', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Document', exact: true })).toBeVisible()
  await page.getByRole('menuitem', { name: 'New folder…', exact: true }).click()
  await page.getByLabel('Folder name').fill('Archive')
  await page.getByRole('button', { name: 'Create folder' }).click()
  await expect(page.getByRole('button', { name: 'Actions for folder Archive', exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Archive', exact: true }).click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Delete', exact: true })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Rename', exact: true }).click()
  await page.getByLabel('Folder name').fill('Clients')
  await page.getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Actions for folder Clients', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Actions for folder Archive', exact: true })).toHaveCount(0)

  await choose(page, 'Actions for Offer.md', 'Move')
  await page.getByRole('combobox', { name: 'Destination', exact: true }).click()
  await page.getByRole('option', { name: 'Clients', exact: true }).click()
  await page.getByRole('button', { name: 'Move', exact: true }).click()
  await expect(page).toHaveURL(/doc=Clients%2FOffer\.md/)
  await expect(page.getByRole('link', { name: 'Offer.md' })).toHaveAttribute('aria-current', 'page')

  await choose(page, 'Actions for folder Clients', 'Rename')
  await page.getByLabel('Folder name').fill('Kunden')
  await page.getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(page).toHaveURL(/doc=Kunden%2FOffer\.md/)
  await expect(page.getByRole('heading', { name: 'Offer' })).toBeVisible()

  await page.getByRole('button', { name: 'Kunden', exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'No document open' })).toBeVisible()
  await page.reload()
  await expect(page.getByText('No files yet. Start a new document with the + button.')).toBeVisible()
})

test('documents can be dragged into folders and back, and system files stay out of the Files tree', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const workspace = await (await root.getDirectoryHandle('workspaces', { create: true })).getDirectoryHandle('default', { create: true })
    for (const [path, content] of Object.entries({
      'profiles/acme.json': '{\n  "name": "Acme"\n}\n',
      'themes/wood/theme.json': '{\n  "name": "Wood"\n}\n',
      'layouts/house.typ': '#include "body.typ"\n',
      'templates/letter.md': '---\ntitle: Letter\n---\nHello\n',
      'wisch.json': '{\n  "layout": "letter"\n}\n',
      'AGENTS.md': '# Wisch format guide\n',
    })) {
      const parts = path.split('/')
      let folder = workspace
      for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part, { create: true })
      const file = await folder.getFileHandle(parts.at(-1)!, { create: true })
      const writable = await file.createWritable()
      await writable.write(content)
      await writable.close()
    }
  })
  await createDocument(page)
  await expect(page.getByRole('link', { name: 'letter.md' })).toBeVisible()
  for (const name of ['acme.json', 'house.typ', 'AGENTS.md']) {
    await expect(page.getByRole('link', { name })).toHaveCount(0)
  }
  await expect(page.getByText('wisch.json', { exact: true })).toHaveCount(0)
  await page.locator('.workspace-trigger').click()
  await expect(page.getByRole('menuitem', { name: 'Settings…', exact: true })).toBeVisible()
  const showSystem = page.getByRole('menuitemcheckbox', { name: 'Show system files' })
  await expect(showSystem).not.toBeChecked()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menuitem', { name: 'Settings…', exact: true })).toBeHidden()
  await expect(page.locator('.files-settings').getByRole('link', { name: 'Settings', exact: true })).toBeVisible()

  // The workspace menu can reveal system files when someone wants to inspect them as plain files.
  await page.locator('.workspace-trigger').click()
  await showSystem.click()
  await expect(page.getByRole('link', { name: 'acme.json' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'wood', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'house.typ' })).toBeVisible()
  await expect(page.getByText('wisch.json', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'AGENTS.md' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menuitemcheckbox', { name: 'Show system files' })).toBeHidden()
  await page.locator('.workspace-trigger').click()
  await page.getByRole('menuitemcheckbox', { name: 'Show system files' }).click()
  await page.keyboard.press('Escape')
  for (const name of ['acme.json', 'house.typ', 'AGENTS.md']) {
    await expect(page.getByRole('link', { name })).toHaveCount(0)
  }
  await expect(page.getByText('wisch.json', { exact: true })).toHaveCount(0)

  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'New folder…', exact: true }).click()
  await page.getByLabel('Folder name').fill('Clients')
  await page.getByRole('button', { name: 'Create folder', exact: true }).click()
  const folder = page.locator('.folder-item').filter({ has: page.getByRole('button', { name: 'Clients', exact: true }) })
  await expect(folder).toBeVisible()
  await page.getByRole('link', { name: 'Offer.md' }).dragTo(folder)
  await expect(page).toHaveURL(/doc=Clients%2FOffer\.md/)
  await expect(page.getByRole('link', { name: 'Offer.md' })).toHaveAttribute('aria-current', 'page')

  // Dropping on the blank sidebar area moves the file back to the workspace root.
  await page.getByRole('link', { name: 'Offer.md' }).dragTo(page.locator('.files-settings'))
  await expect(page).toHaveURL(/doc=Offer\.md/)
  await expect(page.getByRole('link', { name: 'Offer.md' })).toHaveAttribute('aria-current', 'page')
})
