# History format

Status: implementation detail of [History](history.md). Everything lives under `.wisch/history/` and is plain UTF-8 text.

## Layout

```text
.wisch/history/
├── index.json                  current document path → history folder
└── response-a1b2c3d4/          stable id derived from the path at creation
    ├── entries.json            manifest, oldest first
    ├── 2026-12-19T09-30-00.000Z-created.md
    └── 2026-12-19T11-05-42.123Z-sent.md
```

- `index.json` maps each document's current workspace path to its history folder, so renaming or moving a document only changes this mapping. Keys are sorted.
- Folder ids are `<slug>-<8 hex hash>` of the document path when history starts and never change.
- Each entry file is named `<ISO timestamp>-<kind>.md` (colons replaced with `-` for Windows and ZIP safety) and contains the document's exact source bytes. If a timestamp collides, a `-2`, `-3`, … suffix is added to the id and file name.
- Kinds: `created`, `agent-edit`, `export`, `idle`, `named`, and legacy `sent` (read as a saved version; no longer created).
- `entries.json` is a JSON array of `{ id, createdAt, kind, name?, note?, file }`; `id` is the file name without `.md`, `createdAt` is an ISO 8601 UTC timestamp, and `name`/`note` are optional.

## Rules

- An automatic entry (`created`, `agent-edit`, `export`, `idle`) is skipped when its source is byte-identical to the latest entry. `named` and legacy `sent` entries are always recorded.
- Retention: automatic entries from the last 7 days are all kept; from 7 to 37 days the newest per UTC calendar day is kept; older than 37 days the newest per ISO week is kept. `named` and legacy `sent` entries are never removed.
