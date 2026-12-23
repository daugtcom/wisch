import { AxeBuilder } from '@axe-core/playwright'
import { fillPasteBox } from './editor'
import { test as base, expect, type Page } from './test'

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

test.use({ viewport: { width: 1440, height: 900 } })

test.beforeEach(async () => {
  test.setTimeout(60000)
})

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

async function expectNoSeriousViolations(page: Page, label: string) {
  // Wait for fonts and CSS transitions (for example a button fading from disabled to enabled).
  await page.evaluate(() => document.fonts.ready)
  await page.waitForFunction(() =>
    typeof document.getAnimations !== 'function' ||
    document.getAnimations().every(animation => animation.playState !== 'running'),
  )
  // Legacy mode runs axe in the page instead of splitting partial results through a blank page.
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).setLegacyMode(true).analyze()
  const violations = results.violations.map(violation => ({
    id: violation.id,
    impact: violation.impact,
    help: violation.help,
    nodes: violation.nodes.map(node => ({
      target: node.target.join(' '),
      summary: node.failureSummary,
    })),
  }))
  if (violations.length > 0) console.log(`${label} axe violations:\n${JSON.stringify(violations, null, 2)}`)
  const serious = violations.filter(violation => violation.impact === 'serious' || violation.impact === 'critical')
  expect(serious, `${label}: serious or critical accessibility violations`).toEqual([])
}

const SAMPLE = `---
title: Accessibility check
recipient:
  name: Ms Berger
---
# Accessibility check

Dear {{ recipient.name }},

Thank you for your time.
`

async function openEditor(page: Page) {
  await page.goto('/')
  await fillPasteBox(page, SAMPLE)
  await page.getByRole('button', { name: 'Create document' }).click()
  await expect(page).toHaveURL(/\/edit\?/)
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 40000 })
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`${colorScheme} colour scheme`, () => {
    test.use({ colorScheme })

    test('start screen has no serious or critical WCAG violations', async ({ page }) => {
      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Plain text. Proper paperwork.' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Try an example' })).toBeEnabled()
      await page.evaluate(() => document.fonts.ready)
      await expectNoSeriousViolations(page, `start screen (${colorScheme})`)
    })

    test('editor with a document open has no serious or critical WCAG violations', async ({ page }) => {
      await openEditor(page)
      await expectNoSeriousViolations(page, `editor (${colorScheme})`)
    })

    test('settings have no serious or critical WCAG violations', async ({ page }) => {
      await page.goto('/settings?ws=browser')
      await expect(page.getByRole('heading', { name: 'Workspace defaults' })).toBeVisible()
      await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 40000 })
      await expectNoSeriousViolations(page, `settings defaults (${colorScheme})`)
      await page.goto('/settings?ws=browser&tab=themes')
      await expect(page.getByRole('heading', { name: 'Make your own theme' })).toBeVisible()
      await expectNoSeriousViolations(page, `settings themes (${colorScheme})`)
    })
  })
}

interface FocusState {
  tag: string
  name: string
  focusVisible: boolean
  indicator: string
}

/** What has keyboard focus and whether a visible focus indicator is drawn. */
async function focusState(page: Page): Promise<FocusState> {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null
    if (!element || element === document.body) {
      return { tag: 'BODY', name: '', focusVisible: false, indicator: 'none' }
    }
    const style = getComputedStyle(element)
    const outline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0
    let indicator = outline ? `outline ${style.outlineWidth} ${style.outlineStyle}` : ''
    if (!indicator && style.boxShadow !== 'none') indicator = `box-shadow ${style.boxShadow}`
    if (!indicator) {
      const ring = element.closest<HTMLElement>('.paste, .yaml-editor, .dialog-textarea, .cm-editor')
      if (ring) {
        const ringStyle = getComputedStyle(ring)
        if (ringStyle.boxShadow !== 'none') indicator = `ring ${ringStyle.boxShadow}`
        else if (ringStyle.outlineStyle !== 'none' && parseFloat(ringStyle.outlineWidth) > 0) {
          indicator = `ring outline ${ringStyle.outlineWidth}`
        }
      }
    }
    const labelled = 'labels' in element && (element as HTMLInputElement).labels
      ? Array.from((element as HTMLInputElement).labels ?? []).map(label => label.textContent ?? '').join(' ')
      : ''
    const label = element.getAttribute('aria-label') || labelled.trim() || element.textContent?.replace(/\s+/g, ' ').trim() || ''
    return {
      tag: element.tagName,
      name: label.slice(0, 60),
      focusVisible: element.matches(':focus-visible'),
      indicator: indicator || 'none',
    }
  })
}

