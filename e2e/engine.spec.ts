import { readFile } from 'node:fs/promises'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { expectEditorText, fillPasteBox, sourceEditor } from './editor'
import { expect, test, type Page } from './test'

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

const renders = (page: Page) => page.evaluate(() => performance.getEntriesByName('wisch:compile').length)

test('one engine streams from a single hashed asset, checks and typesets a document', async ({ page, baseURL }) => {
  const errors: string[] = []
  const foreign: string[] = []
  const wasm: { path: string; type: string; encoding: string; status: number }[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  page.on('request', request => { if (!request.url().startsWith(baseURL!) && /^https?:/.test(request.url())) foreign.push(request.url()) })
  page.on('response', response => {
    const { pathname } = new URL(response.url())
    if (!pathname.includes('.wasm')) return
    const headers = response.headers()
    wasm.push({ path: pathname, type: headers['content-type'], encoding: headers['content-encoding'], status: response.status() })
  })

  await page.goto('/')
  await fillPasteBox(page, DOCUMENT)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30_000 })
  const pages = await pdfPages(page)

  expect(pages).toHaveLength(2)
  expect(pages[0]).toContain('Offer for Acme GmbH')
  expect(pages[0]).toContain('120')
  expect(pages[1]).toContain('Payment within 14 days.')
  // The engine, and the page's own small module without Typst, once each.
  const served = (name: string) => ({
    path: expect.stringMatching(new RegExp(`^/assets/${name}_bg-[\\w-]+\\.wasm$`)),
    type: 'application/wasm',
    encoding: 'gzip',
    status: 200,
  })
  expect(wasm).toHaveLength(2)
  expect(wasm).toContainEqual(served('wisch_core'))
  expect(wasm).toContainEqual(served('wisch_core_light'))

  // Typing renders again with the same engine.
  const before = await renders(page)
  await sourceEditor(page).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('\nTyped afterwards.')
  await expect.poll(() => renders(page)).toBeGreaterThan(before)
  // The first save writes the active settings into the frontmatter, which renders
  // once more and disables Download meanwhile.
  await expectEditorText(sourceEditor(page), /layout: plain/)
  await expect.poll(async () => (await pdfPages(page)).join(' ')).toContain('Typed afterwards.')

  expect(errors).toEqual([])
  expect(foreign).toEqual([])
})

const MINIJINJA = `---
title: New syntax
price: 5
---
# {{ title | upper }}

Cost {{ price | money("EUR") }}
`

const LIQUID = `---
title: Old syntax
price: 5
---
# {{ title | upcase }}

Cost {{ price | money: "EUR" }}
`

test('MiniJinja is accepted and Liquid forms block the download', async ({ page }) => {
  await page.goto('/')
  await fillPasteBox(page, MINIJINJA)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeEnabled({ timeout: 30_000 })
  expect((await pdfPages(page)).join(' ')).toMatch(/NEW SYNTAX Cost .*5\.00/)

  await page.goto('/start')
  await fillPasteBox(page, LIQUID)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30_000 })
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

test('renders an image without an extension from a dot folder', async ({ page }) => {
  await page.goto('/start')
  await page.evaluate(async pixel => {
    let folder = await navigator.storage.getDirectory()
    for (const name of ['workspaces', 'default', '.assets']) folder = await folder.getDirectoryHandle(name, { create: true })
    const writable = await (await folder.getFileHandle('logo', { create: true })).createWritable()
    await writable.write(Uint8Array.from(atob(pixel), c => c.charCodeAt(0)))
    await writable.close()
  }, PIXEL)
  await fillPasteBox(page, '# Letter\n\n![Logo](.assets/logo)\n')
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeEnabled({ timeout: 30_000 })
})

test('Mark as sent saves the previewed bytes', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Folder workspaces are Chromium-only')
  // The native picker cannot be automated, so a private folder stands in for the one the user picks.
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle('picked-folder', { create: true })
  })
  await page.goto('/')
  await page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('picked-folder', { create: true })
    const write = async (folder: FileSystemDirectoryHandle, name: string, data: string) => {
      const writable = await (await folder.getFileHandle(name, { create: true })).createWritable()
      await writable.write(data)
      await writable.close()
    }
    await write(root, 'Letter.md', '---\ndate: 2026-03-04\n---\n# Letter\n')
  })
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

test('still renders offline after the app was updated', async ({ context, page }) => {
  await page.goto('/')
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
  // Offline before the next visit, not by a reload during it: Firefox cancels a
  // reload that meets the app's own history update while it is still booting.
  await context.setOffline(true)
  const next = await context.newPage()
  await next.goto(url)
  await expect.poll(() => next.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toMatch(/\/sw\.js\?next$/)

  await expect(next.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => renders(next)).toBeGreaterThan(0)
})
