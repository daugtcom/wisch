import { test as base, expect, type Page } from './test'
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

test.use({ viewport: { width: 1440, height: 1100 } })

const INVOICE_LAYOUT = `// ---
// fields:
//   title: { type: string, required: true, label: Title }
//   intro: { type: text, help: Shown below the heading. }
//   count: { type: number }
//   date: { type: date, required: true }
//   due: { type: date, required: true }
//   express: { type: boolean, default: false }
//   recipient.name: { type: string, required: true, label: Name }
//   billing:
//     type: object
//     fields:
//       email: { type: string }
//   items:
//     type: list
//     required: true
//     of:
//       description: { type: string, required: true }
//       quantity: { type: number, required: true }
// ---
#set page(margin: 20mm)
`

/** Screenshot of the first preview page; a re-render may replace the canvas mid-capture. */
async function previewPageShot(page: Page): Promise<Buffer> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await page.locator('.pages canvas').first().screenshot()
    } catch (error) {
      if (attempt >= 3 || !/not attached|detached|not visible/i.test(String(error))) throw error
      await page.waitForTimeout(10)
    }
  }
}

async function pasteDocument(page: Page, source: string) {
  await page.goto('/')
  await fillPasteBox(page, source)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page).toHaveURL(/\/edit\?/)
}

async function seedLayout(page: Page, source: string) {
  // Seed from a blank same-origin page where the app is not running: in WebKit, writing OPFS while
  // the open workspace is listing files can fail transiently with UnknownError.
  await page.route('**/__seed', route => route.fulfill({ contentType: 'text/html', body: '' }))
  await page.goto('/__seed')
  // Retry in case of a transient WebKit OPFS failure.
  for (let attempt = 1; ; attempt++) {
    try {
      await page.evaluate(async layout => {
        const root = await navigator.storage.getDirectory()
        const workspaces = await root.getDirectoryHandle('workspaces', { create: true })
        const workspace = await workspaces.getDirectoryHandle('default', { create: true })
        const layouts = await workspace.getDirectoryHandle('layouts', { create: true })
        const file = await layouts.getFileHandle('invoice.typ', { create: true })
        const writable = await file.createWritable()
        await writable.write(layout)
        await writable.close()
      }, source)
      break
    } catch (error) {
      if (attempt >= 3) throw error
      await page.waitForTimeout(200)
    }
  }
  await page.reload()
}

test('changing Recipient name in the form updates the source and re-renders the preview', async ({ page }) => {
  const source = [
    '---',
    '# keep this comment',
    'title: Offer',
    'other: "quoted: value"',
    'recipient:',
    '  name:',
    'theme: classic',
    '---',
    'Dear {{ recipient.name }},',
    '',
    'Kind regards',
    '',
  ].join('\n')
  await pasteDocument(page, source)
  const editor = sourceEditor(page)
  await expectEditorText(editor, source)
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })
  const before = await previewPageShot(page)

  const recipient = page.getByRole('group', { name: 'Recipient' })
  const name = recipient.getByLabel('Name')
  await expect(name).toHaveValue('')
  await name.fill('Ms Berger')

  await expectEditorText(editor, source.replace('  name:', '  name: Ms Berger'))
  await expect.poll(async () => Buffer.compare(await previewPageShot(page), before) !== 0, {
    timeout: 20000,
  }).toBe(true)
})

test('Edit as YAML edits the raw frontmatter and writes to the same file', async ({ page }) => {
  const source = '---\ntitle: Offer\ntheme: classic\n---\n# Offer\n\nBody\n'
  await pasteDocument(page, source)
  const editor = sourceEditor(page)
  await expectEditorText(editor, source)
  await expect(page.getByLabel('Title')).toHaveValue('Offer')

  await page.getByRole('button', { name: 'Edit as YAML' }).click()
  await expect(page.getByRole('button', { name: 'Edit as form' })).toBeVisible()
  await expect(page.getByLabel('Title')).toHaveCount(0)
  const yaml = page.getByRole('textbox', { name: 'Frontmatter YAML' })
  await expect(yaml).toBeVisible()

  await yaml.click()
  await yaml.press('ControlOrMeta+End')
  await yaml.press('Enter')
  await yaml.pressSequentially('note: hi')
  await expectEditorText(editor, '---\ntitle: Offer\ntheme: classic\nnote: hi\n---\n# Offer\n\nBody\n')

  await page.getByRole('button', { name: 'Edit as form' }).click()
  await expect(page.getByLabel('Note')).toHaveValue('hi')
  await expect(page.getByRole('textbox', { name: 'Frontmatter YAML' })).toHaveCount(0)
})

