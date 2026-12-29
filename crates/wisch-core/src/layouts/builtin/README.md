# Built-in layouts

`plain`, `letter`, `proposal`, `agreement` and `invoice` ship with Wisch as Typst sources in this folder. The Rust crate embeds them in `crates/wisch-core/src/layouts/builtin.rs` (exposed through `builtin_source` and the wasm facade as `BUILTIN_LAYOUTS` id → source), with each declaration parsed from the layout's leading `// ---` YAML block via `parseLayoutFields`.

Field declarations follow [Layout fields](../../../../../docs/spec/layout-fields.md).

## Render inputs and convention

The render pipeline composes one Typst file and its shadow filesystem like this:

1. **Theme preamble.** `theme::preamble` in `crates/wisch-core/src/theme/typst.rs`. It sets page margins, body font/size/colour, paragraph spacing and heading fonts/sizes, and defines `wisch-theme = (accent: <color>, muted: <color>, logo: <string|none>)`. Layouts style themselves using only these theme values and inherited text/heading styles. When the theme has a logo, the pipeline maps the logo asset as a shadow file so `#image(wisch-theme.logo)` resolves.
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
   | string (including dates) | `typstString(value)` from `crates/wisch-core/src/theme/typst.rs` |
   | finite number | decimal literal, e.g. `20` or `12.5` |
   | boolean | `true` / `false` |
   | array | `(item1, item2,)` with a trailing comma (single items need it); empty array `()` |
   | plain object | `("key": value,)` with a trailing comma; empty object `(:)` |

   Omit keys whose value is `null`, `undefined` or a blank string, so layout defaults (for example `currency: EUR`) apply; blank strings never need to be represented. Values not referenced by the layout are harmless and may be kept. Both `#let doc` and `#let profile` are **always** emitted, with `(:)` when there is no profile. Formulas must already be computed, so numeric formulas arrive as numbers. For layouts that declare `capabilities: [invoice]` in their declaration header (the built-in invoice; custom layouts opt in the same way), the pipeline also runs the shared calculation in `crates/wisch-core/src/invoice.rs` and adds `items[].amount`, `vat_breakdown`, `subtotal`, `tax` and `total` to `doc` before placeholders and rendering, and makes the derived item amounts and totals available to frontmatter formulas; layouts format them and never calculate tax or totals themselves. Declaring `items[].vat_rate` without the capability does not opt in.
3. **Layout source.** The selected layout `.typ` file (built-in or workspace), after the two lines above.
4. **Body.** The converted Markdown body is mapped as the shadow file `/body.typ`, preceded by the Typst helpers it uses (`wisch-signatures`, `wisch-qr`, `wisch-payment-qr`). Layouts whose source calls `wisch-payment-qr` get the QR helpers in the main file scope as well, since a layout can call them after including the body. Every built-in layout includes the body with `#include "body.typ"` and the main file is compiled from `/main.typ`, so the relative include resolves to `/body.typ`.

## Fields printed by each layout

Layouts read only the fields they declare in their leading `// ---` block, plus `locale`. They tolerate missing optional fields and compile with empty `doc`/`profile` dictionaries (except where a required field is declared).

