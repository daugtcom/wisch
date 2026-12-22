import { useCallback, useEffect, useRef, useState } from 'react'
import { readText, writeText, type StorageProvider, type VersionTag } from '../../core/storage'
import type { SaveState } from '../useDocument'

export interface BrandFileState {
  /** The path this state belongs to; lets callers ignore a previous file during a switch. */
  path: string
  status: 'loading' | 'missing' | 'ready'
  text: string
  save: SaveState
  /** Incremented when the file was replaced from outside Wisch. */
  revision: number
}

interface FileSession {
  provider: StorageProvider
  path: string
  text: string
  savedText: string
  tag: VersionTag | null
  dirty: boolean
  saving: boolean
  closed: boolean
  timer: ReturnType<typeof setTimeout> | undefined
}

const AUTOSAVE_MS = 400

/**
 * One editable workspace file for the Brand area. Valid edits autosave a
 * short pause after typing, always with the version tag last read; invalid
 * edits are kept in the editor but never written. External changes reload
 * while there are no unsaved edits, and leaving flushes a valid pending edit.
 */
export function useBrandFile(
  provider: StorageProvider,
  path: string,
  canSave: (text: string) => boolean,
  delay = AUTOSAVE_MS,
) {
  const [state, setState] = useState<BrandFileState>({
    path,
    status: 'loading',
    text: '',
    save: 'saved',
    revision: 0,
  })
  const session = useRef<FileSession>({
    provider,
    path,
    text: '',
    savedText: '',
    tag: null,
    dirty: false,
    saving: false,
    closed: false,
    timer: undefined,
  })
  const canSaveRef = useRef(canSave)
  const delayRef = useRef(delay)
  const saveRef = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    canSaveRef.current = canSave
  }, [canSave])

  useEffect(() => {
    delayRef.current = delay
  }, [delay])

  useEffect(() => {
    const current: FileSession = {
      provider,
      path,
      text: '',
      savedText: '',
      tag: null,
      dirty: false,
      saving: false,
      closed: false,
      timer: undefined,
    }
    session.current = current
    setState({ path, status: 'loading', text: '', save: 'saved', revision: 0 })

    readText(provider, path).then(result => {
      if (current.closed) return
      if (!result.ok) {
        setState(previous => ({ ...previous, status: 'missing' }))
        return
      }
      current.text = result.value.text
      current.savedText = result.value.text
      current.tag = result.value.versionTag
      setState(previous => ({ ...previous, status: 'ready', text: current.text, save: 'saved' }))
    })

    let unsubscribe: (() => void) | undefined
    provider.watch(event => {
      if (current.closed || !event.ok || event.value.path !== path) return
      const change = event.value
      if (change.type === 'deleted') {
        setState(previous => ({ ...previous, save: 'failed' }))
        return
      }
      if (change.versionTag === current.tag || current.saving || current.dirty) return
      readText(provider, path).then(result => {
        if (current.closed || !result.ok || current.dirty) return
        current.text = result.value.text
        current.savedText = result.value.text
        current.tag = result.value.versionTag
        setState(previous => ({
          ...previous,
          status: 'ready',
          text: current.text,
          save: 'updated-outside',
          revision: previous.revision + 1,
        }))
      })
    }).then(result => {
      if (!result.ok) return
      if (current.closed) result.value()
      else unsubscribe = result.value
    })

    return () => {
      current.closed = true
      unsubscribe?.()
      clearTimeout(current.timer)
      if (current.dirty && current.tag !== null && canSaveRef.current(current.text)) {
        // Finish the pending valid edit when leaving the editor.
        void writeText(provider, path, current.text, current.tag)
      }
    }
  }, [provider, path])

  const save = useCallback(async () => {
    const current = session.current
    if (current.closed || current.saving || !current.dirty || current.tag === null) return
    if (!canSaveRef.current(current.text)) return
    clearTimeout(current.timer)
    const content = current.text
    const expected = current.tag
    current.saving = true
    setState(previous => ({ ...previous, save: 'saving' }))
    const result = await writeText(provider, path, content, expected)
    current.saving = false
    if (current.closed) return
    if (result.ok) {
      current.tag = result.value
      current.savedText = content
      if (current.text === content) current.dirty = false
      const valid = canSaveRef.current(current.text)
      setState(previous => ({
        ...previous,
        save: current.dirty ? (valid ? 'unsaved' : 'failed') : 'saved',
      }))
      if (current.dirty && valid) {
        clearTimeout(current.timer)
        current.timer = setTimeout(() => void saveRef.current(), delayRef.current)
      }
    } else {
      setState(previous => ({
        ...previous,
        save: result.error.code === 'conflict' ? 'conflict' : 'failed',
      }))
    }
  }, [provider, path])

  useEffect(() => {
    saveRef.current = save
  }, [save])

  const update = useCallback((next: string) => {
    const current = session.current
    if (current.closed) return
    current.text = next
    current.dirty = next !== current.savedText
    clearTimeout(current.timer)
    const valid = canSaveRef.current(next)
    const saveState: SaveState = !current.dirty
      ? 'saved'
      : !valid
        ? 'failed'
        : current.saving
          ? 'saving'
          : 'unsaved'
    setState(previous => ({ ...previous, text: next, save: saveState }))
    if (current.dirty && valid) {
      current.timer = setTimeout(() => void saveRef.current(), delayRef.current)
    }
  }, [])

  return { state, update, flush: save }
}
