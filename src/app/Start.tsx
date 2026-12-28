import { Link, useNavigate } from '@tanstack/react-router'
import { useId, useRef, useState, useSyncExternalStore } from 'react'
import { isFolderWorkspaceSupported, pickFolderWorkspace } from '../storage'
import { Credit } from './Credit'
import { addStarterTemplates, createDocument, createFromTemplate, ensureExample, readTemplate } from './documents'
import { CreatedIcon, DocumentIcon, FileIcon, FolderIcon, LayoutIcon, ProfileIcon, SettingsIcon, ThemeIcon } from './icons'
import { Preferences, usePreferences, useT, type Language } from './preferences'
import { readRecents, RECENT_LIMIT, type Recent } from './recents'
import { useRecentFolders } from './useRecentFolders'
import { TemplateMenu, type TemplateChoice } from './TemplateMenu'
import { useOpenedWorkspace, useWorkspaceIndex } from './useWorkspace'
import { useNamedHotkey } from './shortcuts'
import { WischMark } from './WischMark'
import { BROWSER_WORKSPACE } from './workspaces'
import { LOCAL_UI } from '../storage/local-ui'

export function Start() {
  const t = useT()
  const { language } = usePreferences()
  const navigate = useNavigate()
  // Not `useWorkspace`: pasting must work before the core and the file list are there.
  const [browser] = useOpenedWorkspace(BROWSER_WORKSPACE)
  const listed = useWorkspaceIndex(browser.status === 'ready' || browser.status === 'private' ? browser.provider : undefined)
  const workspace = listed && 'index' in listed ? listed : undefined
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const documents = readRecents(browser.status === 'ready' ? browser.storageScope : undefined)
  const folders = useRecentFolders()
  const combined = [...documents, ...folders]
  combined.sort((a, b) => b.openedAt - a.openedAt)
  const recents = combined.slice(0, RECENT_LIMIT)
  const pasteId = useId()
  const pasteRef = useRef<HTMLTextAreaElement>(null)
  const hintId = useId()
  const mac = useMac()
  const ready = browser.status === 'ready'
  const unavailable = (!ready && browser.status !== 'private') || busy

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
    const source = await readTemplate(browser.provider, choice.path)
    await open(BROWSER_WORKSPACE, await createFromTemplate(browser.provider, { id: choice.id, source }))
  })
  const starters = () => run(async () => {
    if (browser.status !== 'ready' && browser.status !== 'private') return
    await addStarterTemplates(browser.provider)
    await workspace?.index.refresh()
    setBusy(false)
  })
  const folder = () => run(async () => {
    const picked = await pickFolderWorkspace()
    if (!picked) return setBusy(false)
    await navigate({ to: '/edit', search: { ws: picked.id } })
  })

  useNamedHotkey('Mod+Enter', t('Create document', 'Dokument erstellen'), t('Start', 'Beginnen'), () => {
    if (text.trim() && !unavailable) void paste()
  }, { enabled: Boolean(text.trim()) && !unavailable })
  useNamedHotkey('Mod+K', t('Focus the paste box', 'Textfeld fokussieren'), t('Start', 'Beginnen'), () => pasteRef.current?.focus())
  useNamedHotkey('Mod+Alt+O', t('Open local folder', 'Lokalen Ordner öffnen'), t('Start', 'Beginnen'), () => {
    if (!busy) void folder()
  }, { enabled: isFolderWorkspaceSupported() && !busy })

  const lines = text ? text.split('\n').length : 0

  return (
    <div className="start">
      <header className="start-bar">
        <span className="wordmark"><WischMark />Wisch</span>
        <span className="start-bar-spacer" />
        <Preferences compact workspace={BROWSER_WORKSPACE} />
      </header>
      <div className="start-body">
        <main className="start-main">
          <div className="start-grid">
            <div className="start-head">
              <h1 className="start-title">
                <span>{t('Plain text.', 'Jeder Wisch')}</span> <span className="start-title-turn">{t('Proper paperwork.', 'ein Meisterwerk.')}</span>
              </h1>
              <p className="start-lead">
                {t('Paste Markdown or plain text and Wisch sets it as a PDF, on this device.', 'Markdown oder reinen Text einfügen, und Wisch setzt ihn als PDF, auf diesem Gerät.')}
              </p>
            </div>
            <div className="start-compose">
              {browser.status === 'private' && (
                <p className="start-private" role="status">{t('Private window: documents work but are not saved after you close this tab.', 'Privates Fenster: Dokumente funktionieren, werden aber beim Schließen dieses Tabs nicht gespeichert.')}</p>
              )}
              <form className="paste" onSubmit={event => { event.preventDefault(); if (text.trim()) void paste() }}>
                <label className="paste-label" htmlFor={pasteId}>{t('Paste text', 'Text einfügen')}</label>
                <textarea
                  id={pasteId}
                  ref={pasteRef}
                  className="paste-input"
                  aria-describedby={hintId}
                  value={text}
                  onChange={event => setText(event.target.value)}
                  spellCheck={false}
                  rows={10}
                  placeholder={t('# Offer for Orchard & Co.\n\nDear Ms Berger,\n\nthank you for …', '# Angebot für Orchard & Co.\n\nLiebe Frau Berger,\n\nvielen Dank für …')}
                />
                <div className="paste-footer">
                  <p className="paste-hint" id={hintId}>
                    {t('Markdown works:', 'Markdown funktioniert:')} <code># {t('Heading', 'Überschrift')}</code>, <code>**{t('bold', 'fett')}**</code>, {t('lists and tables.', 'Listen und Tabellen.')}
                  </p>
                  <span className="paste-actions">
                    <span className="paste-keys" aria-hidden="true"><kbd>{mac ? '⌘' : 'Ctrl'}</kbd><kbd>↵</kbd></span>
                    <button className="button" data-variant="primary" type="submit" disabled={!text.trim() || unavailable} aria-keyshortcuts={mac ? 'Meta+Enter' : 'Control+Enter'}>
                      {t('Create document', 'Dokument erstellen')}
                    </button>
                  </span>
                </div>
              </form>
              {error && <p className="start-error" role="alert">{error}</p>}
              {browser.status === 'error' && (
                <p className="start-error" role="alert">{t('This browser does not allow Wisch to store files:', 'Dieser Browser erlaubt Wisch nicht, Dateien zu speichern:')} {browser.message}</p>
              )}
            </div>
            <HowItWorks />
          </div>
        </main>

        <aside className="start-rail">
          <section className="rail-section" aria-labelledby="starts-title">
            <h2 className="rail-title" id="starts-title">{t('Start', 'Beginnen')}</h2>
            <div className="starts" role="group" aria-labelledby="starts-title">
              <div className="start-action">
                <CreatedIcon />
                <TemplateMenu
                  workspace={BROWSER_WORKSPACE}
                  files={workspace?.files ?? []}
                  onChoose={template}
                  onAddStarters={starters}
                  disabled={unavailable || !workspace}
                />
              </div>
              {isFolderWorkspaceSupported() && (
                <div className="start-action">
                  <FolderIcon />
                  <button className="button" type="button" onClick={folder} disabled={busy}>{t('Open local folder', 'Lokalen Ordner öffnen')}</button>
                </div>
              )}
              <div className="start-action">
                <DocumentIcon />
                <button className="button" type="button" onClick={example} disabled={unavailable}>{t('Try an example', 'Beispiel ansehen')}</button>
              </div>
            </div>
          </section>

          <section className="rail-section recents" aria-labelledby="recents-title">
            <div className="rail-head">
              <h2 className="rail-title" id="recents-title">{t('Recent', 'Zuletzt geöffnet')}</h2>
              {recents.length > 0 && <span className="recents-count">{recents.length}</span>}
            </div>
            {recents.length === 0 ? (
              <p className="recents-empty">{t('Documents and folders you open appear here.', 'Geöffnete Dokumente und Ordner erscheinen hier.')}</p>
            ) : (
              <ul className="recents-list">
                {recents.map(item => <RecentRow key={recentKey(item)} item={item} language={language} />)}
              </ul>
            )}
          </section>

          <section className="rail-section rail-settings" aria-label={t('Settings', 'Einstellungen')}>
            <Link className="rail-link" to="/settings" search={{ ws: BROWSER_WORKSPACE }}>
              <SettingsIcon />
              <span>{t('Settings', 'Einstellungen')}</span>
            </Link>
          </section>
        </aside>
      </div>
      <footer className="start-status">
        <span className="start-status-left">
          <span>{browser.status === 'private' ? t('Private window', 'Privates Fenster') : LOCAL_UI && browser.status === 'ready' ? browser.name : t('This browser', 'Dieser Browser')}</span>
          {lines > 0 && (
            <>
              <span className="start-status-divider" aria-hidden="true" />
              <span className="start-status-count">
                {language === 'de'
                  ? `${lines} ${lines === 1 ? 'Zeile' : 'Zeilen'}, ${text.length} Zeichen`
                  : `${lines} ${lines === 1 ? 'line' : 'lines'}, ${text.length} ${text.length === 1 ? 'character' : 'characters'}`}
              </span>
            </>
          )}
        </span>
        <Credit />
      </footer>
    </div>
  )
}

