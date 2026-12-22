import { test as base, expect } from './test'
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

const viewports = [
  { name: 'desktop', viewport: { width: 1440, height: 900 }, phone: false },
  { name: 'phone', viewport: { width: 390, height: 844 }, phone: true },
] as const

const pasted = `# Offer for Orchard & Co.

Dear Ms Berger,

thank you for the conversation last week.
`

for (const { name, viewport, phone } of viewports) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test.describe(`${name}, ${colorScheme}`, () => {
      test.use({ viewport, colorScheme, isMobile: phone, hasTouch: phone })

      test('first visit, paste, preview and return visit', async ({ page, errors, baseURL }) => {
        const external: string[] = []
        await page.context().route('**/*', route => {
          const url = new URL(route.request().url())
          if (url.origin === baseURL) return route.continue()
          external.push(url.href)
          return route.abort()
        })

        await page.goto('/')
        await expect(page.getByRole('heading', { name: 'Plain text. Proper paperwork.' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Try an example' })).toBeVisible()
        await expect(page.getByText('Documents and folders you open appear here.')).toBeVisible()
        // Open local folder shows wherever the File System Access API does: Chromium, not Firefox or WebKit.
        const folders = await page.evaluate(() => 'showDirectoryPicker' in window)
        await expect(page.getByRole('button', { name: 'Open local folder' })).toHaveCount(folders ? 1 : 0)
        if (folders) await expect(page.getByRole('button', { name: 'Open local folder' })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Provided by daugt' })).toHaveAttribute('href', 'https://daugt.com')

        await page.getByLabel('Paste text').fill(pasted)
        await page.getByRole('button', { name: 'Create document' }).click()

        await expect(page).toHaveURL(/\/edit\?/)
        await expect(page.getByRole('heading', { name: 'Offer for Orchard & Co.' })).toBeVisible()
        if (phone) await page.getByRole('tab', { name: 'Preview' }).click()
        await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })
        await expect(page.locator('.stamp')).toHaveCount(0)
        await expect(page.getByText('Saved', { exact: true })).toBeVisible()
        await expect(page.locator('.statusbar').getByRole('link', { name: 'Provided by daugt' })).toHaveAttribute('href', 'https://daugt.com')
        // The PDF preview follows the mode: white paper by day, dimmed paper at night.
        const preview = page.getByRole('region', { name: 'PDF preview' })
        await expect(preview).toHaveAttribute('data-paper', colorScheme === 'dark' ? 'dim' : 'paper')
        const paper = await page.getByRole('img', { name: 'Page 1' }).evaluate(node => {
          const style = getComputedStyle(node)
          return { filter: style.filter, background: style.backgroundColor }
        })
        expect(paper.background).toBe('rgb(255, 255, 255)')
        if (colorScheme === 'dark') expect(paper.filter).toContain('brightness(0.84)')
        else expect(paper.filter).toBe('none')

        // A returning user lands in the last document.
        await page.goto('/')
        await expect(page).toHaveURL(/\/edit\?/)
        await expect(page.getByRole('heading', { name: 'Offer for Orchard & Co.' })).toBeVisible()
        if (phone) await page.getByRole('tab', { name: 'Edit' }).click()
        await expectEditorText(sourceEditor(page), pasted)

        // The start screen is one click away and lists the document.
        await page.getByRole('link', { name: 'Wisch' }).click()
        await expect(page.getByRole('heading', { name: 'Plain text. Proper paperwork.' })).toBeVisible()
        await expect(page.getByRole('link', { name: /Offer for Orchard & Co\./ })).toBeVisible()

        expect(external).toEqual([])
        expect(errors).toEqual([])
      })
    })
  }
}

test('edits autosave and survive a reload', async ({ page, errors }) => {
  await page.goto('/')
  await page.getByLabel('Paste text').fill('# Draft\n\nFirst line.\n')
  await page.getByRole('button', { name: 'Create document' }).click()
  const source = sourceEditor(page)
  await expectEditorText(source, '# Draft\n\nFirst line.\n')
  await source.press('ControlOrMeta+End')
  await source.pressSequentially('Second line.')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  const locale = await page.evaluate(() => navigator.language)
  await expectEditorText(
    source,
    `---\nprofile: null\ntheme: classic\nlayout: plain\nlocale: ${locale}\n---\n# Draft\n\nFirst line.\nSecond line.`,
  )
  expect(errors).toEqual([])
})

test('the example opens the bundled letter and appears in files', async ({ page, errors }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Try an example' }).click()
  await expect(page.getByRole('heading', { name: 'Example letter' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Files' }).getByRole('link', { name: 'Example letter.md' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })
  expect(errors).toEqual([])
})

test('a template copy names its template', async ({ page, errors }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'New from template' }).click()
  await expect(page.getByText('No templates in this workspace yet.')).toBeVisible()
  await page.getByRole('menuitem', { name: 'Add starter templates' }).click()
  await page.getByRole('button', { name: 'New from template' }).click()
  await expect(page.getByRole('menuitem', { name: 'letter', exact: true })).toBeVisible()
  await page.getByRole('menuitem', { name: 'nda', exact: true }).click()
  await expectEditorText(sourceEditor(page), /^---\ntemplate: "nda"\ntitle: Mutual NDA/)
  expect(errors).toEqual([])
})

test('Open local folder is hidden where folders are not supported', async ({ page, errors }) => {
  await page.addInitScript(() => {
    delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker
    delete (Window.prototype as { showDirectoryPicker?: unknown }).showDirectoryPicker
  })
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Try an example' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Open local folder' })).toHaveCount(0)
  expect(errors).toEqual([])
})
