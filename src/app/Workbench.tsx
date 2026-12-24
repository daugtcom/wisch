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
import { classifyFile, type WorkspaceFile, type WorkspaceIndex } from '../core/workspace'
import { loadBuiltinThemeFonts } from '../render/builtin-fonts'
import { PreparedPdfButton, UndoAgentEditButton, useAgentBridge, type AgentBridgeView } from './agent'
import { ConflictDialog } from './ConflictDialog'
import { CopyMenu } from './CopyMenu'
import { createDocument, createFromTemplate } from './documents'
import { downloadFile, downloadPdf } from './download'
import { FlushDocument } from './DocumentActions'
import { CodeEditor, type CodeEditorHandle } from './editor/CodeEditor'
import { changedRange } from './editor/diagnostics'
import { focusFieldsControl } from './field-focus'
import { Fields } from './Fields'
import { FilesPane } from './FilesPane'
import { HistoryPanel } from './HistoryPanel'
import { DownloadIcon, ListIcon, SheetMark } from './icons'
import { MarkSentDialog, type MarkSentDialogInput, type MarkSentDialogOutcome } from './MarkSentDialog'
import { PreviewPane } from './PreviewPane'
import { useT } from './preferences'
import { ProblemsPopover } from './ProblemsPopover'
import { problemsIn } from './preview-source'
import { problemTarget, renderFailureProblem, type Problem } from './problems'
import { forgetDocument, remember } from './recents'
import { rustSentRender } from '../render/rust/sent'
import type { RenderTypst } from '../core/pipeline'
import { renderingWorkers, rustPreview } from './render'
import { PaneGroup, PaneHandle, Panel, useFitPanel } from './resizable'
import { useNamedHotkey } from './shortcuts'
import { applySentDate, markSent, renderSentPdf } from './sent'
import { StatusBar } from './StatusBar'
import { buildJumpIndex, findRangeForSourceLine, sourceLineAtPoint, type JumpIndex } from './preview-jump'
import { useAnalysis } from './useAnalysis'
import { useDocument, type ReplaceResult } from './useDocument'
import { useMediaQuery } from './useMediaQuery'
import { usePreview, type PreviewDoc } from './usePreview'
import { useWorkspace } from './useWorkspace'
import { WischMark } from './WischMark'
import { BROWSER_WORKSPACE } from './workspaces'
import type { PageTextLayout } from '../render/preview'

const PHONE = '(max-width: 760px)'
const CENTER_PANELS = ['fields', 'editor'] as const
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
  const t = useT()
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
        {workspace.status === 'loading' && <p className="notice-text">{t('Opening workspace…', 'Arbeitsbereich wird geöffnet…')}</p>}
        {workspace.status === 'needs-permission' && (
          <>
            <h1 className="notice-title">{t(`Allow access to “${workspace.name}”`, `Zugriff auf „${workspace.name}“ erlauben`)}</h1>
            <p className="notice-text">{t('The browser asks again after a restart before Wisch may read and save files in this folder.', 'Nach einem Neustart fragt der Browser erneut, ob Wisch Dateien in diesem Ordner lesen und speichern darf.')}</p>
            <button className="button" data-variant="primary" type="button" onClick={workspace.grant}>{t('Allow access', 'Zugriff erlauben')}</button>
          </>
        )}
        {workspace.status === 'missing' && (
          <>
            <h1 className="notice-title">{t('This workspace is not available', 'Dieser Arbeitsbereich ist nicht verfügbar')}</h1>
            <p className="notice-text">{t('Wisch no longer knows this folder. Open it again from the start screen.', 'Wisch kennt diesen Ordner nicht mehr. Öffne ihn erneut über die Startseite.')}</p>
            <Link className="button" to="/start">{t('Start screen', 'Startseite')}</Link>
          </>
        )}
        {workspace.status === 'error' && (
          <>
            <h1 className="notice-title">{t('The workspace could not be opened', 'Der Arbeitsbereich konnte nicht geöffnet werden')}</h1>
            <p className="notice-text">{workspace.message}</p>
            <Link className="button" to="/start">{t('Start screen', 'Startseite')}</Link>
          </>
        )}
      </div>
    </Frame>
  )
}

