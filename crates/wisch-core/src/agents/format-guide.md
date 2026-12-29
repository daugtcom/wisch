# Wisch format guide

This guide teaches an agent to write Wisch documents, templates, profiles, themes and layouts. Write only the file contents; Wisch handles saving, history and rendering.

Finish by validating the document and opening it for review when available.

## What Wisch is

Wisch helps people and their assistants prepare personal and business documents as ordinary Markdown files in a workspace: a folder of plain files holding documents, templates, profiles, themes, layouts and assets, in the browser or on disk.

## Workspace folder layout

```text
my-workspace/
├── wisch.json                 workspace defaults: profile, theme, layout, locale
├── profiles/daugt.json
├── themes/daugt/theme.json    plus logo and font files
├── layouts/tender-response.typ
├── templates/nda.md
└── bids/2026-12-stadt-wien/
    ├── response.md
    └── site-plan.png
```

- Reserved names: `wisch.json`, `profiles/`, `themes/<id>/`, `layouts/`, `templates/` and `.wisch/`, which holds Wisch's own data such as history.
- Every other `.md` file is a document, organized however the user likes. Dot-folders and `node_modules` are ignored.
- A profile, theme, layout or template is identified by its file or folder name: `profile: daugt` means `profiles/daugt.json`. A document is identified by its path.
- Images and other media use paths relative to the document. Nothing is fetched from the internet.
- `wisch.json` is written only when a workspace default changes. Workspace defaults cover `profile`, `theme`, `layout`, `locale` and `paper` (`a4` or `letter`; it sets the page size for every document in preview and export); a fresh workspace has no profile, a built-in theme, the `plain` layout, A4 paper and the browser locale.
- A document without its own selection uses the workspace defaults. On first valid save, the active `profile`, `theme`, `layout` and `locale` are written into frontmatter; only missing settings are filled and explicit choices win. Changing workspace defaults affects new documents only.
- Selected profiles, themes and layouts are live: editing one updates every draft that uses it. Wisch never substitutes a different profile silently.
- Label a document by its `title`, then its first heading, then its filename.

## Read the current workspace first

This guide does not list workspace files; before writing, inspect the workspace root and use the files actually there:

- `wisch.json` for the live workspace defaults (`profile`, `theme`, `layout`, `locale`, `paper`).
- `profiles/*.json` for profile IDs and sender facts.
- `templates/**/*.md` for template IDs (the path under `templates/` without `.md`).
- `themes/*/theme.json` for theme IDs, plus the logo and fonts beside each file.
- `layouts/*.typ` for custom workspace layout IDs.
- Every other `.md` file outside reserved folders is a document.

Built-in themes (`classic`, `modern`, `compact`) and built-in layouts (`plain`, `letter`, `proposal`, `agreement`, `invoice`) need no files. Create one only when the task needs it, following the naming rules below.

## Document frontmatter

A document is an ordinary `.md` file with optional YAML frontmatter: a flat mapping. Plain Markdown without frontmatter is valid and renders immediately.

Wisch reserves these fields:

| Field | Meaning |
|---|---|
| `profile` | Profile ID. `null` means no letterhead. |
| `theme` | Theme ID. |
| `layout` | Layout ID. |
| `locale` | BCP 47 tag, e.g. `en-GB`. |
| `title` | Document title: identifies the document. Never printed automatically. |
| `date` | ISO calendar date (`YYYY-MM-DD`). Leave it absent, null or blank for today's local date. Mark as sent writes the chosen date here, fixing it for subsequent renders. |
| `template` | Template the document was copied from. Informational only. |

Every other field is user data. Wisch preserves it as written, including nested values, without a wrapper.

Malformed YAML, invalid settings and missing references stay saved as drafts without rewriting the source; opening or previewing never modifies it.

## Markdown, placeholders and filters

