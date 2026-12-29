# Templates

Status: settled ([decision](https://github.com/daugtcom/wisch/issues/3#issuecomment-7896569323)). Placeholder syntax and blank-field checks are decided in Markdown and variables.

A template is reusable wording: an ordinary `.md` file in `templates/` that renders like any document. It may carry placeholder fields in frontmatter, either blank or with defaults, and `{{ }}` references in the body.


## Starter templates

Wisch ships three starter templates with the app: **Letter** (layout `letter`), **Mutual NDA** (layout `agreement`) and **Invoice** (layout `invoice`). They are shown read-only in Settings under Templates and can be previewed there. "Add starter templates" or "Copy to templates" writes them into `templates/` as ordinary Markdown files. Once copied, a starter is a normal workspace template: editable, duplicable, renameable and deletable. "New from template" lists only files in `templates/`, so deleting a template removes it from that menu; copying the starter again restores it.

## Creating a document from a template

- Copy the whole file, frontmatter and placeholders included.
- Add `template: <name>` to the copy. The field is informational: it helps find documents made from a template, never changes content, and does not break if the template is renamed or deleted.
- Later template edits never touch existing documents.

A standard deal means filling in the fields and exporting. A negotiated edit lives only in that document.

Any document can be duplicated or saved as a template. Settings also has **Templates → New** to create an empty template file directly in `templates/`.

## Example

`templates/nda.md`:

```md
---
title: Mutual NDA
counterparty:
  name:
  address:
term_months: 24
---
This agreement is made between {{ profile.name }}
and {{ counterparty.name }}, {{ counterparty.address }}.
Confidentiality lasts {{ term_months }} months.
```

Page structure (address blocks, cover pages, invoice tables) belongs to layouts, not templates.
