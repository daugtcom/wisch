import { Dialog } from '@base-ui/react/dialog'
import { Popover } from '@base-ui/react/popover'
import { Tabs } from '@base-ui/react/tabs'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import type { DocumentAnalysis } from '../core/agent-commands'
import { recordEntry, type HistoryEntry } from '../core/history'
import { latestSentEntry } from '../core/history/compare'
import { INVALID_LAYOUT_FIELDS_CODE, type LayoutField } from '../core/layouts'
import type { StorageProvider } from '../core/storage'
import type { WorkspaceFile, WorkspaceIndex } from '../core/workspace'
import { loadBuiltinThemeFonts } from '../render/builtin-fonts'
import { PreparedPdfButton, UndoAgentEditButton, useAgentBridge, type AgentBridgeView } from './agent'
import { ConflictDialog } from './ConflictDialog'
import { CopyMenu } from './CopyMenu'
import { createDocument } from './documents'
import { CodeEditor, type CodeEditorHandle } from './editor/CodeEditor'
import { changedRange } from './editor/diagnostics'
import { focusFieldsControl } from './field-focus'
import { Fields } from './Fields'
import { FilesPane } from './FilesPane'
import { HistoryPanel } from './HistoryPanel'
import { DownloadIcon, ListIcon, SheetMark } from './icons'
import { MarkSentDialog, type MarkSentDialogInput, type MarkSentDialogOutcome } from './MarkSentDialog'
import { PreviewPane } from './PreviewPane'
import { ProblemsPopover } from './ProblemsPopover'
import { problemTarget, renderFailureProblem, type Problem } from './problems'
import { forgetDocument, remember } from './recents'
import { renderingWorkers } from './render'
import { markSent, renderSentPdf } from './sent'
import { StatusBar } from './StatusBar'
import { buildJumpIndex, findRangeForSourceLine, sourceLineAtPoint, type JumpIndex } from './preview-jump'
import { useAnalysis } from './useAnalysis'
import { useDocument, type ReplaceResult } from './useDocument'
import { useMediaQuery } from './useMediaQuery'
import { usePreview, type PreviewDoc } from './usePreview'
import { useWorkspace } from './useWorkspace'
import { BROWSER_WORKSPACE } from './workspaces'
import type { PageTextLayout } from '../render/preview'

const PHONE = '(max-width: 760px)'
const NO_FIELDS: Record<string, LayoutField> = {}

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
  if (workspace.status === 'ready' || workspace.status === 'private') {
    return (
      <Ready
        workspace={ws}
        name={workspace.name}
        provider={workspace.provider}
        files={workspace.files}
        index={workspace.index}
        doc={doc}
        rememberRecent={workspace.status !== 'private'}
      />
    )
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

function Ready({ workspace, name, provider, files, index, doc, rememberRecent }: {
  workspace: string
  name: string
  provider: StorageProvider
  files: readonly WorkspaceFile[]
  index: WorkspaceIndex
  doc?: string
  /** The private-window fallback cannot reopen documents after a reload. */
  rememberRecent: boolean
}) {
  const navigate = useNavigate()
  const phone = useMediaQuery(PHONE)
  const [filesOpen, setFilesOpen] = useState(false)
  const agent = useAgentBridge(provider, index)
  const undoButton = agent.lastEdit
    ? <UndoAgentEditButton onUndo={agent.undoLastEdit} />
    : undefined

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
      <Frame actions={<>{filesButton}{undoButton}</>}>
        <div className="layout" data-phone={phone ? '' : undefined}>
          {!phone && <aside className="pane pane-files">{filesPane}</aside>}
          <div className="notice">
            <span className="notice-mark" aria-hidden="true"><SheetMark /></span>
            <h1 className="notice-title">No document open</h1>
            <p className="notice-text">Choose a document in Files, or start a new one.</p>
            <button className="button" data-variant="primary" type="button" onClick={() => void newDocument()}>New document</button>
          </div>
        </div>
        <StatusBar agent={agent} />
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
      folderWorkspace={workspace !== BROWSER_WORKSPACE}
      rememberRecent={rememberRecent}
      filesPane={filesPane}
      filesButton={filesButton}
      agent={agent}
    />
  )
}

