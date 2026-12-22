import {
  ClientOnly,
  Outlet,
  createRootRoute,
  HeadContent,
  Scripts,
} from '@tanstack/react-router'
import { useEffect } from 'react'
import { registerServiceWorker } from '../app/service-worker'
import { seoHead } from '../app/seo'
import styles from '../app/styles/index.css?url'
import { useApplyPreferences } from '../app/preferences'
import { ShortcutHost } from '../app/shortcuts'

export const Route = createRootRoute({
  head: ({ matches }) => {
    const seo = seoHead(matches.at(-1)?.routeId)
    return {
      meta: [
        {
          charSet: 'utf-8',
        },
        {
          name: 'viewport',
          content: 'width=device-width, initial-scale=1',
        },
        ...seo.meta,
        { name: 'application-name', content: 'Wisch' },
        { name: 'apple-mobile-web-app-title', content: 'Wisch' },
        { name: 'author', content: 'daugt' },
      ],
      links: [
        { rel: 'stylesheet', href: styles },
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
        { rel: 'manifest', href: '/site.webmanifest' },
        ...seo.links,
      ],
      scripts: seo.scripts,
    }
  },
  component: RootComponent,
})

function RootComponent() {
  useEffect(registerServiceWorker, [])
  const preferences = useApplyPreferences()

  return (
    <html lang={preferences.language}>
      <head>
        <HeadContent />
        {/* Outside `head()`: HeadContent keeps only one meta tag per name. */}
        <meta name="theme-color" content="#f8f9f5" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#141a16" media="(prefers-color-scheme: dark)" />
      </head>
      <body>
        {/* Hydrate the shared SPA shell before rendering the current URL. */}
        <ClientOnly>
          <Outlet />
          <ShortcutHost />
        </ClientOnly>
        <Scripts />
      </body>
    </html>
  )
}
