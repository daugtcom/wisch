# Deploying Wisch to Cloudflare Pages

Wisch is a static single-page app deployed to Cloudflare Pages at
[`wisch.daugt.com`](https://wisch.daugt.com). The build output is `dist/client/`.

## Pages project settings

| Setting | Value |
| --- | --- |
| Git repository | `daugtcom/wisch` (GitHub) |
| Production branch | `main` |
| Framework preset | `None` |
| Build command | `npm run build` |
| Build output directory | `dist/client` |
| Root directory | empty (repository root) |
| Environment variable | `NODE_VERSION=24` |

There is no Pages Function and no server runtime. The output directory already
contains `_shell.html`, `_headers` and `_redirects` (the last two are copied
from `public/` by Vite).

## Split Typst compiler WASM

Cloudflare Pages rejects any single file larger than 25 MiB. The Typst compiler
WASM from `@myriaddreamin/typst-ts-web-compiler` is about 27 MiB
(28,325,178 bytes), so `build/vite-plugin-split-wasm.ts` handles it at build
time:

- Vite emits the WASM asset as usual from the worker's `?url` import.
- The plugin's `generateBundle` hook finds the emitted `.wasm` asset larger
  than 25 MiB, splits it into sequential byte-range parts of at most 24 MiB
  (`typst_ts_web_compiler_bg-<hash>.wasm.part0`,
  `typst_ts_web_compiler_bg-<hash>.wasm.part1`, ...) and removes the original
  file. The current WASM becomes two parts of about 14.2 MB each.
- The virtual module `virtual:wisch-typst-wasm` tells the worker how many part
  URLs to derive from the original asset URL (the same URL with `.part0`,
  `.part1`, ... appended). In `npm run dev` it returns the single URL, so local
  development is unchanged and never splits the file.
- The worker fetches all parts from the same origin (the browser caches them as
  immutable assets), concatenates them into one `Uint8Array`, and passes a
  `getModule` callback returning those bytes to typst.ts, which instantiates
  the compiler. Since the bytes are instantiated directly, the parts do not
  depend on `WebAssembly.instantiateStreaming` MIME checks.

`public/_headers` sets `Cache-Control: public, max-age=31536000, immutable` for
`/assets/*` and `Content-Type: application/wasm` for the `.wasm` and `.wasm.part*`
assets. Cloudflare's `_headers` patterns allow only one splat per rule, so the
current two parts have explicit rules; extra parts still work in the worker even
if they fall back to `application/octet-stream`.

`public/_redirects` serves `/assets/*` as-is and rewrites every other path to
`/_shell.html` with status 200, so deep client-side routes boot the SPA. The
asset rule must stay before the catch-all because Cloudflare Pages follows
rewrites even when a matching file exists.

## Offline service worker

`build/vite-plugin-service-worker.ts` writes `dist/client/sw.js` after the
client build. It prepends the precache list (`/_shell.html` and every file in
`dist/client/assets/`, including fonts and the split WASM parts) and a cache
version (a hash of that list and the worker source) to
`build/service-worker.js`. Only production builds register the worker, after
the page's `load` event; `npm run dev` never does.

- **Install** caches everything, about 30 MB, before the worker counts as
  installed, so an active worker means the app works offline. Hashed assets
  already cached by an older version are copied instead of downloaded again.
- **Navigations** outside `/assets/` get the cached `/_shell.html`, so every
  route boots offline. `/assets/*` is served cache-first. Anything else goes to
  the network.
- **Updates.** The browser checks `/sw.js` on navigation (`_headers` sets
  `Cache-Control: no-cache`). A new version installs in the background and
  waits; there is no `skipWaiting`. It takes over on the next visit once every
  Wisch tab is closed, then deletes the old caches and claims open clients.
  Open tabs are never reloaded and keep their own version's assets, so no
  unsaved work is lost, and old hashed assets that the new deploy no longer
  serves still load from the old cache.

`public/_redirects` serves `/sw.js` before the shell catch-all.

## Search and AI discovery

Page metadata lives in `src/app/seo.ts`. The root route's `head()` picks the
entry for the deepest matched route and renders the title, description,
canonical link, Open Graph and Twitter tags, and a schema.org JSON-LD graph
(`Organization` daugt, `WebSite`, `SoftwareApplication` Wisch, free, EUR 0).

| Route | Indexed | Canonical |
| --- | --- | --- |
| `/` | yes | `https://wisch.daugt.com/` |
| `/start` | yes | `https://wisch.daugt.com/start` |
| `/about` | yes | `https://wisch.daugt.com/about` |
| `/edit`, `/settings`, `/brand` (redirects to `/settings`) | no (`noindex, nofollow`, no canonical, no share tags) | none |

Only `/` is prerendered, into `_shell.html`, and every path is served that
shell. Without JavaScript, every URL therefore shows the home page metadata;
the router replaces it per route once the app boots, which is what Google and
other rendering crawlers index. Unknown route ids, including the bare root of
the shell, fall back to the home page entry, so the shell is never `noindex`.
Both `theme-color` tags are rendered directly in `__root.tsx`, because
`HeadContent` keeps only one meta tag per name.

The share image `public/og/wisch.png` (1200×630) is referenced as
`https://wisch.daugt.com/og/wisch.png`.

Static files in `public/`:

- `robots.txt` allows every crawler, welcomes the main AI search and training
  crawlers by name, keeps `/edit`, `/settings` and `/brand` out, and points to the sitemap.
- `sitemap.xml` lists the indexed pages. `src/app/seo.test.ts` fails if it
  drifts from the canonical paths in `seo.ts`.
- `llms.txt` ([llmstxt.org](https://llmstxt.org)) summarises Wisch for AI
  assistants: facts, how it works, features, pages and docs links.
- `site.webmanifest` and `favicon.svg` (a copy of `src/app/favicon.svg`, served
  at a stable URL so search engines can fetch the icon).

Each of these, and `/og/*`, has a rule in `_redirects` before the shell
catch-all; the same test checks that. A new public file needs a rule too, or
it is served as the shell. `_headers` gives them a text, XML or manifest
content type and short cache lifetimes, and sets `X-Content-Type-Options`,
`Referrer-Policy` and `Permissions-Policy` for every path. There is
deliberately no Content Security Policy: the Typst worker, WASM and blob PDF
previews would need careful allowances.

The service worker answers every navigation with the cached shell, so opening
`/llms.txt` or `/robots.txt` as a page in a browser that already has Wisch
installed shows the app. Crawlers and `fetch` requests are unaffected.

## Steps the owner must do manually

These happen in the Cloudflare dashboard and GitHub, not in this repository.

1. **Cloudflare account and domain.** Sign in to Cloudflare with access to the
   `daugt.com` zone. If `daugt.com` is not already on Cloudflare, add it as a
   site and change its nameservers at the registrar first.
2. **Connect the repository.** In the Cloudflare dashboard go to
   **Workers & Pages → Create → Pages → Connect to Git**, authorize the
   Cloudflare Pages GitHub app for `daugtcom/wisch`, and select the repository.
3. **Create the project.** Set the project name to `wisch`, production branch
   `main`, and use the build settings from the table above (`npm run build`,
   output `dist/client`, `NODE_VERSION=24`). Click **Save and Deploy** and wait
   for the first deployment to finish. Check `https://wisch.pages.dev/`: paste some text,
   create a document and check that the preview renders and Download PDF works.
4. **Attach the custom domain.** In the `wisch` Pages project open
   **Custom domains → Set up a custom domain** and enter `wisch.daugt.com`.
   Because `daugt.com` is in the same Cloudflare account, Pages normally creates
   the DNS record automatically. If it does not, add this record in the
   `daugt.com` DNS zone:
   - Type: `CNAME`
   - Name: `wisch`
   - Target: `wisch.pages.dev`
   - Proxy status: proxied (orange cloud)
   - TTL: Auto
   Do not add an `A` or `AAAA` record for `wisch`. Wait until the custom domain
   shows **Active** and the certificate is issued.
5. **Verify.** Open `https://wisch.daugt.com/`, follow a deep link directly
   (for example `/start`), create a document and check that the PDF renders. Optionally
   check response headers on an asset: `Cache-Control: public,
   max-age=31536000, immutable` and `Content-Type: application/wasm` for the
   split parts. Check that `/robots.txt`, `/sitemap.xml`, `/llms.txt` and
   `/og/wisch.png` return the files, not the HTML shell.
7. **Search consoles.** Optionally add `wisch.daugt.com` to Google Search
   Console and Bing Webmaster Tools, submit
   `https://wisch.daugt.com/sitemap.xml`, and check the share card with a
   preview tool such as the LinkedIn Post Inspector.
6. **Ongoing deploys.** Pushes to `main` deploy to production automatically.
   Pull requests create preview deployments under `*.wisch.pages.dev` unless
   preview deployments are disabled in the project settings.
