import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/')({
  component: Home,
})

function Home() {
  return (
    <div>
      <h1>Wisch</h1>
      <p>Plain text. Proper paperwork.</p>
    </div>
  )
}