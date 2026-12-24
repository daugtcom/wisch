import { readFile } from 'node:fs/promises'
import { getDocument, Util } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { fillPasteBox, sourceEditor } from './editor'
import { expect, test as base, type Page } from './test'

const test = base.extend<{ errors: string[] }>({
  errors: async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await use(errors)
    expect(errors).toEqual([])
  },
})

test.use({ viewport: { width: 1440, height: 1000 } })

const JUMP_DOCUMENT = [
  '---',
  'title: Preview jump',
  '---',
  '# First page',
  '',
  'Intro paragraph on the first page.',
  '',
  '::pagebreak',
  '',
  '## Second page heading',
  '',
  'Text on the second page for jumping.',
  '',
  '## Third section',
  '',
  'More text on the second page.',
  '',
].join('\n')

function twentyPages(): string {
  const sections = Array.from({ length: 20 }, (_, index) =>
    `# Section ${index + 1}\n\nParagraph for page ${index + 1} with enough words to fill a line or two of the page.`,
  )
  return `${sections.join('\n\n::pagebreak\n\n')}\n`
}

async function pasteDocument(page: Page, source: string) {
  await page.goto('/')
  await fillPasteBox(page, source)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page).toHaveURL(/\/edit\?/)
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })
}

async function downloadPdf(page: Page) {
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeEnabled({ timeout: 10000 })
  const saved = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF' }).click()
  return readFile(await (await saved).path())
}

/** Viewport position (fractions of the page) of a text run containing `needle` on a PDF page. */
async function textPointInPdf(pdf: Buffer, pageNumber: number, needle: string) {
  const task = getDocument({ data: new Uint8Array(pdf), useSystemFonts: false })
  const document = await task.promise
  const page = await document.getPage(pageNumber)
  const viewport = page.getViewport({ scale: 1 })
  const { items } = await page.getTextContent()
  let found: { x: number; y: number } | undefined
  for (const item of items) {
    if (!('str' in item) || !item.str.includes(needle)) continue
    const tx = Util.transform(viewport.transform, item.transform)
    const height = Math.hypot(tx[2], tx[3]) || item.height
    const x = tx[4] + (item.width * viewport.scale) / 2
    const y = tx[5] - height * 0.3
    found = { x: x / viewport.width, y: y / viewport.height }
    break
  }
  await task.destroy()
  if (!found) throw new Error(`No text "${needle}" on PDF page ${pageNumber}`)
  return found
}

/** Scrolls the preview desk so `pageNumber` starts near the top. */
async function scrollPreviewToPage(page: Page, pageNumber: number) {
  await page.locator('.preview-desk').evaluate((desk, number) => {
    const target = desk.querySelector<HTMLElement>(`.page[data-page="${number}"]`)
    if (!target) return
    const deskRect = desk.getBoundingClientRect()
    desk.scrollTop += target.getBoundingClientRect().top - deskRect.top - 8
  }, pageNumber)
}

async function previewDeskScrollTop(page: Page) {
  return page.locator('.preview-desk').evaluate(desk => desk.scrollTop)
}

test('expand the preview and open the current PDF in a separate tab', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Browser PDF viewer and fullscreen support vary')
  await pasteDocument(page, JUMP_DOCUMENT)
  await page.getByRole('button', { name: 'View fullscreen' }).click()
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className)).toBe('preview')
  await page.getByRole('button', { name: 'Exit fullscreen' }).click()
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()
  // Headless Chromium opens the tab but has no native PDF viewer. Check
  // the actual URL handed to the browser as well as the new page event.
  await page.evaluate(() => {
    const open = window.open.bind(window)
    window.open = (url, target, features) => {
      document.body.dataset.openedPdf = String(url)
      return open(url, target, features)
    }
  })
  const opened = page.context().waitForEvent('page')
  await page.getByRole('button', { name: 'Open PDF in new tab' }).click()
  const tab = await opened
  const header = await page.evaluate(async () => {
    const blob = await (await fetch(document.body.dataset.openedPdf!)).blob()
    return blob.slice(0, 5).text()
  })
  expect(header).toBe('%PDF-')
  await tab.close()
})

