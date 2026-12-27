import {
  ClientOnly,
  Outlet,
  createRootRoute,
  HeadContent,
  Scripts,
} from '@tanstack/react-router'
import { useEffect, useState } from 'react'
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
          <CoreGate />
        </ClientOnly>
        <Scripts />
      </body>
    </html>
  )
}

function CoreGate() {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  useEffect(() => {
    let mounted = true
    void loadCore().then(
      () => { if (mounted) setState('ready') },
      () => { if (mounted) setState('error') },
    )
    return () => { mounted = false }
  }, [])
  if (state === 'loading') return <p>Loading Wisch…</p>
  if (state === 'error') return <p role="alert">The Wisch core could not be loaded. Please reload the page.</p>
  return (
    <LocalSession>
      <Outlet />
      <ShortcutHost />
    </LocalSession>
  )
}
