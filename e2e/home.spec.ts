import { test as base, expect } from '@playwright/test'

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
