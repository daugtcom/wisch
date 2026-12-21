import { Dialog } from '@base-ui/react/dialog'
import { Tabs } from '@base-ui/react/tabs'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { parseLayoutFields, type LayoutField } from '../core/layouts'
import { readText, type StorageProvider } from '../core/storage'
import type { WorkspaceFile, WorkspaceIndex } from '../core/workspace'
import { CopyMenu } from './CopyMenu'
import { createDocument } from './documents'
import { CodeEditor, type CodeEditorHandle } from './editor/CodeEditor'
import { changedRange } from './editor/diagnostics'
import { Fields } from './Fields'
import { FilesPane } from './FilesPane'
import { DownloadIcon, ListIcon, SheetMark } from './icons'
import { analyzeDocument } from './preview-source'
import { forgetDocument, remember } from './recents'
import { StatusBar } from './StatusBar'
import { useDocument, type ReplaceResult } from './useDocument'
import { usePreview, type PreviewState } from './usePreview'
import { useWorkspace } from './useWorkspace'

const PHONE = '(max-width: 760px)'

function useMediaQuery(query: string) {
  return useSyncExternalStore(
    notify => {
      const list = matchMedia(query)
      list.addEventListener('change', notify)
      return () => list.removeEventListener('change', notify)
    },
    () => matchMedia(query).matches,
  )
}

/** Follows `value` after it has been stable for `delay` ms; the first value arrives immediately. */
function useDebouncedValue<T>(value: T | undefined, delay: number): T | undefined {
  const [debounced, setDebounced] = useState<T | undefined>(value)
  const previous = useRef(value)
  useEffect(() => {
    if (Object.is(value, previous.current)) return
    previous.current = value
    if (debounced === undefined) {
      setDebounced(value)
      return
    }
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay, debounced])
  return debounced
}

/** The main screen: files | fields and editor | preview, with the status bar below. */
export function Workbench({ ws, doc }: { ws: string; doc?: string }) {
  const workspace = useWorkspace(ws)
  if (workspace.status === 'ready') {
    return <Ready workspace={ws} name={workspace.name} provider={workspace.provider} files={workspace.files} index={workspace.index} doc={doc} />
  }
  return (
    <Frame>
      <div className="notice">
        {workspace.status === 'loading' && <p className="notice-text">Opening workspace…</p>}
        {workspace.status === 'needs-permission' && (
          <>
            <h1 className="notice-title">Allow access to “{workspace.name}”</h1>
            <p className="notice-text">The browser asks again after a restart before Wisch may read and save files in this folder.</p>
            <button className="button" data-variant="primary" type="button" onClick={workspace.grant}>Allow access</button>
          </>
        )}
        {workspace.status === 'missing' && (
          <>
            <h1 className="notice-title">This workspace is not available</h1>
            <p className="notice-text">Wisch no longer knows this folder. Open it again from the start screen.</p>
            <Link className="button" to="/start">Start screen</Link>
          </>
        )}
        {workspace.status === 'error' && (
          <>
            <h1 className="notice-title">The workspace could not be opened</h1>
            <p className="notice-text">{workspace.message}</p>
            <Link className="button" to="/start">Start screen</Link>
          </>
        )}
      </div>
    </Frame>
  )
}

function Frame({ title, actions, children }: { title?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="workbench">
      <header className="topbar">
        <Link className="wordmark" to="/start" title="Start screen">Wisch<span className="wordmark-dot" aria-hidden="true">.</span></Link>
        {title && <h1 className="doc-title">{title}</h1>}
        <div className="topbar-actions">{actions}</div>
      </header>
      {children}
    </div>
  )
}

