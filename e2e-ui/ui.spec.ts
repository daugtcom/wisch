import { chmod, mkdir, mkdtemp, readdir, readFile, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { startUi } from '../scripts/ui-server'

// The binary with the web app embedded: `mise run build:wisch`.
const binary = process.env.WISCH_BIN ?? 'target/release/wisch'

test('edits a document of a real folder, without anything from elsewhere', async ({ page }) => {
  const ui = await startUi(binary, ['my letter.md'], folder =>
    writeFile(join(folder, 'my letter.md'), '# Letter from disk\n\nFirst line.\n'))
  const foreign: string[] = []
  const violations: string[] = []
  page.on('request', request => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith(`${ui.origin}/`)) foreign.push(request.url())
  })
  page.on('console', message => {
    if (/content.security.policy/i.test(message.text())) violations.push(message.text())
  })

  try {
    await page.goto(ui.url)
    const editor = page.locator('.cm-content').first()
    await expect(editor).toContainText('First line.')
    // The token leaves the address bar and survives a reload.
    expect(page.url()).not.toContain(ui.token)
    await page.reload()
    await expect(editor).toContainText('First line.')
    // The engine renders the page from the folder's file.
    await expect(page.locator('canvas').first()).toBeVisible()
    // Looking changes nothing in the folder.
    expect(await readdir(ui.folder)).toEqual(['my letter.md'])

    await writeFile(join(ui.folder, 'my letter.md'), '# Letter from disk\n\nChanged by an agent.\n')
    await expect(editor).toContainText('Changed by an agent.')

    await editor.getByText('Changed by an agent.').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Typed in the browser.')
    await expect.poll(() => readFile(join(ui.folder, 'my letter.md'), 'utf8')).toContain('Typed in the browser.')

    expect(foreign).toEqual([])
    expect(violations).toEqual([])
  } finally {
    expect(await ui.stop()).toBe(0)
  }
})

test('the printed address works once, and reloading the tab keeps working', async ({ browser }) => {
  const ui = await startUi(binary, ['a.md'], folder => writeFile(join(folder, 'a.md'), 'Only for the first tab.\n'))
  const first = await browser.newContext()
  const second = await browser.newContext()
  try {
    const page = await first.newPage()
    await page.goto(ui.url)
    const editor = page.locator('.cm-content').first()
    await expect(editor).toContainText('Only for the first tab.')
    await page.reload()
    await expect(editor).toContainText('Only for the first tab.')

    const replay = await second.newPage()
    await replay.goto(ui.url)
    await expect(replay.getByRole('heading', { name: 'This tab has no access to the folder' })).toBeVisible()
    await replay.goto(`${ui.origin}/`)
    await expect(replay.getByText('wisch ui', { exact: false })).toBeVisible()
  } finally {
    await first.close()
    await second.close()
    await ui.stop()
  }
})

test('keeps drafts and recents with their folder when another is served on the same port', async ({ page }) => {
  const source = (name: string) => (folder: string) => writeFile(join(folder, 'letter.md'), `Text of ${name}.\n`)
  const a = await startUi(binary, ['letter.md'], source('A'))
  const editor = page.locator('.cm-content').first()
  await page.goto(a.url)
  await expect(editor).toContainText('Text of A.')
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.endsWith(':recents')).length)).toBe(1)
  // With the server gone the edit cannot be saved, so it stays a draft.
  await a.stop({ keep: true })
  await editor.getByText('Text of A.').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' Draft of A.')
  await expect.poll(() => page.evaluate(() => Object.values(localStorage).join())).toContain('Draft of A.')

  const b = await startUi(binary, ['letter.md', '--port', a.port], source('B'), { base: a.base, name: 'b' })
  try {
    // The same tab, and an address that differs only after the `#`.
    expect(b.url.split('#')[0]).toBe(a.url.split('#')[0])
    await page.goto(b.url)
    await expect(editor).toContainText('Text of B.')
    expect(page.url()).not.toContain('token=')
    await page.waitForTimeout(2500)
    await expect(editor).not.toContainText('Draft of A.')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await readFile(join(b.folder, 'letter.md'), 'utf8')).toBe('Text of B.\n')
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.endsWith(':recents')).length)).toBe(2)
    await page.goto(`${b.origin}/start`)
    await expect(page.getByRole('region', { name: 'Recent' }).getByRole('link')).toHaveCount(1)
  } finally {
    await b.stop({ keep: true })
  }

  const again = await startUi(binary, ['letter.md', '--port', a.port], undefined, { base: a.base })
  try {
    await page.goto(again.url)
    await expect(page.getByRole('dialog')).toContainText('Draft of A.')
    expect(await readFile(join(again.folder, 'letter.md'), 'utf8')).toBe('Text of A.\n')
    expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.endsWith(':recents')).length)).toBe(2)
  } finally {
    await again.stop()
  }
})

