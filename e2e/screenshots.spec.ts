import { expect, test } from './test'
import { expectEditorText, sourceEditor } from './editor'

// Design review captures, not assertions: SCREENSHOTS=1 npm run test:e2e -- screenshots
test.skip(!process.env.SCREENSHOTS, 'Set SCREENSHOTS=1 to capture review screenshots.')

const out = '.impeccable/review'

const fieldsLayout = `// ---
// fields:
//   title: { type: string, required: true, label: Title, help: Used in files and the top bar. }
//   recipient.name: { type: string, required: true, label: Name }
//   due: { type: date, required: true, label: Due date }
//   express: { type: boolean, default: false, label: Express }
//   items:
//     type: list
//     required: true
//     of:
//       description: { type: string, required: true }
//       quantity: { type: number, required: true }
//   intro: { type: text, label: Intro, help: Shown below the heading. }
// ---
#set page(margin: 20mm)
`

const fieldsSample = `---
title: Offer for Orchard & Co.
layout: invoice
theme: modern
recipient:
  name: ""
due: ""
items:
  - description: Website relaunch
    quantity: 1
express: false
priority: 3
---

# Offer for Orchard & Co.

Dear Ms Berger,

thank you for the conversation last week. Here is our offer for relaunching the Orchard & Co. website.

## Price

| Item | Amount |
|---|--:|
| Design | EUR 4,000 |
| Build | EUR 6,400 |
| **Total** | **EUR 10,400** |

Kind regards,

Sam Novak
`

const editorSample = `---
title: Offer for Orchard & Co.
recipient:
  name:
currency: EUR
total: 12000
---

# Offer

Dear {{ recipient.name }},

We are pleased to offer the following:

{% if total %}Total: {{ total | money }}{% endif %}

::pagebreak

:::signatures
::signature{party="Orchard & Co." name="Alex Berger" role="Managing Director"}
:::

See [](#terms) for details.
`

const brandProfile = JSON.stringify({
  name: 'Daugt GmbH',
  address: 'Hauptstraße 1\n1010 Wien',
  email: 'hello@daugt.com',
  phone: '+43 1 555 0100',
  website: 'daugt.com',
  registration: 'FN 123456a',
  vat_id: 'ATU12345678',
  signatories: [{ name: 'Sam Novak', role: 'Managing Director' }],
})

const brandTheme = JSON.stringify({
  name: 'Daugt',
  logo: 'logo.svg',
  colors: { text: '#1f2937', accent: '#165949', muted: '#6b7280' },
  fonts: { body: 'Atkinson Hyperlegible', heading: 'Atkinson Hyperlegible' },
  sizes: { body: 11, small: 9, h1: 24, h2: 16, h3: 13 },
  spacing: { paragraph: 3, margin: { top: 22, right: 22, bottom: 22, left: 22 } },
})

const brandLogo = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="32" viewBox="0 0 120 32"><rect x="0" y="6" width="20" height="20" rx="3" fill="#263a2b"/><rect x="28" y="11" width="64" height="10" rx="2" fill="#263a2b"/></svg>'

for (const width of [1440, 390]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`capture brand ${width} ${colorScheme}`, async ({ page }) => {
      const phone = width < 700
      await page.setViewportSize({ width, height: phone ? 844 : 900 })
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.goto('/')
      await page.evaluate(async ({ profile, theme, logo }) => {
        const root = await navigator.storage.getDirectory()
        const workspaces = await root.getDirectoryHandle('workspaces', { create: true })
        const workspace = await workspaces.getDirectoryHandle('default', { create: true })
        const write = async (path: string, content: string) => {
          const parts = path.split('/')
          let folder = workspace
          for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part, { create: true })
          const file = await folder.getFileHandle(parts.at(-1)!, { create: true })
          const writable = await file.createWritable()
          await writable.write(content)
          await writable.close()
        }
        await write('profiles/daugt.json', profile)
        await write('themes/brand/theme.json', theme)
        await write('themes/brand/logo.svg', logo)
      }, { profile: brandProfile, theme: brandTheme, logo: brandLogo })
      await page.goto('/settings?ws=browser&tab=themes&id=brand')
      if (phone) await page.getByRole('tab', { name: 'Preview' }).click()
      await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(500)
      await page.screenshot({ path: `${out}/brand-${width}-${colorScheme}.png` })

      await page.goto('/settings?ws=browser')
      await expect(page.getByRole('heading', { name: 'Workspace defaults' })).toBeVisible()
      if (!phone) await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })
      await page.waitForTimeout(500)
      await page.screenshot({ path: `${out}/settings-${width}-${colorScheme}.png` })
    })
  }
}