test('pickers write profile, theme and layout into frontmatter', async ({ page }) => {
  const source = '---\ntitle: Offer\n---\nBody\n'
  await pasteDocument(page, source)
  const editor = sourceEditor(page)
  await expectEditorText(editor, source)

  const settings = page.getByRole('group', { name: 'Document settings' })
  await expect(settings.getByRole('combobox')).toHaveText(['Default', 'Default', 'Default', 'Default'])
  const theme = page.getByRole('combobox', { name: 'Theme' })
  await theme.press('Enter')
  await expect(page.getByRole('option')).toHaveText(['Workspace default', 'classic', 'modern', 'compact'])
  const highlighted = page.locator('[role="option"][data-highlighted]')
  await expect(highlighted).toHaveText('Workspace default')
  // Arrow keys only work once the list has keyboard focus.
  await expect(highlighted).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(highlighted).toHaveText('classic')
  await page.keyboard.press('ArrowDown')
  await expect(highlighted).toHaveText('modern')
  await page.keyboard.press('Enter')
  // The first save records the other settings, so wait for it before changing them.
  const locale = await page.evaluate(() => navigator.language)
  const recorded = (lines: string) => `---\ntitle: Offer\n${lines}\n---\nBody\n`
  await expectEditorText(editor, recorded(`theme: modern\nprofile: null\nlayout: plain\nlocale: ${locale}`))
  await expect(theme).toHaveText('modern')
  await expect(theme).toBeFocused()

  await page.getByRole('combobox', { name: 'Layout' }).click()
  await expect(page.getByRole('option')).toHaveText([
    'Workspace default',
    'plain',
    'letter',
    'proposal',
    'agreement',
    'invoice',
  ])
  await page.getByRole('option', { name: 'invoice' }).click()
  await expectEditorText(editor, recorded(`theme: modern\nprofile: null\nlayout: invoice\nlocale: ${locale}`))

  // Workspace default removes the key; picking a value again adds it at the end.
  const profile = page.getByRole('combobox', { name: 'Profile' })
  await profile.click()
  await expect(page.getByRole('option')).toHaveText(['Workspace default', 'No letterhead'])
  await page.getByRole('option', { name: 'Workspace default' }).click()
  await expectEditorText(editor, recorded(`theme: modern\nlayout: invoice\nlocale: ${locale}`))
  await expect(profile).toHaveText('Default')
  await expect(page.getByRole('listbox')).toBeHidden()
  await profile.click()
  await page.getByRole('option', { name: 'No letterhead' }).click()
  await expectEditorText(editor, recorded(`theme: modern\nlayout: invoice\nlocale: ${locale}\nprofile: null`))

  await expect(page.getByRole('listbox')).toBeHidden()
  await theme.click()
  await page.getByRole('option', { name: 'Workspace default' }).click()
  await expectEditorText(editor, recorded(`layout: invoice\nlocale: ${locale}\nprofile: null`))
  await expect(theme).toHaveText('Default')
})