test('says why a too large document does not open', async ({ page }) => {
  const ui = await startUi(binary, ['big.md'], async folder => {
    await writeFile(join(folder, 'big.md'), '')
    await truncate(join(folder, 'big.md'), 64 * 1024 * 1024 + 1)
  })
  try {
    await page.goto(ui.url)
    await expect(page.getByRole('alert')).toContainText('big.md is larger than 64 MiB')
  } finally {
    await ui.stop()
  }
})

test('the page handed to the browser leads into the app', async ({ page }) => {
  test.skip(process.platform === 'win32', 'needs a shell script as the opener')
  const bin = await mkdtemp(join(tmpdir(), 'wisch-opener-'))
  for (const name of ['open', 'xdg-open']) {
    await writeFile(join(bin, name), `#!/bin/sh\nprintf %s "$1" > '${bin}/opened'\n`)
    await chmod(join(bin, name), 0o755)
  }
  const ui = await startUi(binary, ['a.md'], folder => writeFile(join(folder, 'a.md'), 'Through the file.\n'), undefined, { path: bin })
  try {
    let handed = ''
    await expect.poll(async () => handed = await readFile(join(bin, 'opened'), 'utf8').catch(() => '')).toContain('file://')
    expect(handed).not.toContain(ui.token)
    await page.goto(handed)
    await expect(page.locator('.cm-content').first()).toContainText('Through the file.')
    expect(page.url().startsWith(`${ui.origin}/edit`)).toBe(true)
    expect(page.url()).not.toContain('token')
  } finally {
    await ui.stop()
    await rm(bin, { recursive: true, force: true })
  }
})

test('edits fields in the form and pickers over the native core and saves to disk', async ({ page }) => {
  const layout = [
    '// ---',
    '// fields:',
    '//   title: { type: string, required: true, label: Title }',
    '//   count: { type: number }',
    '// ---',
    '#set page(margin: 20mm)',
    '',
  ].join('\n')
  const doc = '---\ntitle: Offer\nlayout: note\ncount: 2\n---\n\n# {{ title }}\n\nBody\n'
  const ui = await startUi(binary, ['doc.md'], async folder => {
    await mkdir(join(folder, 'layouts'), { recursive: true })
    await writeFile(join(folder, 'layouts', 'note.typ'), layout)
    await writeFile(join(folder, 'doc.md'), doc)
  })
  try {
    await page.goto(ui.url)
    await expect(page.locator('.cm-content').first()).toContainText('Body')
    await expect(page.locator('.pages canvas').first()).toBeVisible({ timeout: 15000 })

    const title = page.getByLabel('Title')
    await expect(title).toHaveValue('Offer')
    await title.fill('Proposal')
    await expect.poll(() => readFile(join(ui.folder, 'doc.md'), 'utf8')).toContain('title: Proposal')
    await expect(page.locator('.cm-content').first()).toContainText('title: Proposal')

    const theme = page.getByRole('combobox', { name: 'Theme' })
    await theme.click()
    await page.getByRole('option', { name: 'modern' }).click()
    await expect.poll(() => readFile(join(ui.folder, 'doc.md'), 'utf8')).toContain('theme: modern')
    await expect(page.locator('.cm-content').first()).toContainText('theme: modern')
  } finally {
    await ui.stop()
  }
})

test('saves a version, compares fields, restores a field and writes history to the folder', async ({ page }) => {
  const source = '---\ntitle: Offer\nterm_months: 12\n---\n\n# Offer\n\nHello world, thank you.\n'
  const edited = source.replace('term_months: 12', 'term_months: 24').replace('Hello world', 'Goodbye moon')
  const ui = await startUi(binary, ['doc.md'], folder => writeFile(join(folder, 'doc.md'), source))
  try {
    await page.goto(ui.url)
    const editor = page.locator('.cm-content').first()
    await expect(editor).toContainText('Hello world')

    await page.getByRole('button', { name: 'History' }).click()
    const panel = page.getByRole('dialog', { name: 'History' })
    await expect(panel).toBeVisible()
    await panel.getByRole('button', { name: 'Save version' }).click()
    await panel.getByLabel('Version name').fill('v1')
    await panel.getByRole('button', { name: 'Save version' }).click()
    await expect(panel.getByRole('list', { name: 'Versions' })).toContainText('v1')
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()

    await editor.click()
    await editor.press('ControlOrMeta+a')
    await page.keyboard.insertText(edited)
    await expect(editor).toContainText('Goodbye moon')

    await page.getByRole('button', { name: 'History' }).click()
    await panel.getByRole('button', { name: 'Compare with current: v1' }).click()
    const fieldRow = panel.locator('.history-field[data-field="term_months"]')
    await expect(fieldRow.locator('.history-field-text')).toHaveText('term_months: 12 → 24')
    await panel.getByRole('button', { name: 'Restore field term_months' }).click()
    await expect(panel.locator('.history-notice')).toContainText('Restored field term_months')

    const hiddenEditor = page.locator('.cm-content[aria-label="Document source"]')
    await expect(hiddenEditor).toContainText('term_months: 12')
    await expect(hiddenEditor).toContainText('Goodbye moon')
    await expect.poll(() => readFile(join(ui.folder, 'doc.md'), 'utf8')).toContain('term_months: 12')
    const files = await readdir(join(ui.folder, '.wisch', 'history'))
    expect(files).toContain('index.json')
  } finally {
    await ui.stop()
  }
})

