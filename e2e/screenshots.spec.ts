import { expect, test } from '@playwright/test'
import { sourceEditor } from './editor'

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
      await expect(page.getByRole('img', { name: 'passt: no problems' })).toBeVisible()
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

      // A problem replaces the stamp.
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
