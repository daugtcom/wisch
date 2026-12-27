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
import { loadCore } from '../core-wasm'
import styles from '../app/styles/index.css?url'
import { useApplyPreferences } from '../app/preferences'
import { ShortcutHost } from '../app/shortcuts'
import { LocalSession } from '../app/LocalSession'
import { LOCAL_UI } from '../storage/local-ui'

// `wisch ui` allows no eval: tell zod before any schema is built, or it probes for it.
const noEval = LOCAL_UI ? [{ children: 'globalThis.__zod_globalConfig={jitless:true}' }] : []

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
      scripts: [...noEval, ...(seo.scripts ?? [])],
    }
  },
  component: RootComponent,
})

function RootComponent() {
  useEffect(registerServiceWorker, [])
  // Fetch the core early, for the code that will call it synchronously. A
  // failure, such as leaving the page meanwhile, can wait: the next `loadCore`
  // tries again and reports it to whoever needs the core.
  useEffect(() => void loadCore().catch(() => {}), [])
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
          <LocalSession>
            <Outlet />
            <ShortcutHost />
          </LocalSession>
        </ClientOnly>
        <Scripts />
      </body>
    </html>
  )
}
