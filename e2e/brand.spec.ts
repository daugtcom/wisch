import { readFile } from 'node:fs/promises'
import { expect, test as base, type Page, slowdown } from './test'
import { editorText } from './editor'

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

test.use({ viewport: { width: 1440, height: 1050 } })

const THEME = {
  name: 'Brand',
  colors: { text: '#1a1a1a', accent: '#165949', muted: '#6b7280' },
  fonts: { body: 'Atkinson Hyperlegible', heading: 'Atkinson Hyperlegible' },
  sizes: { body: 11, small: 9, h1: 24, h2: 16, h3: 13 },
  spacing: { paragraph: 3, margin: { top: 22, right: 22, bottom: 22, left: 22 } },
}

/** Writes files into the browser workspace before the app loads them. */
async function seedWorkspace(page: Page, files: Record<string, string | number[]>) {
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
      await writable.write(typeof content === 'string' ? content : new Uint8Array(content))
      await writable.close()
    }
  }, files)
}

/** Reads a file from the browser workspace, or null when it does not exist. */
async function readWorkspaceFile(page: Page, path: string): Promise<string | null> {
  return page.evaluate(async target => {
    try {
      const root = await navigator.storage.getDirectory()
      const workspaces = await root.getDirectoryHandle('workspaces')
      let folder = await workspaces.getDirectoryHandle('default')
      const parts = target.split('/')
      for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part)
      const file = await (await folder.getFileHandle(parts.at(-1)!)).getFile()
      return await file.text()
    } catch {
      return null
    }
  }, path)
}

async function readWorkspaceJson(page: Page, path: string) {
  const text = await readWorkspaceFile(page, path)
  expect(text).not.toBeNull()
  return JSON.parse(text!)
}

async function waitForPreview(page: Page) {
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })
}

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

test('create a named theme directly, edit it and protect existing work', async ({ page }) => {
  await page.goto('/settings?ws=browser&tab=themes')
  const create = async () => {
    await page.getByRole('button', { name: 'New theme' }).click()
    await page.getByLabel('Theme name').fill('Pine Studio')
    await page.getByRole('button', { name: 'Create theme' }).click()
  }
  await create()
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Pine Studio')
  await waitForPreview(page)
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Pine Studio Ltd')
  const saved = () => readWorkspaceJson(page, 'themes/pine-studio/theme.json')
  await expect.poll(async () => (await saved()).name).toBe('Pine Studio Ltd')
  await create()
  await expect(page.getByRole('alert')).toContainText('already exists')
  // Replacing the file is atomic, but a read can still catch the rename.
  await expect.poll(async () => (await saved()).name).toBe('Pine Studio Ltd')
})

test('editing a theme color updates the sample letter within a second and saves', async ({ page }) => {
  await seedWorkspace(page, { 'themes/tint/theme.json': JSON.stringify(THEME) })
  await page.goto('/settings?ws=browser&tab=themes&id=tint')
  await waitForPreview(page)
  const before = await previewPageShot(page)

  const accent = page.getByLabel('Accent color', { exact: true })
  const started = Date.now()
  await accent.fill('#b91c1c')
  await expect.poll(async () => Buffer.compare(await previewPageShot(page), before) !== 0, {
    timeout: 1000 * slowdown,
    intervals: [40],
  }).toBe(true)
  expect(Date.now() - started).toBeLessThan(1100 * slowdown)

  await expect.poll(async () => (await readWorkspaceJson(page, 'themes/tint/theme.json')).colors.accent, {
    timeout: 4000,
  }).toBe('#b91c1c')
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
})

test('an invalid color shows parseTheme diagnostics and never saves or corrupts the file', async ({ page }) => {
  await seedWorkspace(page, { 'themes/guard/theme.json': JSON.stringify(THEME) })
  await page.goto('/settings?ws=browser&tab=themes&id=guard')
  await waitForPreview(page)

  const accent = page.getByLabel('Accent color', { exact: true })
  await accent.fill('#12')
  const diagnostics = page.getByRole('alert').filter({ hasText: 'colors.accent' })
  await expect(diagnostics).toBeVisible()
  await expect(diagnostics).toContainText('must be a #rrggbb hex color')
  await expect(page.getByRole('status').filter({ hasText: 'Not saved' })).toBeVisible()

  // Give autosave more than its delay; the file must still hold the last valid theme.
  await page.waitForTimeout(700)
  const stored = await readWorkspaceJson(page, 'themes/guard/theme.json')
  expect(stored).toEqual(THEME)

  // Fixing the value shows no diagnostics and saves again.
  await accent.fill('#0f766e')
  await expect(diagnostics).toHaveCount(0)
  await expect.poll(async () => (await readWorkspaceJson(page, 'themes/guard/theme.json')).colors.accent, {
    timeout: 4000,
  }).toBe('#0f766e')
})