test('marks a document as sent, renders the PDF and saves it next to the document', async ({ page }) => {
  const ui = await startUi(binary, ['doc.md'], folder => writeFile(join(folder, 'doc.md'), '# Note\n\nHello there.\n'))
  try {
    await page.goto(ui.url)
    const editor = page.locator('.cm-content').first()
    await expect(editor).toContainText('Hello there.')
    await expect(page.locator('.pages canvas').first()).toBeVisible({ timeout: 15000 })

    await page.getByRole('button', { name: 'Mark as sent' }).click()
    const dialog = page.getByRole('dialog', { name: 'Mark as sent' })
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('Note (optional)').fill('Sent over HTTP')
    await dialog.getByLabel('Date sent').fill('2026-12-19')
    await dialog.getByLabel('Also save the PDF next to the document').check()
    await dialog.getByRole('button', { name: 'Mark as sent' }).click()
    await expect(dialog).toBeHidden()

    await expect(page.locator('.status-sent')).toHaveAttribute('title', 'Sent over HTTP')
    const pdfPath = join(ui.folder, 'doc.2026-12-19.pdf')
    await expect.poll(async () => {
      try { return (await readFile(pdfPath)).subarray(0, 5).toString() } catch { return '' }
    }).toBe('%PDF-')
    const saved = await readFile(join(ui.folder, 'doc.md'), 'utf8')
    expect(saved).toMatch(/^date: 2026-12-19$/m)
  } finally {
    await ui.stop()
  }
})

test('edits a theme in Settings and updates the preview and file', async ({ page }) => {
  const theme = {
    name: 'Tint',
    colors: { text: '#1a1a1a', accent: '#165949', muted: '#6b7280' },
    fonts: { body: 'Atkinson Hyperlegible', heading: 'Atkinson Hyperlegible' },
    sizes: { body: 11, small: 9, h1: 24, h2: 16, h3: 13 },
    spacing: { paragraph: 3, margin: { top: 22, right: 22, bottom: 22, left: 22 } },
  }
  const ui = await startUi(binary, ['doc.md'], async folder => {
    await mkdir(join(folder, 'themes', 'tint'), { recursive: true })
    await writeFile(join(folder, 'themes', 'tint', 'theme.json'), JSON.stringify(theme))
    await writeFile(join(folder, 'doc.md'), '# Note\n\nHello there.\n')
  })
  try {
    await page.goto(ui.url)
    // Wait until the tab has traded its one-time token for a session before navigating on.
    await expect(page.locator('.cm-content').first()).toContainText('Hello there.')
    await page.goto(`${ui.origin}/settings?ws=browser&tab=themes&id=tint`)
    await expect(page.locator('.pages canvas').first()).toBeVisible({ timeout: 15000 })
    // Read the canvas pixels directly: the preview canvas is taller than the
    // viewport, so element screenshots scroll and clip it differently per browser.
    const pixels = () => page.locator('.pages canvas').first()
      .evaluate(canvas => (canvas as HTMLCanvasElement).toDataURL())
    const before = await pixels()
    const accent = page.getByLabel('Accent color', { exact: true })
    await expect(accent).toHaveValue('#165949')
    await accent.fill('#b91c1c')
    await expect.poll(async () => {
      const saved = JSON.parse(await readFile(join(ui.folder, 'themes', 'tint', 'theme.json'), 'utf8')) as { colors: { accent: string } }
      return saved.colors.accent
    }, { timeout: 10000 }).toBe('#b91c1c')
    await expect.poll(pixels, {
      timeout: 10000,
      intervals: [100],
    }).not.toBe(before)
  } finally {
    await ui.stop()
  }
})

test('keeps both versions when a file changes outside while dirty', async ({ page }) => {
  const ui = await startUi(binary, ['doc.md'], folder => writeFile(join(folder, 'doc.md'), 'Original text.\n'))
  try {
    await page.goto(ui.url)
    const editor = page.locator('.cm-content').first()
    await expect(editor).toContainText('Original text.')
    await editor.click()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.type(' Mine.')
    await writeFile(join(ui.folder, 'doc.md'), 'Outside text.\n')

    const dialog = page.getByRole('dialog', { name: 'Changed outside Wisch' })
    await expect(dialog).toBeVisible({ timeout: 8000 })
    await dialog.getByRole('button', { name: 'Keep both (save copy)' }).click()
    await expect(dialog).toBeHidden({ timeout: 8000 })
    await expect(editor).toContainText('Outside text.')
    const copy = await readFile(join(ui.folder, 'doc (Wisch).md'), 'utf8')
    expect(copy).toContain('Mine.')
  } finally {
    await ui.stop()
  }
})
