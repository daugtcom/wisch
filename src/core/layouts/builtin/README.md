# Built-in layouts

`plain`, `letter`, `proposal`, `agreement` and `invoice` ship with Wisch as Typst sources in this folder. `index.ts` exports them as `BUILTIN_LAYOUTS` (id → `{ declaration, source }`), with each `declaration` parsed from the layout's leading `// ---` YAML block via `parseLayoutFields`.

Field declarations follow [Layout fields](../../../../docs/spec/layout-fields.md).

## Render inputs and convention

The render pipeline composes one Typst file and its shadow filesystem like this:

1. **Theme preamble.** `themeToTypst(theme)` from `src/core/theme/typst.ts`. It sets page margins, body font/size/colour, paragraph spacing and heading fonts/sizes, and defines `wisch-theme = (accent: <color>, muted: <color>, logo: <string|none>)`. Layouts style themselves using only these theme values and inherited text/heading styles. When the theme has a logo, the pipeline maps the logo asset as a shadow file so `#image(wisch-theme.logo)` resolves.
2. **Data dictionaries.** Generated from the document frontmatter and selected profile (after formulas are computed):

   ```typst
   #let doc = (
     "title": "Website redesign proposal",
     "date": "2026-12-21",
     "locale": "en-GB",
     "currency": "EUR",
     "recipient": ("name": "Alex Carter", "address": ""),
     "items": (
       ("description": "Discovery workshop", "quantity": 1, "unit_price": 900),
       ("description": "Design and build", "quantity": 24, "unit_price": 150),
     ),
     "tax_rate": 20,
     "subtotal": 4500,
     "tax": 900,
     "total": 5400,
   )
   #let profile = (
     "name": "Daugt",
     "address": "…",
   )
   ```

   Serialization rules (every key is a quoted Typst string key; layouts always read with `.at("key", default: …)`):

   | JavaScript value | Typst literal |
   |---|---|
   | string (including dates) | `typstString(value)` from `src/core/theme/typst.ts` |
   | finite number | decimal literal, e.g. `20` or `12.5` |
   | boolean | `true` / `false` |
   | array | `(item1, item2,)` with a trailing comma (single items need it); empty array `()` |
   | plain object | `("key": value,)` with a trailing comma; empty object `(:)` |

   Omit keys whose value is `null`, `undefined` or a blank string, so layout defaults (for example `currency: EUR`) apply; blank strings never need to be represented. Values not referenced by the layout are harmless and may be kept. Both `#let doc` and `#let profile` are **always** emitted, with `(:)` when there is no profile. Formulas must already be computed, so numeric formulas arrive as numbers (the invoice layout formats them and never calculates totals itself).
3. **Layout source.** The selected layout `.typ` file (built-in or workspace), after the two lines above.
4. **Body.** The converted Markdown body is mapped as the shadow file `/body.typ`. Every built-in layout includes it with `#include "body.typ"` and the main file is compiled from `/main.typ`, so the relative include resolves to `/body.typ`.

## Fields printed by each layout

Layouts read only the fields they declare in their leading `// ---` block. They tolerate missing optional fields and compile with empty `doc`/`profile` dictionaries (except where a required field is declared).

| Layout | Prints from `doc` / `profile` | Notes |
|---|---|---|
| `plain` | nothing | Body with theme defaults. |
| `letter` | `profile.name`, `profile.address`, `recipient.name`, `recipient.address`, `date`, `subject` | Logo from `wisch-theme.logo`; footer shows page numbers when the letter spans pages. |
| `proposal` | `title`, `date`, `recipient.name`, `recipient.address`, `profile.name`, `profile.address` | Declares `currency` and pricing fields (`items`, `tax_rate`, `subtotal`, `tax`, `total`) so the form and validation cover the body's Liquid pricing table; the layout itself prints title, recipient, body and signature. |
| `agreement` | `title`, `date`, `counterparty.name`, `counterparty.address`, `term_months`, `profile.name`, `profile.address` | Title centered in the theme heading face; body headings are numbered "1.", "1.1." from the first heading level the body uses; side-by-side signature lines use `profile.name` and `counterparty.name`. |
| `invoice` | `title` (or "Invoice"), `number`, `date`, `recipient.name`, `recipient.address`, `profile.name`, `profile.address`, `currency`, `items[].description/quantity/unit_price/amount`, `tax_rate`, `subtotal`, `tax`, `total`, `payment_terms`, `locale` | `amount` is optional: the table shows an Amount column only when at least one item has one. `subtotal`/`tax`/`total` come from frontmatter formulas; the layout formats numbers as e.g. `3,720.00 EUR` (or `3.720,00 EUR` for `de`/`fr`/`es`/`it`/`nl` locales). |
