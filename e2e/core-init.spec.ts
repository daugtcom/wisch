import { expectEditorText, fillPasteBox, sourceEditor } from './editor'
import { expect, test } from './test'

// Requests are held and blocked with routes, which cannot see requests a
// service worker answers from its cache in every browser.
test.use({ serviceWorkers: 'block' })

test('shows the start screen at once and lets the editor wait for the core', async ({ page }) => {
  let release!: () => void
  let requested!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const seen = new Promise<void>(resolve => { requested = resolve })
  await page.route('**/*wisch_core_light_bg*.wasm', async route => {
    requested()
    await pending
    await route.continue()
  })
  await page.goto('/')
  await seen
  await expect(page.getByRole('heading', { name: 'Plain text. Proper paperwork.' })).toBeVisible()
  await fillPasteBox(page, '# Early paste')
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page.getByRole('button', { name: 'Create document' })).toBeDisabled()
  release()
  await expect(page).toHaveURL(/doc=Early(\+|%20)paste\.md/)
  await expectEditorText(sourceEditor(page), '# Early paste')
})

test('does not render the editor when the core cannot load', async ({ page }) => {
  await page.route('**/*wisch_core_light_bg*.wasm', route => route.abort())
  await page.goto('/edit')
  await expect(page.getByRole('alert')).toContainText('The Wisch core could not be loaded')
  await expect(sourceEditor(page)).toHaveCount(0)
})

test('the start screen says so when a document cannot be created without the core', async ({ page }) => {
  await page.route('**/*wisch_core_light_bg*.wasm', route => route.abort())
  await page.goto('/')
  await fillPasteBox(page, '# Kept text')
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page.getByRole('alert')).toContainText('The Wisch core could not be loaded')
  await expect(page.getByLabel('Paste text')).toHaveValue('# Kept text')
})
