import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { parseTheme, themeToTypst, type Theme } from '../src/core/theme'

async function pageTexts(path: string) {
  const task = getDocument({ data: new Uint8Array(await readFile(path)) })
  const pdf = await task.promise
  const texts = []
  for (let n = 1; n <= pdf.numPages; n++) {
    const { items } = await (await pdf.getPage(n)).getTextContent()
    texts.push(items.map(item => ('str' in item ? item.str : '')).join(' '))
  }
  await task.destroy()
  return texts
}

test('compiles, previews and downloads a multi-page PDF offline', async ({ context, page, baseURL }) => {
  const local: string[] = []
  const external: string[] = []
  const errors: string[] = []
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== baseURL) {
      external.push(url.href)
      return route.abort()
    }
    local.push(url.pathname)
    return route.continue()
  })
  page.on('pageerror', error => errors.push(error.message))

  await page.goto('/spike/typst')
  const download = page.getByRole('link', { name: 'Download PDF' })
  await expect(download).toBeVisible({ timeout: 20000 })
  expect(await page.locator('canvas').count()).toBeGreaterThanOrEqual(3)
  // The worker's split WASM fetches went through the route, so blocking covers the worker too.
  expect(local.filter(path => /\.wasm\.part\d+$/.test(path)).length).toBeGreaterThanOrEqual(2)

  const saved = page.waitForEvent('download')
  await download.click()
  expect((await saved).suggestedFilename()).toBe('orchard.pdf')
  const pages = await pageTexts(await (await saved).path())
  expect(pages.length).toBeGreaterThanOrEqual(3)
  // The table header repeats on every page the table spans.
  expect(pages.filter(text => text.includes('Apple variety')).length).toBeGreaterThanOrEqual(2)
  // The signature block is never split across pages.
  const signature = pages.filter(text => text.includes('Acceptance') || text.includes('signature'))
  expect(signature).toHaveLength(1)
  expect(signature[0]).toContain('Acceptance')
  expect(signature[0]).toContain('signature')

  const original = await download.getAttribute('href')
  const editor = page.getByRole('textbox', { name: 'Typst source' })
  await editor.focus()
  await editor.evaluate((area: HTMLTextAreaElement) => area.setSelectionRange(area.value.length, area.value.length))
  await editor.press('x')
  await expect(download).toHaveAttribute('href', /^blob:/)
  await expect(download).not.toHaveAttribute('href', original!)

  expect(external).toEqual([])
  expect(errors).toEqual([])
})

async function renderThemedPdf(page: Page, theme: Theme, fontFixtures: string[] = []) {
  await page.goto('/spike/typst')
  const download = page.getByRole('link', { name: 'Download PDF' })
  await expect(download).toBeVisible({ timeout: 20000 })
  const original = await download.getAttribute('href')
  const source = `${themeToTypst(theme)}
#image(wisch-theme.logo, width: 18mm)

= Theme probe

A paragraph in #text(fill: wisch-theme.accent)[accent].

Second paragraph with normal text.
`
  await page.getByRole('textbox', { name: 'Typst source' }).fill(source)
  await expect(download).toBeVisible({ timeout: 20000 })
  await expect(download).not.toHaveAttribute('href', original!)
  if (fontFixtures.length > 0) {
    const rendered = await download.getAttribute('href')
    await page.getByLabel('Font files').setInputFiles(fontFixtures)
    await expect(download).toBeVisible({ timeout: 20000 })
    await expect(download).not.toHaveAttribute('href', rendered!)
  }
  const saved = page.waitForEvent('download')
  await download.click()
  const path = await (await saved).path()
  return readFile(path)
}

test('switching theme changes the rendered PDF without touching the document', async ({ page }) => {
  const calm = parseTheme({
    name: 'Calm',
    logo: 'logo.svg',
    colors: { accent: '#165949' },
    sizes: { body: 11, h1: 20 },
    spacing: { paragraph: 2, margin: { top: 15 } },
  }).theme
  const bold = parseTheme({
    name: 'Bold',
    logo: 'logo.svg',
    colors: { accent: '#b91c1c' },
    sizes: { body: 14, h1: 30 },
    spacing: { paragraph: 6, margin: { top: 30 } },
  }).theme

  const first = await renderThemedPdf(page, calm)
  const second = await renderThemedPdf(page, bold)
  expect(first.subarray(0, 5).toString()).toBe('%PDF-')
  expect(second.subarray(0, 5).toString()).toBe('%PDF-')
  expect(Buffer.compare(first, second)).not.toBe(0)
})

test('loads a theme font file and selects it by family name offline', async ({ context, page, baseURL }) => {
  const external: string[] = []
  const errors: string[] = []
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== baseURL) {
      external.push(url.href)
      return route.abort()
    }
    return route.continue()
  })
  page.on('pageerror', error => errors.push(error.message))

  const base = parseTheme({ name: 'Base', logo: 'logo.svg' }).theme
  const custom = parseTheme({
    name: 'Custom',
    logo: 'logo.svg',
    fonts: { body: 'Barlow', heading: 'Barlow', files: ['fonts/Barlow-Regular.ttf'] },
  }).theme

  const defaultPdf = await renderThemedPdf(page, base)
  const customPdf = await renderThemedPdf(page, custom, ['e2e/fixtures/Barlow-Regular.ttf'])
  expect(defaultPdf.subarray(0, 5).toString()).toBe('%PDF-')
  expect(customPdf.subarray(0, 5).toString()).toBe('%PDF-')
  expect(Buffer.compare(defaultPdf, customPdf)).not.toBe(0)
  expect(defaultPdf.toString('latin1')).not.toContain('Barlow')
  expect(customPdf.toString('latin1')).toContain('Barlow')
  expect(external).toEqual([])
  expect(errors).toEqual([])
})
