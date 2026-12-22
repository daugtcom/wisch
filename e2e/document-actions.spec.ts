import { expectEditorText, sourceEditor } from './editor'
import { expect, test, type Page } from './test'

async function choose(page: Page, path: string, name: string) {
  await page.getByRole('button', { name: `Actions for ${path}`, exact: true }).click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}

async function create(page: Page) {
  await page.goto('/')
  await page.getByLabel('Paste text').fill('# Orchard\n\nFirst draft')
  await page.getByRole('button', { name: 'Create document' }).click()
  await expectEditorText(sourceEditor(page), /First draft/)
}

test('duplicate pending edits, rename the copy, then cancel and confirm deletion', async ({ page }) => {
  await create(page)
  await sourceEditor(page).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('# Orchard\n\nUpdated draft')
  await choose(page, 'Orchard.md', 'Duplicate')
  await expect(page.getByRole('link', { name: 'Orchard copy.md' })).toHaveAttribute('aria-current', 'page')
  await expectEditorText(sourceEditor(page), /Updated draft/)
  await choose(page, 'Orchard copy.md', 'Rename')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('File name').fill('Revised')
  await dialog.getByRole('button', { name: 'Rename' }).click()
  await expect(page.getByRole('link', { name: 'Revised.md' })).toHaveAttribute('aria-current', 'page')
  await choose(page, 'Revised.md', 'Delete')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await choose(page, 'Revised.md', 'Delete')
  await dialog.getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByRole('heading', { name: 'No document open' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('link', { name: 'Orchard.md' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Revised.md' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Orchard.md' }).click()
  await expectEditorText(sourceEditor(page), /Updated draft/)
})

test('save a document as a template from the phone files drawer', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await create(page)
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  await choose(page, 'Orchard.md', 'Save as template')
  await page.getByLabel('Template name').fill('orchard-letter')
  await page.getByRole('button', { name: 'Save as template' }).click()
  await expect(page.getByRole('button', { name: 'Use template' })).toBeVisible()
  await expectEditorText(sourceEditor(page), /First draft/)
})
