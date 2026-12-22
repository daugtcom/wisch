import { createFileRoute, redirect } from '@tanstack/react-router'
import { validateSettingsSearch } from '../app/brand/SettingsArea'

// Brand is now part of Settings; old links and bookmarks open the same section there.
export const Route = createFileRoute('/brand')({
  validateSearch: validateSettingsSearch,
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/settings', search, replace: true })
  },
})
