# Profiles, themes and layouts

Status: settled ([decision](https://github.com/daugtcom/wisch/issues/5#issuecomment-7896676915)). Calculations: see [Markdown and variables](markdown-and-variables.md#formulas).

| | Answers | Stored as |
|---|---|---|
| **Profile** | Who sends it: the facts | `profiles/<id>.json` |
| **Theme** | How it looks: logo, colors, fonts, sizes, spacing | JSON plus assets |
| **Layout** | Where things go on the page | Typst file |
| **Document** | What it says | `.md` |

## Profile

- Free-form facts about a person or organization: name, address, legal numbers, contact, bank details, signatories, anything else. Any key and nested value is allowed; existing profiles need no changes.
- Suggested fields: `name`, `address`, `email`, `phone`, `website`, `registration`, `vat_id`, `iban`, `bic`, `account_holder`, `bank` and `signatories`. `account_holder` defaults to `name` when it is missing or blank.
- Structured sender fields are format-checked only; nothing is looked up online:
  - `iban`: known country code, the country's IBAN length and mod-97 check digits. Spaces and lowercase are accepted in input and ignored for validation.
  - `bic`: 8 or 11 characters (`BBBBCCLL` or `BBBBCCLLBBB`), letters for bank and country codes.
  - `vat_id`: a known European country prefix and that country's usual format; Austria is `ATU` followed by 8 digits. Spaces, hyphens, dots and slashes are ignored in input.
  - Missing or blank optional fields are fine. The old free-text `bank` field is kept as written and is not validated; built-in layouts print the structured fields only.
- When the selected layout declares `iban`, `bic` or `vat_id` in its profile fields (the built-in `letter`, `proposal` and `invoice` layouts do), an invalid value is an error and blocks export. `plain` and `agreement` do not print these fields and are not blocked. The profile form reports the problem next to the field.
- Each profile suggests a theme. Choosing the profile also picks that theme unless the document sets its own.
- One profile can be used with several themes, for example sub-brands of one legal entity.

## Theme

- Settings only, no code. Editable through a form or by an agent.
- Holds the brand: logo, colors and fonts.
- File format, defaults and diagnostics: [Theme JSON](theme.md).

## Layout

- A Typst file. Built-in: `plain`, `letter`, `proposal`, `agreement`, `invoice`. Custom layouts live in the workspace and can be written and previewed by agents.
- Each layout declares the document fields and profile fields it reads, with types and whether each is required.
- Wisch uses the declaration to show a form, tell agents what to fill in, and block export while a required field is missing.
- Shared field names (`recipient`, `title`, `date`) keep documents working when the layout changes.
- The invoice layout ships to prove the format. There are no invoicing features beyond it.
- Declaration syntax and validation rules: [Layout fields](layout-fields.md).

## Selection and changes

- `profile`, `theme` and `layout` each have a workspace default. The default layout is `plain`. All three are written into the document on first save; see [Document format](document-format.md).
- They are live: editing one updates every draft that uses it.
- A missing profile, theme or layout blocks export. Wisch never silently replaces it.
- Calculations such as invoice totals and tax come from frontmatter [formulas](markdown-and-variables.md#formulas), so the text and the layout show identical numbers.
