# Agent commands

Status: implementation of [Agents](agents.md). The Rust implementation lives in `crates/wisch-core/src/agent_commands/`; `src/core-wasm/agent-commands.ts` exposes it through the main-thread wasm module, with no WebMCP or browser dependency. Rendering stays in the app's worker engine.

`createAgentCommands({ provider, render?, analyze?, browserLocale?, now? })` returns the 12 tools below. Each tool is an async function named exactly like the tool, returns `{ ok: true, value }` or `{ ok: false, error }`, and never throws. `agentCommandSchemas()` returns a JSON-schema-like `{ name, description, inputSchema, outputSchema }` for every tool for WebMCP registration (from `crates/wisch-core/src/agent_commands/schemas.json`).

The facade in `src/core-wasm/agent-commands.ts` calls the Rust core through synchronous wasm exports that ask for one file at a time and return planned writes; the facade reads the files and runs the writes with the provider's version checks. No async wasm export can be left pending by a trap.

## Version tags and stale writes

Every write takes `baseVersionTag`.

- A string must equal the file's current version tag.
- `null` means create only if the file does not exist yet.
- Any mismatch writes nothing and returns `{ ok: false, error: { code: 'stale', currentVersionTag } }`, where `currentVersionTag` is the file's current tag or `null` when it does not exist.

Writes go through `provider.write(path, bytes, expectedTag)`, so a concurrent change can never be overwritten.
Document edits (`set_field`, `replace_text`, `write_document`) record a history entry with kind `agent-edit` holding the source **before** the overwrite. `create_document` records `created`, `prepare_export` records `export`, and `save_version` records `named`. Profiles, themes, layouts, templates and `wisch.json` have no history.

## Tools

| Tool | Input | Output (`value`) |
|---|---|---|
| `list_workspace` | none | `{ files: [{ path, kind, id?, size?, versionTag? }] }`; kinds: `document`, `template`, `profile`, `theme`, `layout`, `asset`, `workspace-settings`. Ignored files are omitted. |
| `read_file` | `{ path }` | `{ path, content, versionTag, kind }` (UTF-8 text). |
| `get_layout_fields` | `{ layout }` | `{ layout, fields, profile, diagnostics, source? }`; a missing workspace layout returns `not-found`, built-in layouts without a declaration return empty maps. |
| `create_document` | `{ path, baseVersionTag, template?, title? }` | `{ path, versionTag }`. Blank documents get optional `title` plus active workspace defaults (`profile`, `theme`, `layout`, `locale`) recorded in frontmatter. A template copy preserves all bytes, adds `template: <id>`, and records missing defaults. |
| `set_field` | `{ path, baseVersionTag, field, value }` | `{ path, versionTag }`. `field` is a dotted frontmatter path such as `recipient.name`; `value` is a JSON value. Existing scalar values are spliced into the source bytes, preserving comments, other fields and the body. Creates frontmatter when absent. |
| `replace_text` | `{ path, baseVersionTag, find, replace, occurrence? }` | `{ path, versionTag, replaced }` (`replaced` is `1`). Exact text replacement. Missing text → `not-found`. More than one occurrence without `occurrence` → `ambiguous` with `count`. `occurrence` is 1-based; out of range → `not-found`. |
| `write_document` | `{ path, baseVersionTag, content }` | `{ path, versionTag }`. Full replacement; `baseVersionTag: null` creates a new document. |
| `write_file` | `{ path, baseVersionTag, content }` | `{ path, versionTag }`. Only `profiles/...`, `themes/...`, `layouts/...`, `templates/...` and exactly `wisch.json` are allowed. Path escapes are refused; `wisch.json` must parse to a JSON object. |
| `validate` | `{ path }` | `{ path, diagnostics, canExport, blocking }`. Runs settings resolution, frontmatter diagnostics, formulas, MiniJinja placeholders, layout fields, theme parsing, media/font resolution and Markdown conversion. |
| `render_preview` | `{ path }` | `{ pageCount, pages, warnings }`. Runs validation, then delegates to the injected `render` callback with the full `DocumentAnalysis`. `pages` are small page images. |
| `save_version` | `{ path, baseVersionTag, name?, note? }` | `{ path, entry }`. Saved version of the current source. `name` defaults to the next simple number (`v1`, `v2`, ...) when omitted; `note` is optional. |
| `prepare_export` | `{ path }` | `{ pdf, pageCount, warnings }`. Refused with `blocked` when `canExport` is false; otherwise renders through the injected callback and records an `export` history entry. |

## MCP version tools

The MCP server adds four version tools on top of the twelve shared agent tools; the CLI exposes the same core operations as `wisch versions`, `wisch save-version`, `wisch changelog`, `wisch diff` and `wisch restore`.

| Tool | Input | Output (`value`) |
|---|---|---|
| `list_versions` | `{ path }` | `{ path, suggestedName, versions: [entry] }`, newest first, saved versions only. |
| `get_changelog` | `{ path }` | `{ path, markdown, versions: [{ id, name, note?, createdAt, kind, initial, fields, fieldsUnavailable, textAdded, textRemoved }] }`. Generated locally from successive diffs and notes; no AI call. |
| `compare_versions` | `{ path, from, to? }` | Compare a saved version with another saved version or `"current"` (the default). Same `fields`/`text` shape as the compare view. |
| `restore_version` | `{ path, baseVersionTag, version }` | Restore a document from a saved version (id or name); requires the current tag, records a new named version, never deletes history. |

`--read-only` keeps `list_versions`, `get_changelog` and `compare_versions` and hides `restore_version` along with the writing tools.

## Rendering boundary

Core never imports a browser engine. `render(request)` receives a `DocumentAnalysis`: path, source, version tag, frontmatter `data` and formula-computed `computed`, rendered `markdown`, `typst`, resolved `settings`, selected `profile`, parsed `theme`, `layout` source and `LayoutDeclaration`, resolved `assets` (media/font bytes), `diagnostics`, `canExport` and `blocking`. It returns `{ pdf: Uint8Array, pageCount, pages: Uint8Array[], warnings: string[] }`. A missing callback yields `not-supported`; a thrown renderer error yields `render-failed`. The main-thread wasm facade checks with the injected engine checker (or the Rust pipeline) and calls the injected render callback, so no async wasm export has to stay pending.

## Error codes

| Code | When |
|---|---|
| `invalid-input` | Wrong input shape or type (for example an empty `find` or bad `occurrence`). |
| `invalid-path` | Empty/absolute/backslash path, or `..` escaping the workspace. |
| `path-not-allowed` | A document path under reserved/ignored folders, ignored-file `read_file`, or `write_file` outside its allowed roots. |
| `not-found` | Missing file, missing template/layout, missing `replace_text` text or out-of-range occurrence. |
| `stale` | `baseVersionTag` did not match; always carries `currentVersionTag` (`string \| null`). |
| `ambiguous` | `replace_text` found more than one occurrence and no `occurrence` was given; carries `count`. |
| `invalid-source` | `set_field` input or result is not a valid document, or `write_file` wrote invalid `wisch.json`. |
| `blocked` | `prepare_export` refused because validation has blocking errors; carries `blocking` and `diagnostics`. |
| `render-failed` | The injected renderer threw; carries `message`. |
| `not-supported` | No render callback was provided. |
| `permission-lost` | The storage provider lost workspace access. |
| `internal` | Any unexpected error, caught so commands never throw. |
