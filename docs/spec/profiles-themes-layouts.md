# Profiles, themes and layouts

Status: settled ([decision](https://github.com/daugtcom/wisch/issues/5#issuecomment-7896676915)). Calculations: see [Markdown and variables](markdown-and-variables.md#formulas); invoice calculation and checks under [Invoices](#invoices).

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
- The built-in `invoice` layout requires `profile.name`, `profile.address` and `profile.vat_id`; missing or blank values block export. `iban`, `bic` and `account_holder` are printed in the bank details when present. An invalid `vat_id` blocks export because the layout prints it.
- Each profile suggests a theme. Choosing the profile also picks that theme unless the document sets its own.
- One profile can be used with several themes, for example sub-brands of one legal entity.

## Theme

- Settings only, no code. Editable through a form or by an agent.
- Holds the brand: logo, colors and fonts.
- File format, defaults and diagnostics: [Theme JSON](theme.md).

## Layout

- A Typst file. Built-in: `plain`, `letter`, `proposal`, `agreement`, `invoice`. Custom layouts live in the workspace and can be written and previewed by agents. A custom layout opts into the invoice calculation and checks with `capabilities: [invoice]` in its field declaration header; declaring `items[].vat_rate` alone does not.
- Each layout declares the document fields and profile fields it reads, with types and whether each is required.
- Wisch uses the declaration to show a form, tell agents what to fill in, and block export while a required field is missing.
- Shared field names (`recipient`, `title`, `date`) keep documents working when the layout changes.
- The built-in `invoice` layout handles real invoices for an Austrian sole trader to Austrian customers and EU businesses; see [Invoices](#invoices).
- Declaration syntax and validation rules: [Layout fields](layout-fields.md).

## Invoices

The built-in `invoice` layout prints an invoice from document fields and the selected profile. Wisch does not assign invoice numbers, track payments or reminders, produce e-invoice formats (UBL, Factur-X, ebInterface), or keep books. It prints the number it is given. Out of scope also: invoices to private customers abroad, and exemption notes other than reverse charge.

### Fields

| Field | Meaning |
|---|---|
| `number` | Invoice number, required. Wisch never changes or assigns it. |
| `date` | Invoice issue date, required. Missing `date` uses today's local date for drafts as in [Document format](document-format.md); an invalid date blocks export. |
| `service_date` | Date the service was provided (ISO calendar date). |
| `service_period.start`, `service_period.end` | Or the service period, both dates required. Give a `service_date` or a complete period; the end must not be before the start. |
| `due_date` | Due date, required, and not before the invoice `date`. |
| `recipient.name`, `recipient.address` | Billing name and address, both required. |
| `recipient.vat_id` | Recipient VAT ID. Optional for normal invoices and printed when present; required for reverse charge and format-checked whenever present. |
| `items[]` | Required, at least one item. Each item has `description`, `quantity`, `unit_price` and `vat_rate` (all required); `amount` is optional and, when set, must equal the calculated rounded line amount. |
| `reverse_charge` | Boolean, default `false`. See [Reverse charge](#reverse-charge). |
| `payment_terms` | Optional free text below the totals. |
| `payment_qr` | Boolean, default `true`. Print the automatic EPC payment QR code next to the payment terms when the profile has an IBAN. |
| `currency` | Default `EUR`; printed with every amount. |
| `subtotal`, `tax`, `total` | Optional numeric or formula fields. The shared calculation supplies them; if the document sets them too, they must match exactly or export is blocked. |
| `tax_rate` | Optional legacy document-level rate. It must match the single item VAT rate, and is an error when items have several rates. |

`title` is the optional invoice heading; without it a localized "Invoice" (German "Rechnung") prints. The sender VAT ID comes from `profile.vat_id`; `profile.iban`, `profile.bic` and `profile.account_holder` (defaulting to `profile.name`) print under Bank details when set. `locale` selects the layout language for labels, dates and the reverse charge note.

### Calculation and rounding

One shared calculation in `crates/wisch-core/src/invoice.rs` computes every amount from the items. The layout only formats the results; it never calculates tax or totals itself. The computed values are also available to document placeholders: each item's `amount`, `vat_breakdown` (rows of `rate`, `net`, `tax`, `gross`), `subtotal`, `tax` and `total`.

- Exact decimal arithmetic throughout.
- Each line net is `quantity × unit_price` rounded to whole cents, half away from zero (same rule as formula `round`). An explicit item `amount` must round to the same cents. Unit prices keep at least two decimals and every decimal the value has (0.335 prints as `0.335`, not `0.34`), so the printed unit price times the printed quantity matches the printed line amount.
- Calculated amounts must be representable as finite JSON numbers. A value that overflows that range blocks export with `invoice-amount-range` instead of silently printing zero.
- Net amounts are grouped by VAT rate. VAT is calculated once per rate on the rate's net sum and rounded to whole cents, half away from zero. Gross is net plus VAT. Rates with the same value share a group; groups print in ascending rate order.
- Totals are the sums of the per-rate net, VAT and gross amounts.
- The `vat_breakdown` is derived and not written back to the document. Before frontmatter formulas run, the shared calculation derives the item amounts and totals and injects them where the document leaves `items[].amount`, `subtotal`, `tax` or `total` out. Formulas can therefore use them directly, for example `deposit: =total / 2`. If the document sets `subtotal`, `tax` or `total` itself (as a number or formula), its value stays in place for formula evaluation and a mismatch with the shared calculation blocks export with an `invoice-total-mismatch` error; the layout uses the calculated values for preview. A formula that defines `total` in terms of itself is reported as a `formula-cycle` and also blocks export.
- If an older document has no `items[].vat_rate`, the shared calculation is incomplete and export is blocked by `missing-required-field`. The preview still shows the item amounts and falls back to the document's own `subtotal`, `tax`, `total` values so existing invoices do not crash.

### Reverse charge

Set `reverse_charge: true` for supplies where the EU business recipient owes the VAT (for example cross-border B2B services):

- Every item must use `vat_rate: 0` (`invoice-reverse-charge-vat` otherwise).
- Both VAT IDs are required: sender `profile.vat_id` and `recipient.vat_id` (`missing-recipient-vat-id` otherwise).
- VAT is always zero and the layout prints a single net total without a VAT line or VAT amount.
- The layout prints the note in the document language: German "Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge) …" or English "Reverse charge: VAT is accounted for by the recipient …", with the Directive and § 11(1a) UStG reference. French, Spanish and Italian have matching translations; other languages fall back to English.

### Payment QR code

When the profile has an IBAN and `payment_qr` is not `false`, the invoice layout prints an EPC QR code ("Zahlen mit Code", GiroCode) beside the payment terms, with the account holder, IBAN, amount and reference as text. A `::payment-qr` directive in the body replaces the automatic code (never a second code), and overrides `amount` and `reference`; the account (`profile.account_holder` or `profile.name`, `profile.iban`, `profile.bic`) cannot be overridden in the document. `payment_qr: false` turns the automatic code off; an explicit directive still prints.

The payload follows EPC069-12 version 002: service tag `BCD`, version `002`, character set `1` (UTF-8, so umlauts round-trip), `SCT`, BIC (optional, empty when the profile has none), account holder, IBAN without spaces, amount `EUR` with two decimals, empty purpose and structured reference, and the reference as unstructured remittance information (invoice numbers are generally not ISO 11649 creditor references). Lines are separated by LF and the payload ends with the last non-empty line. The code uses error correction level M and at most QR version 13.

Euro only: another currency such as `currency: USD` gets no code and a warning (`payment-qr-unsupported-currency`), without blocking export. Export is blocked when the account holder is missing or over 70 characters, the IBAN is missing or invalid, the BIC is present but invalid, the amount is missing, not a number, zero, negative or outside 0.01 to 999999999.99, the reference is over 140 characters, or the text needs a QR code beyond version 13 (`payment-qr-*` errors; automatic code problems have `source: layout` and a field path, directive problems have the directive line).

### Export checks

With the built-in invoice layout (or a workspace layout that opts in with `capabilities: [invoice]` in its declaration header), export is blocked when:

- `number`, a required recipient/profile field, or a needed VAT ID is missing or blank (including `profile.name`, `profile.address`, `profile.vat_id`, `recipient.name`, `recipient.address`, and `recipient.vat_id` on reverse charge);
- `date` is invalid or `due_date` is missing, invalid or before `date`;
- neither `service_date` nor a complete `service_period` (`start` and `end`) is given, the period has only one end, or the end is before the start (`missing-service-date`, `invoice-service-period`);
- an item is missing, has no `vat_rate`, has a VAT rate outside 0–100, or an explicit `amount` disagrees with quantity × unit price (`invoice-no-items`, `invoice-vat-rate`, `invoice-line-amount-mismatch`);
- a calculated item amount, VAT breakdown entry or total is too large to represent as a finite number (`invoice-amount-range`);
- document totals or legacy `tax_rate` disagree with the shared calculation (`invoice-total-mismatch`, `invoice-tax-rate-mismatch`);
- `recipient.vat_id` has an invalid format (`invalid-recipient-vat-id`), or reverse charge is inconsistent (see above);
- the automatic payment QR code cannot be built from the profile or invoice (see [Payment QR code](#payment-qr-code)).

All are errors with `source: layout` and a `location.field` path, so they block export and appear in the Problems list.

### § 11 UStG

Checked against [§ 11 Umsatzsteuergesetz 1994 (RIS, consolidated)](https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10004873&Paragraf=11), together with the BMF guidance on [reverse charge invoices](https://www.bmf.gv.at/en/topics/taxation/vat-assessment-refund-n/supplying-in-austria/invoicing.html) and Article 196/226 of [Directive 2006/112/EC](https://eur-lex.europa.eu/eli/dir/2006/112/oj/eng). What the layout enforces:

| § 11 UStG | Requirement | In Wisch |
|---|---|---|
| Abs 1 Z 3 lit. a | Name and address of the supplier | `profile.name`, `profile.address` required and printed |
| Abs 1 Z 3 lit. b | Name and address of the recipient; recipient VAT ID in stated B2B cases | `recipient.name`, `recipient.address` required; `recipient.vat_id` printed when present, required for reverse charge. The separate rule for B2B invoices over €10,000 is not automatic because the document has no customer-type field (limit). |
| Abs 1 Z 3 lit. c | Quantity and customary description or nature and scope of the service | `items[].description` and `quantity` required, printed per line |
| Abs 1 Z 3 lit. d | Date or period of the service | `service_date` or complete `service_period`, printed in the header |
| Abs 1 Z 3 lit. e | Remuneration and applicable tax rate (or exemption note) | `items[].unit_price`, `items[].vat_rate`, calculated net; no exemption notes other than reverse charge (limit) |
| Abs 1 Z 3 lit. f | Tax amount due on the remuneration | Calculated VAT per rate and total, printed |
| Abs 1 Z 3 lit. g | Issue date | `date` required (defaults to today for drafts), printed |
| Abs 1 Z 3 lit. h | Sequential number identifying the invoice | `number` required and printed; Wisch does not assign it (limit) |
| Abs 1 Z 3 lit. i | Supplier VAT ID for domestic supplies with input VAT deduction | `profile.vat_id` required and printed |
| Abs 1a | Reverse charge: recipient VAT ID and reference to recipient's tax liability; no separate VAT | `reverse_charge: true` requires both VAT IDs, prints the localized note and hides all VAT lines |
| Abs 5 | Different tax rates: separate net and tax by rate | Per-rate net/VAT/gross table |
| Abs 6 | Simplified invoice for totals up to €400 | Not used: Wisch always prints the full details, which is stricter (limit) |

A tax adviser review of one sample of each kind (20 %, two rates, reverse charge) is a manual release step; automated tests cover the layout, calculation, rounding and blocking rules.


## Selection and changes

- `profile`, `theme` and `layout` each have a workspace default. The default layout is `plain`. All three are written into the document on first save; see [Document format](document-format.md).
- They are live: editing one updates every draft that uses it.
- A missing profile, theme or layout blocks export. Wisch never silently replaces it.
- Calculations such as proposal totals and tax come from frontmatter [formulas](markdown-and-variables.md#formulas). The built-in invoice layout uses the shared invoice calculation above, so the text and the layout show identical numbers.
