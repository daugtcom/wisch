import { Link, useNavigate } from '@tanstack/react-router'
import { useId, useState } from 'react'
import { Credit } from './Credit'
import { createDocument, createFromTemplate, ensureExample, readTemplate } from './documents'
import { FileIcon, FolderIcon } from './icons'
import { readRecents, remember, type Recent } from './recents'
import { TemplateMenu, type TemplateChoice } from './TemplateMenu'
import { useWorkspace } from './useWorkspace'
import { BROWSER_WORKSPACE, canOpenFolders, pickFolder } from './workspaces'

export function Start() {
  const navigate = useNavigate()
  const browser = useWorkspace(BROWSER_WORKSPACE)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [recents] = useState(readRecents)
  const pasteId = useId()
  const hintId = useId()

  const ready = browser.status === 'ready'

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError(undefined)
    try {
      await action()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
      setBusy(false)
    }
  }

  function open(workspace: string, path: string) {
    return navigate({ to: '/edit', search: { ws: workspace, doc: path } })
  }

  const paste = () => run(async () => {
    if (browser.status !== 'ready' && browser.status !== 'private') return
    await open(BROWSER_WORKSPACE, await createDocument(browser.provider, text))
  })

  const example = () => run(async () => {
    if (browser.status !== 'ready' && browser.status !== 'private') return
    await open(BROWSER_WORKSPACE, await ensureExample(browser.provider))
  })

  const template = (choice: TemplateChoice) => run(async () => {
    if (browser.status !== 'ready' && browser.status !== 'private') return
    const source = choice.kind === 'bundled' ? choice.source : await readTemplate(browser.provider, choice.path)
    await open(BROWSER_WORKSPACE, await createFromTemplate(browser.provider, { id: choice.id, source }))
  })

  const folder = () => run(async () => {
    const picked = await pickFolder()
    if (!picked) return setBusy(false)
    remember({ kind: 'folder', workspace: picked.id, workspaceName: picked.name, openedAt: Date.now() })
    await navigate({ to: '/edit', search: { ws: picked.id } })
  })

  return (
    <div className="start">
      <header className="start-header">
        <span className="wordmark">Wisch<span className="wordmark-dot" aria-hidden="true">.</span></span>
        <span className="start-gloss">Austrian, for a piece of paperwork.</span>
      </header>
      <main className="start-main">
        <h1 className="start-title">Plain text.<br />Proper paperwork.</h1>
        <p className="start-lead">
          Paste Markdown or plain text and Wisch sets it as a PDF. Everything stays on this device: in this
          browser, or in a folder you choose.
        </p>

        {browser.status === 'private' && (
          <p className="start-private" role="status">
            Private window: documents work but are not saved after you close this tab.
          </p>
        )}

        <form
          className="paste"
          onSubmit={event => {
            event.preventDefault()
            if (text.trim()) void paste()
          }}
        >
          <label className="paste-label" htmlFor={pasteId}>Paste text</label>
          <textarea
            id={pasteId}
            className="paste-input"
            aria-describedby={hintId}
            value={text}
            onChange={event => setText(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && text.trim()) {
                event.preventDefault()
                void paste()
              }
            }}
            spellCheck={false}
            rows={7}
            placeholder={'# Offer for Orchard & Co.\n\nDear Ms Berger,\n\nthank you for …'}
          />
          <div className="paste-footer">
            <p className="paste-hint" id={hintId}>
              Markdown works: <code># Heading</code>, <code>**bold**</code>, lists and tables.
            </p>
            <button className="button" data-variant="primary" type="submit" disabled={!text.trim() || (!ready && browser.status !== 'private') || busy}>
              Create document
            </button>
          </div>
        </form>

        <div className="starts" role="group" aria-label="Other ways to start">
          <TemplateMenu files={ready ? browser.files : []} onChoose={template} disabled={(!ready && browser.status !== 'private') || busy} />
          {canOpenFolders() && (
            <button className="button" type="button" onClick={folder} disabled={busy}>
              Open folder
            </button>
          )}
          <button className="button" type="button" onClick={example} disabled={(!ready && browser.status !== 'private') || busy}>
            Try an example
          </button>
        </div>
        {error && <p className="start-error" role="alert">{error}</p>}
        {browser.status === 'error' && (
          <p className="start-error" role="alert">This browser does not allow Wisch to store files: {browser.message}</p>
        )}

        <section className="recents" aria-labelledby="recents-title">
          <h2 className="recents-title" id="recents-title">Recent</h2>
          {recents.length === 0 ? (
            <p className="recents-empty">Documents and folders you open appear here.</p>
          ) : (
            <ul className="recents-list">
              {recents.map(item => <RecentRow key={recentKey(item)} item={item} />)}
            </ul>
          )}
        </section>
      </main>
      <footer className="start-footer">
        <Credit />
        <span className="start-footer-note">Local. No account.</span>
      </footer>
    </div>
  )
}

function recentKey(item: Recent) {
  return item.kind === 'document' ? `${item.workspace}:${item.path}` : item.workspace
}

function RecentRow({ item }: { item: Recent }) {
  const search = item.kind === 'document' ? { ws: item.workspace, doc: item.path } : { ws: item.workspace }
  return (
    <li>
      <Link className="recent" to="/edit" search={search}>
        <span className="recent-icon">{item.kind === 'document' ? <FileIcon /> : <FolderIcon />}</span>
        <span className="recent-name">{item.kind === 'document' ? item.label : item.workspaceName}</span>
        <span className="recent-where">
          {item.kind === 'document' ? `${item.path} · ${item.workspaceName}` : 'Folder'}
        </span>
        <time className="recent-when" dateTime={new Date(item.openedAt).toISOString()}>{ago(item.openedAt)}</time>
      </Link>
    </li>
  )
}

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

function ago(time: number) {
  const minutes = Math.round((time - Date.now()) / 60000)
  if (minutes > -1) return 'just now'
  if (minutes > -60) return relative.format(minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (hours > -24) return relative.format(hours, 'hour')
  const days = Math.round(hours / 24)
  if (days > -30) return relative.format(days, 'day')
  return new Date(time).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}
