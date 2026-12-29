import { readFile } from 'node:fs/promises'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { EXAMPLE_PROFILE, SPEC_EXAMPLES } from './examples'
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
  // Only the engine: the editor itself needs the light core.
  await context.route('**/wisch_core_bg-*.wasm', async route => {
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
  // The engine's module, not the page's own.
  await context.route('**/wisch_core_bg-*.wasm', route => route.continue({ url: `${route.request().url()}?invalid-gzip` }), { times: 1 })

  await page.goto('/')
  await fillPasteBox(page, '# Retry the preview')
  const failed = context.waitForEvent('requestfailed', request => request.url().includes('/wisch_core_bg-'))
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

// One bundled example proves that the browser engine renders offline with the bundled
// fonts. The text of every example is checked in Rust (`sample_pdfs` in
// crates/wisch-core/tests/pdf.rs, then scripts/compare-pdfs.mjs) and in launch.spec.ts.
test('the proposal example renders in the preview and downloads offline with bundled fonts', async ({ page }) => {
  await seedWorkspace(page, { 'profiles/daugt.json': EXAMPLE_PROFILE })
  await pasteDocument(page, SPEC_EXAMPLES['proposal.md'])
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeEnabled()
  await expect(page.getByRole('status').filter({ hasText: /problem/ })).toHaveCount(0)

  const pdf = await downloadPdf(page)
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  const bytes = pdf.toString('latin1')
  expect(bytes).toContain('Literata')
  expect(bytes).toContain('Manrope')
  const text = await pdfText(pdf)
  for (const part of ['Offer – website relaunch', 'Orchard & Co.', 'Content review']) expect(text).toContain(part)
  expect(text).not.toContain('⟨')
})

test('an invoice renders per-rate VAT, sender details and bank details', async ({ page }) => {
  await seedWorkspace(page, { 'profiles/daugt.json': EXAMPLE_PROFILE })
  await pasteDocument(page, SPEC_EXAMPLES['invoice.md'])
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeEnabled()
  const invoice = await pdfText(await downloadPdf(page))
  for (const part of [
    'VAT ID: ATU12345678',
    'Service date 2026-12-18',
    'Due date 2027-01-04',
    'VAT rate',
    '20%',
    '3,699.50 EUR',
    '739.90 EUR',
    '4,439.40 EUR',
    'IBAN: AT61 1904 3002 3457 3201',
    'PAY WITH CODE',
    'Account holder: Daugt GmbH',
    'IBAN: AT611904300234573201',
    'Amount: 4,439.40 EUR',
    'Reference: 2026-014',
  ]) expect(invoice).toContain(part)
})

test('the automatic payment QR code can be turned off with payment_qr: false', async ({ page }) => {
  await seedWorkspace(page, { 'profiles/daugt.json': EXAMPLE_PROFILE })
  const source = SPEC_EXAMPLES['invoice.md'].replace(
    'payment_terms:',
    'payment_qr: false\npayment_terms:',
  )
  await pasteDocument(page, source)
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeEnabled()
  const invoice = await pdfText(await downloadPdf(page))
  expect(invoice).not.toContain('PAY WITH CODE')
  expect(invoice).not.toContain('Reference: 2026-014')
  expect(invoice).toContain('BANK DETAILS')
})

test('a ::payment-qr directive replaces the automatic code and overrides its fields', async ({ page }) => {
  await seedWorkspace(page, { 'profiles/daugt.json': EXAMPLE_PROFILE })
  const source = SPEC_EXAMPLES['invoice.md'].replace(
    'Total: {{ total | money }}\n',
    'Total: {{ total | money }}\n\n::payment-qr{amount="100" reference="Deposit"}\n',
  )
  await pasteDocument(page, source)
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeEnabled()
  const invoice = await pdfText(await downloadPdf(page))
  expect(invoice.match(/PAY WITH CODE/g)).toHaveLength(1)
  expect(invoice).toContain('Amount: 100.00 EUR')
  expect(invoice).toContain('Reference: Deposit')
  expect(invoice).not.toContain('Reference: 2026-014')
})

test('a German reverse charge invoice prints both VAT IDs and no VAT total', async ({ page }) => {
  await seedWorkspace(page, { 'profiles/daugt.json': EXAMPLE_PROFILE })
  const reverseCharge = [
    '---',
    'profile: daugt',
    'layout: invoice',
    'locale: de-AT',
    'title: Rechnung',
    'number: "2026-018"',
    'date: 2026-12-21',
    'service_date: 2026-12-15',
    'due_date: 2027-01-04',
    'reverse_charge: true',
    'recipient:',
    '  name: Berlin Studio GmbH',
    '  address: Linienstraße 10, 10115 Berlin',
    '  vat_id: DE123456789',
    'items:',
    '  - { description: Beratung, quantity: 5, unit_price: 120, vat_rate: 0 }',
    '---',
    'Leistungen im Dezember.',
    '',
  ].join('\n')
  await pasteDocument(page, reverseCharge)
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeEnabled()
  const reverse = await pdfText(await downloadPdf(page))
  for (const part of [
    'USt-IdNr.: ATU12345678',
    'USt-IdNr.: DE123456789',
    'Gesamtbetrag (netto)',
    '600,00 EUR',
    'Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge)',
  ]) expect(reverse).toContain(part)
  expect(reverse).not.toContain('Brutto')
})

test('an invoice missing its due date blocks Download', async ({ page }) => {
  await seedWorkspace(page, { 'profiles/daugt.json': EXAMPLE_PROFILE })
  const missingDue = SPEC_EXAMPLES['invoice.md'].replace('due_date: 2027-01-04\n', '')
  await pasteDocument(page, missingDue)
  await expect(page.getByRole('button', { name: 'Download PDF' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Fix 1 problem' })).toBeVisible()
})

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
