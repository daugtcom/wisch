import { createFileRoute } from '@tanstack/react-router'
import { BrandArea, isBrandTab, type BrandTab } from '../app/brand/BrandArea'
import { BROWSER_WORKSPACE } from '../app/workspaces'

interface BrandSearch {
  ws: string
  tab?: BrandTab
  id?: string
}

export const Route = createFileRoute('/brand')({
  validateSearch: (search: Record<string, unknown>): BrandSearch => ({
    ws: typeof search.ws === 'string' && search.ws ? search.ws : BROWSER_WORKSPACE,
    ...(isBrandTab(search.tab) ? { tab: search.tab } : {}),
    ...(typeof search.id === 'string' && search.id ? { id: search.id } : {}),
  }),
  component: Brand,
})

function Brand() {
  const { ws, tab, id } = Route.useSearch()
  return <BrandArea ws={ws} tab={tab} id={id} />
}
