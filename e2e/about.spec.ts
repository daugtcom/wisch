import { AxeBuilder } from '@axe-core/playwright'
import { expect, test } from './test'

test('the about page explains Wisch and leads back to the desk', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/about')
  await expect(page).toHaveTitle('About Wisch · Plain text. Proper paperwork.')
  await expect(page.getByRole('heading', { level: 1, name: 'About Wisch' })).toBeVisible()
  await expect(page.getByText('A piece of paperwork', { exact: false })).toBeVisible()
  await expect(page.getByRole('figure', { name: /before and after a Wisch/ })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: 'What Wisch does' })).toBeVisible()
  await expect(page.getByText('a profile, a theme and a layout', { exact: false })).toBeAttached()
  for (const name of ['Write plainly', 'Kept on your device', 'Every draft kept', 'Ready for assistants']) {
    await expect(page.getByRole('heading', { level: 3, name })).toBeVisible()
  }
  await expect(page.getByRole('heading', { level: 2, name: 'Colophon' })).toBeVisible()
  await expect(page.getByText('Jeder Wisch ein Meisterwerk.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Provided by daugt' })).toHaveAttribute('href', 'https://daugt.com')

  await page.getByRole('link', { name: 'Start a document' }).click()
  await expect(page).toHaveURL(/\/start$/)
  await expect(page.getByRole('heading', { name: 'Plain text. Proper paperwork.' })).toBeVisible()

  await page.goto('/about')
  await page.getByRole('link', { name: 'Back' }).click()
  await expect(page.getByRole('heading', { name: 'Plain text. Proper paperwork.' })).toBeVisible()
  expect(errors).toEqual([])
})

test('the about page follows the interface language', async ({ page }) => {
  await page.goto('/about')
  await page.getByRole('button', { name: 'Preferences', exact: true }).click()
  await page.getByRole('dialog', { name: 'Preferences' }).getByRole('combobox', { name: 'Language' }).click()
  await page.getByRole('option', { name: 'Deutsch' }).click()
  await page.getByRole('dialog', { name: 'Präferenzen' }).getByRole('button', { name: 'Fertig' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Über Wisch' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: 'Was Wisch macht' })).toBeVisible()
  await expect(page.getByText('Ein Stück Papier', { exact: false })).toBeVisible()
  await expect(page.getByRole('heading', { level: 3, name: 'Bleibt auf deinem Gerät' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Dokument beginnen' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Zurück' })).toBeVisible()
})

for (const [label, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`the about page fits and passes axe on ${label} in ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.goto('/about')
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await page.evaluate(() => document.fonts.ready)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .setLegacyMode(true)
        .analyze()
      expect(results.violations.map(violation => `${violation.id}: ${violation.nodes.map(node => node.target.join(' ')).join(', ')}`)).toEqual([])
    })
  }
}
