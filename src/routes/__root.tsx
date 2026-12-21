import {
  ClientOnly,
  Outlet,
  createRootRoute,
  HeadContent,
  Scripts,
} from '@tanstack/react-router'
import { useEffect } from 'react'
import { registerServiceWorker } from '../app/service-worker'
import styles from '../app/styles/index.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      {
        charSet: 'utf-8',
      },
      {
        name: 'viewport',
        content: 'width=device-width, initial-scale=1',
      },
      {
        title: 'Wisch',
      },
      { name: 'theme-color', content: '#f8f9f5', media: '(prefers-color-scheme: light)' },
      { name: 'theme-color', content: '#141a16', media: '(prefers-color-scheme: dark)' },
    ],
    links: [{ rel: 'stylesheet', href: styles }],
  }),
  component: RootComponent,
})

function RootComponent() {
  useEffect(registerServiceWorker, [])

  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {/* Hydrate the shared SPA shell before rendering the current URL. */}
        <ClientOnly>
          <Outlet />
        </ClientOnly>
        <Scripts />
      </body>
    </html>
  )
}