function Document({ workspace, workspaceName, provider, files, index, path, phone, folderWorkspace, rememberRecent, filesPane, filesButton, agent }: {
  workspace: string
  workspaceName: string
  provider: StorageProvider
  files: readonly WorkspaceFile[]
  index: WorkspaceIndex
  path: string
  phone: boolean
  /** Folder workspaces can also save the PDF next to the document. */
  folderWorkspace: boolean
  rememberRecent: boolean
  filesPane: ReactNode
  filesButton: ReactNode
  agent: AgentBridgeView
}) {
  const { state, edit, replace, flush, resolveConflict, discardDraft } = useDocument(provider, path, index)
  const text = state.status === 'ready' ? state.text : undefined
  // Diagnostics and preview conversion wait for a pause in typing so large
  // documents stay responsive; the editor itself updates synchronously.
  const analysisText = useDebouncedValue(text, 300)
  // The whole render pipeline runs on the text as typed: settings, profile,
  // theme and layout from the workspace, formulas, placeholders and Typst.
  const analyzed = useAnalysis(provider, index, path, analysisText)
  const { container, state: preview } = usePreview(analyzed?.analysis)

  // The form comes from the selected layout's field declaration.
  const layoutFields = analyzed?.analysis.layout.declaration.fields ?? NO_FIELDS
  const layoutErrors = useMemo(
    () => analyzed?.analysis.diagnostics
      .filter(diagnostic => diagnostic.code === INVALID_LAYOUT_FIELDS_CODE)
      .map(diagnostic => diagnostic.message) ?? [],
    [analyzed],
  )
  const [tab, setTab] = useState('edit')
  const [problemsSource, setProblemsSource] = useState<'status' | 'download' | null>(null)
  const editorRef = useRef<CodeEditorHandle>(null)
  const [agentEditRange, setAgentEditRange] = useState<{ from: number; to: number } | null>(null)
  const [pendingAgentEdit, setPendingAgentEdit] = useState<{ before: string; after: string } | null>(null)
  const [latestSent, setLatestSent] = useState<HistoryEntry | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyRevision, setHistoryRevision] = useState(0)
  const [sentOpen, setSentOpen] = useState(false)
  const [sentNotice, setSentNotice] = useState<string>()
  const sentNoticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  // The latest sent entry outlives reloads; read it from history on open.
  useEffect(() => {
    let cancelled = false
    latestSentEntry(provider, path).then(
      entry => { if (!cancelled) setLatestSent(entry) },
      () => { /* no sent entry yet, or history is unavailable */ },
    )
    return () => { cancelled = true }
  }, [provider, path])
  useEffect(() => () => clearTimeout(sentNoticeTimer.current), [])

  // Agent tool edits arrive through the bridge; once the editor text catches
  // up with the new source, highlight the changed range in draft blue.
  const { subscribeEdits, registerFlush } = agent
  useEffect(() => subscribeEdits(editEvent => {
    if (editEvent.path !== path) return
    setPendingAgentEdit({ before: editEvent.before, after: editEvent.after })
  }), [subscribeEdits, path])
  useEffect(() => {
    registerFlush(flush)
    return () => registerFlush(null)
  }, [registerFlush, flush])
  useEffect(() => {
    if (!pendingAgentEdit || text !== pendingAgentEdit.after) return
    setAgentEditRange(changedRange(pendingAgentEdit.before, pendingAgentEdit.after))
    setPendingAgentEdit(null)
  }, [pendingAgentEdit, text])

  // Source↔PDF index for the open preview document, built once per render
  // from the PDF's text runs and the analysis that produced it.
  const jumpCache = useRef<{ doc: PreviewDoc; index: Promise<JumpIndex> } | null>(null)
  const jumpIndexFor = (doc: PreviewDoc, source: DocumentAnalysis): Promise<JumpIndex> => {
    if (jumpCache.current?.doc === doc) return jumpCache.current.index
    const index = (async () => {
      const layouts: PageTextLayout[] = []
      for (let n = 1; n <= doc.pageCount; n++) layouts.push(await doc.preview.getTextLayout(n))
      return buildJumpIndex(source, layouts)
    })().catch(error => {
      // A failed lookup (for example a document closed mid-read) is retried on the next use.
      if (jumpCache.current?.index === index) jumpCache.current = null
      throw error
    })
    jumpCache.current = { doc, index }
    return index
  }
  const previewRef = useRef(preview)
  useEffect(() => {
    previewRef.current = preview
  }, [preview])
  const syncTimer = useRef<{ timer?: number; last: number; pending?: number }>({ last: 0 })

  const handlePageClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const pageEl = (event.target as Element | null)?.closest<HTMLElement>('.page')
    const pageNumber = Number(pageEl?.dataset.page)
    const current = previewRef.current
    if (!pageEl || !pageNumber || current.status !== 'ready') return
    const rect = pageEl.getBoundingClientRect()
    const { clientX, clientY } = event
    void (async () => {
      try {
        const [layout, index] = await Promise.all([
          current.doc.preview.getTextLayout(pageNumber),
          jumpIndexFor(current.doc, current.analysis),
        ])
        if (rect.width <= 0 || rect.height <= 0) return
        const x = ((clientX - rect.left) / rect.width) * layout.width
        const y = ((clientY - rect.top) / rect.height) * layout.height
        const line = sourceLineAtPoint(index, layout, pageNumber - 1, x, y)
        if (line !== undefined) editorRef.current?.revealLine(line)
      } catch (error) {
        console.warn('Wisch could not jump to the clicked text.', error)
      }
    })()
  }

  const syncPreviewToLine = async (line: number) => {
    const current = previewRef.current
    if (current.status !== 'ready') return
    try {
      const index = await jumpIndexFor(current.doc, current.analysis)
      if (previewRef.current !== current) return
      const range = findRangeForSourceLine(index.ranges, line)
      if (!range) return
      const pagesEl = container.current
      const desk = pagesEl?.closest<HTMLElement>('.preview-desk')
      const pageEl = pagesEl?.querySelector<HTMLElement>(`.page[data-page="${range.page + 1}"]`)
      if (!desk || !pageEl) return
      scrollPreviewTo(desk, pageEl, range.y)
    } catch (error) {
      console.warn('Wisch could not sync the preview.', error)
    }
  }

  // Editor cursor moves arrive with every keypress; scroll the preview at
  // most every ~120 ms with the latest line.
  const schedulePreviewSync = (line: number) => {
    const sync = syncTimer.current
    sync.pending = line
    if (sync.timer !== undefined) return
    const wait = Math.max(0, 120 - (performance.now() - sync.last))
    sync.timer = window.setTimeout(() => {
      sync.timer = undefined
      sync.last = performance.now()
      const pending = sync.pending
      sync.pending = undefined
      if (pending !== undefined) void syncPreviewToLine(pending)
    }, wait)
  }
  useEffect(() => () => {
    if (syncTimer.current.timer !== undefined) window.clearTimeout(syncTimer.current.timer)
  }, [])

  const replaceWithMark = async (next: string): Promise<ReplaceResult> => {
    const before = text
    const result = await replace(next)
    if (result.ok && before !== undefined) setAgentEditRange(changedRange(before, next))
    return result
  }

  const announceSent = (message: string) => {
    setSentNotice(message)
    clearTimeout(sentNoticeTimer.current)
    sentNoticeTimer.current = setTimeout(() => setSentNotice(undefined), 5000)
  }

  const markAsSent = async ({ note, date, savePdf }: MarkSentDialogInput): Promise<MarkSentDialogOutcome> => {
    const flushed = await flush()
    if (!flushed.ok) return flushed
    let pdf: Uint8Array | undefined
    if (savePdf && folderWorkspace) {
      const rendered = await renderSentPdf({
        provider,
        index,
        path,
        source: flushed.source,
        render: project => renderingWorkers().renderer.render(project),
        loadBuiltinFonts: loadBuiltinThemeFonts,
        ...(typeof navigator === 'undefined' ? {} : { browserLocale: navigator.language }),
      })
      if (!rendered.ok) return rendered
      pdf = rendered.pdf
    }
    const result = await markSent({
      provider,
      path,
      source: flushed.source,
      note,
      date,
      ...(pdf ? { pdf } : {}),
    })
    if (!result.ok) return { ok: false, message: result.message }
    setLatestSent(result.entry)
    if (result.pdfPath) announceSent(`PDF saved as ${result.pdfPath}`)
    return { ok: true }
  }

  const label = analyzed?.label
  useEffect(() => {
    if (label && rememberRecent) remember({ kind: 'document', workspace, workspaceName, path, label, openedAt: Date.now() })
  }, [workspace, workspaceName, path, label, rememberRecent])
  useEffect(() => {
    if (state.status === 'missing') forgetDocument(workspace, path)
  }, [state.status, workspace, path])

  const problems = useMemo(
    () => analyzed && (preview.status === 'failed'
      ? [...analyzed.problems, renderFailureProblem(preview.message)]
      : analyzed.problems),
    [analyzed, preview],
  )
  const blockingCount = (analyzed?.blocking.length ?? 0) + (preview.status === 'failed' ? 1 : 0)

  // Choosing a problem closes the list and moves focus to its source line, a
  // field in the form or the relevant Fields picker; on phones the matching
  // tab is shown first.
  const jumpToProblem = (problem: Problem) => {
    setProblemsSource(null)
    const target = problemTarget(problem)
    const focus = target.kind === 'line'
      ? () => editorRef.current?.revealLine(target.line)
      : () => { focusFieldsControl(target.field) }
    if (target.kind === 'line' && phone) setTab('edit')
    else if (target.kind !== 'line' && phone) setTab('fields')
    if (phone) requestAnimationFrame(() => requestAnimationFrame(focus))
    else focus()
  }

  const actions = (
    <>
      {filesButton}
      {agent.preparedExport && agent.preparedExport.path === path && (
        <PreparedPdfButton prepared={agent.preparedExport} label={label ?? 'document'} />
      )}
      {agent.lastEdit && <UndoAgentEditButton onUndo={agent.undoLastEdit} />}
      {text !== undefined && (
        <CopyMenu
          provider={provider}
          files={files}
          path={path}
          source={text}
          onReplace={replaceWithMark}
        />
      )}
      {sentNotice && <span className="topbar-note" role="status">{sentNotice}</span>}
      <button
        className="button"
        type="button"
        aria-label="Mark as sent"
        onClick={() => setSentOpen(true)}
      >
        <span className="label-wide">Mark as sent…</span>
        <span className="label-narrow">Mark sent</span>
      </button>
      <DownloadButton
        // Only a PDF of the current text may be downloaded, never a stale one.
        pdf={preview.status === 'ready' && preview.analysis === analyzed?.analysis ? preview.pdf : undefined}
        label={label ?? 'document'}
        blocking={blockingCount}
        problems={problems ?? []}
        problemsOpen={problemsSource === 'download'}
        onProblemsOpenChange={open => setProblemsSource(open ? 'download' : source => source === 'download' ? null : source)}
        onSelectProblem={jumpToProblem}
        onDownload={() => {
          // Save pending edits, then record the exact source rendered; history never stores the PDF.
          const current = previewRef.current
          if (current.status !== 'ready') return
          void (async () => {
            const flushed = await flush()
            if (!flushed.ok) return
            const recorded = await recordEntry(provider, path, flushed.source, { kind: 'export', now: new Date() })
            if (recorded.ok) setHistoryRevision(revision => revision + 1)
          })().catch(() => {})
        }}
      />
    </>
  )

  if (state.status === 'missing') {
    const draft = state.draft
    return (
      <Frame actions={<>{filesButton}{agent.lastEdit && <UndoAgentEditButton onUndo={agent.undoLastEdit} />}</>}>
        <div className="layout" data-phone={phone ? '' : undefined}>
          {!phone && <aside className="pane pane-files">{filesPane}</aside>}
          <div className="notice">
            <h1 className="notice-title">This document no longer exists</h1>
            <p className="notice-text">
              {draft !== undefined
                ? `“${path}” was moved or deleted, but an unsaved draft is still in this browser.`
                : `“${path}” was moved or deleted. Choose another document in Files.`}
            </p>
            {draft !== undefined && (
              <button
                className="button"
                data-variant="primary"
                type="button"
                onClick={() => {
                  downloadSource(path, draft)
                  discardDraft()
                }}
              >
                Download draft
              </button>
            )}
          </div>
        </div>
        <StatusBar agent={agent} />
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
      onCursorLine={schedulePreviewSync}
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
  const pages = <PreviewPane container={container} state={preview} onPageClick={handlePageClick} />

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
      <StatusBar
        problems={problems}
        save={state.status === 'ready' ? state.save : undefined}
        sent={latestSent}
        agent={agent}
        problemsOpen={problemsSource === 'status'}
        onProblemsOpenChange={open => setProblemsSource(open ? 'status' : source => source === 'status' ? null : source)}
        onSelectProblem={jumpToProblem}
        onOpenHistory={() => setHistoryOpen(true)}
      />
      <HistoryPanel
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        provider={provider}
        path={path}
        flush={flush}
        onMarkSent={() => setSentOpen(true)}
        revision={historyRevision}
      />
      <MarkSentDialog
        open={sentOpen}
        onOpenChange={setSentOpen}
        path={path}
        canSavePdf={folderWorkspace}
        blockingCount={blockingCount}
        onConfirm={markAsSent}
      />
      {state.status === 'ready' && state.conflict && (
        <ConflictDialog conflict={state.conflict} path={path} onResolve={resolveConflict} />
      )}
    </Frame>
  )
}