/**
 * The key for moving to the next control. Safari on macOS skips buttons and
 * links on plain Tab unless the user turns on full keyboard access; Option+Tab
 * is the standard Safari keyboard shortcut for it.
 */
function tabKey(browserName: string) {
  return browserName === 'webkit' ? 'Alt+Tab' : 'Tab'
}

/** Presses Tab until `predicate` holds for the focused element; fails if it never does. */
async function tabTo(
  page: Page,
  key: string,
  label: string,
  predicate: (state: FocusState) => boolean,
  max = 30,
): Promise<FocusState> {
  for (let index = 0; index < max; index++) {
    await page.keyboard.press(key)
    const state = await focusState(page)
    expect(state.tag, `${label}: focus left the page at step ${index}`).not.toBe('BODY')
    if (predicate(state)) {
      expect(state.focusVisible, `${label}: keyboard focus is not :focus-visible`).toBe(true)
      expect(state.indicator, `${label}: no visible focus indicator on ${state.tag} "${state.name}"`).not.toBe('none')
      return state
    }
  }
  throw new Error(`Tab never reached ${label}`)
}

test('keyboard-only walkthrough: start screen, editor, menus and download', async ({ browserName, page }) => {
  const key = tabKey(browserName)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Plain text. Proper paperwork.' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Try an example' })).toBeEnabled()

  // Start screen: Tab to the paste box, type with the keyboard, then create.
  const paste = await tabTo(page, key, 'paste box', state => state.tag === 'TEXTAREA' && state.name.includes('Paste text'))
  expect(paste.focusVisible).toBe(true)
  await page.keyboard.type('# Keyboard letter\n\nDear Alex,\n')
  await expect(page.getByLabel('Paste text')).toHaveValue('# Keyboard letter\n\nDear Alex,\n')
  await expect(page.getByRole('button', { name: 'Create document' })).toBeEnabled()
  await tabTo(page, key, 'Create document', state => state.tag === 'BUTTON' && state.name === 'Create document')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/edit\?/)
  await expect(page.getByRole('heading', { name: 'Keyboard letter' })).toBeVisible()

  // Editor top bar: Tab to Copy, open the menu with the keyboard, move through items and close it.
  await tabTo(page, key, 'Copy menu button', state => state.tag === 'BUTTON' && state.name.startsWith('Copy'))
  await page.keyboard.press('Enter')
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(menu.locator('[data-highlighted]')).toHaveCount(1)
  const highlight = await menu.locator('[data-highlighted]').evaluate(element => {
    const style = getComputedStyle(element)
    return { text: element.textContent?.trim() ?? '', background: style.backgroundColor }
  })
  expect(highlight.text.length).toBeGreaterThan(0)
  expect(highlight.background).not.toBe('rgba(0, 0, 0, 0)')
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  const afterMenu = await focusState(page)
  expect(afterMenu.name.startsWith('Copy')).toBe(true)
  expect(afterMenu.focusVisible).toBe(true)

  // Copy menu again: open Paste from AI with the keyboard, check the dialog keeps focus inside, then Escape.
  await page.keyboard.press('Enter')
  await expect(menu).toBeVisible()
  for (let index = 0; index < 5; index++) {
    if (await menu.locator('[data-highlighted]').filter({ hasText: 'Paste from AI' }).count()) break
    await page.keyboard.press('ArrowDown')
  }
  await expect(menu.locator('[data-highlighted]')).toContainText('Paste from AI')
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Paste from AI' })
  await expect(dialog).toBeVisible()
  // Focus moves in once the dialog has opened.
  await expect(dialog.locator(':focus')).toHaveCount(1)
  for (let index = 0; index < 8; index++) {
    await page.keyboard.press(key)
    const inside = await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))
    expect(inside, `${key} escaped the Paste from AI dialog`).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // Download button is enabled once the preview is ready; reach it by keyboard and press Enter.
  const download = page.getByRole('button', { name: 'Download PDF' })
  await expect(download).toBeEnabled({ timeout: 30000 })
  await tabTo(page, key, 'Download PDF', state => state.tag === 'BUTTON' && state.name === 'Download PDF')
  const downloading = page.waitForEvent('download')
  await page.keyboard.press('Enter')
  const saved = await downloading
  expect(saved.suggestedFilename()).toMatch(/\.pdf$/)
})
