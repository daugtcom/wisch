import { createFileRoute, Navigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { LoadingScreen } from '../app/LoadingScreen'
import { lastDocument } from '../app/recents'
import { Start } from '../app/Start'
import { browserStorageScope } from '../app/workspaces'

export const Route = createFileRoute('/')({
  component: Home,
})

/** Returning users land in their last document; everyone else sees the start screen. */
function Home() {
  const [last, setLast] = useState<ReturnType<typeof lastDocument> | null>(null)
  useEffect(() => {
    let active = true
    void browserStorageScope().then(scope => { if (active) setLast(lastDocument(scope)) })
    return () => { active = false }
  }, [])
  if (last === null) return <LoadingScreen />
  if (last) return <Navigate to="/edit" search={{ ws: last.workspace, doc: last.path }} replace />
  return <Start />
}
