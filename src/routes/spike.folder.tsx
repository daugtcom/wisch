import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useEffectEvent, useState } from 'react'
import { change, copyPath, list, read, save, watch, type Draft, type Snapshot } from '../spike/folder'
import { recover, remember, workspace, type Workspace } from '../spike/recovery'

export const Route = createFileRoute('/spike/folder')({ component: Folder })

const access = { mode: 'readwrite' } as const
type Editor = Draft & { outside?: Snapshot | null; updated?: boolean }

function Folder() {
  const [folder, setFolder] = useState<Workspace>()
  const [connected, setConnected] = useState(false)
  const [busy, setBusy] = useState(true)
  const [paths, setPaths] = useState<string[]>([])
  const [editor, setEditor] = useState<Editor | null>(null)
  const [error, setError] = useState('')
  const dirty = editor && editor.text !== editor.base?.text

  function report(reason: unknown) {
    if (reason instanceof DOMException) {
      if (reason.name === 'AbortError') return
      if (reason.name === 'NotAllowedError') setConnected(false)
    }
    setError(String(reason))
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (reason) {
      report(reason)
    } finally {
      setBusy(false)
    }
  }

  async function commit(current: Workspace, draft: Draft, copy = false) {
    const result = await save(current.root, copy ? { path: copyPath(draft.path), text: draft.text, base: null } : draft)
    if ('saved' in result) {
      remember(current, null)
      setEditor(result.saved)
      setPaths(await list(current.root))
    } else if (copy) {
      throw new Error(`${copyPath(draft.path)} already exists. Download your draft instead.`)
    } else {
      setEditor({ ...draft, outside: result.conflict })
    }
  }

  async function connect(current: Workspace, request = false, draft: Draft | null = editor ?? recover(current)) {
    const { root } = current
    setFolder(current)
    setEditor(draft)
    setConnected(false)
    // Chrome grants again without a prompt only after "Allow on every visit" or for installed apps.
    const permission = request
      ? await root.requestPermission(access)
      : await root.queryPermission(access)
    if (permission !== 'granted') {
      setError(permission === 'denied' ? 'Allow file editing in site settings and reconnect.' : 'Reconnect to resume editing.')
      return
    }
    setPaths(await list(root))
    setConnected(true)
    if (draft) {
      // Recovered drafts are saved under the same conflict rule as any other save.
      const disk = await read(root, draft.path)
      const state = change(draft, disk)
      if (state === 'unchanged' && draft.text !== draft.base?.text) await commit(current, draft)
      else if (state === 'conflict') setEditor({ ...draft, outside: disk })
      else setEditor(disk && { path: draft.path, base: disk, text: disk.text, updated: state === 'reload' })
    }
  }

  useEffect(() => {
    void run(async () => {
      const last = await workspace()
      if (last) await connect(last)
    })
  }, [])

  async function pick() {
    const root = await window.showDirectoryPicker!(access)
    const last = await workspace()
    // Reopening the same folder keeps its recovery drafts.
    const next = last && await last.root.isSameEntry(root)
      ? { root, key: last.key }
      : { root, key: `folder:${crypto.randomUUID()}` }
    await workspace(next)
    await connect(next, false, recover(next))
  }

  const refresh = useEffectEvent(async (current: Workspace, poll: boolean, active: () => boolean) => {
    const path = editor?.path
    try {
      if (await current.root.queryPermission(access) !== 'granted') {
        throw new DOMException('Reconnect to resume editing.', 'NotAllowedError')
      }
      const files = await list(current.root)
      const cached = editor?.outside === undefined ? editor?.base : editor.outside
      const disk = path ? await read(current.root, path, poll && cached ? cached : undefined) : null
      if (!active()) return
      setPaths(files)
      setEditor(previous => {
        if (!previous || previous.path !== path) return previous
        switch (change(previous, disk)) {
          case 'unchanged': return { ...previous, base: disk, outside: undefined }
          case 'conflict': return { ...previous, outside: disk }
          case 'reload': return disk && { path, base: disk, text: disk.text, updated: true }
        }
      })
    } catch (reason) {
      if (active()) report(reason)
    }
  })

  useEffect(() => {
    if (!folder || !connected || busy) return
    let active = true
    const stop = watch(folder.root, poll => refresh(folder, poll, () => active))
    return () => {
      active = false
      stop()
    }
  }, [folder, connected, busy])

  function edit(next: Editor | null) {
    setEditor(next)
    try {
      remember(folder!, next)
    } catch (reason) {
      setError(`Recovery unavailable. Download your draft. ${reason}`)
    }
  }

  if (!window.showDirectoryPicker) {
    return <p>Local folder editing is unavailable. Use a browser workspace or open this page in desktop Chrome or Edge over HTTPS.</p>
  }
  return (
    <main>
      <h1>Folder workspace</h1>
      <button disabled={busy || !!dirty} onClick={() => run(pick)}>Open folder</button>
      {folder && !connected && <button disabled={busy} onClick={() => run(() => connect(folder, true))}>Reconnect</button>}
      {error && <p role="alert">{error}</p>}
      {folder && <h2>{folder.root.name}</h2>}
      {connected && (paths.length ? <ul>
        {paths.map(path => <li key={path}>
          <button disabled={busy || !!dirty} onClick={() => run(async () => {
            const base = await read(folder!.root, path)
            if (!base) throw new Error('File no longer exists.')
            setEditor({ path, base, text: base.text })
          })}>{path}</button>
        </li>)}
      </ul> : <p>No Markdown files found.</p>)}
      {editor && <>
        <h3>{editor.path}</h3>
        {editor.updated && <p role="status">Updated outside Wisch</p>}
        <textarea aria-label="Wisch version" rows={12} style={{ width: '100%' }}
          disabled={busy || !connected} value={editor.text}
          onChange={event => edit({ ...editor, text: event.target.value, updated: false })} />
        {editor.outside !== undefined ? <>
          <h3>Conflict: outside version</h3>
          {editor.outside ? <pre aria-label="Outside version">{editor.outside.text}</pre> : <p>File removed outside Wisch.</p>}
          <button disabled={busy} onClick={() => edit(editor.outside
            ? { path: editor.path, base: editor.outside, text: editor.outside.text } : null)}>Keep outside version</button>
          <button disabled={busy || !connected} onClick={() => run(() =>
            commit(folder!, { path: editor.path, text: editor.text, base: editor.outside ?? null }))}>Keep Wisch version</button>
          <button disabled={busy || !connected} onClick={() => run(() => commit(folder!, editor, true))}>Save Wisch copy</button>
        </> : <button disabled={busy || !connected || !dirty} onClick={() => run(() => commit(folder!, editor))}>Save</button>}
        {dirty && <>
          <a download={editor.path.split('/').pop()} href={`data:text/markdown;charset=utf-8,${encodeURIComponent(editor.text)}`}>Download draft</a>
          <button disabled={busy} onClick={() => edit(null)}>Discard draft</button>
        </>}
      </>}
    </main>
  )
}