function Ready({ workspace, name, provider, files, index, doc }: {
  workspace: string
  name: string
  provider: StorageProvider
  files: readonly WorkspaceFile[]
  index: WorkspaceIndex
  doc?: string
}) {
  const navigate = useNavigate()
  const phone = useMediaQuery(PHONE)
  const [filesOpen, setFilesOpen] = useState(false)

  async function newDocument() {
    const path = await createDocument(provider, '# Untitled\n\n', 'Untitled.md')
    setFilesOpen(false)
    await navigate({ to: '/edit', search: { ws: workspace, doc: path } })
  }

  const filesPane = (
    <FilesPane
      workspace={workspace}
      workspaceName={name}
      provider={provider}
      files={files}
      current={doc}
      onNewDocument={() => void newDocument()}
      onOpen={() => setFilesOpen(false)}
    />
  )

  const filesButton = phone && (
    <Dialog.Root open={filesOpen} onOpenChange={setFilesOpen}>
      <Dialog.Trigger className="button" data-variant="quiet"><ListIcon /> Files</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-backdrop" />
        <Dialog.Popup className="sheet">
          <Dialog.Title className="visually-hidden">Files</Dialog.Title>
          {filesPane}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )

  if (!doc) {
    return (
      <Frame actions={filesButton}>
        <div className="layout" data-phone={phone ? '' : undefined}>
          {!phone && <aside className="pane pane-files">{filesPane}</aside>}
          <div className="notice">
            <span className="notice-mark" aria-hidden="true"><SheetMark /></span>
            <h1 className="notice-title">No document open</h1>
            <p className="notice-text">Choose a document in Files, or start a new one.</p>
            <button className="button" data-variant="primary" type="button" onClick={() => void newDocument()}>New document</button>
          </div>
        </div>
        <StatusBar />
      </Frame>
    )
  }

  return (
    <Document
      key={`${workspace}:${doc}`}
      workspace={workspace}
      workspaceName={name}
      provider={provider}
      files={files}
      index={index}
      path={doc}
      phone={phone}
      filesPane={filesPane}
      filesButton={filesButton}
    />
  )
}

function Document({ workspace, workspaceName, provider, files, index, path, phone, filesPane, filesButton }: {
  workspace: string
  workspaceName: string
  provider: StorageProvider
  files: readonly WorkspaceFile[]
  index: WorkspaceIndex
  path: string
  phone: boolean
  filesPane: ReactNode
  filesButton: ReactNode
}) {
  const { state, edit, replace } = useDocument(provider, path)
  const text = state.status === 'ready' ? state.text : undefined
  // Diagnostics and preview conversion wait for a pause in typing so large
  // documents stay responsive; the editor itself updates synchronously.
  const analysisText = useDebouncedValue(text, 300)
  const analyzed = useMemo(
    () => analysisText === undefined
      ? undefined
      : analyzeDocument(analysisText, path, { locale: typeof navigator === 'undefined' ? 'en' : navigator.language }),
    [analysisText, path],
  )
  const { container, state: preview } = usePreview(analyzed?.typst)

  // The form comes from the layout's field declaration when that layout is a
  // file in the workspace. Built-in layouts have no declaration yet.
  const layoutId = typeof analyzed?.fields.layout === 'string'
    ? analyzed.fields.layout
    : index.settings?.layout ?? 'plain'
  const resolvedLayout = index.resolve('layout', layoutId)
  const layoutPath = 'severity' in resolvedLayout ? undefined : resolvedLayout.path
  const [layoutFields, setLayoutFields] = useState<Record<string, LayoutField>>({})
  const [layoutErrors, setLayoutErrors] = useState<readonly string[]>([])
  useEffect(() => {
    if (!layoutPath) {
      setLayoutFields({})
      setLayoutErrors([])
      return
    }
    let cancelled = false
    const load = async () => {
      const result = await readText(provider, layoutPath)
      if (cancelled) return
      if (!result.ok) {
        setLayoutFields({})
        setLayoutErrors([])
        return
      }
      const parsed = parseLayoutFields(result.value.text)
      setLayoutFields(parsed.declaration.fields)
      setLayoutErrors(parsed.diagnostics.map(diagnostic => diagnostic.message))
    }
    void load()
    const stop = index.onChange(() => { void load() })
    return () => {
      cancelled = true
      stop()
    }
  }, [index, provider, layoutPath])
  const [tab, setTab] = useState('edit')
  const editorRef = useRef<CodeEditorHandle>(null)
  const [agentEditRange, setAgentEditRange] = useState<{ from: number; to: number } | null>(null)

  const replaceWithMark = async (next: string): Promise<ReplaceResult> => {
    const before = text
    const result = await replace(next)
    if (result.ok && before !== undefined) setAgentEditRange(changedRange(before, next))
    return result
  }

  const label = analyzed?.label
  useEffect(() => {
    if (label) remember({ kind: 'document', workspace, workspaceName, path, label, openedAt: Date.now() })
  }, [workspace, workspaceName, path, label])
  useEffect(() => {
    if (state.status === 'missing') forgetDocument(workspace, path)
  }, [state.status, workspace, path])

  const problems = analyzed && (preview.status === 'failed'
    ? [...analyzed.problems, { severity: 'error' as const, message: preview.message }]
    : analyzed.problems)

  const actions = (
    <>
      {filesButton}
      {text !== undefined && (
        <CopyMenu
          provider={provider}
          files={files}
          path={path}
          source={text}
          onReplace={replaceWithMark}
        />
      )}
      <DownloadButton preview={preview} label={label ?? 'document'} />
    </>
  )

  if (state.status === 'missing') {
    return (
      <Frame actions={filesButton}>
        <div className="layout" data-phone={phone ? '' : undefined}>
          {!phone && <aside className="pane pane-files">{filesPane}</aside>}
          <div className="notice">
            <h1 className="notice-title">This document no longer exists</h1>
            <p className="notice-text">“{path}” was moved or deleted. Choose another document in Files.</p>
          </div>
        </div>
        <StatusBar />
      </Frame>
    )
  }

  const editor = (
    <CodeEditor
      ref={editorRef}
      value={text ?? ''}
      disabled={text === undefined}
      problems={analyzed?.problems ?? []}
      placeholders={analyzed?.placeholders ?? []}
      analysisText={analysisText}
      agentEditRange={agentEditRange}
      onChange={edit}
    />
  )
  const fields = (
    <Fields
      source={text ?? ''}
      filename={path}
      declared={layoutFields}
      layoutErrors={layoutErrors}
      files={files}
      onChange={edit}
    />
  )
  const pages = <Preview container={container} state={preview} />

  return (
    <Frame title={label} actions={actions}>
      {phone ? (
        <Tabs.Root className="phone-tabs" value={tab} onValueChange={value => setTab(String(value))}>
          <Tabs.List className="tabs" aria-label="View">
            <Tabs.Tab className="tab" value="edit">Edit</Tabs.Tab>
            <Tabs.Tab className="tab" value="fields">Fields</Tabs.Tab>
            <Tabs.Tab className="tab" value="preview">Preview</Tabs.Tab>
            <Tabs.Indicator className="tab-indicator" />
          </Tabs.List>
          <Tabs.Panel className="tab-panel pane-editor" value="edit" keepMounted>{editor}</Tabs.Panel>
          <Tabs.Panel className="tab-panel pane-fields" value="fields" keepMounted>{fields}</Tabs.Panel>
          <Tabs.Panel className="tab-panel pane-preview" value="preview" keepMounted>{pages}</Tabs.Panel>
        </Tabs.Root>
      ) : (
        <div className="layout">
          <aside className="pane pane-files">{filesPane}</aside>
          <div className="pane pane-center">
            <div className="pane-fields">{fields}</div>
            <div className="pane-editor">{editor}</div>
          </div>
          <div className="pane pane-preview">{pages}</div>
        </div>
      )}
      <StatusBar problems={problems} save={state.status === 'ready' ? state.save : undefined} />
    </Frame>
  )
}

