import { createFileRoute } from '@tanstack/react-router'
import { CoreGate } from '../app/CoreGate'
import { Workbench } from '../app/Workbench'
import { BROWSER_WORKSPACE } from '../app/workspaces'

interface EditSearch {
  ws: string
  doc?: string
}

export const Route = createFileRoute('/edit')({
  validateSearch: (search: Record<string, unknown>): EditSearch => ({
    ws: typeof search.ws === 'string' && search.ws ? search.ws : BROWSER_WORKSPACE,
    doc: typeof search.doc === 'string' && search.doc ? search.doc : undefined,
  }),
  component: Edit,
})

function Edit() {
  const { ws, doc } = Route.useSearch()
  return <CoreGate><Workbench key={ws} ws={ws} doc={doc} /></CoreGate>
}
