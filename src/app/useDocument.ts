import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { listEntries, recordEntry } from '../core/history'
import { readText, type StorageProvider } from '../core/storage'
import {
  clearRecoveryDraft,
  listRecoveryDrafts,
  LocalStorageRecoveryStore,
  MemoryRecoveryStore,
  saveRecoveryDraft,
  trackDocument,
  type DocumentTracker,
  type RecoveryStore,
  type TrackEvent,
} from '../core/sync'
import type { WorkspaceIndex } from '../core/workspace'
import { applyFirstSaveSettings, resolveActiveSettings } from './save-settings'
import { WorkspaceStorage } from './workspace-storage'

export type SaveState = 'saved' | 'unsaved' | 'saving' | 'updated-outside' | 'conflict' | 'deleted' | 'failed'

/** The two versions shown in the conflict view. */
export type ConflictView =
  | { kind: 'outside'; mine: string; theirs: string | null }
  | { kind: 'draft'; mine: string; theirs: string }

export type ResolveChoice = 'keep-mine' | 'keep-theirs' | 'keep-copy'
export type ResolveOutcome = { ok: true } | { ok: false; message: string }

export type DocumentState =
  | { status: 'loading' }
  | { status: 'missing'; draft?: string }
  | { status: 'unreadable'; message: string }
  | { status: 'ready'; text: string; save: SaveState; conflict?: ConflictView }

const AUTOSAVE_MS = 1000
const DRAFT_DEBOUNCE_MS = 250
const NOTICE_MS = 4000

/** Workspace stores live across route changes, and disappear when the page reloads. */
const tabRecoveryStores = new Map<string, MemoryRecoveryStore>()

function tabRecoveryStore(scope: string): MemoryRecoveryStore {
  let store = tabRecoveryStores.get(scope)
  if (!store) {
    store = new MemoryRecoveryStore()
    tabRecoveryStores.set(scope, store)
  }
  return store
}

/** One open document. A session outlives its screen only to keep its draft. */
interface Session {
  provider: StorageProvider
  path: string
  store: RecoveryStore
  browserLocale: string
  index: () => Pick<WorkspaceIndex, 'resolve' | 'settings'> | undefined
  tracker?: DocumentTracker
  /** The source the document opened with, kept for the `created` history entry. */
  initialText: string
  /** Whether the first save already checked for or recorded a `created` history entry. */
  historyStarted: boolean
  text: string
  dirty: boolean
  closed: boolean
  gone: boolean
  saving?: Promise<void>
  timer?: ReturnType<typeof setTimeout>
  draftTimer?: ReturnType<typeof setTimeout>
  noticeTimer?: ReturnType<typeof setTimeout>
  conflict?: ConflictView
  saveState: SaveState
  /** Whether the first valid save has already recorded frontmatter settings. */
  settingsRecorded: boolean
  publish(): void
  reportMissing(draft?: string): void
}

function draftSource(session: Session): string {
  return session.conflict?.kind === 'draft' ? session.conflict.mine : session.text
}

function scheduleDraft(session: Session): void {
  clearTimeout(session.draftTimer)
  session.draftTimer = setTimeout(() => {
    session.draftTimer = undefined
    if (session.closed || session.gone) return
    if (session.dirty) void saveRecoveryDraft(session.store, session.path, draftSource(session))
    else void clearRecoveryDraft(session.store, session.path)
  }, DRAFT_DEBOUNCE_MS)
}

function persistDraftNow(session: Session): void {
  clearTimeout(session.draftTimer)
  session.draftTimer = undefined
  if (session.closed && !session.dirty) return
  if (session.gone) return
  if (session.dirty) void saveRecoveryDraft(session.store, session.path, draftSource(session))
}

function dropDraft(session: Session): void {
  clearTimeout(session.draftTimer)
  session.draftTimer = undefined
  void clearRecoveryDraft(session.store, session.path)
}

function clearNoticeTimer(session: Session): void {
  clearTimeout(session.noticeTimer)
  session.noticeTimer = undefined
}

/**
 * On the first save of a document, records a `created` entry with its initial
 * source unless history already has entries (for example from an agent's
 * create_document). Failures stay silent: history never blocks saving.
 */
async function ensureCreatedHistory(session: Session): Promise<void> {
  if (session.historyStarted) return
  session.historyStarted = true
  try {
    const listed = await listEntries(session.provider, session.path)
    if (!listed.ok) {
      session.historyStarted = false
      return
    }
    if (listed.value.length > 0) return
    const recorded = await recordEntry(session.provider, session.path, session.initialText, {
      kind: 'created',
      now: new Date(),
    })
    if (!recorded.ok) session.historyStarted = false
  } catch {
    session.historyStarted = false
  }
}