// The prerendered page shows Ctrl; Apple devices switch to ⌘ once hydrated.
const noChange = () => () => {}
const useMac = () => useSyncExternalStore(noChange, () => /Mac|iPhone|iPad/.test(navigator.platform), () => false)

/** The About page's sum in miniature: text you write, plus what you set once, makes the PDF you send. */
function HowItWorks() {
  const t = useT()
  const id = useId()
  return (
    <section className="start-how" aria-labelledby={id}>
      <h2 className="start-how-title" id={id}>{t('What Wisch does', 'Was Wisch macht')}</h2>
      <p className="visually-hidden">
        {t(
          'Plain text you write, plus a profile, a theme and a layout you set once, makes a PDF you send.',
          'Text, den du schreibst, plus Profil, Theme und Layout, einmal eingerichtet, ergibt ein PDF, das du verschickst.',
        )}
      </p>
      <ol className="how-steps" aria-hidden="true">
        <li className="how-step">
          <span className="how-figure">
            <span className="how-source"><span><b>#</b><i /></span><i /><i /><i /></span>
          </span>
          <span className="how-copy">
            <span className="how-term">Text</span>
            <span className="how-note">{t('you write', 'du schreibst')}</span>
          </span>
        </li>
        <li className="how-op" data-op="plus">+</li>
        <li className="how-step">
          <span className="how-figure how-figure-brand"><ProfileIcon /><ThemeIcon /><LayoutIcon /></span>
          <span className="how-copy">
            <span className="how-term">{t('Profile', 'Profil')}, {t('Theme', 'Theme')}, {t('Layout', 'Layout')}</span>
            <span className="how-note">{t('set once', 'einmal eingerichtet')}</span>
          </span>
        </li>
        <li className="how-op" data-op="equals">=</li>
        <li className="how-step">
          <span className="how-figure">
            <span className="how-paper"><i /><b /><i /><i /><i /></span>
          </span>
          <span className="how-copy">
            <span className="how-term">PDF</span>
            <span className="how-note">{t('you send', 'du verschickst')}</span>
          </span>
        </li>
      </ol>
      <Link className="start-how-link" to="/about">
        {t('How Wisch works', 'So funktioniert Wisch')}
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 8h10M9 4l4 4-4 4" />
        </svg>
      </Link>
    </section>
  )
}

