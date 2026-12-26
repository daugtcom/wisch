import { readFile } from 'node:fs/promises'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { EXAMPLE_PROFILE, SPEC_EXAMPLES } from '../src/core/pipeline/examples'
import { expectEditorText, fillPasteBox, sourceEditor } from './editor'
import { expect, test as base, type Page } from './test'

/** Fails the test on page errors and on any request that leaves the app's origin. */
const test = base.extend({
  page: async ({ context, page, baseURL }, use) => {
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
    await use(page)
    expect(external).toEqual([])
    expect(errors).toEqual([])
  },
})

// Requests are counted and blocked with routes, which cannot see requests a
// service worker answers from its cache in every browser.
test.use({ serviceWorkers: 'block', viewport: { width: 1440, height: 1000 } })

test('first preview shows engine loading while editing stays available', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Requires routing dedicated worker requests')
  let release!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  await context.route('**/*.wasm', async route => {
    await hold
    await route.continue()
  })
  try {
    await page.goto('/')
    await fillPasteBox(page, '# Loading')
    await page.getByRole('button', { name: 'Create document' }).click()
    const progress = page.getByRole('progressbar', { name: 'PDF engine loading' })
    await expect(progress).toBeVisible()
    await expect(progress).not.toHaveAttribute('value')
    await expect(sourceEditor(page)).toBeEditable()
  } finally {
    release()
  }
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })
  await expect(page.getByRole('progressbar')).toHaveCount(0)
})

test('a decoding error shows a retry that renders the document', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Requires routing dedicated worker requests')
  await context.route('**/*.wasm', route => route.continue({ url: `${route.request().url()}?invalid-gzip` }), { times: 1 })

  await page.goto('/')
  await fillPasteBox(page, '# Retry the preview')
  const failed = context.waitForEvent('requestfailed', request => request.url().includes('.wasm'))
  await page.getByRole('button', { name: 'Create document' }).click()
  expect((await failed).failure()?.errorText).toBe('net::ERR_CONTENT_DECODING_FAILED')
  await expect(page.getByRole('alert')).toContainText('The preview could not be updated.')
  await expect(sourceEditor(page)).toBeEditable()
  await page.getByRole('button', { name: 'Retry preview' }).click()
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeEnabled()
})

/** Writes files into the browser workspace, then reloads so the app picks them up. */
async function seedWorkspace(page: Page, files: Record<string, string | number[]>) {
  await page.goto('/')
  await page.evaluate(async entries => {
    const root = await navigator.storage.getDirectory()
    const workspaces = await root.getDirectoryHandle('workspaces', { create: true })
    const workspace = await workspaces.getDirectoryHandle('default', { create: true })
    for (const [path, content] of Object.entries(entries)) {
      const parts = path.split('/')
      let folder = workspace
      for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part, { create: true })
      const file = await folder.getFileHandle(parts.at(-1)!, { create: true })
      const writable = await file.createWritable()
      await writable.write(typeof content === 'string' ? content : new Uint8Array(content))
      await writable.close()
    }
  }, files)
  await page.reload()
}

async function pasteDocument(page: Page, source: string) {
  await page.goto('/')
  await fillPasteBox(page, source)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page).toHaveURL(/\/edit\?/)
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })
}

async function downloadPdf(page: Page) {
  const saved = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF' }).click()
  return readFile(await (await saved).path())
}

async function pdfText(pdf: Buffer) {
  const task = getDocument({ data: new Uint8Array(pdf) })
  const document = await task.promise
  const pages: string[] = []
  for (let number = 1; number <= document.numPages; number++) {
    const { items } = await (await document.getPage(number)).getTextContent()
    pages.push(items.map(item => ('str' in item ? item.str : '')).join(' '))
  }
  await task.destroy()
  return pages.join(' ').replace(/\s+/g, ' ')
}

function median(values: number[]) {
  return Float64Array.from(values).sort()[Math.floor(values.length / 2)]
}

const EXPECTED: Record<string, string[]> = {
  letter: ['Daugt GmbH', 'Dear Alex,'],
  proposal: ['Offer – website relaunch', 'Orchard & Co.', 'Content review'],
  agreement: ['Mutual NDA', 'This agreement is made between Daugt GmbH', 'Confidentiality lasts 24 months.'],
  invoice: ['Website redesign', '4,439.40'],
}

