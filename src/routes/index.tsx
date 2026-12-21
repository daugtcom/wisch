import { createFileRoute, Navigate } from '@tanstack/react-router'
import { lastDocument } from '../app/recents'
import { Start } from '../app/Start'

export const Route = createFileRoute('/')({
  component: Home,
})

/** Returning users land in their last document; everyone else sees the start screen. */
function Home() {
  const last = lastDocument()
  if (last) return <Navigate to="/edit" search={{ ws: last.workspace, doc: last.path }} replace />
  return <Start />
}
