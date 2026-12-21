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