Use CommonMark with GFM tables, strikethrough, autolinks, footnotes and images. Raw HTML is shown as plain text with a warning and is never rendered. Raw Typst is not allowed in documents; anything special belongs in a layout. The layout decides whether headings are numbered: `agreement` numbers them, `plain` does not.

Documents and templates use MiniJinja, a Jinja2 dialect, for placeholders, loops, conditions and filters.

- Available data: the document's frontmatter fields, `profile.*` from the selected profile and `currentDate`. Both `{{ date }}` and `{{ currentDate }}` use the document date or today. Use `{{ currentDate | date }}` for localized output. Layouts can read `doc.at("currentDate")`. An invalid explicit `date` blocks export even though `currentDate` falls back to today.
- Inserted values always print exactly as written, never as Markdown formatting. A client named `*Star* GmbH` prints with its asterisks.
- Wisch filters: `money` (uses the `currency` field and the locale; `money("USD")` picks another currency), `date` (uses the locale; `date("short")` for `full`, `long`, `medium` or `short`) and `number` (uses the locale; `number(2)` shows exactly two decimals, `number(1, 3)` between one and three). Arguments go in parentheses.
- General filters: `upper`, `lower`, `trim`, `length`, `join`, `first`, `last` and `default`.
- Conditions are `{% if x %}`, `{% elif y %}`, `{% else %}` and `{% endif %}`; `{% if not x %}` negates and `"b" in a` tests membership. `0`, empty text, empty lists and missing values are false, so `discount: 0` too. Loops are `{% for item in items %}` … `{% endfor %}` with `loop.index` and `loop.last`; `{% for i in range(1, 4) %}` counts. `{% set x = 1 %}` assigns. Comments are `{## … ##}`, because `{#id}` labels headings.
- Block `{% set x %}…{% endset %}` and `{% filter %}` are refused: they would hide placeholder problems.
- `{{ note | default("none") }}` covers missing, blank or empty fields; a misspelled name still warns.
- A blank or unknown field is a problem even behind a filter or an operator, as in `{{ note | upper }}`.
- Yes/no values print as `true` and `false`. Print one item or field of a list or object, or `{{ tags | join(", ") }}`; never the whole.
- Template arithmetic works on whole numbers; use frontmatter formulas for decimals.
- A tag alone on its line disappears with that line.
- Liquid forms such as `money: "USD"`, `upcase`, `{% unless %}`, `items.size` or `x == blank` get a problem that names the MiniJinja form.
- A blank or unknown placeholder is highlighted in the preview, for example as `⟨counterparty.name⟩`, and blocks export.

```md
{% for item in items %}
| {{ item.description }} | {{ item.quantity }} | {{ item.unit_price | money }} |
{% endfor %}

{% if discount %}Includes a {{ discount }}% discount.{% endif %}
Total: {{ total | money }}
```

## Formulas

A frontmatter string value that starts with `=` is a formula. Wisch computes all formulas before rendering, so the document and layout show the same numbers.

- Exact decimal arithmetic: `+ - * /`, parentheses, `sum(list, expression)` and `round(value, places)`.
- Formulas can reference other fields, including other formulas.
- Write `\=` to start a literal value with `=`.
- Syntax errors, unknown fields and circular references block export.

```yaml
items:
  - { description: Website redesign, quantity: 24, unit_price: 150 }
tax_rate: 20
subtotal: =sum(items, quantity * unit_price)
tax: =round(subtotal * tax_rate / 100, 2)
total: =subtotal + tax
```

## Directives

Directives use the generic Markdown directive syntax. Unknown directives produce a warning.

| Directive | Meaning |
|---|---|
| `::pagebreak` | Start a new page. |
| `:::signatures` … `:::` | A signature block that is never split across pages. |
| `::signature{party name role}` | One signer inside `:::signatures`. All attributes are optional and may contain placeholders. An empty attribute becomes a blank line to sign on. |
| `::qr{value label size}` | Locally generated vector QR code, black on white with a quiet zone. `value` is required and may hold placeholders; `label` prints beneath it; `size` is width in mm (default 35, 20–100). Links print their address. Missing, blank, unresolved, invalid-size or too-long values block export. |