function Preview({ container, state }: { container: RefObject<HTMLDivElement | null>; state: PreviewState }) {
  const dark = useMediaQuery('(prefers-color-scheme: dark)')
  // The first sheet settles onto the desk once; later renders just update in place.
  const [entering, setEntering] = useState(true)
  useEffect(() => {
    if (state.status !== 'ready' || !entering) return
    const timer = setTimeout(() => setEntering(false), 380)
    return () => clearTimeout(timer)
  }, [state.status, entering])
  return (
    <section
      className="preview"
      aria-label="PDF preview"
      aria-busy={state.status === 'starting' || state.status === 'rendering'}
      data-paper={dark ? 'dim' : 'paper'}
    >
      <div className="preview-head">
        <h2 className="pane-title">Preview</h2>
        {state.status === 'ready' && (
          <span className="preview-meta">{state.pages === 1 ? '1 page' : `${state.pages} pages`}</span>
        )}
      </div>
      <div className="preview-desk">
        {state.status === 'starting' && (
          <div className="preview-starting">
            <div className="sheet-skeleton" aria-hidden="true">
              <span /><span /><span /><span /><span />
            </div>
            <p className="preview-note">Preparing the typesetter. The first time takes a few seconds.</p>
          </div>
        )}
        {state.status === 'failed' && (
          <div className="preview-error" role="alert">
            <strong>The preview could not be updated.</strong> {state.message}
          </div>
        )}
        <div
          className="pages"
          ref={container}
          data-enter={entering && state.status === 'ready' ? '' : undefined}
          data-stale={state.status === 'failed' ? '' : undefined}
        />
      </div>
    </section>
  )
}

function DownloadButton({ preview, label }: { preview: PreviewState; label: string }) {
  const pdf = 'pdf' in preview ? preview.pdf : undefined
  return (
    <button
      className="button"
      data-variant="primary"
      type="button"
      disabled={!pdf}
      onClick={() => {
        if (!pdf) return
        const url = URL.createObjectURL(new Blob([pdf.slice()], { type: 'application/pdf' }))
        const link = Object.assign(document.createElement('a'), { href: url, download: `${label.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'document'}.pdf` })
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }}
    >
      <DownloadIcon /><span>Download<span className="label-wide"> PDF</span></span>
    </button>
  )
}

