import { fillPasteBox } from './editor'
import { expect, test, type Page } from './test'

async function createDocument(page: Page) {
  await page.goto('/start')
  await fillPasteBox(page, '# Resizable\n\nHello')
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page.locator('.statusbar')).toBeVisible()
}

async function width(page: Page, id: string) {
  return Math.round(await page.locator(`[data-panel][id="${id}"]`).evaluate(element => element.getBoundingClientRect().width))
}

async function height(page: Page, id: string) {
  return Math.round(await page.locator(`[data-panel][id="${id}"]`).evaluate(element => element.getBoundingClientRect().height))
}

test('all editor pane edges drag and remember their sizes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 950 })
  await createDocument(page)
  const handles = page.getByRole('separator')
  await expect(handles).toHaveCount(3)
  await expect(page.getByRole('separator', { name: 'Resize files pane' })).toBeVisible()
  await expect(page.getByRole('separator', { name: 'Resize fields and editor' })).toBeVisible()
  await expect(page.getByRole('separator', { name: 'Resize preview pane' })).toBeVisible()

  const filesBefore = await width(page, 'files')
  const filesHandle = page.getByRole('separator', { name: 'Resize files pane' })
  const filesBox = await filesHandle.boundingBox()
  expect(filesBox).not.toBeNull()
  await page.mouse.move(filesBox!.x + filesBox!.width / 2, filesBox!.y + 200)
  await page.mouse.down()
  await page.mouse.move(filesBox!.x + filesBox!.width / 2 + 70, filesBox!.y + 200, { steps: 6 })
  await page.mouse.up()
  await expect.poll(() => width(page, 'files')).toBeGreaterThan(filesBefore + 40)

  // The fields pane first fits its content; dragging before it settles misses the edge.
  await expect(async () => {
    const start = await height(page, 'fields')
    await page.waitForTimeout(500)
    expect(await height(page, 'fields')).toBe(start)
  }).toPass({ timeout: 15_000 })
  const fieldsBefore = await height(page, 'fields')
  const fieldsHandle = page.getByRole('separator', { name: 'Resize fields and editor' })
  const fieldsBox = await fieldsHandle.boundingBox()
  expect(fieldsBox).not.toBeNull()
  await page.mouse.move(fieldsBox!.x + 100, fieldsBox!.y + fieldsBox!.height / 2)
  await page.mouse.down()
  await page.mouse.move(fieldsBox!.x + 100, fieldsBox!.y + fieldsBox!.height / 2 + 70, { steps: 6 })
  await page.mouse.up()
  await expect.poll(() => height(page, 'fields')).toBeGreaterThan(fieldsBefore + 40)

  const previewBefore = await width(page, 'preview')
  await page.getByRole('separator', { name: 'Resize preview pane' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => width(page, 'preview')).toBeLessThan(previewBefore)

  const savedFiles = await width(page, 'files')
  const savedFields = await height(page, 'fields')
  await page.reload()
  await expect(page.locator('.statusbar')).toBeVisible()
  await expect.poll(() => width(page, 'files')).toBe(savedFiles)
  await expect.poll(() => height(page, 'fields')).toBe(savedFields)

  // However narrow the window gets, panels keep their minimums and the page never scrolls sideways.
  await page.setViewportSize({ width: 820, height: 700 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
})

test('settings panes resize and the phone layout stays tabbed', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 950 })
  await page.goto('/settings?ws=browser&tab=themes')
  await expect(page.locator('.statusbar')).toBeVisible()
  await expect(page.getByRole('separator')).toHaveCount(2)
  const navBefore = await width(page, 'nav')
  const handle = page.getByRole('separator', { name: 'Resize settings navigation' })
  const box = await handle.boundingBox()
  expect(box).not.toBeNull()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + 150)
  await page.mouse.down()
  await page.mouse.move(box!.x + box!.width / 2 + 60, box!.y + 150, { steps: 5 })
  await page.mouse.up()
  await expect.poll(() => width(page, 'nav')).toBeGreaterThan(navBefore + 30)

  await page.setViewportSize({ width: 390, height: 844 })
  await createDocument(page)
  await expect(page.getByRole('separator')).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'Edit' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
})