test('Edit as JSON shows the raw theme with validation and edits the same file', async ({ page }) => {
  await seedWorkspace(page, { 'themes/raw/theme.json': JSON.stringify(THEME) })
  await page.goto('/settings?ws=browser&tab=themes&id=raw')
  await waitForPreview(page)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Brand')

  await page.getByRole('button', { name: 'Edit as JSON' }).click()
  const editor = page.getByRole('textbox', { name: 'Theme JSON' })
  await expect(editor).toBeVisible()
  await expect.poll(async () => editorText(editor)).toContain('"accent":"#165949"')

  // Invalid JSON shows a diagnostic and does not overwrite the valid file.
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('{ "name": "Raw", "colors": { "accent": "#12345 } }')
  await expect(page.getByRole('alert').filter({ hasText: 'JSON' })).toBeVisible()
  await page.waitForTimeout(700)
  expect(await readWorkspaceJson(page, 'themes/raw/theme.json')).toEqual(THEME)

  // Valid JSON saves and flows back into the form.
  const updated = { ...THEME, name: 'Raw renamed', colors: { ...THEME.colors, accent: '#0f766e' } }
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(JSON.stringify(updated, null, 2))
  await expect.poll(async () => (await readWorkspaceJson(page, 'themes/raw/theme.json')).name, {
    timeout: 4000,
  }).toBe('Raw renamed')
  expect((await readWorkspaceJson(page, 'themes/raw/theme.json')).colors.accent).toBe('#0f766e')

  await page.getByRole('button', { name: 'Edit as form' }).click()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Raw renamed')
  await expect(page.getByLabel('Accent color', { exact: true })).toHaveValue('#0f766e')
})

test('creating a profile opens its form and writes profiles/<id>.json', async ({ page }) => {
  await page.goto('/settings?ws=browser&tab=profiles')
  await expect(page.getByRole('heading', { name: 'No profiles yet' })).toBeVisible()

  await page.getByRole('button', { name: 'New profile' }).click()
  const dialog = page.getByRole('dialog', { name: 'New profile' })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Profile id').fill('acme')
  await dialog.getByRole('button', { name: 'Create profile' }).click()
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL(/tab=profiles/)
  await expect(page).toHaveURL(/id=acme/)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Acme')
  await waitForPreview(page)

  await page.getByLabel('Name', { exact: true }).fill('Acme GmbH')
  await page.getByRole('button', { name: 'Add address' }).click()
  await page.getByLabel('Address', { exact: true }).fill('Hauptstraße 1\n1010 Wien')
  await expect(page.getByRole('button', { name: 'Add email' })).toBeVisible()
  await page.getByRole('button', { name: 'Add email' }).click()
  await page.getByLabel('Email', { exact: true }).fill('hello@acme.test')

  const fieldType = page.getByRole('combobox', { name: 'New field type (profile)' })
  await fieldType.click()
  await page.getByRole('option', { name: 'Multi-line text' }).click()
  await expect(fieldType).toHaveText('Multi-line text')

  await expect.poll(async () => (await readWorkspaceJson(page, 'profiles/acme.json')).email, {
    timeout: 4000,
  }).toBe('hello@acme.test')
  expect(await readWorkspaceJson(page, 'profiles/acme.json')).toEqual({
    name: 'Acme GmbH',
    address: 'Hauptstraße 1\n1010 Wien',
    email: 'hello@acme.test',
  })

  // The same profile is available as raw JSON through the toggle.
  await page.getByRole('button', { name: 'Edit as JSON' }).click()
  const json = page.getByRole('textbox', { name: 'Profile JSON' })
  await expect(json).toBeVisible()
  await expect.poll(async () => editorText(json)).toContain('"email": "hello@acme.test"')
})

