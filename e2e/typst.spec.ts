import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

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
  // The worker's WASM fetch went through the route, so blocking covers the worker too.
  expect(local.some(path => path.endsWith('.wasm'))).toBe(true)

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
