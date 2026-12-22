import { test as base, expect, type Page } from './test'
import { sourceEditor } from './editor'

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
  await page.getByLabel('Paste text').fill(source)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page).toHaveURL(/\/edit\?/)
}

async function seedWorkspace(page: Page, files: Record<string, string>) {
  await page.goto('/')
  await page.evaluate(async entries => {
    const root = await navigator.storage.getDirectory()
    const workspaces = await root.getDirectoryHandle('workspaces', { create: true })
    const workspace = await workspaces.getDirectoryHandle('default', { create: true })
    for (const [path, content] of Object.entries(entries)) {
      const parts = path.split('/')
      let folder = workspace
      for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part, { create: true })
      const file = await folder.getFileHandle(parts.at(-1)!, { create: true })
      const writable = await file.createWritable()
      await writable.write(content)
      await writable.close()
    }
  }, files)
  await page.reload()
}

const BROKEN = [
  '---',
  'title: Letter',
  'client:',
  '  name:',
  '---',
  'Dear {{ client.name }},',
  '',
  'See [](#nope).',
  '',
].join('\n')

test.describe('desktop', () => {
  test.use({ viewport: { width: 1440, height: 1000 } })

  test('lists problems, jumps to a line, updates the count and clears when fixed', async ({ page }) => {
    await pasteDocument(page, BROKEN)
    const count = page.getByRole('button', { name: '2 problems', exact: true })
    await expect(count).toBeVisible()
    await expect(count).toHaveAttribute('data-severity', 'error')

    await count.click()
    const panel = page.getByRole('dialog', { name: 'Problems' })
    await expect(panel).toBeVisible()
    await expect(panel.locator('.problems-summary')).toHaveText('2 errors')
    const items = panel.locator('.problem-item')
    await expect(items).toHaveCount(2)

    // Errors come first, with source label, location and message.
    await expect(items.nth(0)).toContainText('Placeholder "client.name" is blank.')
    await expect(items.nth(0)).toContainText('placeholder')
    await expect(items.nth(0)).toContainText('Line 6')
    await expect(items.nth(1)).toContainText('Reference "#nope" does not match any heading label.')
    await expect(items.nth(1)).toContainText('markdown')
    await expect(items.nth(1)).toContainText('Line 8')

    // Choosing a problem closes the list and selects its source line in the editor.
    await items.nth(1).click()
    await expect(panel).toBeHidden()
    await expect(page.locator('.code-editor')).toHaveAttribute('data-cursor-line', '8')
    await expect(sourceEditor(page)).toBeFocused()
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('See [](#nope).')

    // Fixing the blank placeholder leaves one problem and updates the status count.
    const editor = sourceEditor(page)
    await editor.click()
    await editor.press('ControlOrMeta+a')
    await page.keyboard.insertText(BROKEN.replace('  name:', '  name: Alex'))
    const one = page.getByRole('button', { name: '1 problem', exact: true })
    await expect(one).toBeVisible()
    await one.click()
    await expect(panel.locator('.problem-item')).toHaveCount(1)
    await expect(panel.locator('.problem-item')).toContainText('Reference "#nope" does not match any heading label.')
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(one).toBeFocused()

    // Fixing the reference removes the count entirely.
    await editor.click()
    await editor.press('ControlOrMeta+a')
    await page.keyboard.insertText(BROKEN.replace('  name:', '  name: Alex').replace('See [](#nope).', 'Thanks.'))
    await expect(page.locator('.status-count')).toHaveCount(0)
  })

  test('opens with the keyboard, focuses the list and returns focus on Escape', async ({ page, browserName }) => {
    await pasteDocument(page, BROKEN)
    const trigger = page.getByRole('button', { name: '2 problems', exact: true })
    await expect(trigger).toBeVisible()
    await trigger.focus()
    await page.keyboard.press('Enter')
    const panel = page.getByRole('dialog', { name: 'Problems' })
    await expect(panel).toBeVisible()
    await expect(panel.locator('.problem-item').first()).toBeFocused()
    // WebKit follows Safari: plain Tab skips buttons unless full keyboard access is on (Option+Tab).
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab')
    await expect(panel.locator('.problem-item').nth(1)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(trigger).toBeFocused()
  })

  test('Fix N problems opens the same list', async ({ page }) => {
    await pasteDocument(page, BROKEN)
    const fix = page.getByRole('button', { name: 'Fix 2 problems' })
    await expect(fix).toBeVisible()
    await fix.click()
    const panel = page.getByRole('dialog', { name: 'Problems' })
    await expect(panel).toBeVisible()
    await expect(panel.locator('.problem-item')).toHaveCount(2)
    await expect(panel.locator('.problem-item').first()).toBeFocused()
  })

  test('warnings show an amber count and do not block download', async ({ page }) => {
    await pasteDocument(page, '# Note\n\n<div>raw</div>\n')
    const count = page.getByRole('button', { name: '1 problem', exact: true })
    await expect(count).toHaveAttribute('data-severity', 'warning')
    await expect(count).toHaveCSS('color', 'rgb(138, 90, 0)')
    await expect(page.getByRole('button', { name: 'Download PDF' })).toBeVisible()

    await count.click()
    const panel = page.getByRole('dialog', { name: 'Problems' })
    await expect(panel.locator('.problems-summary')).toHaveText('1 warning')
    const item = panel.locator('.problem-item')
    await expect(item).toHaveCount(1)
    await expect(item).toContainText('markdown')
    await expect(item).toContainText('Line 3')
    await item.click()
    await expect(panel).toBeHidden()
    await expect(page.locator('.code-editor')).toHaveAttribute('data-cursor-line', '3')
  })

  test('a theme file problem focuses the Theme picker in Fields', async ({ page }) => {
    await seedWorkspace(page, {
      'themes/acme/theme.json': JSON.stringify({
        name: 'Acme',
        colors: { text: '#111111', accent: 'red', muted: '#333333' },
        fonts: { body: 'Atkinson Hyperlegible', heading: 'Atkinson Hyperlegible' },
        sizes: { body: 11, small: 9, h1: 24, h2: 16, h3: 13 },
        spacing: { paragraph: 3, margin: { top: 22, right: 22, bottom: 22, left: 22 } },
      }),
    })
    await pasteDocument(page, '---\ntheme: acme\n---\nBody\n')
    const count = page.locator('.status-count')
    await expect(count).toBeVisible()
    await count.click()
    const panel = page.getByRole('dialog', { name: 'Problems' })
    const item = panel.locator('.problem-item[data-code="invalid-color"]')
    await expect(item).toContainText('theme')
    await expect(item).toContainText('themes/acme/theme.json, colors.accent')
    await item.click()
    await expect(panel).toBeHidden()
    await expect(page.getByRole('combobox', { name: 'Theme' })).toBeFocused()
  })
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('a field problem switches to the Fields tab and focuses its input', async ({ page }) => {
    const source = [
      '---',
      'layout: invoice',
      'title: Offer',
      'recipient:',
      '  name: ""',
      'items:',
      '  - description: Website',
      '    quantity: 1',
      '    unit_price: 100',
      'subtotal: 100',
      'total: 100',
      '---',
      '# Offer',
      '',
      'Body',
      '',
    ].join('\n')
    await pasteDocument(page, source)
    await expect(page.getByRole('tab', { name: 'Edit' })).toHaveAttribute('aria-selected', 'true')

    const count = page.getByRole('button', { name: '2 problems', exact: true })
    await expect(count).toBeVisible()
    await count.click()
    const panel = page.getByRole('dialog', { name: 'Problems' })
    await expect(panel).toBeVisible()
    const item = panel.locator('.problem-item').filter({ hasText: 'Required field "recipient.name" is missing.' })
    await expect(item).toContainText('layout')
    await expect(item).toContainText('Field recipient.name')

    await item.click()
    await expect(panel).toBeHidden()
    await expect(page.getByRole('tab', { name: 'Fields' })).toHaveAttribute('aria-selected', 'true')
    const input = page.locator('[data-field="recipient.name"]')
    await expect(input).toBeVisible()
    await expect(input).toBeFocused()
  })
})