test('opens the live preview in a Document Picture-in-Picture window', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Document Picture-in-Picture is Chromium-only')
  await pasteDocument(page, JUMP_DOCUMENT)
  await expect(page.locator('.preview-meta')).toHaveText('2 pages')

  await page.getByRole('button', { name: 'Open in picture-in-picture' }).click()
  const pipState = () => page.evaluate(() => {
    const win = window.documentPictureInPicture.window
    // The window exists a moment before the preview is mounted into it.
    const preview = win?.document.querySelector('.pip-preview')
    if (!win || !preview) return null
    const doc = win.document
    return {
      title: doc.title,
      theme: doc.documentElement.dataset.theme,
      pages: doc.querySelectorAll('.page').length,
      painted: doc.querySelectorAll('.page[data-painted]').length,
      display: win.getComputedStyle(preview).display,
    }
  })
  await expect.poll(pipState).toMatchObject({ title: 'Preview · Wisch', theme: 'light', pages: 2, display: 'flex' })
  await expect.poll(async () => (await pipState())?.painted ?? 0).toBeGreaterThan(0)

  // Pages sit full-bleed in the window while the controls float above them.
  const layout = await page.evaluate(() => {
    const win = window.documentPictureInPicture.window!
    const doc = win.document
    const bar = doc.querySelector<HTMLElement>('.pip-preview .pip-bar')!
    const desk = doc.querySelector<HTMLElement>('.pip-preview .preview-desk')!
    const page = doc.querySelector<HTMLElement>('.pip-preview .page')!
    const barRect = bar.getBoundingClientRect()
    return {
      barPosition: win.getComputedStyle(bar).position,
      barBottomGap: win.innerHeight - barRect.bottom,
      barOpacity: win.getComputedStyle(bar).opacity,
      deskPadding: win.getComputedStyle(desk).paddingLeft,
      pageWidth: page.getBoundingClientRect().width,
      deskWidth: desk.clientWidth,
    }
  })
  expect(layout.barPosition).toBe('absolute')
  expect(layout.barBottomGap).toBeGreaterThanOrEqual(0)
  expect(layout.barBottomGap).toBeLessThanOrEqual(16)
  expect(layout.barOpacity).toBe('0')
  expect(layout.deskPadding).toBe('0px')
  expect(Math.abs(layout.pageWidth - layout.deskWidth)).toBeLessThanOrEqual(1)

  // The bar appears as soon as the cursor enters the PiP window and hides when it leaves.
  await expect.poll(() => page.context().pages().length).toBe(2)
  const pipPage = page.context().pages().find(candidate => candidate !== page)!
  const pipBarOpacity = () => page.evaluate(() => {
    const win = window.documentPictureInPicture.window!
    return win.getComputedStyle(win.document.querySelector('.pip-bar')!).opacity
  })
  await pipPage.mouse.move(10, 200)
  await expect.poll(pipBarOpacity).toBe('1')
  await pipPage.mouse.move(-10, 200)
  await expect.poll(pipBarOpacity).toBe('0')

  // Edits in the main window keep flowing into the floating preview.
  const editor = sourceEditor(page)
  await editor.click()
  await editor.press('ControlOrMeta+End')
  await page.keyboard.type('\n::pagebreak\n\n## Third page\n')
  await expect.poll(async () => (await pipState())?.pages, { timeout: 10000 }).toBe(3)

  // The PiP window has its own scroll desk and lazily paints the last page.
  await page.evaluate(() => {
    const desk = window.documentPictureInPicture.window!.document.querySelector<HTMLElement>('.pip-preview .preview-desk')!
    desk.scrollTop = desk.scrollHeight
  })
  await expect.poll(() => page.evaluate(() => {
    const last = window.documentPictureInPicture.window?.document.querySelector('.pip-preview .page[data-page="3"]')
    return last?.hasAttribute('data-painted') ?? false
  })).toBe(true)

  await page.getByRole('button', { name: 'Close picture-in-picture' }).click()
  await expect.poll(() => page.evaluate(() => window.documentPictureInPicture.window === null)).toBe(true)
  await expect(page.getByRole('button', { name: 'Open in picture-in-picture' })).toBeVisible()
})

