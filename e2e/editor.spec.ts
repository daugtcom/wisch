import { allowClipboard, test as base, expect, slowdown } from './test'
import { expectEditorText, fillPasteBox, sourceEditor } from './editor'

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

async function pasteDocument(page: import('@playwright/test').Page, source: string) {
  await page.goto('/')
  await fillPasteBox(page, source)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page).toHaveURL(/\/edit\?/)
}

test('highlights Markdown, YAML, Liquid and directives and marks blank placeholders', async ({ page, errors }) => {
  const source = [
    '---',
    'title: Offer',
    'recipient:',
    '  name:',
    'currency: EUR',
    'total: 10',
    '---',
    '# Offer',
    '',
    'Dear {{ recipient.name }} and {{ title }}.',
    '',
    '{% if total %}Total: {{ total | money }}{% endif %}',
    '',
    '::pagebreak',
    '',
    ':::signatures',
    '::signature{party="Acme" name="Alex"}',
    ':::',
    '',
  ].join('\n')
  await pasteDocument(page, source)
  const editor = sourceEditor(page)
  await expectEditorText(editor, source)

  // YAML frontmatter keys, Markdown headings, Liquid tags and directives.
  await expect(page.locator('.cm-key').filter({ hasText: 'title' }).first()).toBeVisible()
  await expect(page.locator('.cm-heading').filter({ hasText: 'Offer' }).first()).toBeVisible()
  await expect(page.locator('.cm-liquid-tag').filter({ hasText: '{% if total %}' })).toBeVisible()
  await expect(page.locator('.cm-liquid-keyword').first()).toHaveText('if')
  await expect(page.locator('.cm-directive-name').filter({ hasText: 'pagebreak' })).toBeVisible()
  await expect(page.locator('.cm-directive-name').filter({ hasText: 'signature' }).first()).toBeVisible()

  // Placeholders are chips; the blank one is marked and counts as a problem.
  await expect(page.locator('.cm-placeholder').filter({ hasText: '{{ title }}' })).toBeVisible()
  await expect(page.locator('.cm-placeholder-blank')).toHaveText('{{ recipient.name }}')
  await expect(page.locator('.cm-placeholder-problem')).toHaveCount(1)
  await expect(page.getByText('1 problem', { exact: true })).toBeVisible()
  expect(errors).toEqual([])
})

test('shows a broken reference as an inline problem with a tooltip', async ({ page, errors }) => {
  await pasteDocument(page, '# Offer\n\nSee [](#missing).\n')
  const editor = sourceEditor(page)
  await expectEditorText(editor, '# Offer\n\nSee [](#missing).\n')

  await expect(page.locator('.cm-lint-marker-error')).toBeVisible()
  const underline = page.locator('.cm-lintRange-error')
  await expect(underline).toBeVisible()
  await underline.hover()
  await expect(page.locator('.cm-tooltip-lint')).toContainText('Reference "#missing" does not match any heading label.')
  expect(errors).toEqual([])
})

test('shows malformed YAML on its source line', async ({ page, errors }) => {
  await pasteDocument(page, '---\ntitle: : bad\n---\nBody\n')
  const editor = sourceEditor(page)
  await expectEditorText(editor, '---\ntitle: : bad\n---\nBody\n')

  const marker = page.locator('.cm-lint-marker-error')
  await expect(marker).toBeVisible()
  const underline = page.locator('.cm-lintRange-error')
  await expect(underline).toContainText('title: : bad')
  await underline.hover()
  await expect(page.locator('.cm-tooltip-lint')).toContainText('Nested mappings are not allowed')
  expect(errors).toEqual([])
})

test('undo and redo work with the keyboard', async ({ page, errors }) => {
  await page.clock.install()
  await pasteDocument(page, '# Undo\n\nText\n')
  const editor = sourceEditor(page)
  await expectEditorText(editor, '# Undo\n\nText\n')
  // Stop the clock, so autosave does not add its settings in between.
  await page.clock.pauseAt(Date.now() + 1000)
  await editor.click()
  await editor.press('ControlOrMeta+End')
  await page.keyboard.type('!')
  await expectEditorText(editor, '# Undo\n\nText\n!')

  await editor.press('ControlOrMeta+z')
  await expectEditorText(editor, '# Undo\n\nText\n')
  // With Shift held, keyboards on Linux and Windows send an uppercase Z.
  await editor.press('ControlOrMeta+Shift+Z')
  await expectEditorText(editor, '# Undo\n\nText\n!')
  expect(errors).toEqual([])
})

test('a large document stays responsive while typing', async ({ browserName, page, errors, context }) => {
  await allowClipboard(context, browserName)
  await pasteDocument(page, '# Large\n\nStart.\n')
  const editor = sourceEditor(page)
  await expectEditorText(editor, '# Large\n\nStart.\n')

  const body = Array.from({ length: 1700 }, (_, index) =>
    `## Section ${index}\n\nThis is a paragraph of a long document with **bold** text and a short list:\n\n- one item\n- another item\n`,
  ).join('\n')
  const large = `# Large document\n\n${body}`
  expect(large.length).toBeGreaterThan(195_000)

  await editor.click()
  await editor.press('ControlOrMeta+A')
  await page.evaluate(text => navigator.clipboard.writeText(text), large)
  const started = Date.now()
  await editor.press('ControlOrMeta+V')
  await page.keyboard.type('Z')

  // Pasting 150KB and typing must show the typed character within two seconds.
  await expect.poll(async () => (await editor.evaluate(element => (element as HTMLElement).innerText)).includes('Z'), {
    timeout: 2000 * slowdown,
  }).toBe(true)
  expect(Date.now() - started).toBeLessThan(2000 * slowdown)

  // And the full document must hold the pasted text plus the typed character.
  await editor.press('ControlOrMeta+A')
  await editor.press('ControlOrMeta+C')
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  const bodyCopied = copied.startsWith('---\n') ? copied.slice(copied.indexOf('\n---\n', 4) + 5) : copied
  expect(bodyCopied).toBe(`${large}Z`)
  expect(errors).toEqual([])
})
