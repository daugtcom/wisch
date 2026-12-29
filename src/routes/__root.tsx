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
import { LoadingScreen } from '../app/LoadingScreen'
import { LocalSession } from '../app/LocalSession'
import { LOCAL_UI } from '../storage/local-ui'

// `wisch ui` allows no eval: tell zod before any schema is built, or it probes for it.
const noEval = LOCAL_UI ? [{ children: 'globalThis.__zod_globalConfig={jitless:true}' }] : []

// Runs before the body paints so the shell loader already matches the stored or
// system theme instead of flashing light (and white) on the way in.
const bootTheme = `(function(){var d=null;try{var p=JSON.parse(localStorage.getItem('wisch:preferences')||'{}');if(p.appearance==='light')d=false;else if(p.appearance==='dark')d=true}catch(e){}if(d===null)d=matchMedia('(prefers-color-scheme: dark)').matches;var r=document.documentElement;r.dataset.theme=d?'dark':'light';r.style.colorScheme=d?'dark':'light'})()`

// Critical copy of the loading screen and ground colours, so the shell's
// fallback loader paints before (or without) the bundled stylesheet. Values
// mirror tokens.css; the stylesheet replaces them as soon as it loads.
const bootStyle = `html{background:#f8f9f5}html[data-theme=dark]{background:#161815;color-scheme:dark}body{margin:0}.loading-screen{box-sizing:border-box;display:grid;place-content:center;justify-items:center;gap:14px;min-height:100dvh;padding:24px;background:#f8f9f5}html[data-theme=dark] .loading-screen{background:#161815}.loading-mark{display:block;width:30px;height:30px;color:#3e6b45}html[data-theme=dark] .loading-mark{color:#99c09c}.loading-mark svg{display:block;width:100%;height:100%}.loading-text{margin:0;color:#575f55;font-family:'Hanken Grotesk',ui-sans-serif,system-ui,sans-serif;font-size:.875rem;line-height:1.5;text-align:center}html[data-theme=dark] .loading-text{color:#acb0a8}`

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
      scripts: [{ children: bootTheme }, ...noEval, ...(seo.scripts ?? [])],
    }
  },
  component: RootComponent,
})

function RootComponent() {
  useEffect(registerServiceWorker, [])
  // Fetch the core early without holding up the screen. Whoever needs it waits
  // with `loadCore`, which tries again after a failure and reports it.
  useEffect(() => void loadCore().catch(() => {}), [])
  const preferences = useApplyPreferences()

  return (
    // The boot script sets data-theme, color-scheme and lang before hydration.
    <html lang={preferences.language} suppressHydrationWarning>
      <head>
        <style id="boot-style" dangerouslySetInnerHTML={{ __html: bootStyle }} />
        <HeadContent />
        {/* Outside `head()`: HeadContent keeps only one meta tag per name. */}
        <meta name="theme-color" content="#f8f9f5" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#161815" media="(prefers-color-scheme: dark)" />
      </head>
      <body>
        {/* Hydrate the shared SPA shell before rendering the current URL. The
            fallback is the shell's own loader, so even before the JS arrives the
            page shows the mark instead of a blank white screen. */}
        <ClientOnly fallback={<LoadingScreen />}>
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
