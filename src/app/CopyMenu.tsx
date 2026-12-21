import { Menu } from '@base-ui/react/menu'
import { useEffect, useRef, useState } from 'react'
import { collectCopyForAiText } from '../core/agents'
import { locateFrontmatter } from '../core/frontmatter/parse'
import { markdownToHtml } from '../core/markdown'
import type { StorageProvider } from '../core/storage'
import type { WorkspaceFile } from '../core/workspace'
import { ChevronDown } from './icons'
import { PasteFromAiDialog } from './PasteFromAiDialog'
import type { ReplaceResult } from './useDocument'

async function writePlainText(text: string) {
  if (!navigator.clipboard?.writeText) throw new Error('The clipboard is not available in this browser.')
  await navigator.clipboard.writeText(text)
}

async function writeRichText(html: string, plain: string) {
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        }),
      ])
      return
    } catch {
      // Browsers without rich clipboard support fall back to plain text.
    }
  }
  await writePlainText(plain)
}

/** Plain-text rendering of an HTML fragment, using the browser's own layout. */
function htmlToPlainText(html: string): string {
  const container = document.createElement('div')
  container.innerHTML = html
  container.style.position = 'fixed'
  container.style.left = '-10000px'
  container.style.top = '0'
  container.style.visibility = 'hidden'
  container.style.pointerEvents = 'none'
  document.body.append(container)
  const text = (container.innerText || container.textContent || '').replace(/\n{3,}/g, '\n\n').trim()
  container.remove()
  return text
}

function formattedTextParts(source: string, path: string) {
  const filename = path.slice(path.lastIndexOf('/') + 1)
  const region = locateFrontmatter(source, [], filename)
  const html = markdownToHtml(region.bodyText)
  const plain = htmlToPlainText(html) || region.bodyText.trim()
  return { html, plain }
}

/** The Copy menu next to Download: clipboard exports and "Paste from AI". */
export function CopyMenu({ provider, files, path, source, onReplace }: {
  provider: StorageProvider
  files: readonly WorkspaceFile[]
  path: string
  source: string
  onReplace: (next: string) => Promise<ReplaceResult>
}) {
  const [pasteOpen, setPasteOpen] = useState(false)
  const [notice, setNotice] = useState<string>()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  function announce(message: string) {
    setNotice(message)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setNotice(undefined), 2600)
  }

  async function run(action: () => Promise<void>, done: string) {
    try {
      await action()
      announce(done)
    } catch (error) {
      announce(error instanceof Error ? `Could not copy: ${error.message}` : 'Could not copy.')
    }
  }

  const copyForAi = () => run(async () => {
    const text = await collectCopyForAiText(provider, files, path, source)
    await writePlainText(text)
  }, 'Copied for AI')

  const copyFormatted = () => run(async () => {
    const { html, plain } = formattedTextParts(source, path)
    await writeRichText(html, plain)
  }, 'Copied formatted text')

  const copyMarkdown = () => run(async () => {
    await writePlainText(source)
  }, 'Copied Markdown')

  return (
    <>
      <span className="topbar-note" role="status">{notice}</span>
      <Menu.Root>
        <Menu.Trigger className="button">
          <span>Copy</span><ChevronDown />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner className="positioner" sideOffset={6} align="end">
            <Menu.Popup className="menu">
              <Menu.Item className="menu-item" onClick={() => void copyForAi()}>Copy for AI</Menu.Item>
              <Menu.Item className="menu-item" onClick={() => void copyFormatted()}>Copy as formatted text</Menu.Item>
              <Menu.Item className="menu-item" onClick={() => void copyMarkdown()}>Copy Markdown</Menu.Item>
              <Menu.Separator className="menu-separator" />
              <Menu.Item className="menu-item" onClick={() => setPasteOpen(true)}>Paste from AI</Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <PasteFromAiDialog
        open={pasteOpen}
        onOpenChange={setPasteOpen}
        provider={provider}
        path={path}
        onReplace={onReplace}
      />
    </>
  )
}
