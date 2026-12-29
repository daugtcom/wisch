import { editorText, expectEditorText, fillPasteBox, sourceEditor } from './editor'
import { test as base, expect, type Page } from './test'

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

const SOURCE = [
  '---',
  'title: Offer for Orchard',
  'term_months: 12',
  '---',
  '',
  '# Offer',
  '',
  'Hello world, thank you.',
  '',
].join('\n')

const EDITED = SOURCE.replace('term_months: 12', 'term_months: 24').replace('Hello world', 'Goodbye moon')

async function pasteDocument(page: Page, source: string) {
  await page.goto('/')
  await fillPasteBox(page, source)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page).toHaveURL(/\/edit\?/)
}

/** Replaces the whole editor text with `source`. */
async function setEditorSource(page: Page, source: string) {
  const editor = sourceEditor(page)
  await editor.click()
  await editor.press('ControlOrMeta+A')
  await page.keyboard.type(source)
  await expectEditorText(editor, source)
}

async function openHistory(page: Page) {
  await page.getByRole('button', { name: 'History' }).click()
  const panel = page.getByRole('dialog', { name: 'History' })
  await expect(panel).toBeVisible()
  return panel
}

async function saveVersion(page: Page, panel: ReturnType<Page['getByRole']>, name: string, note?: string) {
  await panel.getByRole('button', { name: 'Save version' }).click()
  await panel.getByLabel('Version name').fill(name)
  if (note) await panel.getByLabel('Note (optional)').fill(note)
  await panel.getByRole('button', { name: 'Save version' }).click()
  await expect(panel.getByRole('list', { name: 'Versions' })).toContainText(name)
}

