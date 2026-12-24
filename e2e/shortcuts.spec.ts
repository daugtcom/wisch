import { expect, test } from './test'

test('keyboard shortcuts open help, preferences, settings and create a document', async ({ browserName, page }) => {
  // Playwright's WebKit presents itself as Safari on a Mac on every system.
  const MOD = process.platform === 'darwin' || browserName === 'webkit' ? 'Meta' : 'Control'
  await page.goto('/start')
  await expect(page.getByLabel('Paste text')).toBeVisible()

  await page.keyboard.press('Shift+Slash')
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(help).toBeVisible()
  await expect(help).toContainText('Open settings')
  await expect(help).toContainText('Open preferences')
  await page.keyboard.press('Escape')
  await expect(help).toBeHidden()

  await page.keyboard.press(`${MOD}+Comma`)
  await expect(page).toHaveURL(/\/settings\?ws=browser/)
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  await page.goBack()

  await page.keyboard.press(`${MOD}+Alt+Comma`)
  const prefs = page.getByRole('dialog', { name: 'Preferences' })
  await expect(prefs).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(prefs).toBeHidden()

  await page.keyboard.press(`${MOD}+K`)
  await expect(page.getByLabel('Paste text')).toBeFocused()
  await page.keyboard.type('# Shortcut letter')
  await expect(page.getByLabel('Paste text')).toHaveValue('# Shortcut letter')
  // Creating stays disabled until the browser workspace is ready.
  await expect(page.getByRole('button', { name: 'Create document' })).toBeEnabled()
  await page.keyboard.press(`${MOD}+Enter`)
  await expect(page).toHaveURL(/\/edit\?.*doc=Shortcut/)
  await expect(page.getByRole('heading', { name: 'Shortcut letter' })).toBeVisible()

  await page.keyboard.press(`${MOD}+Alt+3`)
  await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains('cm-content'))).toBe(true)
  await page.keyboard.press(`${MOD}+Alt+1`)
  await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains('workspace-trigger'))).toBe(true)
  await page.keyboard.press(`${MOD}+Alt+4`)
  await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains('preview-desk'))).toBe(true)

  await page.keyboard.press(`${MOD}+Shift+H`)
  await expect(page.getByRole('dialog', { name: 'History' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'History' })).toBeHidden()

  await page.keyboard.press(`${MOD}+Comma`)
  await expect(page).toHaveURL(/\/settings\?ws=browser/)
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  await expect.poll(async () => {
    await page.keyboard.press(`${MOD}+Alt+3`)
    return new URL(page.url()).searchParams.get('tab')
  }).toBe('themes')
})
