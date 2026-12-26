import { createFileRoute } from '@tanstack/react-router'
import { SettingsArea, validateSettingsSearch } from '../app/brand/SettingsArea'

export const Route = createFileRoute('/settings')({
  validateSearch: validateSettingsSearch,
  component: Settings,
})

function Settings() {
  const { ws, tab, id, builtin } = Route.useSearch()
  return <SettingsArea key={ws} ws={ws} tab={tab} id={id} builtin={builtin} />
}