| Layout | Prints from `doc` / `profile` | Notes |
|---|---|---|
| `plain` | nothing | Body with theme defaults. |
| `letter` | `profile.name`, `profile.address`, `profile.vat_id`, `profile.iban`, `profile.bic`, `profile.account_holder`, `recipient.name`, `recipient.address`, `date`, `subject` | Letterhead with logo and name left, sender address and any sender VAT/bank details set right, accent rule; the recipient block, then the date set right, the optional subject in bold and the body. `account_holder` defaults to `profile.name`. |
| `proposal` | `title`, `date`, `recipient.name`, `recipient.address`, `profile.name`, `profile.address`, `profile.vat_id`, `profile.iban`, `profile.bic`, `profile.account_holder` | Declares `currency` and pricing fields (`items`, `tax_rate`, `subtotal`, `tax`, `total`) so the form and validation cover the body's Liquid pricing table; the layout itself prints the title over an accent rule, "Prepared for" and date, the body, a signature line with `profile.name` beneath it and any sender VAT/bank details. `account_holder` defaults to `profile.name`. |
| `agreement` | `title`, `date`, `counterparty.name`, `counterparty.address`, `term_months`, `profile.name`, `profile.address` | Title centered in the theme heading face; parties side by side; term with singular/plural month; body headings are numbered "1.", "1.1." from the first heading level the body uses; side-by-side signature lines with `profile.name` and `counterparty.name` beneath them. |
| `invoice` | `title` (or a localized "Invoice"), `number`, `date`, `service_date`, `service_period.start/end`, `due_date`, `recipient.name/address/vat_id`, `profile.name/address/vat_id/iban/bic/account_holder`, `currency`, `reverse_charge`, `items[].description/quantity/unit_price/vat_rate/amount`, `tax_rate` (legacy), `subtotal`, `tax`, `total`, `payment_qr`, `payment_terms`, plus core-computed `vat_breakdown` and `payment_qr_code` | Every row shows its VAT rate and calculated `amount`. The table header repeats on every page. Line amounts (`quantity × unit_price`, rounded to cents half away from zero), VAT per rate (once on the rate's net sum, rounded to cents) and net/VAT/gross totals come from the shared core calculation in `crates/wisch-core/src/invoice.rs`; the layout only formats them. Unit prices print at least two decimals and keep any extra decimals the value has (0.335 stays 0.335), so printed unit price × quantity matches the printed line amount. Normal invoices print a net/VAT/gross row per VAT rate; reverse charge prints a net total and no VAT. Money prints as e.g. `3,720.00 EUR` (or `3.720,00 EUR` for `de`/`fr`/`es`/`it`/`nl` locales). Payment terms and the automatic EPC payment QR code (`payment_qr_code`, from `profile.account_holder`/`name`, `profile.iban`, optional `profile.bic`, `total` and `number`, when the profile has an IBAN and `payment_qr` is not `false`) sit side by side; bank details (`IBAN`, `BIC`, `account_holder`, falling back to `profile.name`) follow under small labels. A `::payment-qr` in the body replaces the automatic code. Sender VAT ID prints in the header and recipient VAT ID with the billing address. Reverse charge prints the localized note, both VAT IDs and no VAT line. Older documents without per-item `vat_rate` get clear missing-field messages and fall back to their own `subtotal`/`tax`/`total` values for preview. |

New sender fields print only when present, so profiles with only `name`, `address` or the old free-text `bank` render as before. The old `bank` field is not read by the built-in layouts.

## Shared conventions

- **Language.** Layout labels (To, Date, Prepared for, Between/And, Term, Bill to, service and due dates, table headers, VAT totals, Payment terms, Bank details, the reverse charge note and the fallback invoice title) follow the language part of `doc.locale`, case-insensitively (`de`, `fr`, `es`, `it`; anything else is English). The same language is set as the Typst text language. Dates print as written in frontmatter.
- **Style.** Only `wisch-theme` values: `accent` for titles, the letterhead name and the header rule; `muted` for small uppercase labels, the sender address, table headers and footers; `muted` lightened for hairlines between table rows. Titles use the theme heading face. Names, addresses and figures the reader acts on stay in the body text colour.
- **Signatures.** Proposal and agreement signature lines match the lines of `:::signatures` (space to sign, a line, the name beneath). When the body has its own `:::signatures` block (the layout finds `#wisch-signatures(` in `/body.typ`), the layout prints none, so nobody signs twice.
- **Payment QR codes.** The invoice layout's automatic code is skipped when the body has its own `::payment-qr` (the layout finds `#wisch-payment-qr(` in `/body.typ`) or `payment_qr: false`, so there is never a second code. The code is always black on white with a quiet zone, independent of theme colours.
- **Footers.** Letter, proposal, agreement and invoice print a muted footer with the sender (letter), title (proposal, agreement) or title and number (invoice) and `page / total`, only when the document spans more than one page.