test('profile form shows clear messages for invalid IBAN, BIC and VAT ID', async ({ page }) => {
  const profile = {
    name: 'Daugt GmbH',
    vat_id: 'ATU12345678',
    iban: 'AT61 1904 3002 3457 3201',
    bic: 'DEUTDEFF',
  }
  await seedWorkspace(page, { 'profiles/daugt.json': JSON.stringify(profile) })
  await page.goto('/settings?ws=browser&tab=profiles&id=daugt')
  await waitForPreview(page)

  const iban = page.getByLabel('IBAN', { exact: true })
  await iban.fill('AT61 1904 3002 3457 3202')
  await expect(page.getByText('Invalid IBAN: check digits do not match.')).toBeVisible()
  // Profiles stay free-form: the invalid draft is still saved for the export gate.
  await expect.poll(async () => (await readWorkspaceJson(page, 'profiles/daugt.json')).iban, {
    timeout: 4000,
  }).toBe('AT61 1904 3002 3457 3202')

  await page.getByLabel('BIC', { exact: true }).fill('BAD')
  await expect(page.getByText(/Invalid BIC: must be 8 or 11 characters/)).toBeVisible()
  await page.getByLabel('VAT ID', { exact: true }).fill('ATU123')
  await expect(page.getByText(/Invalid VAT ID: Austrian VAT IDs are ATU followed by 8 digits/)).toBeVisible()

  await iban.fill('AT61 1904 3002 3457 3201')
  await expect(page.getByText('Invalid IBAN: check digits do not match.')).toHaveCount(0)
})

test('signatories are editable as a list in the profile form', async ({ page }) => {
  const profile = {
    name: 'Daugt GmbH',
    signatories: [{ name: 'Sam Novak', role: 'Managing Director' }],
  }
  await seedWorkspace(page, { 'profiles/daugt.json': JSON.stringify(profile) })
  await page.goto('/settings?ws=browser&tab=profiles&id=daugt')
  await waitForPreview(page)

  const signatories = page.getByRole('group', { name: 'Signatories' })
  await expect(signatories).toBeVisible()
  await signatories.getByLabel('Name', { exact: true }).fill('Alex Berger')
  await signatories.getByRole('button', { name: 'Add signatory' }).click()
  await expect.poll(async () => (await readWorkspaceJson(page, 'profiles/daugt.json')).signatories, {
    timeout: 4000,
  }).toEqual([
    { name: 'Alex Berger', role: 'Managing Director' },
    { name: '', role: '' },
  ])
})

test('duplicating a built-in theme creates its workspace theme.json and opens it', async ({ page }) => {
  await page.goto('/settings?ws=browser&tab=themes')
  await expect(page.getByRole('heading', { name: 'Make your own theme' })).toBeVisible()
  await page.locator('section[aria-labelledby="brand-themes-heading"] summary').click()

  await page.getByRole('button', { name: 'Copy Classic to workspace' }).click()
  await expect(page).toHaveURL(/tab=themes/)
  await expect(page).toHaveURL(/id=classic-custom/)
  await expect(page.locator('.brand-editor-title .pane-title')).toHaveText('classic-custom')

  const stored = await readWorkspaceJson(page, 'themes/classic-custom/theme.json')
  expect(stored.name).toBe('Classic custom')
  expect(stored.colors).toEqual({ text: '#1a1a1a', accent: '#263a2b', muted: '#526253' })
  expect(stored.fonts).toEqual({ body: 'Literata', heading: 'Literata' })
  expect(stored.sizes).toEqual({ body: 11, small: 9, h1: 22, h2: 15, h3: 12.5 })
  await waitForPreview(page)
})

