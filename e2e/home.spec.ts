import { fillPasteBox } from './editor'
import { test as base, expect } from './test'

const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await use(page)
    expect(errors).toEqual([])
  },
})

test('a first visit shows the start screen', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Plain text. Proper paperwork.' })).toBeVisible()
})

test('a deep unknown path boots the app', async ({ page }) => {
  await page.goto('/does/not/exist')
  await expect(page.getByText('Not Found', { exact: true })).toBeVisible()
})

// Private windows have no persistent storage, so neither the offline cache: run without the service worker.
test.describe('private-window fallback', () => {
  test.use({ serviceWorkers: 'block' })
  test('start screen works in private-window fallback', async ({ page }) => {
  // Simulate unavailable storage (e.g., private window / Safari)
  await page.addInitScript(() => {
    // Define on the prototype: assigning to the instance is ignored by WebKit.
    Object.defineProperty(StorageManager.prototype, 'getDirectory', {
      configurable: true,
      value: async () => {
        const err = new Error('PersistenceUnavailable')
        err.name = 'PersistenceUnavailable'
        throw err
      },
    })
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Plain text. Proper paperwork.' })).toBeVisible()
  // Wait for the private-window fallback notice to surface before interacting.
  await page.locator('.start-private').waitFor()
  await expect(page.getByLabel('Paste text')).toBeVisible()
  await fillPasteBox(page, '# Private window test')
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page).toHaveURL(/\/edit\?/)
  await expect(page.getByRole('heading', { name: 'Private window test' })).toBeVisible()
  // Leaving while the preview still loads its worker logs an error in WebKit.
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })
  // Go back to start and notice persists
  await page.goto('/')
    await expect(
      page.getByText('Private window: documents work but are not saved after you close this tab.')
    ).toBeVisible()
  })
})
