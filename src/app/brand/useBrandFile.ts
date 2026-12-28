import { useCallback, useEffect, useRef, useState } from 'react'
import { readText, writeText, type StorageProvider, type VersionTag } from '../../storage'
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
 *
 * `canSave` may return a promise because theme validation runs in the native
 * core (over HTTP in `wisch ui`). Validation results are cached by text.
 */
export function useBrandFile(
  provider: StorageProvider,
  path: string,
  canSave: (text: string) => boolean | Promise<boolean>,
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
  const validationCache = useRef(new Map<string, boolean>())
  const validationSequence = useRef(0)

  const check = useCallback(async (text: string): Promise<boolean> => {
    const cached = validationCache.current.get(text)
    if (cached !== undefined) return cached
    const valid = Boolean(await canSaveRef.current(text))
    validationCache.current.set(text, valid)
    return valid
  }, [])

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
    validationCache.current.clear()
    validationSequence.current = 0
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
      if (current.dirty && current.tag !== null) {
        // Finish the pending valid edit when leaving the editor.
        const text = current.text
        const expected = current.tag
        void check(text).then(valid => {
          if (valid) return writeText(provider, path, text, expected)
          return undefined
        }).catch(() => undefined)
      }
    }
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Validation helpers read refs and are stable.
  }, [provider, path, check])

  const save = useCallback(async () => {
    const current = session.current
    if (current.closed || current.saving || !current.dirty || current.tag === null) return
    clearTimeout(current.timer)
    const content = current.text
    const expected = current.tag
    if (!await check(content)) {
      if (!current.closed && current.text === content) {
        setState(previous => ({ ...previous, save: 'failed' }))
      }
      return
    }
    if (current.closed || current.text !== content || current.tag !== expected || !current.dirty) return
    current.saving = true
    setState(previous => ({ ...previous, save: 'saving' }))
    const result = await writeText(provider, path, content, expected)
    current.saving = false
    if (current.closed) return
    if (result.ok) {
      current.tag = result.value
      current.savedText = content
      if (current.text === content) current.dirty = false
      if (current.text === content) {
        setState(previous => ({ ...previous, save: current.dirty ? 'failed' : 'saved' }))
        return
      }
      // Typing continued while the write was in flight.
      const valid = await check(current.text)
      if (current.closed) return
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
  }, [provider, path, check])

  useEffect(() => {
    saveRef.current = save
  }, [save])

  const update = useCallback((next: string) => {
    const current = session.current
    if (current.closed) return
    current.text = next
    current.dirty = next !== current.savedText
    clearTimeout(current.timer)
    if (!current.dirty) {
      setState(previous => ({ ...previous, text: next, save: 'saved' }))
      return
    }
    const saveState: SaveState = current.saving ? 'saving' : 'unsaved'
    setState(previous => ({ ...previous, text: next, save: saveState }))
    const sequence = ++validationSequence.current
    void check(next).then(valid => {
      if (current.closed || current.text !== next || validationSequence.current !== sequence) return
      if (!valid) {
        clearTimeout(current.timer)
        setState(previous => ({ ...previous, save: 'failed' }))
        return
      }
      setState(previous => ({
        ...previous,
        save: current.saving ? 'saving' : current.dirty ? 'unsaved' : 'saved',
      }))
      if (current.dirty && !current.saving) {
        clearTimeout(current.timer)
        current.timer = setTimeout(() => void saveRef.current(), delayRef.current)
      }
    }, () => {
      if (current.closed || current.text !== next || validationSequence.current !== sequence) return
      clearTimeout(current.timer)
      setState(previous => ({ ...previous, save: 'failed' }))
    })
  }, [check])

  return { state, update, flush: save }
}