/** Autosaves the current source ~1s after typing stops, through the tracker. */
async function saveSession(session: Session): Promise<void> {
  clearTimeout(session.timer)
  session.timer = undefined
  if (session.saving) await session.saving
  if (session.closed || session.gone || !session.tracker) return
  if (!session.dirty || session.conflict) return
  const content = session.text
  const tracker = session.tracker
  clearNoticeTimer(session)
  session.saveState = 'saving'
  session.publish()

  const operation = (async () => {
    let toWrite = content
    if (!session.settingsRecorded) {
      try {
        const active = await resolveActiveSettings(
          session.provider,
          session.index(),
          session.path,
          content,
          session.browserLocale,
        )
        const applied = applyFirstSaveSettings(content, session.path, active)
        if (applied.recorded) {
          session.settingsRecorded = true
          toWrite = applied.source
        }
      } catch {
        // Settings recording is best-effort; the edit itself still saves.
      }
    }
    if (session.closed || session.gone) return

    let result
    try {
      result = await tracker.save(toWrite)
    } catch {
      if (session.closed || session.gone) return
      session.saveState = 'failed'
      session.publish()
      return
    }
    if (session.closed || session.gone) return

    if (!result.ok) {
      session.saveState = 'conflict'
      session.conflict = { kind: 'outside', mine: session.text, theirs: result.conflict.externalSource }
      session.dirty = true
      scheduleDraft(session)
      session.publish()
      return
    }

    if (session.text === content) {
      session.text = toWrite
      session.dirty = false
      if (toWrite !== content) tracker.edit(toWrite)
      session.conflict = undefined
      session.saveState = 'saved'
      dropDraft(session)
      session.publish()
      if (!session.closed && !session.gone) await ensureCreatedHistory(session)
      return
    }

    // The user kept typing while the save was in flight: save again after a pause.
    if (toWrite !== content) session.settingsRecorded = false
    tracker.edit(session.text)
    session.dirty = tracker.dirty
    session.saveState = session.dirty ? 'unsaved' : 'saved'
    if (session.dirty) {
      scheduleDraft(session)
      session.timer = setTimeout(() => void saveSession(session), AUTOSAVE_MS)
    } else {
      dropDraft(session)
    }
    session.publish()
    if (!session.closed && !session.gone) await ensureCreatedHistory(session)
  })()

  session.saving = operation
  try {
    await operation
  } finally {
    if (session.saving === operation) session.saving = undefined
  }
}

function onExternalChange(session: Session, event: TrackEvent): void {
  if (session.closed || session.gone) return
  if (event.type === 'reloaded') {
    if (event.versionTag === null) {
      session.dirty = false
      dropDraft(session)
      session.tracker?.dispose()
      session.gone = true
      session.reportMissing()
      return
    }
    session.text = event.source
    session.dirty = false
    session.conflict = undefined
    session.saveState = 'updated-outside'
    clearTimeout(session.timer)
    session.timer = undefined
    dropDraft(session)
    session.publish()
    clearNoticeTimer(session)
    session.noticeTimer = setTimeout(() => {
      if (session.closed || session.gone) return
      if (session.saveState === 'updated-outside') {
        session.saveState = 'saved'
        session.publish()
      }
    }, NOTICE_MS)
    return
  }

  const draft = session.conflict?.kind === 'draft'
  const mine = draft ? session.conflict!.mine : session.text
  if (event.externalSource === null) {
    session.conflict = { kind: 'outside', mine, theirs: null }
  } else if (draft) {
    session.conflict = { kind: 'draft', mine, theirs: event.externalSource }
  } else {
    session.conflict = { kind: 'outside', mine, theirs: event.externalSource }
  }
  session.saveState = 'conflict'
  session.dirty = true
  clearTimeout(session.timer)
  session.timer = undefined
  scheduleDraft(session)
  session.publish()
}

/**
 * Loads `path` and runs the sync state machine for it: autosaves about a
 * second after typing stops through the provider with version tags, reloads
 * clean outside changes with a short notice, shows conflicts side by side
 * instead of overwriting, and keeps unsaved edits as recovery drafts.
 */
