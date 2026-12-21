import { createFileRoute } from '@tanstack/react-router'
import { Start } from '../app/Start'

export const Route = createFileRoute('/start')({
  component: Start,
})