function Frame({ title, actions, children }: { title?: string; actions?: ReactNode; children: ReactNode }) {
  const t = useT()
  return (
    <div className="workbench">
      <header className="topbar">
        <Link className="wordmark" to="/start" title={t('Start screen', 'Startseite')}><WischMark /><span className="wordmark-text">Wisch</span></Link>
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
  const t = useT()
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

  useNamedHotkey('Mod+Alt+N', t('New document', 'Neues Dokument'), t('Workspace', 'Arbeitsbereich'), () => { void newDocument() })

  const filesPane = (
    <FilesPane
      workspace={workspace}
      workspaceName={name}
      provider={provider}
      files={files}
      directories={index.directories}
      refresh={() => index.refresh()}
      current={doc}
      onNewDocument={() => void newDocument()}
      onOpen={() => setFilesOpen(false)}
    />
  )

  const filesButton = phone && (
    <Dialog.Root open={filesOpen} onOpenChange={setFilesOpen}>
      <Dialog.Trigger className="button topbar-files" data-variant="quiet"><ListIcon /><span className="topbar-files-label">{t('Files', 'Dateien')}</span></Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="sheet-backdrop" />
        <Dialog.Popup className="sheet">
          <Dialog.Title className="visually-hidden">{t('Files', 'Dateien')}</Dialog.Title>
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
            <h1 className="notice-title">{t('No document open', 'Kein Dokument geöffnet')}</h1>
            <p className="notice-text">{t('Choose a document in Files, or start a new one.', 'Wähle unter „Dateien“ ein Dokument aus oder erstelle ein neues.')}</p>
            <button className="button" data-variant="primary" type="button" onClick={() => void newDocument()}>{t('New document', 'Neues Dokument')}</button>
          </div>
        </div>
        <StatusBar workspace={workspace} agent={agent} />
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
  const t = useT()
  const { state, edit, replace, flush, resolveConflict, discardDraft } = useDocument(provider, path, index)
  const file = classifyFile(path)
  const template = file.kind === 'template' ? file : undefined
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const text = state.status === 'ready' ? state.text : undefined
  // Diagnostics and preview conversion wait for a pause in typing so large
  // documents stay responsive; the editor itself updates synchronously.
  const analysisText = useDebouncedValue(text, 300)
  // The whole render pipeline runs on the text as typed: settings, profile,
  // theme and layout from the workspace, formulas, placeholders and Typst.
  const analyzed = useAnalysis(provider, index, path, analysisText)
  const engineWorkspace = useMemo(() => ({ provider, index }), [provider, index])
  const { container, state: preview, checked } = usePreview(analyzed?.analysis, engineWorkspace)

  // The form comes from the selected layout's field declaration.
  const layoutFields = analyzed?.analysis.layout.declaration.fields ?? NO_FIELDS
  const layoutErrors = useMemo(
    () => analyzed?.analysis.diagnostics
      .filter(diagnostic => diagnostic.code === INVALID_LAYOUT_FIELDS_CODE)
      .map(diagnostic => diagnostic.message) ?? [],
    [analyzed],
  )
  const [tab, setTab] = useState('edit')
  // Like the original stacked layout, Fields takes the height it needs (up to
  // 45% of the column) until the user drags the edge to a size of their own.
  const fieldsFit = useFitPanel('workbench-center', CENTER_PANELS, 0.45, !phone)
  const [problemsSource, setProblemsSource] = useState<'status' | 'download' | null>(null)
  const editorRef = useRef<CodeEditorHandle>(null)
  const [agentEditRange, setAgentEditRange] = useState<{ from: number; to: number } | null>(null)
  const [pendingAgentEdit, setPendingAgentEdit] = useState<{ before: string; after: string } | null>(null)
  const [latestSent, setLatestSent] = useState<HistoryEntry | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyRevision, setHistoryRevision] = useState(0)
  const [sentOpen, setSentOpen] = useState(false)
  const [notice, setNotice] = useState<string>()
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  // The latest sent entry outlives reloads; read it from history on open.
  useEffect(() => {
    let cancelled = false
    latestSentEntry(provider, path).then(
      entry => { if (!cancelled) setLatestSent(entry) },
      () => { /* no sent entry yet, or history is unavailable */ },
    )
    return () => { cancelled = true }
  }, [provider, path])
  useEffect(() => () => clearTimeout(noticeTimer.current), [])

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

  const announce = (message: string) => {
    setNotice(message)
    clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setNotice(undefined), 5000)
  }

  // The sent PDF comes from the engine that drew the preview.
  const sentRender = (source: string): RenderTypst => {
    const rust = rustPreview(provider, index)
    if (!rust) return project => renderingWorkers().renderer.render(project)
    const current = previewRef.current
    const shown = current.status === 'ready' && current.report
      ? { path: current.analysis.path, source: current.analysis.source, canExport: current.report.canExport, pdf: current.pdf, current: current.analysis === analyzed?.analysis }
      : undefined
    return rustSentRender(rust, shown, { path, source, locale: navigator.language })
  }

  const markAsSent = async ({ note, date, savePdf }: MarkSentDialogInput): Promise<MarkSentDialogOutcome> => {
    if (text === undefined) return { ok: false, message: 'The document is not open.' }
    const dated = applySentDate(text, date)
    if (!dated.ok) return dated
    if (dated.source !== text) edit(dated.source)
    const flushed = await flush()
    if (!flushed.ok) return flushed
    let pdf: Uint8Array | undefined
    if (savePdf && folderWorkspace) {
      const rendered = await renderSentPdf({
        provider,
        index,
        path,
        source: flushed.source,
        render: sentRender(flushed.source),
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
    if (result.pdfPath) announce(t(`PDF saved as ${result.pdfPath}`, `PDF gespeichert als ${result.pdfPath}`))
    return { ok: true }
  }

  const label = template ? t(`Template: ${template.id}`, `Vorlage: ${template.id}`) : analyzed?.label

  async function startFromTemplate(id: string) {
    setCreating(true)
    try {
      const saved = await flush()
      if (!saved.ok) return announce(saved.message)
      const doc = await createFromTemplate(provider, { id, source: saved.source })
      await navigate({ to: '/edit', search: { ws: workspace, doc } })
    } catch (error) {
      announce(error instanceof Error ? error.message : String(error))
    } finally {
      setCreating(false)
    }
  }
  useEffect(() => {
    if (label && rememberRecent) remember({ kind: 'document', workspace, workspaceName, path, label, openedAt: Date.now() })
  }, [workspace, workspaceName, path, label, rememberRecent])
  useEffect(() => {
    if (state.status === 'missing') forgetDocument(workspace, path)
  }, [state.status, workspace, path])

  // With the Rust engine its findings are the problems. Until the TypeScript
  // checker is gone, its blocking problems also count whenever the two disagree.
  const found = useMemo(() => {
    // A report of the document shown before must not describe this one.
    if (!analyzed || checked?.analysis.path !== analyzed.analysis.path) {
      return analyzed && { problems: analyzed.problems, blocking: analyzed.blocking.length }
    }
    const { report } = checked
    const problems = problemsIn(checked.analysis.source, path, report.settings, report.diagnostics)
    const onlyTypescript = report.canExport ? analyzed.blocking : []
    return {
      problems: [...problems, ...onlyTypescript],
      blocking: report.blocking.length || analyzed.blocking.length,
    }
  }, [analyzed, checked, path])
  const problems = useMemo(
    () => found && (preview.status === 'failed'
      ? [...found.problems, renderFailureProblem(preview.message)]
      : found.problems),
    [found, preview],
  )
  const blockingCount = (found?.blocking ?? 0) + (preview.status === 'failed' ? 1 : 0)
  const currentPdf = preview.status === 'ready' && preview.analysis === analyzed?.analysis && preview.analysis.source === text
    ? preview.pdf : undefined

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
        <PreparedPdfButton prepared={agent.preparedExport} label={label ?? t('document', 'Dokument')} />
      )}
      {agent.lastEdit && <UndoAgentEditButton onUndo={agent.undoLastEdit} />}
      {text !== undefined && !(template && phone) && (
        <CopyMenu
          provider={provider}
          files={files}
          path={path}
          source={text}
          onReplace={replaceWithMark}
        />
      )}
      {notice && <span className="topbar-note" role="status">{notice}</span>}
      {template ? (
        <button className="button" type="button" disabled={creating || text === undefined}
          onClick={() => void startFromTemplate(template.id)}>
          {t('Use template', 'Vorlage verwenden')}
        </button>
      ) : (
        <button
          className="button"
          type="button"
          aria-label={t('Mark as sent', 'Als gesendet markieren')}
          onClick={() => setSentOpen(true)}
        >
          <span className="label-wide">{t('Mark as sent…', 'Als gesendet markieren…')}</span>
          <span className="label-narrow">{t('Mark sent', 'Gesendet…')}</span>
        </button>
      )}
      <DownloadButton
        // Only a PDF of the current text may be downloaded, never a stale one.
        pdf={currentPdf}
        label={label ?? t('document', 'Dokument')}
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

  useNamedHotkey('Mod+S', t('Save document', 'Dokument speichern'), t('Document', 'Dokument'), () => { void flush() }, { enabled: state.status === 'ready' })
  useNamedHotkey('Mod+Shift+E', t('Download PDF', 'PDF herunterladen'), t('Document', 'Dokument'), () => {
    document.querySelector<HTMLButtonElement>('.topbar-actions [data-download]')?.click()
  }, { enabled: state.status === 'ready' && Boolean(currentPdf) && blockingCount === 0 })
  useNamedHotkey('Mod+Shift+M', t('Mark as sent', 'Als gesendet markieren'), t('Document', 'Dokument'), () => setSentOpen(true), { enabled: !template && state.status === 'ready' })
  useNamedHotkey('Mod+Shift+H', t('Open history', 'Verlauf öffnen'), t('Document', 'Dokument'), () => setHistoryOpen(true), { enabled: state.status === 'ready' })
  useNamedHotkey('Mod+Enter', t('Use template', 'Vorlage verwenden'), t('Document', 'Dokument'), () => {
    if (template && text !== undefined) void startFromTemplate(template.id)
  }, { enabled: Boolean(template) && state.status === 'ready' && text !== undefined })
  useNamedHotkey('Mod+Alt+1', t('Focus files', 'Dateien fokussieren'), t('Navigation', 'Navigation'), () => {
    if (phone) document.querySelector<HTMLButtonElement>('.topbar-files')?.click()
    else requestAnimationFrame(() => document.querySelector<HTMLElement>('.pane-files .workspace-trigger')?.focus())
  })
  useNamedHotkey('Mod+Alt+2', t('Focus fields', 'Felder fokussieren'), t('Navigation', 'Navigation'), () => {
    if (phone) setTab('fields')
    requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLElement>('.fields [role="combobox"], .fields button, .fields input, .fields textarea')?.focus()))
  })
  useNamedHotkey('Mod+Alt+3', t('Focus editor', 'Editor fokussieren'), t('Navigation', 'Navigation'), () => {
    if (phone) setTab('edit')
    requestAnimationFrame(() => requestAnimationFrame(() => editorRef.current?.focus()))
  })
  useNamedHotkey('Mod+Alt+4', t('Focus preview', 'Vorschau fokussieren'), t('Navigation', 'Navigation'), () => {
    if (phone) setTab('preview')
    requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLElement>('.preview-desk')?.focus()))
  })

  if (state.status === 'missing') {
    const draft = state.draft
    return (
      <Frame actions={<>{filesButton}{agent.lastEdit && <UndoAgentEditButton onUndo={agent.undoLastEdit} />}</>}>
        <div className="layout" data-phone={phone ? '' : undefined}>
          {!phone && <aside className="pane pane-files">{filesPane}</aside>}
          <div className="notice">
            <h1 className="notice-title">{t('This document no longer exists', 'Dieses Dokument existiert nicht mehr')}</h1>
            <p className="notice-text">
              {draft !== undefined
                ? t(`“${path}” was moved or deleted, but an unsaved draft is still in this browser.`, `„${path}“ wurde verschoben oder gelöscht. In diesem Browser gibt es noch einen ungespeicherten Entwurf.`)
                : t(`“${path}” was moved or deleted. Choose another document in Files.`, `„${path}“ wurde verschoben oder gelöscht. Wähle unter „Dateien“ ein anderes Dokument aus.`)}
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
                {t('Download draft', 'Entwurf herunterladen')}
              </button>
            )}
          </div>
        </div>
        <StatusBar workspace={workspace} agent={agent} />
      </Frame>
    )
  }

  const editor = (
    <CodeEditor
      ref={editorRef}
      value={text ?? ''}
      disabled={text === undefined}
      problems={found?.problems ?? []}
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
  const pages = <PreviewPane container={container} state={preview} onPageClick={handlePageClick}
    canOpenPdf={Boolean(currentPdf) && blockingCount === 0} lang={analyzed?.analysis.settings.locale} />

  return (
    <FlushDocument.Provider value={flush}>
    <Frame title={label} actions={actions}>
      {phone ? (
        <Tabs.Root className="phone-tabs" value={tab} onValueChange={value => setTab(String(value))}>
          <Tabs.List className="tabs" aria-label={t('View', 'Ansicht')}>
            <Tabs.Tab className="tab" value="edit">{t('Edit', 'Bearbeiten')}</Tabs.Tab>
            <Tabs.Tab className="tab" value="fields">{t('Fields', 'Felder')}</Tabs.Tab>
            <Tabs.Tab className="tab" value="preview">{t('Preview', 'Vorschau')}</Tabs.Tab>
            <Tabs.Indicator className="tab-indicator" />
          </Tabs.List>
          <Tabs.Panel className="tab-panel pane-editor" value="edit" keepMounted>{editor}</Tabs.Panel>
          <Tabs.Panel className="tab-panel pane-fields" value="fields" keepMounted>{fields}</Tabs.Panel>
          <Tabs.Panel className="tab-panel pane-preview" value="preview" keepMounted>{pages}</Tabs.Panel>
        </Tabs.Root>
      ) : (
        <PaneGroup id="workbench" panels={['files', 'center', 'preview']} orientation="horizontal" className="layout pane-layout">
          <Panel id="files" className="pane pane-files" defaultSize="248px" minSize={170} maxSize={420}>
            {filesPane}
          </Panel>
          <PaneHandle label={t('Resize files pane', 'Dateien-Bereich skalieren')} />
          <Panel id="center" className="pane-center-pane" defaultSize="36%" minSize={300} style={{ overflow: 'hidden' }}>
            <PaneGroup id="workbench-center" panels={CENTER_PANELS} orientation="vertical" className="pane-center">
              <Panel id="fields" panelRef={fieldsFit.panel} className="pane-fields" defaultSize="30%" minSize={92} maxSize="60%" style={{ overflow: 'auto' }}>
                <div ref={fieldsFit.content}>{fields}</div>
              </Panel>
              <PaneHandle label={t('Resize fields and editor', 'Felder und Editor skalieren')} />
              <Panel id="editor" className="pane-editor" minSize={120} style={{ overflow: 'hidden' }}>
                {editor}
              </Panel>
            </PaneGroup>
          </Panel>
          <PaneHandle label={t('Resize preview pane', 'Vorschau-Bereich skalieren')} />
          <Panel id="preview" className="pane pane-preview" defaultSize="46%" minSize={280} style={{ overflow: 'hidden' }}>
            {pages}
          </Panel>
        </PaneGroup>
      )}
      <StatusBar
        workspace={workspace}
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
        onMarkSent={template ? undefined : () => setSentOpen(true)}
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
    </FlushDocument.Provider>
  )
}

/** Downloads `source` as a recovered copy of `path`. */
function downloadSource(path: string, source: string) {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '')
  downloadFile(`${name} (recovered).md`, source, 'text/markdown')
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
  const t = useT()
  if (blocking > 0) {
    const reason = t('Download is blocked until these problems are fixed.', 'Der Download ist erst möglich, wenn diese Probleme behoben sind.')
    return (
      <Popover.Root open={problemsOpen} onOpenChange={onProblemsOpenChange}>
        <Popover.Trigger
          className="button"
          data-variant="primary"
          type="button"
          aria-describedby={explanation}
          title={reason}
        >
          <DownloadIcon />
          <span>{t('Fix ', '')}{blocking}<span className="label-wide">{blocking === 1 ? t(' problem', ' Problem') : t(' problems', ' Probleme')}</span>{t('', ' beheben')}</span>
          <span id={explanation} className="visually-hidden">{reason}</span>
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
      data-download=""
      type="button"
      disabled={!pdf}
      onClick={() => {
        if (!pdf) return
        downloadPdf(pdf, label)
        onDownload?.()
      }}
    >
      <DownloadIcon /><span>{t('Download', 'PDF')}<span className="label-wide">{t(' PDF', ' herunterladen')}</span></span>
    </button>
  )
}