test.describe('desktop', () => {
  test.use({ viewport: { width: 1440, height: 1000 } })

  test('saves a version, compares fields then words, and restores a field and the whole version', async ({ page }) => {
    await pasteDocument(page, SOURCE)
    const editor = sourceEditor(page)
    await expectEditorText(editor, SOURCE)

    // No saved version yet, so there is nothing to compare since.
    let panel = await openHistory(page)
    await expect(panel.getByRole('button', { name: 'Since last version' })).toBeDisabled()
    await expect(panel.getByText('No saved versions yet. Save a version to compare since then.')).toBeVisible()

    // The first save records the 'created' entry and the named version.
    await saveVersion(page, panel, 'v1')
    await expect(panel.locator('.history-entry[data-kind="created"]')).toContainText('Created')
    const named = panel.locator('.history-entry[data-kind="named"]').filter({ hasText: 'v1' })
    await expect(named).toContainText('Named')
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()

    // Change one frontmatter field and the sentence.
    await setEditorSource(page, EDITED)

    panel = await openHistory(page)
    await panel.getByRole('button', { name: 'Compare with current: v1' }).click()
    await expect(panel.locator('.history-compare-title')).toHaveText('v1 → Current')
    await expect(panel.getByText('Profile, theme and layout changes are not included.')).toBeVisible()

    // Changed fields come first: `path: before → after`.
    const fieldRow = panel.locator('.history-field[data-field="term_months"]')
    await expect(fieldRow.locator('.history-field-text')).toHaveText('term_months: 12 → 24')
    // Then the word-level text diff: removed red-ish, added green-ish.
    await expect(panel.locator('.diff-removed').first()).toContainText('Hello')
    await expect(panel.locator('.diff-added').first()).toContainText('Goodbye')
    expect(await panel.locator('.history-section').first().getAttribute('aria-label')).toBe('Changed fields')
    expect(await panel.locator('.history-section').nth(1).getAttribute('aria-label')).toBe('Text changes')

    // Restore just the field: it goes back to 12, the sentence stays edited.
    await panel.getByRole('button', { name: 'Restore field term_months' }).click()
    await expect(panel.locator('.history-notice')).toContainText('Restored field term_months')
    await expect(panel.locator('.history-field[data-field="term_months"]')).toHaveCount(0)
    await expect(panel.locator('.diff-added').first()).toContainText('Goodbye')
    // The dialog marks the workbench aria-hidden, so read the editor by CSS while it is open.
    const hiddenEditor = page.locator('.cm-content[aria-label="Document source"]')
    await expectEditorText(hiddenEditor, /term_months: 12/)
    const afterField = await editorText(hiddenEditor)
    expect(afterField).toContain('Goodbye moon')
    expect(afterField).not.toContain('term_months: 24')

    // Restore the whole version: confirmed, editor reloads v1, and a new named entry appears.
    await panel.getByRole('button', { name: 'Restore this version' }).click()
    const confirm = panel.getByRole('alertdialog', { name: 'Confirm restore' })
    await expect(confirm).toContainText('Restore the whole document to “v1”?')
    await confirm.getByRole('button', { name: 'Restore whole document' }).click()
    await expect(panel.locator('.history-notice')).toContainText('Restored “v1”')
    await expectEditorText(hiddenEditor, SOURCE)
    expect(await editorText(hiddenEditor)).toBe(SOURCE)

    const restored = panel.locator('.history-entry[data-kind="named"]').filter({ hasText: 'Restored from' })
    // One for the field restore and one for the whole-document restore.
    await expect(restored).toHaveCount(2)
    await expect(panel.locator('.history-list > li').first()).toContainText('Restored from')
    await expect(panel.locator('.history-list > li').first()).toContainText('Named')

    // The latest saved version (a restore records one) is now the shortcut.
    const sinceVersion = panel.getByRole('button', { name: 'Since last version' })
    await expect(sinceVersion).toBeEnabled()
    await sinceVersion.click()
    await expect(panel.locator('.history-compare-title')).toContainText('Restored from')
    await expect(panel.locator('.history-compare-title')).toContainText('Current')
    await expect(panel.getByText('No text changes.')).toBeVisible()
  })

  test('suggests simple numbers, keeps notes and generates a changelog', async ({ page }) => {
    await pasteDocument(page, SOURCE)
    let panel = await openHistory(page)
    await panel.getByRole('button', { name: 'Save version' }).click()
    await expect(panel.getByLabel('Version name')).toHaveValue('v1')
    await panel.getByLabel('Note (optional)').fill('First offer')
    await panel.getByRole('button', { name: 'Save version' }).click()
    await expect(panel.locator('.history-entry[data-kind="named"]').filter({ hasText: 'v1' })).toContainText('First offer')
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()

    await setEditorSource(page, EDITED)
    panel = await openHistory(page)
    await panel.getByRole('button', { name: 'Save version' }).click()
    await expect(panel.getByLabel('Version name')).toHaveValue('v2')
    await panel.getByLabel('Note (optional)').fill('Longer term')
    await panel.getByRole('button', { name: 'Save version' }).click()
    await panel.getByRole('button', { name: 'Changelog' }).click()
    const changelog = panel.getByLabel('Generated changelog')
    await expect(changelog).toBeVisible()
    const text = await changelog.inputValue()
    expect(text).toContain('# Changelog:')
    expect(text).toContain('## v1 (')
    expect(text).toContain('Note: First offer')
    expect(text).toContain('Initial version.')
    expect(text).toContain('## v2 (')
    expect(text).toContain('Note: Longer term')
    expect(text).toContain('- `term_months`: 12 -> 24')
    expect(text).toContain('Text: +')
  })

  test('compares two selected entries', async ({ page }) => {
    await pasteDocument(page, SOURCE)
    let panel = await openHistory(page)
    await saveVersion(page, panel, 'v1')
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()

    await setEditorSource(page, EDITED)
    panel = await openHistory(page)
    await saveVersion(page, panel, 'v2')

    await panel.getByRole('checkbox', { name: 'Select v1 for comparison' }).check()
    await expect(panel.getByRole('button', { name: 'Compare selected' })).toHaveCount(0)
    await panel.getByRole('checkbox', { name: 'Select v2 for comparison' }).check()
    await panel.getByRole('button', { name: 'Compare selected' }).click()
    await expect(panel.locator('.history-compare-title')).toHaveText('v1 → v2')
    await expect(panel.locator('.history-field[data-field="term_months"] .history-field-text')).toHaveText('term_months: 12 → 24')
    await expect(panel.locator('.diff-added').first()).toContainText('Goodbye')
  })

  test('download records an export entry in history', async ({ page }) => {
    await pasteDocument(page, SOURCE)
    const editor = sourceEditor(page)
    await expectEditorText(editor, SOURCE)
    await setEditorSource(page, EDITED)

    const downloadButton = page.getByRole('button', { name: 'Download PDF' })
    await expect(downloadButton).toBeEnabled({ timeout: 15000 })
    const downloading = page.waitForEvent('download')
    await downloadButton.click()
    await downloading

    const panel = await openHistory(page)
    const exportEntry = panel.locator('.history-entry[data-kind="export"]')
    await expect(exportEntry).toContainText('Export')
    await expect(exportEntry).toContainText('Today')
    await expect(panel.locator('.history-entry[data-kind="created"]')).toContainText('Created')
  })
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('opens history from the status bar and compares on a phone', async ({ page }) => {
    await pasteDocument(page, SOURCE)
    const editor = sourceEditor(page)
    await expectEditorText(editor, SOURCE)

    const panel = await openHistory(page)
    await expect(panel.getByRole('button', { name: 'Save version' })).toBeVisible()
    await saveVersion(page, panel, 'v1')
    await panel.getByRole('button', { name: 'Close history' }).click()
    await expect(panel).toBeHidden()

    await setEditorSource(page, EDITED)
    const reopened = await openHistory(page)
    await reopened.getByRole('button', { name: 'Compare with current: v1' }).click()
    await expect(reopened.locator('.history-field[data-field="term_months"] .history-field-text')).toHaveText('term_months: 12 → 24')
    await expect(reopened.locator('.diff-added').first()).toContainText('Goodbye')
  })
})
