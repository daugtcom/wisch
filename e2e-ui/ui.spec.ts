import { chmod, mkdtemp, readdir, readFile, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { startUi } from '../scripts/ui-server'

// The binary with the web app embedded: `mise run build:wisch`.
const binary = process.env.WISCH_BIN ?? 'target/release/wisch'

test('edits a document of a real folder, without anything from elsewhere', async ({ page }) => {
  const ui = await startUi(binary, ['my letter.md'], folder =>
    writeFile(join(folder, 'my letter.md'), '# Letter from disk\n\nFirst line.\n'))
  const foreign: string[] = []
  const violations: string[] = []
  page.on('request', request => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith(`${ui.origin}/`)) foreign.push(request.url())
  })
  page.on('console', message => {
    if (/content.security.policy/i.test(message.text())) violations.push(message.text())
  })

  try {
    await page.goto(ui.url)
    const editor = page.locator('.cm-content').first()
    await expect(editor).toContainText('First line.')
    // The token leaves the address bar and survives a reload.
    expect(page.url()).not.toContain(ui.token)
    await page.reload()
    await expect(editor).toContainText('First line.')
    // The engine renders the page from the folder's file.
    await expect(page.locator('canvas').first()).toBeVisible()
    // Looking changes nothing in the folder.
    expect(await readdir(ui.folder)).toEqual(['my letter.md'])

    await writeFile(join(ui.folder, 'my letter.md'), '# Letter from disk\n\nChanged by an agent.\n')
    await expect(editor).toContainText('Changed by an agent.')

    await editor.getByText('Changed by an agent.').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Typed in the browser.')
    await expect.poll(() => readFile(join(ui.folder, 'my letter.md'), 'utf8')).toContain('Typed in the browser.')

    expect(foreign).toEqual([])
    expect(violations).toEqual([])
  } finally {
    expect(await ui.stop()).toBe(0)
  }
})

test('the printed address works once, and reloading the tab keeps working', async ({ browser }) => {
  const ui = await startUi(binary, ['a.md'], folder => writeFile(join(folder, 'a.md'), 'Only for the first tab.\n'))
  const first = await browser.newContext()
  const second = await browser.newContext()
  try {
    const page = await first.newPage()
    await page.goto(ui.url)
    const editor = page.locator('.cm-content').first()
    await expect(editor).toContainText('Only for the first tab.')
    await page.reload()
    await expect(editor).toContainText('Only for the first tab.')

    const replay = await second.newPage()
    await replay.goto(ui.url)
    await expect(replay.getByRole('heading', { name: 'This tab has no access to the folder' })).toBeVisible()
    await replay.goto(`${ui.origin}/`)
    await expect(replay.getByText('wisch ui', { exact: false })).toBeVisible()
  } finally {
    await first.close()
    await second.close()
    await ui.stop()
  }
})

test('keeps drafts and recents with their folder when another is served on the same port', async ({ page }) => {
  const source = (name: string) => (folder: string) => writeFile(join(folder, 'letter.md'), `Text of ${name}.\n`)
  const a = await startUi(binary, ['letter.md'], source('A'))
  const editor = page.locator('.cm-content').first()
  await page.goto(a.url)
  await expect(editor).toContainText('Text of A.')
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.endsWith(':recents')).length)).toBe(1)
  // With the server gone the edit cannot be saved, so it stays a draft.
  await a.stop({ keep: true })
  await editor.getByText('Text of A.').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' Draft of A.')
  await expect.poll(() => page.evaluate(() => Object.values(localStorage).join())).toContain('Draft of A.')

  const b = await startUi(binary, ['letter.md', '--port', a.port], source('B'), { base: a.base, name: 'b' })
  try {
    // The same tab, and an address that differs only after the `#`.
    expect(b.url.split('#')[0]).toBe(a.url.split('#')[0])
    await page.goto(b.url)
    await expect(editor).toContainText('Text of B.')
    expect(page.url()).not.toContain('token=')
    await page.waitForTimeout(2500)
    await expect(editor).not.toContainText('Draft of A.')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await readFile(join(b.folder, 'letter.md'), 'utf8')).toBe('Text of B.\n')
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.endsWith(':recents')).length)).toBe(2)
    await page.goto(`${b.origin}/start`)
    await expect(page.getByRole('region', { name: 'Recent' }).getByRole('link')).toHaveCount(1)
  } finally {
    await b.stop({ keep: true })
  }

  const again = await startUi(binary, ['letter.md', '--port', a.port], undefined, { base: a.base })
  try {
    await page.goto(again.url)
    await expect(page.getByRole('dialog')).toContainText('Draft of A.')
    expect(await readFile(join(again.folder, 'letter.md'), 'utf8')).toBe('Text of A.\n')
    expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.endsWith(':recents')).length)).toBe(2)
  } finally {
    await again.stop()
  }
})

test('says why a too large document does not open', async ({ page }) => {
  const ui = await startUi(binary, ['big.md'], async folder => {
    await writeFile(join(folder, 'big.md'), '')
    await truncate(join(folder, 'big.md'), 64 * 1024 * 1024 + 1)
  })
  try {
    await page.goto(ui.url)
    await expect(page.getByRole('alert')).toContainText('big.md is larger than 64 MiB')
  } finally {
    await ui.stop()
  }
})

test('the page handed to the browser leads into the app', async ({ page }) => {
  test.skip(process.platform === 'win32', 'needs a shell script as the opener')
  const bin = await mkdtemp(join(tmpdir(), 'wisch-opener-'))
  for (const name of ['open', 'xdg-open']) {
    await writeFile(join(bin, name), `#!/bin/sh\nprintf %s "$1" > '${bin}/opened'\n`)
    await chmod(join(bin, name), 0o755)
  }
  const ui = await startUi(binary, ['a.md'], folder => writeFile(join(folder, 'a.md'), 'Through the file.\n'), undefined, { path: bin })
  try {
    let handed = ''
    await expect.poll(async () => handed = await readFile(join(bin, 'opened'), 'utf8').catch(() => '')).toContain('file://')
    expect(handed).not.toContain(ui.token)
    await page.goto(handed)
    await expect(page.locator('.cm-content').first()).toContainText('Through the file.')
    expect(page.url().startsWith(`${ui.origin}/edit`)).toBe(true)
    expect(page.url()).not.toContain('token')
  } finally {
    await ui.stop()
    await rm(bin, { recursive: true, force: true })
  }
})
