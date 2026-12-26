# Document format

Status: frontmatter and defaults settled ([decision](https://github.com/daugtcom/wisch/issues/2#issuecomment-7896369554)). [Templates](templates.md) and [profiles, themes and layouts](profiles-themes-layouts.md) settled. See [Markdown and variables](markdown-and-variables.md) for placeholders, formulas and directives.

A document is an ordinary `.md` file with optional YAML frontmatter.

## Frontmatter

A flat YAML mapping. Wisch reserves these fields:

| Field | Meaning |
|---|---|
| `profile` | Profile ID. `null` means no letterhead. |
| `theme` | Theme ID. |
| `layout` | Layout ID. See [Profiles, themes and layouts](profiles-themes-layouts.md). |
| `locale` | BCP 47 tag, e.g. `en-GB`. |
| `title` | Document title: identifies the document. Never printed automatically. |
| `date` | ISO calendar date (`YYYY-MM-DD`). If missing, null or blank, drafts use today's local date without changing the file. Mark as sent writes the chosen date here, replacing any previous date. |
| `template` | Name of the template the document was copied from. Informational only; see [Templates](templates.md). |

Every other field is user data. Wisch preserves it as written, including nested values, without a wrapper.

## Defaults

- Plain Markdown with no frontmatter is valid and renders immediately.
- Without its own selection, a document uses the workspace defaults for `profile`, `theme`, `layout` and `locale`. The workspace-only `paper` default (`a4` or `letter`) sets the page size for every document in preview and export and is not copied into frontmatter.
- A fresh workspace has no profile, the `classic` theme, the `plain` layout and the browser locale.
- Opening or previewing a document never modifies it.
- On the first valid save through Wisch, the active `profile`, `theme`, `layout` and `locale` are written into frontmatter. Only missing settings are filled; explicit choices win.
- Changing workspace defaults affects new documents only. Saved selections stay.
- The selected profile stays live: editing the profile's address or logo changes drafts that use it.

## Saving

- Preserve unrelated source formatting, key order and comments when writing settings.
- Label a document by `title`, then its first heading, then its filename.

## Invalid documents

- Malformed YAML, invalid settings and missing referenced profiles are saved as drafts without rewriting the broken source.
- Wisch explains each problem and blocks PDF export until it is fixed.
- Wisch never silently substitutes a different profile.

## Example

```md
---
profile: daugt
theme: classic
locale: en-GB
title: Offer for Alex – internal review
date: 2026-12-21
recipient:
  name: Alex
---
Dear {{ recipient.name }},
```

The PDF starts with "Dear Alex,". Placeholders use MiniJinja; see [Markdown and variables](markdown-and-variables.md).