```md
:::signatures
::signature{party="{{ profile.name }}" name="Felix Beer" role="Managing Director"}
::signature{party="{{ counterparty.name }}"}
:::
```

## References

Label a heading with `{#id}` and reference it with `[](#id)`. Wisch fills in the current number, such as "Section 4", so inserting a clause renumbers every reference. A broken reference blocks export.

```md
## Confidentiality {#confidentiality}

This obligation survives termination; see [](#confidentiality).
```

## Templates

A template is reusable wording: an ordinary `.md` file in `templates/` that renders like any document. It may carry placeholder fields in frontmatter and `{{ }}` references in the body.

- Creating a document copies the whole file, frontmatter and placeholders included.
- Add `template: <name>` to the copy. It helps find documents made from a template, never changes content, and does not break if the template is renamed or deleted.
- Later template edits never touch existing documents. A negotiated edit lives only in that document.
- Any document can be duplicated or saved as a template.
- Page structure (address blocks, cover pages, invoice tables) belongs to layouts.

## Profiles, themes and layouts

| | Answers | Stored as |
|---|---|---|
| **Profile** | Who sends it: the facts | `profiles/<id>.json` |
| **Theme** | How it looks: logo, colors, fonts, sizes, spacing | JSON plus assets |
| **Layout** | Where things go on the page | Typst file |
| **Document** | What it says | `.md` |

- **Profile:** free-form facts about a person or organization: name, address, legal numbers, contact, bank details, signatories, anything else. Suggested fields include `name`, `address`, `email`, `phone`, `website`, `registration`, `vat_id`, `iban`, `bic`, `account_holder` (defaults to `name`) and `bank` (old free text, kept as written). Any other key is allowed. Format checks only: `iban` (country length and mod-97, spaces allowed), `bic` (8 or 11 characters), `vat_id` (country format; Austria `ATU` + 8 digits). Each profile suggests a theme unless the document sets its own; one profile can be used with several themes.
- **Theme:** settings only, no code, editable through a form or by an agent. It holds the brand: logo, colors and fonts. For its shape, see the theme file.
- **Layout:** a Typst file. Built-in layouts are `plain`, `letter`, `proposal`, `agreement` and `invoice`; custom layouts live in the workspace and can be written and previewed by agents. Each layout declares the document fields and profile fields it reads, with types and whether each is required; see the layout's field declarations. Wisch uses the declaration to show a form, tell agents what to fill in, and block export while a required field is missing. Shared field names (`recipient`, `title`, `date`) keep documents working when the layout changes. The invoice layout ships to prove the format; there are no invoicing features beyond it. Calculations such as invoice totals and tax come from frontmatter formulas.
- A missing profile, theme or layout blocks export; a rename outside Wisch shows the reference as missing, with a "did you mean" hint.

### Layout fields

When writing a workspace layout, declare its inputs at the start of the `.typ` file. Wisch builds the Fields form and validates values from this declaration. Copy for AI and `get_layout_fields` provide the selected layout's declaration to the assistant.

Put `// ---` on the first line and again at the end of the YAML block. Prefix every line with `//`. Wisch strips the prefix and one following space, preserving further indentation.

```typst
// ---
// fields:
//   recipient.name: { type: string, required: true, label: Recipient }
//   currency: { type: string, help: Three-letter code, default: EUR }
//   items:
//     type: list
//     of:
//       description: string
//       quantity: number
//   billing:
//     type: object
//     fields:
//       address: text
// profile:
//   name: { type: string, required: true }
// ---
```

