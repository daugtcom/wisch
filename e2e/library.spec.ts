import { expect, test as base, type Page } from './test'
import { editorText, fillPasteBox } from './editor'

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

async function readWorkspaceFile(page: Page, path: string): Promise<string | null> {
  return page.evaluate(async target => {
    try {
      const root = await navigator.storage.getDirectory()
      let folder = await (await root.getDirectoryHandle('workspaces')).getDirectoryHandle('default')
      const parts = target.split('/')
      for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part)
      return await (await (await folder.getFileHandle(parts.at(-1)!)).getFile()).text()
    } catch {
      return null
    }
  }, path)
}

test('built-in layouts are listed, previewed read-only and copied into the workspace', async ({ page }) => {
  await page.goto('/settings?ws=browser&tab=layouts')
  const nav = page.getByRole('navigation', { name: 'Settings' }).getByRole('region', { name: 'Layouts' })
  await nav.locator('summary', { hasText: 'Built-in' }).click()
  for (const name of ['Plain', 'Letter', 'Proposal', 'Agreement', 'Invoice']) {
    await expect(nav.getByRole('link', { name, exact: true })).toBeVisible()
  }
  await nav.getByRole('link', { name: 'Invoice', exact: true }).click()
  await expect(page).toHaveURL(/builtin=invoice/)
  await expect(page.getByText('layout: invoice')).toBeVisible()
  const source = page.getByRole('textbox', { name: 'Layout source' })
  await expect(source).toHaveAttribute('aria-readonly', 'true')
  await expect.poll(() => editorText(source)).toContain('payment_terms')
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })

  await page.getByRole('button', { name: 'Copy to workspace' }).click()
  await expect(page).toHaveURL(/tab=layouts&id=invoice-copy/)
  await expect(nav.getByRole('link', { name: 'invoice-copy', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('textbox', { name: 'Layout source' })).not.toHaveAttribute('aria-readonly', 'true')
  await expect.poll(() => readWorkspaceFile(page, 'layouts/invoice-copy.typ')).toContain('payment_terms')

  // The row's own Copy button makes a second, independent copy.
  await nav.getByRole('button', { name: 'Copy Invoice layout to workspace' }).click()
  await expect(page).toHaveURL(/id=invoice-copy-2/)
})

test('templates are ordinary workspace files: add starters, use, delete and restore', async ({ page }) => {
  await page.goto('/settings?ws=browser&tab=templates')
  const nav = page.getByRole('navigation', { name: 'Settings' })
  await expect(nav.getByText('No templates yet.')).toBeVisible()
  await nav.locator('section[aria-labelledby="brand-templates-heading"] summary').click()
  await expect(nav.getByRole('link', { name: 'Mutual NDA', exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Add starter templates' }).click()
  await expect(nav.getByRole('link', { name: 'letter', exact: true })).toBeVisible()
  await expect(nav.getByRole('link', { name: 'nda', exact: true })).toBeVisible()
  await expect.poll(() => readWorkspaceFile(page, 'templates/nda.md')).toContain('Mutual NDA')

  const isRecent = () => page.evaluate(() => Object.keys(localStorage).some(key =>
    key.endsWith(':recents') && localStorage.getItem(key)?.includes('"path":"templates/nda.md"'),
  ))
  await page.goto('/edit?ws=browser&doc=templates%2Fnda.md')
  await expect.poll(isRecent).toBe(true)
  await page.goto('/settings?ws=browser&tab=templates')

  // Delete one like any other template; it disappears from "New from template".
  await nav.getByRole('button', { name: 'Actions for templates/nda.md' }).click()
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(nav.getByRole('link', { name: 'nda', exact: true })).toHaveCount(0)
  await expect.poll(() => readWorkspaceFile(page, 'templates/nda.md')).toBeNull()
  await expect.poll(isRecent).toBe(false)

  await page.goto('/')
  await page.getByRole('button', { name: 'New from template' }).click()
  await expect(page.getByRole('menuitem', { name: 'letter', exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'nda', exact: true })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Manage templates…' }).click()
  await expect(page).toHaveURL(/\/settings\?ws=browser&tab=templates/)

  // A starter comes back by copying it again; the edited letter stays as it is.
  const starters = nav.locator('section[aria-labelledby="brand-templates-heading"] summary')
  if ((await starters.getAttribute('aria-expanded')) !== 'true') await starters.click()
  await nav.getByRole('button', { name: 'Copy Mutual NDA to templates' }).click()
  await expect(page).toHaveURL(/id=nda/)
  await expect(page.getByRole('button', { name: 'New document from template' })).toBeVisible()
  await page.getByRole('button', { name: 'New document from template' }).click()
  await expect(page).toHaveURL(/\/edit\?ws=browser&doc=Mutual(\+|%20)NDA\.md/)
  await expect.poll(() => editorText(page.getByRole('textbox', { name: 'Document source' }))).toMatch(/^---\ntemplate: "nda"/)
})

test('the editor creates documents from workspace templates through New', async ({ page }) => {
  await page.goto('/')
  await fillPasteBox(page, '# Draft')
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page.locator('.statusbar')).toBeVisible()

  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'From template' }).click()
  await page.getByRole('menuitem', { name: 'Add starter templates' }).click()
  await expect(page.getByRole('navigation', { name: 'Files' }).getByRole('link', { name: 'letter.md' })).toBeVisible()

  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'From template' }).click()
  await page.getByRole('menuitem', { name: 'letter', exact: true }).click()
  await expect(page).toHaveURL(/doc=Letter\.md/)
  await expect.poll(() => editorText(page.getByRole('textbox', { name: 'Document source' }))).toMatch(/^---\ntemplate: "letter"/)
})


test('new templates can be created in Settings and edited in the editor', async ({ page }) => {
  await page.goto('/settings?ws=browser&tab=templates')
  await page.getByRole('button', { name: 'New template', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'New template' })
  await dialog.getByLabel('Template name').fill('Offer letter')
  await dialog.getByRole('button', { name: 'Create template' }).click()
  await expect(page).toHaveURL(/tab=templates&id=offer-letter/)
  expect(await readWorkspaceFile(page, 'templates/offer-letter.md')).toContain('title: "Offer letter"')
  await expect(page.getByRole('textbox', { name: 'Template source' })).toContainText('Write your reusable wording here.')
  await expect.poll(() => readWorkspaceFile(page, 'templates/offer-letter.md')).toContain('Offer letter')
  const nav = page.getByRole('navigation', { name: 'Settings' })
  await expect(nav.getByRole('link', { name: 'offer-letter', exact: true })).toHaveAttribute('aria-current', 'page')
})
