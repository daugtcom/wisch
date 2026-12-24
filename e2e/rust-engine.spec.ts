import { readFile } from 'node:fs/promises'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { fillPasteBox, sourceEditor } from './editor'
import { expect, test, type Page } from './test'

// Needs a build with the Rust engine: WISCH_RUST_ENGINE=1 npm run test:e2e
test.skip(!process.env.WISCH_RUST_ENGINE, 'The build does not include the Rust engine.')

const DOCUMENT = `---
title: Engine comparison
date: 2026-03-04
client: Acme GmbH
quantity: 3
price: 40
total: =quantity * price
---
# Offer for {{ client }}

Dated {{ date }}.

| Item | Quantity | Price |
| ---- | -------: | ----: |
| Desk | {{ quantity }} | {{ price }} |

The total is **{{ total }}**.

::pagebreak

## Terms

Payment within 14 days.
`

async function pdfPages(page: Page) {
  const download = page.getByRole('button', { name: 'Download PDF' })
  await expect(download).toBeEnabled({ timeout: 30_000 })
  const saved = page.waitForEvent('download')
  await download.click()
  const data = new Uint8Array(await readFile(await (await saved).path()))
  const task = getDocument({ data, useSystemFonts: false })
  const document = await task.promise
  const pages: string[] = []
  for (let number = 1; number <= document.numPages; number++) {
    const { items } = await (await document.getPage(number)).getTextContent()
    pages.push(items.map(item => ('str' in item ? item.str : '')).join(' ').replace(/\s+/g, ' ').trim())
  }
  await task.destroy()
  return pages
}

const rustRenders = (page: Page) => page.evaluate(() => performance.getEntriesByName('wisch:rust-check').length)

test('the Rust engine renders the same document as the TypeScript path', async ({ page, baseURL }) => {
  const errors: string[] = []
  const foreign: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  // The old compiler warns about its own setup, so only the adapter's warning counts.
  page.on('console', message => {
    if (message.type() === 'error' || message.text().includes('Rust engine')) errors.push(message.text())
  })
  page.on('request', request => { if (!request.url().startsWith(baseURL!) && /^https?:/.test(request.url())) foreign.push(request.url()) })

  await page.goto('/')
  await fillPasteBox(page, DOCUMENT)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30_000 })
  const typescript = await pdfPages(page)
  expect(await rustRenders(page)).toBe(0)

  await page.evaluate(() => localStorage.setItem('wisch:engine', 'rust'))
  const wasm = page.waitForEvent('response', response => response.url().includes('wisch_core_bg'))
  await page.reload()
  expect((await wasm).headers()['content-type']).toBe('application/wasm')
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30_000 })
  const rust = await pdfPages(page)
  expect(await rustRenders(page)).toBeGreaterThan(0)

  expect(rust).toHaveLength(2)
  expect(rust).toEqual(typescript)
  expect(rust[0]).toContain('Offer for Acme GmbH')
  expect(rust[0]).toContain('120')

  // Typing renders again with the same engine.
  const before = await rustRenders(page)
  await sourceEditor(page).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('\nTyped afterwards.')
  await expect.poll(() => rustRenders(page)).toBeGreaterThan(before)
  await expect.poll(async () => (await pdfPages(page)).join(' ')).toContain('Typed afterwards.')

  expect(errors).toEqual([])
  expect(foreign).toEqual([])
})
