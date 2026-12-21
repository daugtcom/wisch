import { useCallback, useEffect, useRef, useState } from 'react'
import { readText, writeText, type StorageProvider, type VersionTag } from '../core/storage'

export type SaveState = 'saved' | 'unsaved' | 'saving' | 'updated-outside' | 'conflict' | 'deleted' | 'failed'

export type DocumentState =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'ready'; text: string; save: SaveState }

const AUTOSAVE_MS = 1000

/** One open document. A session outlives its screen only to finish a pending save. */
interface Session {
  provider: StorageProvider
  path: string
  text: string
  tag: VersionTag | null
  dirty: boolean
  saving?: Promise<void>
  timer?: ReturnType<typeof setTimeout>
  closed: boolean
  show: (save: SaveState) => void
}

async function save(session: Session) {
  clearTimeout(session.timer)
  await session.saving
  if (!session.dirty || session.tag === null) return
  const content = session.text
  session.show('saving')
  session.saving = writeText(session.provider, session.path, content, session.tag).then(result => {
    if (result.ok) {
      session.tag = result.value
      if (session.text === content) session.dirty = false
      session.show(session.dirty ? 'unsaved' : 'saved')
    } else {
      session.show(result.error.code === 'conflict' ? 'conflict' : 'failed')
    }
  }).finally(() => { session.saving = undefined })
  await session.saving
}

/**
 * Loads `path`, autosaves about a second after typing stops, and reloads it
 * when it changes outside Wisch while there are no unsaved edits. A save only
 * succeeds against the version tag Wisch last read, so outside edits are never
 * overwritten.
 */
export function useDocument(provider: StorageProvider, path: string) {
  const [state, setState] = useState<DocumentState>({ status: 'loading' })
  const current = useRef<Session>(undefined)

  useEffect(() => {
    const session: Session = {
      provider, path, text: '', tag: null, dirty: false, closed: false,
      show: saveState => { if (!session.closed) setState({ status: 'ready', text: session.text, save: saveState }) },
    }
    current.current = session
    setState({ status: 'loading' })

    readText(provider, path).then(result => {
      if (session.closed) return
      if (!result.ok) return setState({ status: 'missing' })
      session.text = result.value.text
      session.tag = result.value.versionTag
      session.show('saved')
    })

    let unsubscribe: (() => void) | undefined
    provider.watch(event => {
      if (session.closed || !event.ok || event.value.path !== session.path || session.saving) return
      const change = event.value
      if (change.type === 'deleted') return session.show('deleted')
      if (change.versionTag === session.tag) return
      if (session.dirty) return session.show('conflict')
      readText(provider, path).then(result => {
        if (session.closed || !result.ok || session.dirty) return
        session.text = result.value.text
        session.tag = result.value.versionTag
        session.show('updated-outside')
      })
    }).then(result => {
      if (!result.ok) return
      if (session.closed) result.value()
      else unsubscribe = result.value
    })

    const flush = () => { if (session.dirty) void save(session) }
    window.addEventListener('pagehide', flush)
    return () => {
      session.closed = true
      unsubscribe?.()
      window.removeEventListener('pagehide', flush)
      // Leaving the document saves what is pending instead of dropping it.
      flush()
    }
  }, [provider, path])

  const edit = useCallback((next: string) => {
    const session = current.current
    if (!session || session.closed) return
    session.text = next
    session.dirty = true
    session.show('unsaved')
    clearTimeout(session.timer)
    session.timer = setTimeout(() => void save(session), AUTOSAVE_MS)
  }, [])

  return { state, edit }
}
