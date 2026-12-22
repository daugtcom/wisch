# Wisch v1 — specification

Settled decisions live in `docs/spec/`. Open questions live on the [Wayfinder map](https://github.com/daugtcom/wisch/issues/1); implementation work lives under [Wisch v1 implementation](https://github.com/daugtcom/wisch/issues/15).

| Area | Status |
|---|---|
| [Product](docs/spec/product.md) | Settled |
| [Document format](docs/spec/document-format.md) | Settled |
| [Markdown and variables](docs/spec/markdown-and-variables.md) | Settled |
| [Templates](docs/spec/templates.md) | Settled |
| [Profiles, themes and layouts](docs/spec/profiles-themes-layouts.md) | Settled |
| [Workspace](docs/spec/workspace.md) | Settled |
| [Storage provider](docs/spec/storage-provider.md) | Settled |
| [History](docs/spec/history.md) | Settled |
| [Agents](docs/spec/agents.md) | Settled |
| [Editor](docs/spec/editor.md) | Settled |
| [Visual direction](docs/spec/visual.md) | Settled |
| [Launch criteria](docs/spec/launch.md) | Settled |

## Technical direction

React, TypeScript, npm, TanStack Start in static SPA mode, TanStack DB as an in-memory index over an OPFS file tree (no SQLite; [spike](https://github.com/daugtcom/wisch/issues/18)), CodeMirror 6, Typst WASM in a worker, PDF.js and Base UI (no shadcn). Choose the smallest Markdown stack that supports the agreed syntax. Spikes verify persistence, folder access and rendering before the full build.

Keep storage behind a provider interface so a cloud provider can be added later.

## Out of scope for v1

Cloud sync, hosted services, invoice workflows, DOCX, signing and visual PDF comparison.
