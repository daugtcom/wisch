import { test, expect } from '@playwright/test'

test('home page shows the Wisch heading', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Wisch' })).toBeVisible()
})