/** Downloads `source` as a recovered copy of `path`. */
function downloadSource(path: string, source: string) {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '')
  const url = URL.createObjectURL(new Blob([source], { type: 'text/markdown' }))
  const link = Object.assign(document.createElement('a'), { href: url, download: `${name} (recovered).md` })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Scrolls `desk` so the given vertical position on `pageEl` is visible; does nothing when it already is. */
function scrollPreviewTo(desk: HTMLElement, pageEl: HTMLElement, yRatio: number) {
  const deskRect = desk.getBoundingClientRect()
  const pageRect = pageEl.getBoundingClientRect()
  if (deskRect.height <= 0 || pageRect.height <= 0) return
  const pageTop = desk.scrollTop + (pageRect.top - deskRect.top)
  const target = pageTop + yRatio * pageRect.height
  const margin = 24
  if (target >= desk.scrollTop + margin && target <= desk.scrollTop + deskRect.height - margin) return
  const max = Math.max(0, desk.scrollHeight - desk.clientHeight)
  desk.scrollTop = Math.max(0, Math.min(target - deskRect.height / 2, max))
}

function DownloadButton({ pdf, label, blocking, problems, problemsOpen, onProblemsOpenChange, onSelectProblem, onDownload }: {
  pdf: Uint8Array | undefined
  label: string
  /** Number of problems that block export. */
  blocking: number
  problems: readonly Problem[]
  problemsOpen: boolean
  onProblemsOpenChange: (open: boolean) => void
  onSelectProblem: (problem: Problem) => void
  onDownload?: () => void
}) {
  const explanation = useId()
  if (blocking > 0) {
    return (
      <Popover.Root open={problemsOpen} onOpenChange={onProblemsOpenChange}>
        <Popover.Trigger
          className="button"
          data-variant="primary"
          type="button"
          aria-describedby={explanation}
          title="Download is blocked until these problems are fixed."
        >
          <DownloadIcon />
          <span>Fix {blocking}<span className="label-wide">{blocking === 1 ? ' problem' : ' problems'}</span></span>
          <span id={explanation} className="visually-hidden">Download is blocked until these problems are fixed.</span>
        </Popover.Trigger>
        <ProblemsPopover
          open={problemsOpen}
          problems={problems}
          onSelect={onSelectProblem}
          side="bottom"
          align="end"
        />
      </Popover.Root>
    )
  }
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
        onDownload?.()
      }}
    >
      <DownloadIcon /><span>Download<span className="label-wide"> PDF</span></span>
    </button>
  )
}

