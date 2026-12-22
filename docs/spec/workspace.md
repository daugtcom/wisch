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
- Unsaved edits are always kept as recovery drafts in browser storage. When folder access returns after a browser restart, they are saved under the same conflict rule. If the folder is gone, they can be downloaded.

## Workspaces and transfer

- Wisch remembers recent workspaces. One workspace per tab; nothing is shared between workspaces.
- Download and upload a workspace as a ZIP that matches the folder 1:1.

## Storage providers

The browser, a local folder and a future cloud workspace are storage providers. A provider offers only file operations: list, read, write, delete, watch, and a version tag per file for conflict detection. Indexing, references, conflicts, recovery and rendering are built on top, so cloud sync is just another provider. The contract is specified in [Storage provider](storage-provider.md).
