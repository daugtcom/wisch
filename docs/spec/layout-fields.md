# Layout fields

Status: implementation of [Profiles, themes and layouts](profiles-themes-layouts.md).

A layout declares the document fields and profile fields it reads at the top of its `.typ` file, in a leading Typst comment block holding YAML:

```typst
// ---
// fields:
//   title: { type: string, required: true, label: Title }
//   intro: { type: text, help: Shown below the heading. }
//   recipient.name: { type: string, required: true, label: Recipient }
//   recipient.address: { type: string }
//   items:
//     type: list
//     required: true
//     of:
//       description: { type: string, required: true }
//       quantity: { type: number, required: true }
//       unit_price: { type: number, required: true }
//   billing:
//     type: object
//     fields:
//       email: { type: string }
//       vat_id: { type: string }
//   date: { type: date, required: true }
//   express: { type: boolean, default: false }
//   currency: { type: string, default: EUR }
// profile:
//   name: { type: string, required: true }
//   address: { type: text }
// ---

#set page(margin: 20mm)
// ... Typst page markup follows ...
```

The block must start on the first line with `// ---` and end with `// ---`. Every line inside starts with `//`; one space after `//` is stripped. A file without the block has an empty declaration. Malformed YAML or an invalid declaration produces `invalid-layout-fields` error diagnostics with line numbers and an empty declaration; parsing never throws.

## Syntax

The block has optional top-level `capabilities`, plus `fields` and `profile`. `capabilities` is a list of core behaviours the layout opts into. Only `invoice` is supported:

```typst
// ---
// capabilities: [invoice]
// fields:
//   items:
//     type: list
//     of:
//       description: { type: string, required: true }
//       quantity: { type: number, required: true }
//       unit_price: { type: number, required: true }
//       vat_rate: { type: number, required: true }
//   subtotal: { type: number }
//   tax: { type: number }
//   total: { type: number }
// profile:
//   name: { type: string, required: true }
// ---
```

A custom layout that declares `capabilities: [invoice]` gets the shared invoice calculation, checks and automatic payment QR behaviour below. Declaring invoice fields such as `items[].vat_rate` without the capability is not enough: a proposal or other custom layout keeps its own fields and no invoice rules, computed totals or payment QR checks run.

`fields` declares document frontmatter fields; `profile` declares fields of the selected profile. Each maps a field name to either a shorthand type name (`date: date`) or a mapping:

| Key | Meaning |
|---|---|
| `type` | Required. One of the types below. |
| `required` | Optional boolean, default `false`. |
| `label` | Optional form label. |
| `help` | Optional form hint. |
| `default` | Optional value used when the field is missing. It must match the field's type. |
| `of` | Required for `list`: mapping of item field names to field declarations. |
| `fields` | Required for `object`: mapping of nested field names to field declarations. |

Dotted field names declare nested object fields: `recipient.name` makes `recipient` an object with a `name` field. The object itself is optional; required nested fields are reported at their full path, such as `recipient.name`.

## Types

| Type | Value |
|---|---|
| `string` | Single-line string. |
| `text` | Multi-line string. Same values as `string`, different form control. |
| `number` | Finite JSON number. Numeric strings such as `"24"` are wrong. |
| `date` | Valid ISO calendar date string, `YYYY-MM-DD`. |
| `boolean` | `true` or `false`. |
| `list` | Array of objects; every item is checked against the `of` fields. |
| `object` | Mapping checked against the `fields` map. Unknown extra keys are ignored. |

## Validation

The reserved top-level `date` uses today's local date when missing, null or blank. This supplies the Fields input, satisfies a required `date` and sets `doc.at("date")` in Typst. `doc.at("currentDate")` is the explicit valid date or today. Other date fields such as `due`, nested dates and profile dates receive no automatic date.

`validateAgainstLayout(declaration, data, profile)` checks document data and profile data (with `profile.*` paths) after formulas are computed:

- A field is missing when it is absent, `null` or a blank string. A required missing field produces `missing-required-field` at its path. A field with a `default` is never reported as missing. A present value is still type-checked.
- A present value of the wrong type produces `wrong-field-type` at its path. Invalid calendar dates such as `2026-02-30` are wrong types.
- Missing optional objects still check their required nested fields. Empty lists have no item problems. List item paths use zero-based indices, such as `items.1.quantity`.
- A string value starting with `=` is a formula. Formula computation runs first; a string that still starts with `=` after computation is a failed formula, reported by the formula module and skipped here. A layout can therefore require a computed field such as `total`.

Every validation diagnostic has `source: 'layout'` and `location: { field: "recipient.name" }` (or `profile.name`). Both codes are errors and block export (see [Diagnostics](diagnostics.md)).

The built-in `invoice` layout opts into the shared invoice calculation in `crates/wisch-core/src/invoice.rs` by declaring `capabilities: [invoice]` (and declares `items[].vat_rate` as fields). For layouts that opt in, the pipeline adds the computed `items[].amount`, `vat_breakdown`, `subtotal`, `tax` and `total` to the document data before placeholder filling and rendering, makes the derived item amounts and totals available to frontmatter formulas, and reports additional `source: 'layout'` diagnostics for missing service dates, reverse charge rules, VAT rates, line amounts, mismatched totals, unrepresentable amounts and an invalid automatic payment QR code (see [Invoices](profiles-themes-layouts.md#invoices)). When the layout calls `wisch-payment-qr` (as the built-in invoice does), the pipeline adds `payment_qr_code` (QR rows, title and printed details) to the document data unless `payment_qr: false` or the body has its own `::payment-qr`; the layout formats these computed values and never recalculates them.
