import { test as base, expect, type Page } from '@playwright/test'

// A persistent profile: Playwright's ephemeral WebKit contexts have no OPFS.
const test = base.extend({
  context: async ({ playwright, browserName, baseURL }, use, testInfo) => {
    const context = await playwright[browserName].launchPersistentContext(testInfo.outputPath('profile'), { baseURL })
    await use(context)
    await context.close()
  },
})

for (const name of ['OPFS', 'SQLite']) {
  test(`${name}: survives reload and syncs two pages alongside Typst`, async ({ page, context }) => {
    const panel = (tab: Page) => tab.getByRole('region', { name })
    async function save(tab: Page, text: string, area = 'workspace') {
      const form = panel(tab)
      await form.getByLabel('Area').selectOption(area)
      await form.getByLabel('Text').fill(text)
      await form.getByRole('button').click()
      await expect(form.locator('output')).toHaveText('Saved')
    }

    await page.goto('/spike/storage')
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(false)
    await expect(panel(page).locator('output')).toHaveText('Ready')
    await save(page, 'Original')
    await save(page, 'Unsaved', 'drafts')

    await page.reload()
    await expect(panel(page).locator('output')).toHaveText('Ready')
    await expect(panel(page).getByRole('listitem')).toHaveCount(2)
    await expect(panel(page)).toContainText('workspace/bids/letter.md: Original')
    await expect(panel(page)).toContainText('drafts/bids/letter.md: Unsaved')

    const peer = await context.newPage()
    await peer.goto('/spike/storage')
    await expect(panel(peer)).toContainText('workspace/bids/letter.md: Original')
    await save(peer, 'From peer')
    await expect(panel(page)).toContainText('workspace/bids/letter.md: From peer')
    await save(page, 'From first')
    await expect(panel(peer)).toContainText('workspace/bids/letter.md: From first')
    await expect(panel(peer)).toContainText('drafts/bids/letter.md: Unsaved')
    for (const tab of [page, peer]) await expect(tab.getByText('Typst worker: ready')).toBeVisible()
  })
}
