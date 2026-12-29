# Diagnostics

One shared diagnostic model for every check in `docs/spec/`. Each diagnostic
has a severity, a stable code, a message, its source and a source position or
field path. Warnings never block PDF export; errors do. Unknown codes are
treated as blocking when their severity is `error`.

`collect(...lists)` merges, deduplicates and sorts diagnostics (errors first,
then by location). `canExport(diagnostics)` is the single answer that gates PDF
export and lists every blocking error.

## Codes

| Code | Source | Severity | Blocks export | Meaning |
|---|---|---|---|---|
| `missing-closing-frontmatter` | frontmatter | error | yes | Frontmatter opened with `---` but has no closing `---`. |
| `empty-frontmatter` | frontmatter | warning | no | The frontmatter block is empty. |
| `malformed-yaml` | frontmatter | error | yes | Frontmatter is not valid YAML. |
| `frontmatter-not-mapping` | frontmatter | error | yes | Frontmatter must be a mapping of fields. |
| `invalid-profile` | frontmatter | error | yes | The profile setting must be a string or null. |
| `invalid-layout` | frontmatter | error | yes | The layout setting must be a string. |
| `invalid-locale-type` | frontmatter | error | yes | The locale setting must be a string. |
| `invalid-title` | frontmatter | error | yes | The title setting must be a string. |
| `invalid-date` | frontmatter | error | yes | The date setting must be a valid ISO date (YYYY-MM-DD). |
| `invalid-template` | frontmatter | error | yes | The template setting must be a string. |
| `missing-profile` | settings | error | yes | The selected profile does not exist in the workspace. |
| `missing-theme` | settings | error | yes | The selected theme does not exist in the workspace. |
| `missing-layout` | settings | error | yes | The selected layout does not exist in the workspace. |
| `invalid-locale` | settings | error | yes | The locale is not a valid BCP 47 language tag. |
| `invalid-theme` | theme | error | yes | The theme JSON is not a valid theme object, or the theme setting is not a string. |
| `missing-name` | theme | error | yes | A theme requires a non-empty name. |
| `invalid-name` | theme | error | yes | The theme name must be a non-empty string. |
| `invalid-logo` | theme | error | yes | The theme logo must be a relative path inside the theme folder. |
| `invalid-color` | theme | error | yes | A theme color must be a `#rrggbb` hex value. |
| `invalid-font` | theme | error | yes | A theme font family name must be a non-empty string. |
| `invalid-font-file` | theme | error | yes | A theme font file must be a relative `.ttf` or `.otf` path inside the theme folder. |
| `invalid-size` | theme | error | yes | A theme font size must be a positive number. |
| `invalid-spacing` | theme | error | yes | A theme spacing value must be a number of zero or more. |
| `invalid-type` | theme | error | yes | A theme section must be an object. |
| `raw-html` | markdown | warning | no | Raw HTML is shown as plain text and is never rendered. |
| `unknown-directive` | markdown | warning | no | An unknown directive is kept as plain text. |
| `invalid-code-language` | markdown | warning | no | A code fence language is invalid; emitted without language info. |
| `broken-reference` | markdown | error | yes | A reference points to a heading label that does not exist. |
| `duplicate-label` | markdown | error | yes | More than one heading uses the same label. |
| `invalid-label` | markdown | error | yes | A heading label or link target is not a valid Typst label id. |
| `qr-missing-value` | markdown | error | yes | A `::qr` directive has no non-empty `value`. |
| `qr-invalid-size` | markdown | error | yes | A `::qr` size is not a number of millimetres between 20 and 100. |
| `qr-value-too-long` | markdown | error | yes | A `::qr` value does not fit in a QR code. |
| `qr-invalid-value` | markdown | error | yes | A `::qr` value could not be encoded as a QR code. |
| `payment-qr-unsupported-currency` | markdown, layout | warning | no | A payment QR code was skipped because the document currency is not EUR. |
| `payment-qr-missing-name` | markdown, layout | error | yes | A payment QR code needs an account holder name (`profile.account_holder` or `profile.name`). |
| `payment-qr-name-too-long` | markdown, layout | error | yes | The account holder name for a payment QR code is over 70 characters. |
| `payment-qr-missing-iban` | markdown | error | yes | A `::payment-qr` directive has no `profile.iban`. |
| `payment-qr-invalid-iban` | markdown, layout | error | yes | The profile IBAN for a payment QR code is invalid. |
| `payment-qr-invalid-bic` | markdown, layout | error | yes | The profile BIC for a payment QR code is invalid (missing BIC is allowed). |
| `payment-qr-missing-amount` | markdown, layout | error | yes | A payment QR code has no amount (no `total` and no `amount` attribute). |
| `payment-qr-invalid-amount` | markdown, layout | error | yes | A payment QR code amount is not a number. |
| `payment-qr-amount-range` | markdown, layout | error | yes | A payment QR code amount is zero, negative or above 999999999.99 EUR. |
| `payment-qr-reference-too-long` | markdown, layout | error | yes | The payment QR code reference is over 140 characters. |
| `payment-qr-value-too-long` | markdown, layout | error | yes | The payment QR data does not fit in QR version 13. |
| `blank-placeholder` | placeholder | error | yes | A placeholder resolves to a blank value. |
| `unknown-placeholder` | placeholder | error | yes | A placeholder references a field that does not exist. |
| `formula-syntax` | formula | error | yes | A formula has invalid syntax. |
| `formula-unknown-field` | formula | error | yes | A formula references a field that does not exist. |
| `formula-not-a-number` | formula | error | yes | A formula references or produces a value that is not a number. |
| `formula-cycle` | formula | error | yes | Formulas reference each other in a cycle. |
| `formula-division-by-zero` | formula | error | yes | A formula divides by zero. |
| `formula-unknown-function` | formula | error | yes | A formula calls a function Wisch does not support. |
| `formula-bad-arguments` | formula | error | yes | A formula calls a function with the wrong arguments. |
| `invalid-layout-fields` | layout | error | yes | A layout field declaration block is malformed or invalid. |
| `missing-required-field` | layout | error | yes | A field the layout declares as required is missing. |
| `wrong-field-type` | layout | error | yes | A field value does not match the type declared by the layout. |
| `missing-service-date` | layout | error | yes | An invoice needs `service_date` or a complete `service_period`. |
| `invoice-service-period` | layout | error | yes | The service period is partial or its end is before its start. |
| `invoice-due-before-date` | layout | error | yes | The invoice due date is before its issue date. |
| `invoice-no-items` | layout | error | yes | An invoice needs at least one item. |
| `invoice-vat-rate` | layout | error | yes | An item VAT rate is outside 0 to 100. |
| `invoice-line-amount-mismatch` | layout | error | yes | An explicit item `amount` disagrees with quantity × unit price. |
| `invoice-amount-range` | layout | error | yes | A calculated item amount, VAT breakdown or total is too large to represent as a finite number. |
| `invoice-total-mismatch` | layout | error | yes | A document `subtotal`, `tax` or `total` disagrees with the shared invoice calculation. |
| `invoice-tax-rate-mismatch` | layout | error | yes | The legacy document `tax_rate` disagrees with the item VAT rate or is ambiguous with several rates. |
| `invoice-reverse-charge-vat` | layout | error | yes | A reverse charge invoice has an item with a non-zero VAT rate. |
| `missing-recipient-vat-id` | layout | error | yes | A reverse charge invoice has no `recipient.vat_id`. |
| `invalid-recipient-vat-id` | layout | error | yes | A `recipient.vat_id` has an invalid VAT ID format. |
| `missing-media` | media | error | yes | A referenced image or media file does not exist. |
| `missing-font` | media | error | yes | A theme font family is neither built in nor provided by a loaded font file. |
| `remote-media` | media | error | yes | Media must be local; nothing is fetched from the internet. |
| `invalid-workspace-settings` | workspace | error | yes | `wisch.json` is not valid JSON or is not a JSON object. |
| `missing-template` | workspace | error | yes | A referenced template does not exist in the workspace. |
