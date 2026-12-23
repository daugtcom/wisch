import { expect, type Locator, type Page } from '@playwright/test'

/** The CodeMirror document source editor. */
export function sourceEditor(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Document source' })
}

/**
 * Text of a small CodeMirror document, one `.cm-line` per source line.
 * Only use for documents short enough that every line is rendered.
 */
export async function editorText(locator: Locator): Promise<string> {
  return locator.evaluate(element =>
    Array.from(element.querySelectorAll('.cm-line'))
      .map(line => line.textContent ?? '')
      .join('\n'),
  )
}

export async function expectEditorText(locator: Locator, expected: string | RegExp, timeout = 5000) {
  await expect.poll(async () => {
    const text = await editorText(locator)
    return typeof expected === 'string' ? text === expected : expected.test(text)
  }, { timeout }).toBe(true)
}

/**
 * Fills the start screen's paste box. Only WebKit gets more than one attempt:
 * driven by Playwright, it sometimes drops text inserted right after the page loads.
 */
export async function fillPasteBox(page: Page, source: string) {
  const box = page.getByLabel('Paste text')
  await box.fill(source)
  if (!await page.evaluate(() => navigator.userAgent.includes('Version/'))) return
  await expect(async () => {
    if (await box.inputValue() !== source) await box.fill(source)
    await expect(box).toHaveValue(source, { timeout: 500 })
  }).toPass({ timeout: 15_000 })
}
