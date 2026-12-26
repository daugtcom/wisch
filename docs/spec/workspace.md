# Workspace

Status: settled ([decision](https://github.com/daugtcom/wisch/issues/8)).

A workspace is a folder of plain files. The browser workspace, a local folder and a future cloud workspace all hold the same file tree.

## Layout

```text
daugt-docs/
├── wisch.json                 workspace defaults: profile, theme, layout, locale, paper
├── profiles/daugt.json
├── themes/daugt/theme.json    plus logo and font files
├── layouts/tender-response.typ
├── templates/nda.md
└── bids/2026-12-stadt-wien/
    ├── response.md
    └── site-plan.png
```

- Any folder is a workspace. `wisch.json` is written only when a workspace default changes.
- Reserved: `wisch.json`, `profiles/`, `themes/<id>/`, `layouts/`, `templates/`, and `.wisch/`, which holds Wisch's own data such as [history](history.md).
- Every other `.md` file is a document, organized however the user likes. Dot-folders and `node_modules` are ignored.

## Identity and references

- A profile, theme, layout or template is identified by its file or folder name: `profile: daugt` means `profiles/daugt.json`.
- A document is identified by its path. Files carry no hidden IDs.
- Renaming in Wisch offers to update every reference. A rename outside Wisch shows the reference as missing, with a "did you mean" hint, and blocks export.
- Images and other media use paths relative to the document, as in standard Markdown.
- Missing media or fonts block export. Nothing is fetched from the internet.
- Moving a document in Wisch rewrites its relative paths and offers to move media that only this document uses.

## Changes from outside

- An agent, editor or Git changes a file that has no unsaved Wisch edits: reload and show "Updated outside Wisch".
- Both sides changed: never overwrite. Show both versions; the user keeps one, or saves the Wisch version as `<name> (Wisch).md`.
- With a workspace identity, Wisch keeps unsaved edits as recovery drafts in browser storage and offers them under the same conflict rule when the workspace reopens. If the document is gone, its draft can be downloaded.

## Recovery and recent documents

Document recents and recovery drafts are scoped by workspace identity and document path.

- `wisch ui` names the served folder with the stable hash in `wisch-core`, also exported to WASM. The CLI supplies the resolved path, native file ID, creation time, and (on Windows) volume serial. When the necessary metadata is unavailable it uses a fresh identity for that server run. FAT and exFAT can still reuse metadata when a folder is recreated.
- The hosted browser workspace keeps a random identity under the reserved `.wisch/` directory in its origin-private file tree. Wisch hides recognized identity metadata from document listings and ZIP exports. If the marker path holds an unrecognized file, it stays accessible and persistent recovery and document recents are disabled. The old root marker name is treated like any other workspace file. A recognized identity survives reloads and restarts; a recreated tree gets a new one.
- For a folder picked from disk in the hosted app, the browser exposes no native file ID or creation time. [`isSameEntry()`](https://fs.spec.whatwg.org/#dom-filesystemhandle-issameentry) compares locators, which can still match after replacement at the same path. Within a running tab, Wisch checks each draft's saved file version (contents and modification time) before offering recovery. If a drafted file changed, disappeared, or can't be checked, Wisch discards the drafts for that bookmark. This can also discard drafts after ordinary outside edits, and cannot distinguish a replacement that preserves every checked file's contents and timestamp. These drafts, and drafts in the in-memory workspace, are lost on reload.
- Older hosted path-only drafts and recents are left in browser storage without being read. They cannot be attributed safely to a workspace identity, and Wisch has no interface for retrieving them.

## Workspaces and transfer

- Wisch remembers recent workspaces. One workspace per tab; nothing is shared between workspaces.
- Download and upload a workspace as a ZIP that matches the folder 1:1.

## Storage providers

The browser, a local folder and a future cloud workspace are storage providers. A provider offers only file operations: list, read, write, delete, watch, and a version tag per file for conflict detection. Indexing, references, conflicts, recovery and rendering are built on top, so cloud sync is just another provider. The contract is specified in [Storage provider](storage-provider.md).
