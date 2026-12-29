# History

Status: settled ([decision](https://github.com/daugtcom/wisch/issues/7)).

History keeps the exact source of documents edited in Wisch. It never stores PDFs, and it does not record how a document looked: a later profile, theme or layout change can alter a fresh render.

## History entries

An entry is a snapshot of one document's source. Wisch creates one:

- when the document is created,
- before every agent edit made through Wisch,
- on PDF export,
- after about 10 minutes without editing,
- on "Save version", with a name and an optional note.

Retention: keep all automatic entries for a week, then one per day for a month, then one per week. Saved versions (`named`, and legacy `sent` entries) are kept forever.

## Scope

- Only documents, and only changes made in Wisch.
- Edits made outside Wisch are not recorded separately. The next Wisch entry includes them.
- Profiles, themes, layouts and templates have no Wisch history; use Git or backups.

## Storage

History lives in `.wisch/history/` inside the workspace, as source text. It travels with the folder, the ZIP and any future sync. Git users may commit it or ignore it. Renaming or moving a document in Wisch keeps its history.

On-disk layout: [History format](history-format.md).

## Versions and changelog

A saved version is a kept `named` history entry with a name and an optional note. The Save version dialog suggests the next simple number (`v1`, `v2`, ...); any custom name may be typed instead. Legacy `sent` entries from older workspaces are still read as versions and are never pruned, but Wisch no longer creates them. Sending and payment status belong to bookkeeping, not Wisch.

The changelog is generated locally and deterministically from the saved versions: each version lists changes to frontmatter fields and the added and removed word counts since the previous saved version, plus its own note. No AI call is needed. The UI offers a generated changelog view with Copy; the CLI and MCP expose the same Markdown-generating core.

## Compare

- Compare any two entries, or an entry with the current text. "Since last version" compares with the latest saved version.
- Changed frontmatter fields are listed first, for example `term_months: 12 → 24`, followed by a word-level diff of the text.
- A note explains that profile, theme and layout changes are not included.

## Restore

Restore the whole document or only selected changes from the compare view. Restoring never deletes history; it records the current source as an automatic `idle` entry first (unless the latest entry already has it), writes the restored text, and creates a new named entry, "Restored from …". Restoring selected text changes into a document without frontmatter replaces its body.
