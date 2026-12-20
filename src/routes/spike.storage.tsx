import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import type { Entry, Store } from '../spike/files'
import { openTree } from '../spike/opfs'

export const Route = createFileRoute('/spike/storage')({ component: Storage })

function Storage() {
  const [typst, setTypst] = useState('loading')
  useEffect(() => {
    const worker = new Worker(new URL('../spike/typst.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => data === 'loaded' ? worker.postMessage('parse') : setTypst(data)
    worker.onerror = event => setTypst(event.message)
    return () => worker.terminate()
  }, [])
  return <main>
    <h1>Storage spike</h1>
    <p>Typst worker: {typst}</p>
    <Panel name="OPFS" open={openTree} />
    <Panel name="SQLite" open={openSqlite} />
  </main>
}

async function openSqlite() {
  return (await import('../spike/sqlite')).openSqlite()
}

function Panel({ name, open }: { name: string; open: typeof openTree }) {
  const [store, setStore] = useState<Store>()
  const [rows, setRows] = useState<Entry[]>([])
  const [status, setStatus] = useState('Opening')
  const report = (error: unknown) => setStatus(String(error))
  useEffect(() => {
    let disposed = false
    let cleanup: (() => void) | undefined
    open(report).then(db => {
      if (disposed) return db.close()
      const refresh = () => setRows(db.files.toArray)
      const subscription = db.files.subscribeChanges(refresh)
      cleanup = () => {
        subscription.unsubscribe()
        db.close()
      }
      refresh()
      setStore(db)
      setStatus('Ready')
    }).catch(report)
    return () => {
      disposed = true
      cleanup?.()
    }
  }, [open])

  return <section aria-label={name}>
    <h2>{name}</h2>
    <form onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      const path = `${data.get('area')}/${data.get('path')}`
      setStatus('Saving')
      store?.save(path, String(data.get('text'))).then(() => setStatus('Saved')).catch(report)
    }}>
      <label>Area <select name="area">
        <option value="workspace">Workspace</option>
        <option value="drafts">Recovery drafts</option>
      </select></label>
      <label>Path <input required name="path" defaultValue="bids/letter.md" /></label>
      <label>Text <textarea name="text" /></label>
      <button disabled={!store || status === 'Saving'}>Save</button>
      <output>{status}</output>
    </form>
    <ul>{rows.map(row => <li key={row.path} title={row.versionTag}>{row.path}: {row.text}</li>)}</ul>
  </section>
}
