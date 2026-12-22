import { createFileRoute } from '@tanstack/react-router'
import { About } from '../app/About'

// Title and description live with the other page metadata in `app/seo.ts`.
export const Route = createFileRoute('/about')({
  component: About,
})
