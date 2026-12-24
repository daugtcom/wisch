import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test as base, type BrowserContext, type Download } from '@playwright/test'

export { expect, type BrowserContext, type Page } from '@playwright/test'

/**
 * Playwright's test with one change: WebKit runs in a persistent context.
 * WebKit's ephemeral contexts, like Safari's private windows, reject the Origin
 * Private File System that the browser workspace lives in.
 */
export const test = base.extend({
  context: async ({
    browserName,
    context,
    playwright,
    baseURL,
    viewport,
    colorScheme,
    isMobile,
    hasTouch,
    userAgent,
    deviceScaleFactor,
    locale,
    serviceWorkers,
  }, use) => {
    if (browserName !== 'webkit') return use(context)
    await context.close()
    const profile = await mkdtemp(join(tmpdir(), 'wisch-webkit-'))
    const persistent = await playwright.webkit.launchPersistentContext(profile, {
      baseURL,
      viewport,
      colorScheme,
      isMobile,
      hasTouch,
      userAgent,
      deviceScaleFactor,
      locale,
      serviceWorkers,
    })
    await clearOpfs(persistent)
    await use(persistent)
    await persistent.close()
    await rm(profile, { recursive: true, force: true })
  },
})

/**
 * Empties the origin's file system before a test. WebKit keeps it outside the
 * profile, shared by every persistent context, so the WebKit project also runs
 * one test at a time.
 */
async function clearOpfs(context: BrowserContext) {
  const page = await context.newPage()
  // A blank page on the app's origin, so the app does not boot and touch the files.
  await page.route('**/__clear-opfs', route => route.fulfill({ contentType: 'text/html', body: '' }))
  await page.goto('/__clear-opfs')
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    for await (const name of root.keys()) await root.removeEntry(name, { recursive: true })
  })
  await page.close()
}

/** GitHub's shared runners are slower than a user's computer, so time limits are looser there. */
export const slowdown = process.env.CI ? 3 : 1

/** The suggested name of a download. Some Linux builds of WebKit replace its spaces with underscores. */
export function downloadName(download: Download, browserName: string) {
  const name = download.suggestedFilename()
  return browserName === 'webkit' ? name.replaceAll('_', ' ') : name
}

/** Lets the page read and write the clipboard. Playwright knows a different set of clipboard permissions per browser. */
export async function allowClipboard(context: BrowserContext, browserName: string) {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  if (browserName === 'webkit') await context.grantPermissions(['clipboard-read'])
}