for (const width of [1440, 390]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`capture ${width} ${colorScheme}`, async ({ page }) => {
      const phone = width < 700
      await page.setViewportSize({ width, height: phone ? 844 : 900 })
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      const name = (screen: string) => `${out}/${screen}-${width}-${colorScheme}.png`

      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Plain text. Proper paperwork.' })).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: name('start'), fullPage: true })

      await page.getByRole('button', { name: 'Try an example' }).click()
      if (phone) await page.getByRole('tab', { name: 'Preview' }).click()
      await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })
      await expect(page.getByText('Saved', { exact: true })).toBeVisible()
      await page.screenshot({ path: name(phone ? 'preview' : 'workbench') })
      if (phone) {
        await page.getByRole('tab', { name: 'Edit' }).click()
        await page.waitForTimeout(300)
        await page.screenshot({ path: name('edit') })
        await page.getByRole('tab', { name: 'Fields' }).click()
        await page.waitForTimeout(300)
        await page.screenshot({ path: name('fields') })
        await page.getByRole('button', { name: 'Files' }).click()
        await page.waitForTimeout(300)
        await page.screenshot({ path: name('files') })
        await page.keyboard.press('Escape')
      } else {
        await page.getByRole('button', { name: 'This browser' }).click()
        await page.waitForTimeout(200)
        await page.screenshot({ path: name('workspace-menu') })
        await page.keyboard.press('Escape')
      }

      // A problem appears in the status bar.
      if (phone) await page.getByRole('tab', { name: 'Edit' }).click()
      const source = sourceEditor(page)
      await source.press('ControlOrMeta+End')
      await source.pressSequentially('\n\n::unknown\n')
      await expect(page.getByText('1 problem')).toBeVisible()
      await page.screenshot({ path: name('problem') })

      await page.goto('/start')
      await expect(page.getByRole('heading', { name: 'Recent' })).toBeVisible()
      await page.screenshot({ path: name('start-recents'), fullPage: true })

      if (colorScheme === 'light') {
        await page.goto('/')
        if (phone) await page.getByRole('tab', { name: 'Preview' }).click()
        await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 30000 })
        await page.screenshot({ path: `${out}/${phone ? 'mobile' : 'desktop'}.png` })
      }

      // Code editor with YAML, Markdown, Liquid, directives, blank placeholder and inline problems.
      await page.goto('/start')
      await page.getByLabel('Paste text').fill(editorSample)
      await page.getByRole('button', { name: 'Create document' }).click()
      await expect(page).toHaveURL(/\/edit\?/)
      if (phone) await page.getByRole('tab', { name: 'Edit' }).click()
      await expect(page.locator('.cm-placeholder-blank')).toBeVisible()
      await expect(page.locator('.cm-lint-marker-error').first()).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(200)
      await page.screenshot({ path: name('editor') })

      // The problems list opened from the status bar count.
      await expect(page.getByRole('button', { name: '2 problems', exact: true })).toBeVisible()
      await page.getByRole('button', { name: '2 problems', exact: true }).click()
      await expect(page.getByRole('dialog', { name: 'Problems' })).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(200)
      await page.screenshot({ path: name('problems') })
      await page.keyboard.press('Escape')

      // Fields form with declared fields, pickers, a required hint and a list.
      await page.evaluate(async layout => {
        const root = await navigator.storage.getDirectory()
        const workspaces = await root.getDirectoryHandle('workspaces', { create: true })
        const workspace = await workspaces.getDirectoryHandle('default', { create: true })
        const layouts = await workspace.getDirectoryHandle('layouts', { create: true })
        const file = await layouts.getFileHandle('invoice.typ', { create: true })
        const writable = await file.createWritable()
        await writable.write(layout)
        await writable.close()
      }, fieldsLayout)
      await page.goto('/start')
      await page.getByLabel('Paste text').fill(fieldsSample)
      await page.getByRole('button', { name: 'Create document' }).click()
      await expect(page).toHaveURL(/\/edit\?/)
      if (phone) await page.getByRole('tab', { name: 'Fields' }).click()
      await expect(page.getByText('Shown below the heading.')).toBeAttached()
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(300)
      await page.screenshot({ path: name('fields') })
    })
  }
}

for (const width of [1440, 390]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`capture history ${width} ${colorScheme}`, async ({ page }) => {
      const phone = width < 700
      await page.setViewportSize({ width, height: phone ? 844 : 900 })
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      const source = [
        '---',
        'title: Offer for Orchard & Co.',
        'recipient:',
        '  name: Ms Berger',
        'term_months: 12',
        '---',
        '',
        '# Offer for Orchard & Co.',
        '',
        'Dear Ms Berger,',
        '',
        'thank you for the conversation last week. Here is our offer for relaunching the website.',
        '',
      ].join('\n')

      await page.goto('/')
      await page.getByLabel('Paste text').fill(source)
      await page.getByRole('button', { name: 'Create document' }).click()
      await expect(page).toHaveURL(/\/edit\?/)
      if (phone) await page.getByRole('tab', { name: 'Edit' }).click()
      const editor = sourceEditor(page)
      await expectEditorText(editor, source)

      await page.getByRole('button', { name: 'History' }).click()
      const panel = page.getByRole('dialog', { name: 'History' })
      await expect(panel).toBeVisible()
      await panel.getByRole('button', { name: 'Save version' }).click()
      await panel.getByLabel('Version name').fill('v1 — Before sending')
      await panel.getByRole('button', { name: 'Save version' }).click()
      await expect(panel.getByRole('list', { name: 'Versions' })).toContainText('v1 — Before sending')
      await page.keyboard.press('Escape')
      await expect(panel).toBeHidden()

      const edited = source
        .replace('term_months: 12', 'term_months: 24')
        .replace('Here is our offer for relaunching the website.', 'Here is our revised offer for rebuilding the website.')
      await editor.click()
      await editor.press('ControlOrMeta+A')
      await page.keyboard.type(edited)
      await expectEditorText(editor, edited)

      await page.getByRole('button', { name: 'History' }).click()
      await expect(panel).toBeVisible()
      await panel.getByRole('button', { name: 'Compare with current: v1 — Before sending' }).click()
      await expect(panel.locator('.history-compare-title')).toHaveText('v1 — Before sending → Current')
      await expect(panel.locator('.history-diff')).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(300)
      await page.screenshot({ path: `${out}/history-${width}-${colorScheme}.png` })
    })
  }
}
