# History

Status: settled ([decision](https://github.com/daugtcom/wisch/issues/7)).

History keeps the exact source of documents edited in Wisch. It never stores PDFs, and it does not record how a document looked: a later profile, theme or layout change can alter a fresh render.

## History entries

An entry is a snapshot of one document's source. Wisch creates one:

- when the document is created,
- before every agent edit made through Wisch,
- on PDF export,
- after about 10 minutes without editing,
- on "Save version", with a name the user chooses,
- on "Mark as sent", with a date and a note.

Retention: keep all automatic entries for a week, then one per day for a month, then one per week. Named and sent entries are kept forever.

## Scope

- Only documents, and only changes made in Wisch.
- Edits made outside Wisch are not recorded separately. The next Wisch entry includes them.
- Profiles, themes, layouts and templates have no Wisch history; use Git or backups.

## Storage

History lives in `.wisch/history/` inside the workspace, as source text. It travels with the folder, the ZIP and any future sync. Git users may commit it or ignore it. Renaming or moving a document in Wisch keeps its history.

On-disk layout: [History format](history-format.md).

## Mark as sent

Mark as sent saves the chosen date in the document's `date` frontmatter field, replacing any previous date. This fixes the date instead of following the local calendar. Wisch records the saved source as a kept entry with the date and a note, for example "Sent to Stadt Wien". If the document cannot be saved, no sent entry is recorded. In a folder workspace, the user can also save a PDF rendered from that same source next to the document, for example `response.2026-12-19.pdf`.

## Compare

- Compare any two entries, or an entry with the current text. "Since sent" compares with the latest sent entry.
- Changed frontmatter fields are listed first, for example `term_months: 12 → 24`, followed by a word-level diff of the text.
- A note explains that profile, theme and layout changes are not included.

## Restore

Restore the whole document or only selected changes from the compare view. Restoring never deletes history; it records the current source as an automatic `idle` entry first (unless the latest entry already has it), writes the restored text, and creates a new named entry, "Restored from …". Restoring selected text changes into a document without frontmatter replaces its body.
