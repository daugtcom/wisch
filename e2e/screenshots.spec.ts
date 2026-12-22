import { expect, test } from '@playwright/test'

// Design review captures, not assertions: SCREENSHOTS=1 npm run test:e2e -- screenshots
test.skip(!process.env.SCREENSHOTS, 'Set SCREENSHOTS=1 to capture review screenshots.')

const out = '.impeccable/review'

for (const width of [1440, 390]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`capture ${width} ${colorScheme}`, async ({ page }) => {
      const phone = width < 700
      await page.setViewportSize({ width, height: phone ? 844 : 900 })
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      const name = (screen: string) => `${out}/${screen}-${width}-${colorScheme}.png`

      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Plain text. Proper paperwork.' })).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: name('start'), fullPage: true })

      await page.getByRole('button', { name: 'Try an example' }).click()
      if (phone) await page.getByRole('tab', { name: 'Preview' }).click()
      await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })
      await expect(page.getByRole('img', { name: 'passt: no problems' })).toBeVisible()
      await page.screenshot({ path: name(phone ? 'preview' : 'workbench') })
      if (phone) {
        await page.getByRole('tab', { name: 'Edit' }).click()
        await page.waitForTimeout(300)
        await page.screenshot({ path: name('edit') })
        await page.getByRole('tab', { name: 'Fields' }).click()
        await page.waitForTimeout(300)
        await page.screenshot({ path: name('fields') })
        await page.getByRole('button', { name: 'Files' }).click()
        await page.waitForTimeout(300)
        await page.screenshot({ path: name('files') })
        await page.keyboard.press('Escape')
      } else {
        await page.getByRole('button', { name: 'This browser' }).click()
        await page.waitForTimeout(200)
        await page.screenshot({ path: name('workspace-menu') })
        await page.keyboard.press('Escape')
      }

      // A problem replaces the stamp.
      if (phone) await page.getByRole('tab', { name: 'Edit' }).click()
      const source = page.getByRole('textbox', { name: 'Document source' })
      await source.press('ControlOrMeta+End')
      await source.pressSequentially('\n\n::unknown\n')
      await expect(page.getByText('1 problem')).toBeVisible()
      await page.screenshot({ path: name('problem') })

      await page.goto('/start')
      await expect(page.getByRole('heading', { name: 'Recent' })).toBeVisible()
      await page.screenshot({ path: name('start-recents'), fullPage: true })

      if (colorScheme === 'light') {
        await page.goto('/')
        if (phone) await page.getByRole('tab', { name: 'Preview' }).click()
        await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })
        await page.screenshot({ path: `${out}/${phone ? 'mobile' : 'desktop'}.png` })
      }
    })
  }
}