test('create an editable layout from a built-in without replacing existing work', async ({ page }) => {
  await page.goto('/settings?ws=browser&tab=layouts')
  const create = async () => {
    await page.getByRole('button', { name: 'New layout' }).click()
    await page.getByLabel('Layout name').fill('Studio page')
    await page.getByRole('combobox', { name: 'Start from' }).click()
    await page.getByRole('option', { name: 'Plain' }).click()
    await page.getByRole('button', { name: 'Create layout' }).click()
  }
  await create()
  const editor = page.getByRole('textbox', { name: 'Layout source' })
  await expect(editor).toContainText('body.typ')
  await waitForPreview(page)
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('#text[Studio page]')
  await expect.poll(() => readWorkspaceFile(page, 'layouts/studio-page.typ')).toBe('#text[Studio page]')
  await create()
  await expect(page.getByRole('alert')).toContainText('already exists')
  expect(await readWorkspaceFile(page, 'layouts/studio-page.typ')).toBe('#text[Studio page]')
})

test('a starter template can be copied, edited, previewed and used as a separate document', async ({ page }) => {
  await page.goto('/settings?ws=browser&tab=templates&builtin=letter')
  await expect(page.getByRole('textbox', { name: 'Template source' })).toContainText('recipient')
  await page.getByRole('button', { name: 'Copy to templates' }).click()
  await expect(page).toHaveURL(/tab=templates&id=letter/)
  await page.getByRole('link', { name: 'Edit template' }).click()
  await expect(page.getByRole('heading', { name: 'Template: letter' })).toBeVisible()
  const editor = page.getByRole('textbox', { name: 'Document source' })
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('# My custom letter')
  await waitForPreview(page)
  await page.getByRole('button', { name: 'Use template' }).click()
  await expect(page.getByRole('button', { name: 'Mark as sent' })).toBeVisible()
  await expect(editor).toContainText('My custom letter')
  expect(await readWorkspaceFile(page, 'templates/letter.md')).toContain('My custom letter')
})

test('a workspace layout opens in the code editor, previews live and saves', async ({ page }) => {
  const initial = [
    '// ---',
    '// fields:',
    '//   title: { type: string }',
    '// ---',
    '#set page(margin: 20mm)',
    '#include "body.typ"',
    '',
  ].join('\n')
  await seedWorkspace(page, { 'layouts/basic.typ': 'Original', 'layouts/Studio Letter.typ': initial })
  await page.goto('/settings?ws=browser&tab=layouts&id=Studio%20Letter')
  await waitForPreview(page)

  const editor = page.getByRole('textbox', { name: 'Layout source' })
  await expect(editor).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Layout preview' })).toBeVisible()
  await expect(editor.locator('.cm-layout-field.cm-key').first()).toHaveText('fields')
  await expect(editor.locator('.cm-typst-keyword').first()).toContainText('set')
  await expect.poll(async () => editorText(editor)).toContain('#include "body.typ"')
  const before = await previewPageShot(page)

  const updated = [
    '// ---',
    '// fields:',
    '//   title: { type: string }',
    '// ---',
    '#set page(margin: 28mm)',
    '#text(size: 18pt, weight: "bold", fill: rgb("#b91c1c"))[House layout]',
    '#v(8mm)',
    '#include "body.typ"',
    '',
  ].join('\n')
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(updated)

  await expect.poll(async () => Buffer.compare(await previewPageShot(page), before) !== 0, {
    timeout: 10000,
    intervals: [100],
  }).toBe(true)
  await expect.poll(async () => await readWorkspaceFile(page, 'layouts/Studio Letter.typ'), {
    timeout: 4000,
  }).toBe(updated)
  expect(await readWorkspaceFile(page, 'layouts/basic.typ')).toBe('Original')
})

