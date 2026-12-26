# Deploying Wisch to Cloudflare Pages

Wisch is a static single-page app deployed to Cloudflare Pages at
[`wisch.daugt.com`](https://wisch.daugt.com). The build output is `dist/client/`.

## Pages project settings

> **Do not use the old Git-connected `npm run build` setting on a Rust branch.**
> The Pages build image does not provide Rust. Use the manual
> **Deploy to Cloudflare Pages (manual)** Actions workflow instead; it builds
> and verifies the app before uploading `dist/client`.
>
> If `wisch` is already a Git-connected project, turn its automatic
> deployments off before merging a Rust branch.

| Setting | Value |
| --- | --- |
| Project name | `wisch` |
| Production branch | `main` |
| Deployment | Direct Upload from GitHub Actions |
| Build | `.github/workflows/deploy-pages.yml` (manual only) |
| Uploaded directory | `dist/client` |
| CI environment | Node and Rust from `mise.toml`, with the `wasm32-unknown-unknown` target |

There is no Pages Function and no server runtime. The output directory already
contains `_shell.html`, `_headers` and `_redirects` (the last two are copied
from `public/` by Vite).

## Engine build and split WASM

`mise run build` compiles the Rust engine first, so the build needs Rust with
the `wasm32-unknown-unknown` target and the `wasm-bindgen` CLI version pinned
in `mise.toml`, which matches `Cargo.lock` (see the [README](../README.md#development)). The manual Actions
workflow runs `mise run setup:wasm` to install those tools, builds and checks
the app, and then uploads the finished directory. Pages itself only receives
static files.

Cloudflare Pages rejects any single file larger than 25 MiB. The engine is
about 25 MiB (26,123,916 bytes), so `build/vite-plugin-engine.ts` splits it:

- The plugin's `generateBundle` hook splits the emitted `.wasm` asset into
  parts of at most 16 MiB (`wisch_core_bg-<hash>.wasm.part0`, `.part1`) and
  removes the original file.
- The virtual module `virtual:wisch-engine-wasm` gives the worker the part
  URLs. `npm run dev` serves the single file.
- The worker fetches the parts, joins them and instantiates the bytes, so
  they do not depend on a MIME check.
- `node scripts/check-asset-sizes.mjs` fails if any file exceeds 20 MiB or the
  parts do not add up to the built module.

`public/_headers` sets `Cache-Control: public, max-age=31536000, immutable` for
`/assets/*` and `Content-Type: application/wasm` for the `.wasm` and `.wasm.part*`
assets.

`public/_redirects` serves `/assets/*` as-is and rewrites every other path to
`/_shell.html` with status 200, so deep client-side routes boot the SPA. The
asset rule must stay before the catch-all because Cloudflare Pages follows
rewrites even when a matching file exists.

## Offline service worker

`build/vite-plugin-service-worker.ts` writes `dist/client/sw.js` after the
client build. It prepends the precache list (`/_shell.html` and every file in
`dist/client/assets/`, including fonts and the engine's parts) and a cache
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
2. **Create a Direct Upload project.** In **Workers & Pages → Create → Pages**,
   choose **Direct Upload** and create a project named `wisch` with production
   branch `main`. Do not configure a Pages build command: CI builds the app.
3. **Add GitHub secrets.** In the repository open **Settings → Secrets and
   variables → Actions** and add `CLOUDFLARE_ACCOUNT_ID` and
   `CLOUDFLARE_API_TOKEN`. The account ID is shown in the dashboard's API
   section. Create the token under **Account API tokens → Custom Token** with
   **Account → Cloudflare Pages → Edit** permission. Never commit either value.
4. **Deploy manually.** In GitHub open **Actions → Deploy to Cloudflare Pages
   (manual) → Run workflow**. GitHub offers it only once the workflow file is on
   `main`. Then run it on `web-rust` for a preview, or on `main` for
   production. The workflow installs Rust,
   builds and checks the app, then uploads `dist/client` with Wrangler. It has
   no push trigger, so nothing deploys accidentally.
5. **Attach the custom domain.** In the `wisch` Pages project open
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
6. **Verify.** Open `https://wisch.daugt.com/`, follow a deep link directly
   (for example `/start`), create a document and check that the PDF renders and
   Download PDF works. Reload offline, then simulate an update and check that
   the engine still renders offline. Optionally check response headers on an
   asset: `Cache-Control: public, max-age=31536000, immutable` and
   `Content-Type: application/wasm` for the split parts. Check that
   `/robots.txt`, `/sitemap.xml`, `/llms.txt` and `/og/wisch.png` return the
   files, not the HTML shell.
7. **Search consoles.** Optionally add `wisch.daugt.com` to Google Search
   Console and Bing Webmaster Tools, submit
   `https://wisch.daugt.com/sitemap.xml`, and check the share card with a
   preview tool such as the LinkedIn Post Inspector.
8. **Ongoing deploys.** Deployment is manual for now; pushes do not deploy.
   When the owner is ready, add a `push` trigger for `main` to
   `.github/workflows/deploy-pages.yml`. Keep the manual trigger for previews.