test('declared fields render every type, mark blank required fields and edit lists', async ({ page }) => {
  await seedLayout(page, INVOICE_LAYOUT)
  const source = [
    '---',
    'title: Offer',
    'layout: invoice',
    'intro: ""',
    'count: 2',
    'express: true',
    'recipient:',
    '  name: ""',
    'billing:',
    '  email: a@b.test',
    'items: []',
    'due: ""',
    'priority: 3',
    'paid: true',
    'extra_date: 2026-12-21',
    'summary: "Line one\\nLine two"',
    'address:',
    '  city: Vienna',
    'tags:',
    '  - name: A',
    '---',
    '# Offer',
    '',
    'Body',
  ].join('\n')
  await pasteDocument(page, source)
  const editor = sourceEditor(page)
  await expectEditorText(editor, source)

  // Every declared type has the right control.
  await expect(page.getByLabel('Title')).toHaveValue('Offer')
  const intro = page.getByLabel('Intro')
  await expect(intro).toHaveJSProperty('tagName', 'TEXTAREA')
  await expect(page.getByText('Shown below the heading.')).toBeVisible()
  await expect(page.getByLabel('Count')).toHaveAttribute('type', 'number')
  await expect(page.getByLabel('Count')).toHaveValue('2')
  const today = await page.evaluate(() => new Intl.DateTimeFormat('sv-SE').format(new Date()))
  await expect(page.locator('input[data-field="date"]')).toHaveValue(today)
  await expect(page.getByLabel('Due')).toHaveAttribute('type', 'date')
  await expect(page.getByLabel('Due')).toHaveValue('')
  await expect(page.getByLabel('Express')).toHaveAttribute('type', 'checkbox')
  await expect(page.getByLabel('Express')).toBeChecked()

  // Blank required fields are marked red with the diagnostic hint.
  const dueField = page.locator('.field').filter({ has: page.getByLabel('Due') })
  await expect(dueField).toHaveAttribute('data-invalid', '')
  await expect(dueField.locator('.field-label')).toHaveCSS('color', 'rgb(179, 38, 30)')
  await expect(dueField).toContainText('Required field "due" is missing.')
  const recipient = page.getByRole('group', { name: 'Recipient' })
  await expect(recipient).toContainText('Required field "recipient.name" is missing.')

  // Extra frontmatter fields render generically.
  await expect(page.getByLabel('Priority')).toHaveAttribute('type', 'number')
  await expect(page.getByLabel('Priority')).toHaveValue('3')
  await expect(page.getByLabel('Paid')).toBeChecked()
  await expect(page.getByLabel('Extra date')).toHaveAttribute('type', 'date')
  await expect(page.getByLabel('Extra date')).toHaveValue('2026-12-21')
  await expect(page.getByLabel('Summary')).toHaveJSProperty('tagName', 'TEXTAREA')
  const address = page.getByRole('group', { name: 'Address' })
  await expect(address.getByLabel('City')).toHaveValue('Vienna')
  const tags = page.getByRole('group', { name: 'Tags' })
  await expect(tags.getByLabel('Name')).toHaveValue('A')

  // Filling a blank required field updates only that line and clears its problem.
  await recipient.getByLabel('Name').fill('Alex')
  await expectEditorText(editor, source.replace('  name: ""', '  name: Alex'))
  await expect(recipient).not.toContainText('Required field "recipient.name" is missing.')
  await page.getByLabel('Due').fill('2026-12-31')
  await expect(dueField).not.toHaveAttribute('data-invalid', '')
  await expect(dueField).not.toContainText('Required field "due" is missing.')

  // Declared lists add item cards, validate their fields and remove items.
  const items = page.getByRole('group', { name: 'Items' })
  await expect(items.getByText('No items yet.')).toBeVisible()
  await items.getByRole('button', { name: 'Add item' }).click()
  await expectEditorText(editor, /items:\n  - description: ""\n    quantity: null/)
  await expect(items).toContainText('Required field "items.0.description" is missing.')
  await expect(items).toContainText('Required field "items.0.quantity" is missing.')
  const item = page.locator('.list-item').first()
  await item.getByLabel('Description').fill('Design')
  await item.getByLabel('Quantity').fill('2')
  await expectEditorText(editor, /- description: Design\n    quantity: 2/)
  await expect(items).not.toContainText('Required field "items.0.description" is missing.')
  await item.getByRole('button', { name: 'Remove item 1' }).click()
  await expectEditorText(editor, /items: \[\]/)
  await expect(items.getByText('No items yet.')).toBeVisible()

  // Generic lists of objects add and remove cards too.
  await tags.getByRole('button', { name: 'Add item' }).click()
  await expectEditorText(editor, /tags:\n  - name: A\n  - name: ""/)
  await tags.getByRole('button', { name: 'Remove item 2' }).click()
  await expectEditorText(editor, /tags:\n  - name: A\n/)
})