test('zoom repaints the PDF at higher resolution and fit toggles between width and height', async ({ page }) => {
  await pasteDocument(page, JUMP_DOCUMENT)
  const paper = page.getByRole('img', { name: 'Page 1', exact: true })
  const pixels = () => paper.evaluate(canvas => (canvas as HTMLCanvasElement).width)
  const initial = await pixels()
  expect(initial).toBeGreaterThanOrEqual(await paper.evaluate(canvas => canvas.getBoundingClientRect().width * 2))
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect.poll(pixels).toBeGreaterThan(initial * 1.2)
  await page.getByRole('button', { name: /%$/ }).click()
  await expect.poll(pixels).toBe(initial)

  // Pressing the fit button again sizes the page to the desk height.
  await page.getByRole('button', { name: 'Width' }).click()
  await expect(page.getByRole('button', { name: 'Height' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => {
    const desk = document.querySelector('.preview-desk')!
    const style = getComputedStyle(desk)
    const available = desk.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
    return Math.abs(available - document.querySelector('.page')!.getBoundingClientRect().height)
  })).toBeLessThan(3)
  await page.getByRole('button', { name: 'Height' }).click()
  await expect(page.getByRole('button', { name: 'Width' })).toBeVisible()
  await expect.poll(pixels).toBe(initial)
})

test('dark appearance can switch the PDF preview to dark paper without changing light mode', async ({ page }) => {
  await pasteDocument(page, JUMP_DOCUMENT)
  await expect(page.locator('.preview-desk').locator('..')).toHaveAttribute('data-paper', 'paper')

  await page.getByRole('button', { name: 'Preferences', exact: true }).click()
  let prefs = page.getByRole('dialog', { name: 'Preferences' })
  await prefs.getByRole('radio', { name: 'Dark' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('.preview-desk').locator('..')).toHaveAttribute('data-paper', 'dim')

  const darkSwitch = prefs.getByRole('switch', { name: 'Dark PDF preview' })
  await expect(darkSwitch).toHaveAttribute('aria-checked', 'false')
  await darkSwitch.click()
  await expect(darkSwitch).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('.preview-desk').locator('..')).toHaveAttribute('data-paper', 'dark')
  await expect.poll(() => page.evaluate(() => {
    const canvas = document.querySelector('.preview .page canvas')
    return canvas ? getComputedStyle(canvas).filter : 'not painted'
  })).toContain('invert')
  await prefs.getByRole('button', { name: 'Done' }).click()

  await page.reload()
  await expect(page.locator('.preview-desk').locator('..')).toHaveAttribute('data-paper', 'dark')

  // Turning appearance back to light always uses normal paper.
  await page.getByRole('button', { name: 'Preferences', exact: true }).click()
  prefs = page.getByRole('dialog', { name: 'Preferences' })
  await prefs.getByRole('radio', { name: 'Light' }).click()
  await expect(page.locator('.preview-desk').locator('..')).toHaveAttribute('data-paper', 'paper')
  await prefs.getByRole('radio', { name: 'Dark' }).click()
  await expect(page.locator('.preview-desk').locator('..')).toHaveAttribute('data-paper', 'dark')
  await prefs.getByRole('switch', { name: 'Dark PDF preview' }).click()
  await expect(page.locator('.preview-desk').locator('..')).toHaveAttribute('data-paper', 'dim')
})

test('clicking text on page 2 jumps the editor to its source line and selects it', async ({ page }) => {
  await pasteDocument(page, JUMP_DOCUMENT)
  await expect(page.locator('.preview-meta')).toHaveText('2 pages')

  const point = await textPointInPdf(await downloadPdf(page), 2, 'Text on the second page')
  await scrollPreviewToPage(page, 2)
  const page2 = page.locator('.page[data-page="2"]')
  await expect(page2.locator('canvas')).toBeVisible({ timeout: 10000 })

  const box = await page2.boundingBox()
  if (!box) throw new Error('Page 2 is not laid out')
  await page.mouse.click(box.x + point.x * box.width, box.y + point.y * box.height)

  // Line 12 of the source is the paragraph clicked on page 2.
  await expect(page.locator('.code-editor')).toHaveAttribute('data-cursor-line', '12')
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('Text on the second page for jumping.')
})

test('moving the editor cursor to a section on page 2 scrolls the preview to page 2', async ({ page }) => {
  await pasteDocument(page, JUMP_DOCUMENT)
  await expect(page.locator('.preview-meta')).toHaveText('2 pages')
  expect(await previewDeskScrollTop(page)).toBe(0)

  const editor = sourceEditor(page)
  await editor.locator('.cm-line').filter({ hasText: '## Third section' }).click()
  await expect(page.locator('.code-editor')).toHaveAttribute('data-cursor-line', '14')

  await expect.poll(() => previewDeskScrollTop(page), { timeout: 10000 }).toBeGreaterThan(0)
  await expect(page.locator('.page[data-page="2"] canvas')).toBeVisible({ timeout: 10000 })
  const page2InView = await page.evaluate(() => {
    const desk = document.querySelector('.preview-desk')!.getBoundingClientRect()
    const page2 = document.querySelector('.page[data-page="2"]')!.getBoundingClientRect()
    return page2.bottom > desk.top + 1 && page2.top < desk.bottom - 1
  })
  expect(page2InView).toBe(true)
})

test('a 20-page document draws only the pages in the preview viewport', async ({ page }) => {
  await pasteDocument(page, twentyPages())
  await expect(page.locator('.page')).toHaveCount(20)
  await expect(page.locator('.preview-meta')).toHaveText('20 pages')

  // Only the page(s) on screen have canvases; far pages keep cheap placeholders.
  const drawn = async () => page.locator('.page').evaluateAll(pages =>
    pages.filter(entry => entry.querySelector('canvas')).map(entry => Number((entry as HTMLElement).dataset.page)),
  )
  await expect.poll(drawn).toContain(1)
  const initial = await drawn()
  expect(initial.length).toBeLessThanOrEqual(3)
  expect(initial.every(number => number <= 3)).toBe(true)
  await expect(page.getByRole('img', { name: 'Page 20' })).toHaveCount(0)

  // Scrolling to the end draws page 20 and releases the first page's canvas.
  await page.locator('.preview-desk').evaluate(desk => { desk.scrollTop = desk.scrollHeight })
  await expect(page.getByRole('img', { name: 'Page 20' })).toBeVisible({ timeout: 10000 })
  await expect(page.locator('.page[data-page="1"] canvas')).toHaveCount(0)
  const later = await drawn()
  expect(later.length).toBeLessThanOrEqual(3)
  expect(later.every(number => number >= 18)).toBe(true)
})

test('typing in a 20-page document keeps every main-thread task under 50 ms', async ({ page }) => {
  await pasteDocument(page, twentyPages())
  await expect(page.locator('.page')).toHaveCount(20)

  await page.evaluate(() => {
    const tasks: number[] = []
    Object.assign(window, { __wischLongTasks: tasks })
    if (!PerformanceObserver.supportedEntryTypes?.includes('longtask')) return
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) tasks.push(entry.duration)
    }).observe({ entryTypes: ['longtask'] })
  })

  const editor = sourceEditor(page)
  await editor.click()
  await editor.press('ControlOrMeta+Home')
  const before = await page.evaluate(() => performance.getEntriesByName('wisch:render').length)
  await page.keyboard.type('test', { delay: 400 })
  await expect.poll(
    () => page.evaluate(() => performance.getEntriesByName('wisch:render').length),
    { timeout: 20000 },
  ).toBeGreaterThanOrEqual(before + 4)

  const longTasks = await page.evaluate(() => (window as unknown as { __wischLongTasks: number[] }).__wischLongTasks)
  expect(longTasks.filter(duration => duration > 50)).toEqual([])
})
