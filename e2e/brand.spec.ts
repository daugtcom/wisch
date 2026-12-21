import { readFile } from 'node:fs/promises'
import { expect, test as base, type Page } from './test'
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
      if (attempt >= 3 || !/not attached|detached/i.test(String(error))) throw error
      await page.waitForTimeout(10)
    }
  }
}

test('editing a theme color updates the sample letter within a second and saves', async ({ page }) => {
  await seedWorkspace(page, { 'themes/tint/theme.json': JSON.stringify(THEME) })
  await page.goto('/brand?ws=browser&tab=themes&id=tint')
  await waitForPreview(page)
  const before = await previewPageShot(page)

  const accent = page.getByLabel('Accent color', { exact: true })
  const started = Date.now()
  await accent.fill('#b91c1c')
  await expect.poll(async () => Buffer.compare(await previewPageShot(page), before) !== 0, {
    timeout: 1000,
    intervals: [40],
  }).toBe(true)
  expect(Date.now() - started).toBeLessThan(1100)

  await expect.poll(async () => (await readWorkspaceJson(page, 'themes/tint/theme.json')).colors.accent, {
    timeout: 4000,
  }).toBe('#b91c1c')
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
})

test('an invalid color shows parseTheme diagnostics and never saves or corrupts the file', async ({ page }) => {
  await seedWorkspace(page, { 'themes/guard/theme.json': JSON.stringify(THEME) })
  await page.goto('/brand?ws=browser&tab=themes&id=guard')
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
  await page.goto('/brand?ws=browser&tab=themes&id=raw')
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
  await page.goto('/brand?ws=browser')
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

test('signatories are editable as a list in the profile form', async ({ page }) => {
  const profile = {
    name: 'Daugt GmbH',
    signatories: [{ name: 'Sam Novak', role: 'Managing Director' }],
  }
  await seedWorkspace(page, { 'profiles/daugt.json': JSON.stringify(profile) })
  await page.goto('/brand?ws=browser&tab=profiles&id=daugt')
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
  await page.goto('/brand?ws=browser&tab=themes')
  await expect(page.getByRole('heading', { name: 'No workspace themes yet' })).toBeVisible()

  await page.getByRole('button', { name: 'Duplicate Classic to workspace' }).click()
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
  await seedWorkspace(page, { 'layouts/house.typ': initial })
  await page.goto('/brand?ws=browser&tab=layouts&id=house')
  await waitForPreview(page)

  const editor = page.getByRole('textbox', { name: 'Layout source' })
  await expect(editor).toBeVisible()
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
  await expect.poll(async () => await readWorkspaceFile(page, 'layouts/house.typ'), {
    timeout: 4000,
  }).toBe(updated)
})

test('the workspace menu in the files pane opens the Brand area', async ({ page }) => {
  await page.goto('/edit?ws=browser')
  await page.getByRole('button', { name: 'This browser' }).click()
  await page.getByRole('menuitem', { name: 'Brand…' }).click()
  await expect(page).toHaveURL(/\/brand\?ws=browser/)
  await expect(page.getByRole('heading', { name: 'Brand', exact: true })).toBeVisible()
})

test('on a phone the brand area switches sections and tabs', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/brand?ws=browser')
  await expect(page.getByRole('heading', { name: 'No profiles yet' })).toBeVisible()
  await page.getByLabel('Section').selectOption('themes')
  await expect(page.getByRole('heading', { name: 'No workspace themes yet' })).toBeVisible()
  await page.getByRole('button', { name: 'Duplicate Classic to workspace' }).click()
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
  await page.goto('/brand?ws=browser&tab=themes&id=uploads')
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
})
