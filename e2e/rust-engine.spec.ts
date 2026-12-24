import { readFile } from 'node:fs/promises'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { fillPasteBox, sourceEditor } from './editor'
import { expect, test, type Page } from './test'

// Needs a build with the Rust engine: WISCH_RUST_ENGINE=1 npm run test:e2e
test.skip(process.env.WISCH_RUST_ENGINE !== '1', 'The build does not include the Rust engine.')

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

const rustRenders = (page: Page) => page.evaluate(() => performance.getEntriesByName('wisch:rust-engine').length)

test('the Rust engine renders the same document as the TypeScript path', async ({ page, baseURL }) => {
  const errors: string[] = []
  const foreign: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  page.on('request', request => { if (!request.url().startsWith(baseURL!) && /^https?:/.test(request.url())) foreign.push(request.url()) })

  await page.goto('/')
  await fillPasteBox(page, DOCUMENT)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30_000 })
  const typescript = await pdfPages(page)
  expect(await rustRenders(page)).toBe(0)

  const cachedEngine = () => page.evaluate(async () => {
    const urls = await Promise.all((await caches.keys()).map(async key => (await (await caches.open(key)).keys()).map(request => request.url)))
    return urls.flat().filter(url => url.includes('wisch_core_bg')).length
  })
  // Visitors who have not chosen the engine do not download it for offline use.
  await page.evaluate(() => navigator.serviceWorker.ready)
  expect(await cachedEngine()).toBe(0)
  await page.evaluate(() => localStorage.setItem('wisch:engine', 'rust'))
  // The engine is downloaded in parts, only once it is chosen.
  const parts: string[] = []
  page.on('response', response => {
    if (response.url().includes('wisch_core_bg')) parts.push(response.headers()['content-type'])
  })
  await page.reload()
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30_000 })
  const rust = await pdfPages(page)
  expect(await rustRenders(page)).toBeGreaterThan(0)
  expect(parts.length).toBeGreaterThan(1)
  expect(new Set(parts)).toEqual(new Set(['application/wasm']))

  await expect.poll(cachedEngine).toBeGreaterThan(1)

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

const LIQUID = `---
title: Old syntax
price: 5
---
# {{ title | upcase }}

Cost {{ price | money: "EUR" }}
`

test('a PDF the Rust engine rejects cannot be downloaded', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => localStorage.setItem('wisch:engine', 'rust'))
  await page.reload()
  await fillPasteBox(page, LIQUID)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => rustRenders(page)).toBeGreaterThan(0)

  const fix = page.getByRole('button', { name: /^Fix \d+/ })
  await expect(fix).toBeVisible()
  await expect(page.getByRole('button', { name: 'Download PDF' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open PDF in new tab' })).toBeDisabled()
  let downloads = 0
  page.on('download', () => downloads++)
  await page.keyboard.press('ControlOrMeta+Shift+E')
  await fix.click()
  await expect(page.getByText('upper', { exact: false }).first()).toBeVisible()
  expect(downloads).toBe(0)
})

const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='

test('Mark as sent saves the previewed bytes, with an image from a dot folder', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Folder workspaces are Chromium-only')
  // The native picker cannot be automated, so a private folder stands in for the one the user picks.
  await page.addInitScript(() => {
    localStorage.setItem('wisch:engine', 'rust')
    window.showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle('picked-folder', { create: true })
  })
  await page.goto('/')
  await page.evaluate(async pixel => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('picked-folder', { create: true })
    const assets = await root.getDirectoryHandle('.assets', { create: true })
    const write = async (folder: FileSystemDirectoryHandle, name: string, data: string | Uint8Array<ArrayBuffer>) => {
      const writable = await (await folder.getFileHandle(name, { create: true })).createWritable()
      await writable.write(data)
      await writable.close()
    }
    await write(assets, 'logo', Uint8Array.from(atob(pixel), c => c.charCodeAt(0)))
    await write(root, 'Letter.md', '---\ndate: 2026-03-04\n---\n# Letter\n\n![Logo](.assets/logo)\n')
  }, PIXEL)
  await page.getByRole('button', { name: 'Open local folder' }).click()
  await page.getByRole('link', { name: 'Letter.md' }).click()

  const download = page.getByRole('button', { name: 'Download PDF' })
  await expect(download).toBeEnabled({ timeout: 30_000 })
  const saved = page.waitForEvent('download')
  await download.click()
  const downloaded = await readFile(await (await saved).path())

  await page.getByRole('button', { name: 'Mark as sent' }).click()
  const dialog = page.getByRole('dialog', { name: 'Mark as sent' })
  await dialog.getByLabel('Date sent').fill('2026-03-04')
  await dialog.getByLabel('Also save the PDF next to the document').check()
  await dialog.getByRole('button', { name: 'Mark as sent' }).click()
  await expect(dialog).toBeHidden()

  const sent = await page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('picked-folder')
    const file = await (await root.getFileHandle('Letter.2026-03-04.pdf')).getFile()
    return Array.from(new Uint8Array(await file.arrayBuffer()))
  })
  expect(Buffer.from(sent).equals(downloaded)).toBe(true)
})

test('the engine still renders offline after the app was updated', async ({ context, page }) => {
  await page.goto('/')
  await page.evaluate(() => localStorage.setItem('wisch:engine', 'rust'))
  await page.reload()
  await fillPasteBox(page, '# Kept\n\nAcross an update.\n')
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30_000 })
  // The engine was used under the first version's worker, so its cache holds it.
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.reload()
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30_000 })

  // Deploy a new version with the same engine; it takes over once the tab closes.
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.register('/sw.js?next')
    const worker = registration.installing ?? registration.waiting
    if (worker?.state === 'installing') {
      await new Promise(resolve => worker.addEventListener('statechange', resolve, { once: true }))
    }
  })
  const url = page.url()
  await page.close()
  const next = await context.newPage()
  await next.goto(url)
  await expect.poll(() => next.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toMatch(/\/sw\.js\?next$/)

  await context.setOffline(true)
  await next.reload()
  await expect(next.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => rustRenders(next)).toBeGreaterThan(0)
})
