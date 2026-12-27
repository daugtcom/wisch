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

Install [mise](https://mise.jdx.dev/getting-started.html), then run this from the checkout:

```sh
mise run setup
```

Approve the checkout's `mise.toml` when prompted. Setup installs the pinned Node and Rust toolchains, npm dependencies, the Rust WASM target, the `wasm-bindgen` CLI pinned in `mise.toml`, and the Playwright browsers. On Linux, if Playwright reports missing system libraries, use `mise exec -- npx playwright install-deps`.

Start the app with `mise run dev`. The dev server and builds compile the engine first; restart the dev server after changing Rust code.

When you update the `wasm-bindgen` crate in `Cargo.lock`, set the same version for `cargo:wasm-bindgen-cli` in `mise.toml`. The engine build stops with an error if the CLI and crate differ.

| Command | Does |
|---|---|
| `mise run dev` | Start the dev server |
| `mise run build` | Build the WASM modules and static app into `dist/client/` (every file under 25 MiB) |
| `mise run build:ui` | Build the local web UI into `dist-ui/client/` |
| `mise run build:wisch` | Build `target/release/wisch` with the local web UI embedded |
| `mise run lint` | Oxlint, including the `src/core` boundary rule |
| `mise run typecheck` | Type-check without emitting |
| `mise run test` | Run unit tests and Chromium storage tests |
| `mise run test:browsers` | Browser tests (storage, main-thread core) in Chromium, Firefox and WebKit |
| `mise run check` | Run lint, type-check and tests |
| `mise exec -- cargo test --workspace` | Run the Rust workspace tests |

With mise activated in your shell, run npm scripts and Cargo commands directly. Without activation, prefix them with `mise exec --`, for example `mise exec -- npm run preview`. `npm run test:browsers` runs browser storage tests in Chromium, Firefox and WebKit; `npm run test:e2e` builds and runs the static app's end-to-end tests in Chromium, and `npm run test:e2e:all` runs them in all three browsers.

CI installs the toolchains it needs from the same `mise.toml` and caches npm downloads. The web workflow runs lint, type-check, unit tests, browser tests and e2e in all three browsers (`.github/workflows/ci.yml`); Dependabot updates npm packages and actions weekly.

## CLI packaging

Packaging sources for the native CLI and MCP server are in [`packaging/`](packaging/README.md): npm/`npx`, direct downloads, Homebrew and winget. **Nothing is published yet.** The manual release checklist and current verification steps are in that guide.

## Architecture

- `crates/wisch-core/` — the Rust engine that checks and typesets documents, in the app as WebAssembly. Without its `typst` feature it is the small module of the main thread.
- `src/core-wasm/` — loads that main-thread module and replaces it after a panic.
- `src/core/` — the framework-free TypeScript workspace logic: frontmatter editing, history, sync/recovery, templates, move/rename, ZIP and agent commands. Its older check and render pipeline is only a reference for the Rust tests. Must not import React, browser UI or `src/render`.
- `src/render/` — the engine in a Web Worker and the PDF.js preview; bundled fonts, works offline.
- `src/storage/` — storage providers on one handle-based implementation: browser (OPFS) and local folder (File System Access, Chrome/Edge).
- `src/app/` — the editor UI (React, TanStack Start SPA, CodeMirror 6, Base UI). Design system in [DESIGN.md](DESIGN.md).
- `src/render/engine/` is the one path from a document to its problems and PDF, shared by the editor preview, export, settings previews and agents.

Deployment, headers and redirects are in [docs/deploy.md](docs/deploy.md).
