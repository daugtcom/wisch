import { expect, test } from './test'

test('the changelog page renders releases from CHANGELOG.md and links back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/changelog')
  await expect(page).toHaveTitle('Changelog · Wisch')
  await expect(page.getByRole('heading', { level: 1, name: 'Changelog' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: '0.1.0' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 3, name: 'Added' })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'Typst PDF engine compiled to WebAssembly' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

  await page.goto('/about')
  await page.getByRole('link', { name: 'Changelog' }).click()
  await expect(page).toHaveURL(/\/changelog$/)
  // About has a Back link too, and stays on screen until the changelog is loaded.
  await expect(page.getByRole('heading', { level: 1, name: 'Changelog' })).toBeVisible()
  await page.getByRole('link', { name: 'Back' }).click()
  await expect(page).toHaveURL(/\/start$/)
})
