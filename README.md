# Wisch

**Plain text. Proper paperwork.**

Deutsch: **Jeder Wisch ein Meisterwerk.**

Wisch turns plain text into properly typeset PDFs, consistently — by hand or through an AI assistant. Write a letter, proposal or agreement in Markdown, apply a reusable profile and theme, and download a PDF directly in the browser. Files stay plain files in a workspace you own; nothing needs an account.

Provided by [daugt](https://daugt.com) · `wisch.daugt.com`

English is the primary interface language. Document language is independent of it.

- [SPEC.md](SPEC.md) — index of the settled specification in [docs/spec/](docs/spec/)
- [docs/deploy.md](docs/deploy.md) — Cloudflare Pages setup
- [AGENTS.md](AGENTS.md) — conventions for agents working in this repo

## Development

Requires Node.js 24 or newer, npm and Rust with the wasm target. `wasm-bindgen` must match the version in `Cargo.lock`:

```sh
rustup target add wasm32-unknown-unknown
cargo install --locked wasm-bindgen-cli --version "$(cargo pkgid wasm-bindgen | sed 's/.*@//')"
```

`vite` and `vite build` compile the engine first; restart the dev server after changing Rust code.

```sh
npm install
npx playwright install chromium firefox webkit   # once, for browser and e2e tests
npm run dev
```

| Script | Does |
|---|---|
| `dev` | Start the dev server |
| `build` | Build the engine and the static app into `dist/client/` (engine WASM as one file under 25 MiB) |
| `preview` | Serve the production build locally |
| `lint` | Oxlint, including the `src/core` boundary rule |
| `typecheck` | Type-check without emitting |
| `test` | Unit tests plus browser storage tests in Chromium (Vitest) |
| `test:browsers` | Browser storage tests in Chromium, Firefox and WebKit |
| `test:e2e` | Build, then Playwright e2e against the static output (Chromium) |
| `test:e2e:all` | The same in Chromium, Firefox and WebKit |
| `check` | lint + typecheck + test |

CI runs lint, typecheck, unit tests, browser tests and e2e in all three browsers (`.github/workflows/ci.yml`); Dependabot updates npm packages and actions weekly.

## Architecture

- `crates/wisch-core/` — the Rust engine that checks and typesets documents, in the app as WebAssembly.
- `src/core/` — the framework-free TypeScript workspace logic: frontmatter editing, history, sync/recovery, templates, move/rename, ZIP and agent commands. Its older check and render pipeline is only a reference for the Rust tests. Must not import React, browser UI or `src/render`.
- `src/render/` — the engine in a Web Worker and the PDF.js preview; bundled fonts, works offline.
- `src/storage/` — storage providers on one handle-based implementation: browser (OPFS) and local folder (File System Access, Chrome/Edge).
- `src/app/` — the editor UI (React, TanStack Start SPA, CodeMirror 6, Base UI). Design system in [DESIGN.md](DESIGN.md).
- `src/render/engine/` is the one path from a document to its problems and PDF, shared by the editor preview, export, settings previews and agents.

Deployment, headers and redirects are in [docs/deploy.md](docs/deploy.md).