function recentKey(item: Recent) {
  return item.kind === 'document' ? `${item.workspace}:${item.path}` : item.workspace
}

function RecentRow({ item, language }: { item: Recent; language: Language }) {
  const t = useT()
  const search = item.kind === 'document' ? { ws: item.workspace, doc: item.path } : { ws: item.workspace }
  return (
    <li>
      <Link className="recent" to="/edit" search={search}>
        <span className="recent-icon">{item.kind === 'document' ? <FileIcon /> : <FolderIcon />}</span>
        <span className="recent-name">{item.kind === 'document' ? item.label : item.workspaceName}</span>
        <span className="recent-where">
          {item.kind === 'document' ? `${item.path}, ${item.workspaceName === 'This browser' ? t('This browser', 'Dieser Browser') : item.workspaceName}` : t('Folder', 'Ordner')}
        </span>
        <time className="recent-when" dateTime={new Date(item.openedAt).toISOString()}>{ago(item.openedAt, language)}</time>
      </Link>
    </li>
  )
}

function ago(time: number, language: Language) {
  const relative = new Intl.RelativeTimeFormat(language, { numeric: 'auto' })
  const minutes = Math.round((time - Date.now()) / 60000)
  if (minutes > -1) return language === 'de' ? 'gerade eben' : 'just now'
  if (minutes > -60) return relative.format(minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (hours > -24) return relative.format(hours, 'hour')
  const days = Math.round(hours / 24)
  if (days > -30) return relative.format(days, 'day')
  const locale = language === 'de' ? 'de-AT' : language === 'fr' ? 'fr-FR' : language === 'es' ? 'es-ES' : language === 'it' ? 'it-IT' : 'en-GB'
  return new Date(time).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
}