`fields:` describes document data; `profile:` describes sender facts. Use `string`, `text`, `number`, `date`, `boolean`, `list` or `object`. A bare type declares an optional field. Add `required`, `label`, `help` or `default` alongside `type` as needed. Use dotted names for nested values, `of:` for list item fields and `fields:` for object members.

## What blocks PDF export

Wisch explains each problem and blocks PDF export until it is fixed:

- malformed YAML frontmatter or invalid settings;
- a missing profile, theme or layout, including a referenced one that was renamed or deleted;
- a blank or unknown placeholder;
- a formula with a syntax error, an unknown field or a circular reference;
- a required field declared by the layout that is missing;
- an invalid profile `iban`, `bic` or `vat_id` that the layout prints;
- a broken reference, such as a heading label that no longer exists;
- missing media or fonts.

A malformed document stays saved as a draft without its broken source being rewritten.

## Examples

### Personal letter

```md
---
profile: daugt
theme: daugt
layout: letter
locale: en-GB
title: Letter to Alex Carter
date: 2026-12-21
recipient:
  name: Alex Carter
  address: 12 Harbour Road, Bristol BS1 4AA
---
Dear {{ recipient.name }},

Thank you for your message. I am pleased to confirm our meeting on Monday at 10:00.

Yours sincerely,
{{ profile.name }}
```

### Proposal with pricing table

```md
---
profile: daugt
theme: daugt
layout: proposal
locale: en-GB
title: Website redesign proposal
date: 2026-12-21
currency: EUR
recipient:
  name: Alex Carter
items:
  - { description: Discovery workshop, quantity: 1, unit_price: 900 }
  - { description: Design and build, quantity: 24, unit_price: 150 }
subtotal: =sum(items, quantity * unit_price)
tax_rate: 20
tax: =round(subtotal * tax_rate / 100, 2)
total: =subtotal + tax
---
# Proposal for {{ recipient.name }}

## Scope

We will redesign your website, from discovery through launch.

## Pricing

| Item | Quantity | Unit price |
|---|---|---|
{% for item in items %}| {{ item.description }} | {{ item.quantity | number }} | {{ item.unit_price | money }} |
{% endfor %}

Subtotal: {{ subtotal | money }}
Tax ({{ tax_rate | number }}%): {{ tax | money }}
Total: {{ total | money }}
```

### Mutual NDA with signatures and a reference

```md
---
profile: daugt
theme: classic
layout: agreement
locale: en-GB
title: Mutual NDA
date: 2026-12-21
counterparty:
  name: Alex Carter
term_months: 24
---
# Mutual Non-Disclosure Agreement

This agreement is made between {{ profile.name }} and {{ counterparty.name }}.

## Confidentiality {#confidentiality}

Each party keeps the other's confidential information secret for {{ term_months }} months. This obligation survives termination; see [](#confidentiality).

:::signatures
::signature{party="{{ profile.name }}" name="Felix Beer" role="Managing Director"}
::signature{party="{{ counterparty.name }}"}
:::
```

### Invoice

```md
---
profile: daugt
theme: daugt
layout: invoice
locale: de-AT
title: Invoice 2026-041
date: 2026-12-21
currency: EUR
recipient:
  name: Stadt Wien
  address: Rathaus, 1010 Wien
items:
  - { description: Tender response, quantity: 1, unit_price: 2400 }
  - { description: Site plan, quantity: 2, unit_price: 350 }
tax_rate: 20
subtotal: =sum(items, quantity * unit_price)
tax: =round(subtotal * tax_rate / 100, 2)
total: =subtotal + tax
---
# Invoice 2026-041

Billed to {{ recipient.name }}, {{ recipient.address }}.

| Description | Quantity | Unit price |
|---|---|---|
{% for item in items %}| {{ item.description }} | {{ item.quantity | number }} | {{ item.unit_price | money }} |
{% endfor %}

Subtotal: {{ subtotal | money }}
Tax ({{ tax_rate | number }}%): {{ tax | money }}
Total: {{ total | money }}
```
