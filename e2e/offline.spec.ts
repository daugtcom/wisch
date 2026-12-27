import { readFile } from 'node:fs/promises'
import { fillPasteBox } from './editor'
import { test as base, expect, type Page, downloadName } from './test'

const test = base.extend<{ errors: string[] }>({
  errors: async ({ browserName, page }, use) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      // WebKit asks for the web manifest again while offline and logs the failure; the app does not need it.
      if (browserName === 'webkit' && message.location().url.endsWith('/site.webmanifest')) return
      if (message.type() === 'error') errors.push(message.text())
    })
    await use(errors)
    expect(errors).toEqual([])
  },
})

test.use({ serviceWorkers: 'allow' })

/** Waits until the service worker is active, controls the page and has cached the app. */
async function installed(page: Page) {
  const cached = await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) {
      await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }))
    }
    const keys = await caches.keys()
    const cache = await caches.open(keys.find(key => key.startsWith('wisch-'))!)
    return (await cache.keys()).map(request => new URL(request.url).pathname)
  })
  expect(cached).toContain('/_shell.html')
  // The engine and the main-thread module.
  const modules = cached.filter(path => path.includes('.wasm'))
  expect(modules).toHaveLength(2)
  expect(modules).toContainEqual(expect.stringMatching(/^\/assets\/wisch_core_bg-[\w-]+\.wasm$/))
  expect(modules).toContainEqual(expect.stringMatching(/^\/assets\/wisch_core_light_bg-[\w-]+\.wasm$/))
}

test('after one visit, the app previews and downloads a PDF offline', async ({ browserName, context, page, errors }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Plain text. Proper paperwork.' })).toBeVisible()
  await installed(page)

  await context.setOffline(true)
  const response = await page.reload()
  expect(response?.fromServiceWorker()).toBe(true)
  await expect(page.getByRole('heading', { name: 'Plain text. Proper paperwork.' })).toBeVisible()

  await fillPasteBox(page, '# Offline letter\n\nWritten without a network.\n')
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page.getByRole('heading', { name: 'Offline letter' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })

  const saved = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF' }).click()
  expect(downloadName(await saved, browserName)).toBe('Offline letter.pdf')
  const pdf = await readFile((await (await saved).path())!)
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  expect(errors).toEqual([])
})

test('an update waits for the next visit and leaves the open tab alone', async ({ context, page, errors }) => {
  await page.goto('/')
  await installed(page)
  const before = await page.evaluate(async () => (await caches.keys()).filter(key => key.startsWith('wisch-')))
  await fillPasteBox(page, '# Unsaved\n\nStill here.\n')
  await page.evaluate(() => Object.assign(window, { openTab: true }))

  // Deploy a new version: same app, different cache version.
  const waiting = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.register('/sw.js?next')
    const worker = registration.installing ?? registration.waiting
    if (worker?.state === 'installing') {
      await new Promise(resolve => worker.addEventListener('statechange', resolve, { once: true }))
    }
    return registration.waiting?.scriptURL
  })
  expect(waiting).toMatch(/\/sw\.js\?next$/)

  // The open tab keeps its version, its state and its cache.
  expect(await page.evaluate(() => 'openTab' in window)).toBe(true)
  await expect(page.getByLabel('Paste text')).toHaveValue('# Unsaved\n\nStill here.\n')
  expect(await page.evaluate(async () => (await caches.keys()).filter(key => key.startsWith('wisch-')))).toEqual(
    expect.arrayContaining(before),
  )

  // Closing the last tab lets the new version take over on the next visit.
  await page.close()
  const next = await context.newPage()
  await next.goto('/')
  await expect(next.getByRole('heading', { name: 'Plain text. Proper paperwork.' })).toBeVisible()
  await expect.poll(() => next.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toMatch(/\/sw\.js\?next$/)
  expect(await next.evaluate(name => caches.has(name), `${before[0]}next`)).toBe(true)
  expect(errors).toEqual([])
})

test('a deep link boots the cached shell offline', async ({ context, page, errors }) => {
  await page.goto('/')
  await installed(page)

  await context.setOffline(true)
  const response = await page.goto('/does/not/exist')
  expect(response?.fromServiceWorker()).toBe(true)
  await expect(page.getByText('Not Found', { exact: true })).toBeVisible()
  expect(errors).toEqual([])
})
