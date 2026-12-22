import { createFileRoute } from '@tanstack/react-router'
import { Changelog } from '../app/Changelog'

export const Route = createFileRoute('/changelog')({
  component: Changelog,
})