test('the workspace menu has one Settings entry that opens workspace defaults', async ({ page }) => {
  await page.goto('/edit?ws=browser')
  await page.getByRole('button', { name: 'This browser' }).click()
  await expect(page.getByRole('menuitem', { name: 'Brand…' })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Workspace settings…' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Settings…' }).click()
  await expect(page).toHaveURL(/\/settings\?ws=browser/)
  await expect(page.getByRole('heading', { level: 1, name: 'Settings', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Workspace defaults' })).toBeVisible()
  const nav = page.getByRole('navigation', { name: 'Settings' })
  await expect(nav.getByRole('link', { name: 'Defaults' })).toHaveAttribute('aria-current', 'page')
  for (const name of ['Workspace', 'Profiles', 'Themes', 'Layouts']) {
    await expect(nav.getByRole('heading', { name, exact: true })).toBeVisible()
  }
  await waitForPreview(page)
})

test('old /brand links open the same section of Settings', async ({ page }) => {
  await seedWorkspace(page, { 'themes/tint/theme.json': JSON.stringify(THEME) })
  await page.goto('/brand?ws=browser&tab=themes&id=tint')
  await expect(page).toHaveURL(/\/settings\?/)
  await expect(page).toHaveURL(/tab=themes/)
  await expect(page).toHaveURL(/id=tint/)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Brand')
})

test('profile, theme and layout files are hidden from Files by default and managed in Settings', async ({ page }) => {
  await seedWorkspace(page, { 'profiles/acme.json': '{"name":"Acme"}', 'themes/wood/theme.json': '{"name":"Wood"}', 'layouts/house.typ': '#include "body.typ"\n' })
  await page.goto('/edit?ws=browser')
  await expect(page.getByRole('link', { name: 'acme.json' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'house.typ' })).toHaveCount(0)
  await expect(page.locator('.files-settings').getByRole('link', { name: 'Settings', exact: true })).toBeVisible()
  await page.locator('.files-settings').getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'acme', exact: true })).toBeVisible()
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'acme', exact: true }).click()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Acme')
})