export function useDocument(
  provider: StorageProvider,
  path: string,
  tabScope: string,
  index?: Pick<WorkspaceIndex, 'resolve' | 'settings'>,
) {
  const storageScope = useContext(WorkspaceStorage)
  const [state, setState] = useState<DocumentState>({ status: 'loading' })
  const current = useRef<Session>(undefined)
  const indexRef = useRef(index)
  useEffect(() => {
    indexRef.current = index
  }, [index])

  useEffect(() => {
    const store = storageScope ? new LocalStorageRecoveryStore(`${storageScope}recovery:`) : tabRecoveryStore(tabScope)
    const browserLocale = typeof navigator === 'undefined' ? 'en' : navigator.language
    const session: Session = {
      provider,
      path,
      store,
      browserLocale,
      index: () => indexRef.current,
      initialText: '',
      historyStarted: false,
      text: '',
      dirty: false,
      closed: false,
      gone: false,
      saveState: 'saved',
      settingsRecorded: false,
      publish: () => {
        if (session.closed || session.gone) return
        setState({
          status: 'ready',
          text: session.text,
          save: session.saveState,
          ...(session.conflict ? { conflict: session.conflict } : {}),
        })
      },
      reportMissing: draft => {
        if (session.closed) return
        setState(draft !== undefined ? { status: 'missing', draft } : { status: 'missing' })
      },
    }
    current.current = session
    setState({ status: 'loading' })

    const persist = () => persistDraftNow(session)
    window.addEventListener('pagehide', persist)
    window.addEventListener('beforeunload', persist)

    let unsubscribe: (() => void) | undefined

    async function init() {
      let initial
      try {
        initial = await readText(provider, path)
      } catch (error) {
        // Such as a file too large for `wisch ui`.
        session.gone = true
        if (!session.closed) setState({ status: 'unreadable', message: error instanceof Error ? error.message : String(error) })
        return
      }
      if (session.closed) return
      const drafts = await listRecoveryDrafts(store).catch(() => [])
      if (session.closed) return
      const draft = drafts.find(item => item.path === path)

      if (!initial.ok) {
        session.gone = true
        if (initial.error.code === 'not-found') session.reportMissing(draft?.source)
        else session.reportMissing()
        return
      }

      let tracker: DocumentTracker
      try {
        tracker = await trackDocument(provider, path)
      } catch {
        session.gone = true
        session.reportMissing()
        return
      }
      if (session.closed) {
        tracker.dispose()
        return
      }
      session.tracker = tracker
      const saved = tracker.savedSource ?? initial.value.text
      session.text = saved
      session.initialText = saved
      session.dirty = false
      unsubscribe = tracker.onExternalChange(event => onExternalChange(session, event))

      if (draft && draft.source !== saved) {
        session.conflict = { kind: 'draft', mine: draft.source, theirs: saved }
        session.saveState = 'conflict'
        session.dirty = true
        tracker.edit(draft.source)
      } else {
        if (draft) void clearRecoveryDraft(store, path)
        session.saveState = 'saved'
      }
      session.publish()
    }
    void init()

    return () => {
      session.closed = true
      persistDraftNow(session)
      clearTimeout(session.timer)
      clearTimeout(session.noticeTimer)
      clearTimeout(session.draftTimer)
      unsubscribe?.()
      session.tracker?.dispose()
      window.removeEventListener('pagehide', persist)
      window.removeEventListener('beforeunload', persist)
      if (current.current === session) current.current = undefined
    }
  }, [provider, path, storageScope, tabScope])

  const edit = useCallback((next: string) => {
    const session = current.current
    if (!session || session.closed || session.gone || !session.tracker) return
    if (session.conflict) return
    session.tracker.edit(next)
    session.text = next
    session.dirty = session.tracker.dirty
    session.saveState = session.dirty ? 'unsaved' : 'saved'
    clearTimeout(session.timer)
    session.timer = undefined
    if (session.dirty) {
      session.timer = setTimeout(() => void saveSession(session), AUTOSAVE_MS)
      scheduleDraft(session)
    } else {
      dropDraft(session)
    }
    session.publish()
  }, [])

  /**
   * Saves pending edits immediately, for example before an agent tool reads
   * the file or before "Mark as sent". Resolves to the saved source or the
   * reason it could not be saved.
   */
  const flush = useCallback(async (): Promise<FlushResult> => {
    const session = current.current
    if (!session || session.closed || session.gone) return { ok: false, message: 'The document is not open.' }
    if (session.conflict) return { ok: false, message: 'Resolve the conflict before continuing.' }
    for (let attempt = 0; attempt < 3; attempt++) {
      await saveSession(session)
      if (session.closed || session.gone || session.conflict || session.saveState === 'failed' || !session.dirty) break
    }
    if (session.closed || session.gone) return { ok: false, message: 'The document is not open.' }
    if (session.conflict) return { ok: false, message: 'The file changed outside Wisch.' }
    if (session.saveState === 'failed' || session.dirty) return { ok: false, message: 'The document could not be saved.' }
    // An untouched document opened in Wisch still gets its `created` entry on its first save.
    await ensureCreatedHistory(session)
    if (session.closed || session.gone) return { ok: false, message: 'The document is not open.' }
    return { ok: true, source: session.text }
  }, [])

  /** Resolves an open conflict with the user's choice; never overwrites silently. */
  const resolveConflict = useCallback(async (choice: ResolveChoice, mine?: string): Promise<ResolveOutcome> => {
    const session = current.current
    if (!session || session.closed || session.gone || !session.tracker) {
      return { ok: false, message: 'The document is not open.' }
    }
    await session.saving
    const conflict = session.conflict
    if (!conflict) return { ok: false, message: 'There is no conflict to resolve.' }
    const tracker = session.tracker
    const mineSource = mine ?? conflict.mine
    clearTimeout(session.timer)
    session.timer = undefined

    let result
    try {
      result = await tracker.resolveConflict(choice, choice === 'keep-theirs' ? undefined : mineSource)
    } catch {
      return { ok: false, message: 'The document could not be saved.' }
    }
    if (!result.ok) return { ok: false, message: result.error }

    if (conflict.theirs === null && (choice === 'keep-theirs' || choice === 'keep-copy')) {
      session.conflict = undefined
      session.dirty = false
      dropDraft(session)
      tracker.dispose()
      session.gone = true
      session.reportMissing()
      return { ok: true }
    }

    if (choice === 'keep-mine') {
      let source = result.source
      if (!session.settingsRecorded) {
        try {
          const active = await resolveActiveSettings(
            session.provider,
            session.index(),
            session.path,
            source,
            session.browserLocale,
          )
          const applied = applyFirstSaveSettings(source, session.path, active)
          if (applied.recorded) {
            session.settingsRecorded = true
            if (applied.source !== source) {
              const saved = await tracker.save(applied.source)
              if (saved.ok) source = applied.source
            }
          }
        } catch {
          // Keep the resolved source even if recording settings failed.
        }
      }
      session.text = source
    } else {
      session.text = result.source
    }

    session.dirty = false
    session.conflict = undefined
    session.saveState = 'saved'
    dropDraft(session)
    session.publish()
    return { ok: true }
  }, [])

  /**
   * Replaces the whole document (for example with a pasted AI answer) after
   * saving pending edits. Records a "Before agent edit" history entry first.
   */
  const replace = useCallback(async (next: string): Promise<ReplaceResult> => {
    const session = current.current
    if (!session || session.closed || session.gone || !session.tracker) {
      return { ok: false, message: 'The document is not open.' }
    }
    clearTimeout(session.timer)
    session.timer = undefined
    await session.saving
    if (session.conflict) return { ok: false, message: 'Resolve the conflict before replacing the document.' }
    if (session.dirty) await saveSession(session)
    if (session.closed || session.gone || session.conflict || !session.tracker || session.tracker.baseVersionTag === null) {
      return { ok: false, message: 'The document could not be saved first. Try again.' }
    }

    const tracker = session.tracker
    const before = session.text
    let result: ReplaceResult = { ok: true }
    clearNoticeTimer(session)
    session.saveState = 'saving'
    session.publish()
    const operation = (async () => {
      const recorded = await recordEntry(session.provider, session.path, before, {
        kind: 'agent-edit',
        now: new Date(),
      })
      if (!recorded.ok) {
        result = {
          ok: false,
          message: recorded.error.code === 'permission-lost'
            ? 'Wisch lost access to this folder.'
            : 'The history entry could not be saved.',
        }
        return
      }
      let written
      try {
        written = await tracker.save(next)
      } catch {
        result = { ok: false, message: 'The document could not be saved.' }
        return
      }
      if (!written.ok) {
        result = { ok: false, message: 'The file changed outside Wisch.' }
        return
      }
      session.text = next
      session.dirty = false
      session.conflict = undefined
      session.saveState = 'saved'
      dropDraft(session)
      result = { ok: true }
    })()
    session.saving = operation
    try {
      await operation
    } finally {
      if (session.saving === operation) session.saving = undefined
    }
    if (!session.closed) {
      if (!result.ok) {
        session.saveState = session.conflict ? 'conflict' : session.dirty ? 'unsaved' : 'saved'
        session.publish()
      } else {
        session.publish()
      }
    }
    return result
  }, [])

  /** Removes a recovery draft after the user downloaded it. */
  const discardDraft = useCallback(() => {
    const session = current.current
    if (!session) return
    dropDraft(session)
    setState(previous => previous.status === 'missing' ? { status: 'missing' } : previous)
  }, [])

  return { state, edit, replace, flush, resolveConflict, discardDraft }
}

export type ReplaceResult = { ok: true } | { ok: false; message: string }

export type FlushResult = { ok: true; source: string } | { ok: false; message: string }
