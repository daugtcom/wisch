# Wisch

**Plain text. Proper paperwork.**

Deutsch: **Jeder Wisch ein Meisterwerk.**

Wisch is a local-first Markdown editor for personal and business documents. Write a letter, proposal or agreement, apply a reusable profile and theme, and download a typeset PDF directly in the browser.

By [daugt](https://daugt.com) · Planned address: `wisch.daugt.com`

English is the primary product language. Document language is independent of the interface.

[Document format and workspace spec](SPEC.md) · Draft, before implementation

## Development

Requires Node.js 24 or newer and npm.

```sh
npm install
npx playwright install chromium   # once, for e2e tests
npm run dev
```

| Script | Does |
|---|---|
| `dev` | Start the dev server |
| `build` | Build the static app into `dist/client/` |
| `preview` | Serve the production build locally |
| `typecheck` | Type-check without emitting |
| `test` | Run unit tests once (Vitest) |
| `test:e2e` | Build and test the static app with the shell fallback (Playwright) |

The app is a static single-page app. Deploy `dist/client/` to any static host and rewrite unknown paths to `/_shell.html`.

`src/core/` is the document engine and must stay free of React and browser UI code.

`src/core/pipeline/` turns a document into a Typst project (theme, layout, body, media and fonts) for one render function shared by the editor preview, export and agents. `src/render/` is that render function: it compiles Typst to PDF in a Web Worker (typst.ts) and previews it with PDF.js. It is browser-only and bundles its fonts, so rendering works offline. The static host must serve `.wasm` as `application/wasm` and `.mjs` as JavaScript.