test('on a phone Settings switches sections and tabs', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/settings?ws=browser')
  await expect(page.getByRole('heading', { name: 'Workspace defaults' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Default theme' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  await page.getByRole('combobox', { name: 'Section' }).click()
  await page.getByRole('option', { name: 'Profiles' }).click()
  await expect(page.getByRole('heading', { name: 'No profiles yet' })).toBeVisible()
  const profile = page.getByRole('combobox', { name: 'Profile', exact: true })
  await expect(profile).toBeDisabled()
  await expect(profile).toHaveText('None yet')
  await page.getByRole('combobox', { name: 'Section' }).click()
  await page.getByRole('option', { name: 'Themes' }).click()
  await expect(page.getByRole('heading', { name: 'Make your own theme' })).toBeVisible()
  await page.locator('.brand-editor-pane summary').click()
  await page.getByRole('button', { name: 'Copy Classic to workspace' }).click()
  await expect(page).toHaveURL(/tab=themes/)
  await expect(page).toHaveURL(/id=classic-custom/)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Classic custom')
  await page.getByRole('tab', { name: 'Preview' }).click()
  await waitForPreview(page)
  await page.getByRole('tab', { name: 'Edit' }).click()
  await expect(page.getByLabel('Name', { exact: true })).toBeVisible()
})

test('logo and font uploads are written inside the theme folder and referenced in theme.json', async ({ page }) => {
  await seedWorkspace(page, { 'themes/uploads/theme.json': JSON.stringify(THEME) })
  await page.goto('/settings?ws=browser&tab=themes&id=uploads')
  await waitForPreview(page)

  const logo = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect width="120" height="40" fill="#b91c1c"/></svg>'
  await page.getByLabel('Upload logo').setInputFiles({
    name: 'Mark.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(logo),
  })
  await expect.poll(async () => await readWorkspaceFile(page, 'themes/uploads/logo.svg'), {
    timeout: 4000,
  }).toBe(logo)
  await expect.poll(async () => (await readWorkspaceJson(page, 'themes/uploads/theme.json')).logo, {
    timeout: 4000,
  }).toBe('logo.svg')

  const font = await readFile('e2e/fixtures/Barlow-Regular.ttf')
  await page.getByLabel('Upload font file').setInputFiles({
    name: 'Barlow-Regular.ttf',
    mimeType: 'font/ttf',
    buffer: font,
  })
  await expect.poll(async () => (await readWorkspaceJson(page, 'themes/uploads/theme.json')).fonts.files, {
    timeout: 4000,
  }).toEqual(['fonts/Barlow-Regular.ttf'])
  expect(await readWorkspaceFile(page, 'themes/uploads/fonts/Barlow-Regular.ttf')).not.toBeNull()
  await expect(page.getByText('No logo yet.')).toHaveCount(0)

  // Uploaded font families appear in the proper font selectors instead of a free-text field.
  await page.getByRole('combobox', { name: 'Body font' }).click()
  await expect(page.getByRole('option', { name: 'Literata' })).toBeVisible()
  await page.getByRole('option', { name: 'Barlow' }).click()
  await expect.poll(async () => (await readWorkspaceJson(page, 'themes/uploads/theme.json')).fonts.body, {
    timeout: 4000,
  }).toBe('Barlow')
})

test('a workspace theme can be duplicated with its assets, renamed and deleted from its menu', async ({ page }) => {
  await seedWorkspace(page, {
    'themes/studio/theme.json': JSON.stringify({ ...THEME, name: 'Studio', logo: 'logo.svg' }),
    'themes/studio/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>',
    'themes/studio/fonts/Body.ttf': [0, 1, 0, 0],
    'themes/studio-copy/theme.json': JSON.stringify({ ...THEME, name: 'Older copy' }),
    'wisch.json': '{\n  "theme": "studio"\n}\n',
    'letter.md': '---\ntheme: studio\n---\nHello\n',
  })
  await page.goto('/settings?ws=browser&tab=themes&id=studio')
  const nav = page.getByRole('navigation', { name: 'Settings' })

  // Duplicate never overwrites an existing copy and takes the whole folder.
  await nav.getByRole('button', { name: 'Theme actions: studio', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Duplicate' }).click()
  await expect(page).toHaveURL(/id=studio-copy-2/)
  await expect(nav.getByRole('link', { name: 'studio-copy-2' })).toHaveAttribute('aria-current', 'page')
  expect((await readWorkspaceJson(page, 'themes/studio-copy-2/theme.json')).name).toBe('Studio copy')
  expect(await readWorkspaceFile(page, 'themes/studio-copy-2/logo.svg')).toContain('<svg')
  expect(await readWorkspaceFile(page, 'themes/studio-copy-2/fonts/Body.ttf')).not.toBeNull()
  expect((await readWorkspaceJson(page, 'themes/studio-copy/theme.json')).name).toBe('Older copy')

  // Rename from the right-click menu: built-in and taken names are refused, cancel changes nothing.
  await nav.getByRole('link', { name: 'studio', exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  const dialog = page.getByRole('dialog', { name: 'Rename theme' })
  await dialog.getByLabel('New id').fill('classic')
  await dialog.getByRole('button', { name: 'Rename' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('That name belongs to a built-in theme. Choose a different name.')
  await dialog.getByLabel('New id').fill('studio-copy')
  await dialog.getByRole('button', { name: 'Rename' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('That name is already in use.')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  expect(await readWorkspaceFile(page, 'themes/studio/theme.json')).not.toBeNull()

  await nav.getByRole('button', { name: 'Theme actions: studio', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await dialog.getByLabel('New id').fill('House Style')
  await expect(dialog.getByText('themes/house-style/theme.json')).toBeVisible()
  await dialog.getByRole('button', { name: 'Rename' }).click()
  await expect(page).toHaveURL(/id=house-style/)
  await expect(nav.getByRole('link', { name: 'house-style' })).toHaveAttribute('aria-current', 'page')
  await expect(nav.getByRole('link', { name: 'studio', exact: true })).toHaveCount(0)
  expect(await readWorkspaceFile(page, 'themes/house-style/fonts/Body.ttf')).not.toBeNull()
  expect(await readWorkspaceFile(page, 'themes/studio/theme.json')).toBeNull()
  expect((await readWorkspaceJson(page, 'wisch.json')).theme).toBe('house-style')
  expect(await readWorkspaceFile(page, 'letter.md')).toContain('theme: house-style')

  // Delete: cancel keeps it, confirm removes the folder and leaves the selection.
  await nav.getByRole('button', { name: 'Theme actions: house-style', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  const remove = page.getByRole('dialog', { name: 'Delete theme?' })
  await expect(remove).toContainText('workspace default')
  await remove.getByRole('button', { name: 'Cancel' }).click()
  expect(await readWorkspaceFile(page, 'themes/house-style/theme.json')).not.toBeNull()
  await nav.getByRole('button', { name: 'Theme actions: house-style', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await remove.getByRole('button', { name: 'Delete' }).click()
  await expect(remove).toBeHidden()
  await expect(nav.getByRole('link', { name: 'house-style' })).toHaveCount(0)
  await expect(page).not.toHaveURL(/id=house-style/)
  expect(await readWorkspaceFile(page, 'themes/house-style/theme.json')).toBeNull()
  expect(await readWorkspaceFile(page, 'themes/house-style/logo.svg')).toBeNull()
  expect((await readWorkspaceJson(page, 'wisch.json')).theme).toBe('house-style')
  await nav.locator('section[aria-labelledby="brand-themes-heading"] summary').click()
  await expect(nav.getByRole('button', { name: 'Copy Classic to workspace' })).toBeVisible()
  await expect(nav.getByRole('button', { name: /Theme actions: classic/ })).toHaveCount(0)
})

/** A closing menu stays in the page for its animation and would match the next one's items. */
const menuClosed = (page: Page) => expect(page.getByRole('menuitem')).toHaveCount(0)

test('profiles and layouts can be duplicated, renamed and deleted', async ({ page }) => {
  const layout = '#set page(margin: 20mm)\n#include "body.typ"\n'
  await seedWorkspace(page, {
    'profiles/acme.json': '{\n  "name": "Acme"\n}\n',
    'layouts/house.typ': layout,
  })
  await page.goto('/settings?ws=browser&tab=profiles&id=acme')
  const nav = page.getByRole('navigation', { name: 'Settings' })

  await nav.getByRole('button', { name: 'Profile actions: acme' }).click()
  await page.getByRole('menuitem', { name: 'Duplicate' }).click()
  await menuClosed(page)
  await expect(page).toHaveURL(/tab=profiles&id=acme-copy/)
  expect(await readWorkspaceFile(page, 'profiles/acme-copy.json')).toBe('{\n  "name": "Acme"\n}\n')

  await nav.getByRole('button', { name: 'Profile actions: acme-copy' }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await page.getByRole('dialog', { name: 'Rename profile' }).getByLabel('New id').fill('branch')
  await page.getByRole('dialog', { name: 'Rename profile' }).getByRole('button', { name: 'Rename' }).click()
  await expect(page).toHaveURL(/id=branch/)
  expect(await readWorkspaceFile(page, 'profiles/acme-copy.json')).toBeNull()
  expect(await readWorkspaceFile(page, 'profiles/branch.json')).not.toBeNull()

  await nav.getByRole('button', { name: 'Profile actions: branch' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await menuClosed(page)
  await page.getByRole('dialog', { name: 'Delete profile?' }).getByRole('button', { name: 'Delete' }).click()
  await expect(nav.getByRole('link', { name: 'branch' })).toHaveCount(0)
  await expect(nav.getByRole('link', { name: 'acme' })).toHaveAttribute('aria-current', 'page')
  expect(await readWorkspaceFile(page, 'profiles/branch.json')).toBeNull()

  await page.goto('/settings?ws=browser&tab=layouts&id=house')
  await nav.getByRole('link', { name: 'house' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Duplicate' }).click()
  await menuClosed(page)
  await expect(page).toHaveURL(/tab=layouts&id=house-copy/)
  expect(await readWorkspaceFile(page, 'layouts/house-copy.typ')).toBe(layout)
  await nav.getByRole('button', { name: 'Layout actions: house-copy' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await menuClosed(page)
  await page.getByRole('dialog', { name: 'Delete layout?' }).getByRole('button', { name: 'Delete' }).click()
  await expect(nav.getByRole('link', { name: 'house-copy' })).toHaveCount(0)
  await expect.poll(() => readWorkspaceFile(page, 'layouts/house-copy.typ')).toBeNull()
  expect(await readWorkspaceFile(page, 'layouts/house.typ')).toBe(layout)
})

test('on a phone the selected workspace item has the same actions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await seedWorkspace(page, { 'layouts/house.typ': '#set page(margin: 20mm)\n#include "body.typ"\n' })
  await page.goto('/settings?ws=browser&tab=layouts&id=house')
  await page.getByRole('button', { name: 'Layout actions: house' }).click()
  await page.getByRole('menuitem', { name: 'Duplicate' }).click()
  await expect(page).toHaveURL(/id=house-copy/)
  await expect(page.getByRole('combobox', { name: 'Layout', exact: true })).toHaveText('house-copy')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
})
