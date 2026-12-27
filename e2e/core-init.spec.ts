import { expect, test } from './test'

test('waits for the core before rendering the app', async ({ page }) => {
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
  await expect(page.getByText('Loading Wisch…')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create document' })).toHaveCount(0)
  release()
  await expect(page.getByRole('button', { name: 'Create document' })).toBeVisible()
})

test('does not render the app when the core cannot load', async ({ page }) => {
  await page.route('**/*wisch_core_light_bg*.wasm', route => route.abort())
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('The Wisch core could not be loaded')
  await expect(page.getByRole('button', { name: 'Create document' })).toHaveCount(0)
})