for (const [name, expected] of Object.entries(EXPECTED)) {
  test(`the ${name} example renders in the preview and downloads offline with bundled fonts`, async ({ page }) => {
    await seedWorkspace(page, { 'profiles/daugt.json': EXAMPLE_PROFILE })
    await pasteDocument(page, SPEC_EXAMPLES[`${name}.md`])
    await expect(page.getByRole('button', { name: 'Download PDF' })).toBeEnabled()
    await expect(page.getByRole('status').filter({ hasText: /problem/ })).toHaveCount(0)

    const pdf = await downloadPdf(page)
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    const bytes = pdf.toString('latin1')
    expect(bytes).toContain('Literata')
    if (name === 'proposal') expect(bytes).toContain('Manrope')
    const text = await pdfText(pdf)
    for (const part of expected) expect(text).toContain(part)
    expect(text).not.toContain('⟨')
  })
}

test('problems block Download while the preview still renders placeholder markers', async ({ page }) => {
  await pasteDocument(page, '---\ntitle: Letter\nrecipient:\n  name:\n---\nDear {{ recipient.name }},\n\nSee [](#missing).\n')
  await expect(page.getByRole('button', { name: 'Download PDF' })).toHaveCount(0)
  const fix = page.getByRole('button', { name: 'Fix 2 problems' })
  await expect(fix).toBeVisible()
  await expect(fix).toHaveAccessibleDescription('Download is blocked until these problems are fixed.')
  await fix.click()
  const panel = page.getByRole('dialog', { name: 'Problems' })
  await expect(panel).toBeVisible()
  await expect(panel.locator('.problem-item')).toHaveCount(2)
  await expect(panel.getByText('Placeholder "recipient.name" is blank.')).toBeVisible()
  await expect(panel.getByText('Reference "#missing" does not match any heading label.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(fix).toBeFocused()

  // Filling the placeholder and removing the reference re-enables Download.
  const editor = sourceEditor(page)
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('---\ntitle: Letter\nrecipient:\n  name: Alex\n---\nDear {{ recipient.name }},\n')
  // The first save adds settings and renders again, which briefly disables the button.
  await expectEditorText(editor, /^layout: plain$/m)
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeEnabled({ timeout: 10000 })
  expect(await pdfText(await downloadPdf(page))).toContain('Dear Alex,')
})

test('a workspace theme loads its own font file and logo offline', async ({ page }) => {
  const font = [...await readFile('e2e/fixtures/Barlow-Regular.ttf')]
  await seedWorkspace(page, {
    'themes/brand/theme.json': JSON.stringify({
      name: 'Brand',
      logo: 'logo.svg',
      colors: { accent: '#b91c1c' },
      fonts: { body: 'Barlow', heading: 'Barlow', files: ['fonts/Barlow-Regular.ttf'] },
    }),
    'themes/brand/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#b91c1c"/></svg>',
    'themes/brand/fonts/Barlow-Regular.ttf': font,
    'layouts/branded.typ': '#image(wisch-theme.logo, width: 10mm)\n#include "body.typ"\n',
  })
  await pasteDocument(page, '---\ntitle: Brand probe\ntheme: brand\nlayout: branded\n---\n# Brand probe\n\nSet in Barlow.\n')
  const pdf = (await downloadPdf(page)).toString('latin1')
  expect(pdf).toContain('Barlow')
  expect(pdf).not.toContain('Literata')
})

test('re-renders the preview quickly after a one-character edit', async ({ page }) => {
  await seedWorkspace(page, { 'profiles/daugt.json': EXAMPLE_PROFILE })
  await pasteDocument(page, SPEC_EXAMPLES['invoice.md'])
  const editor = sourceEditor(page)
  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')

  const timings: { compile: number; total: number }[] = []
  for (let edit = 0; edit < 7; edit++) {
    const before = await page.evaluate(() => performance.getEntriesByName('wisch:render').length)
    await page.keyboard.type('x')
    await expect.poll(() => page.evaluate(() => performance.getEntriesByName('wisch:render').length), { timeout: 10000 })
      .toBeGreaterThan(before)
    timings.push(await page.evaluate(() => ({
      compile: performance.getEntriesByName('wisch:compile').at(-1)!.duration,
      total: performance.getEntriesByName('wisch:render').at(-1)!.duration,
    })))
  }
  const compile = median(timings.map(timing => timing.compile))
  const total = median(timings.map(timing => timing.total))
  test.info().annotations.push({
    type: 'warm re-render',
    description: `median compile ${compile.toFixed(1)} ms, compile and paint ${total.toFixed(1)} ms`,
  })
  console.log(`warm re-render: median compile ${compile.toFixed(1)} ms, compile + paint ${total.toFixed(1)} ms`)
  // The Typst spike measured ~7 ms compile and ~72 ms with painting; allow slow CI machines.
  expect(total).toBeLessThan(500)
})

test('a new document previews on the bundled classic theme by default', async ({ page }) => {
  await pasteDocument(page, '# Angebot\n\nGuten Tag,\n')
  const pdf = await downloadPdf(page)
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  expect(pdf.toString('latin1')).toContain('Literata')
})
