# Markdown and variables

Status: settled ([decision](https://github.com/daugtcom/wisch/issues/83)).

## Markdown

- CommonMark plus the GFM extensions tables, strikethrough and autolinks, plus footnotes and images. Image paths are decided in Portable workspaces.
- Raw HTML is shown as plain text with a warning. It is never rendered.
- Raw Typst is not allowed in documents. Anything special belongs in a layout.
- The layout decides whether headings are numbered: `agreement` numbers them, `plain` does not.

## Placeholders: MiniJinja

Documents and templates use [MiniJinja](https://docs.rs/minijinja), a Jinja2 dialect, for placeholders, loops, conditions and filters. Most documents only use `{{ field }}`. `0`, empty text, empty lists and missing values are false, so `{% if discount %}` leaves its text out for `discount: 0`. The differences from Liquid, used before, are listed in [wisch-core](../../crates/wisch-core/README.md#templates). The diagnostic code `liquid-error` is retained for compatibility with existing agent clients.

- Available data: the document's frontmatter fields, `profile.*` from the selected profile and the computed `currentDate`.
- `{{ date }}` and `{{ currentDate }}` use the explicit document date or, if missing, null or blank, today's local date (`YYYY-MM-DD`). Use `{{ currentDate | date }}` for localized output. An invalid explicit `date` still blocks export; `currentDate` falls back to today. Mark as sent fixes both values to the chosen date by writing `date` into frontmatter.
- Inserted values always print exactly as written, never as Markdown formatting. A client named `*Star* GmbH` prints with its asterisks.
- Wisch filters: `money` (uses the `currency` field and the locale), `date` (locale) and `number` (locale).
- A blank or unknown placeholder is highlighted in the preview, for example as ⟨counterparty.name⟩, and blocks export.

```md
{% for item in items %}
| {{ item.description }} | {{ item.quantity }} | {{ item.unit_price | money }} |
{% endfor %}

{% if discount %}Includes a {{ discount }}% discount.{% endif %}
Total: {{ total | money }}
```

## Formulas

A frontmatter string value that starts with `=` is a formula. Wisch computes all formulas before rendering, so the document text and the layout always show the same numbers.

- Exact decimal arithmetic: `+ - * /`, parentheses, `sum(list, expression)` and `round(value, places)`.
- Formulas can reference other fields, including other formulas.
- A formula inside a list item uses the fields of that item first, then those of the document: `total: =quantity * unit_price`.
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

The built-in invoice layout calculates line amounts, VAT per rate and totals from `items[].vat_rate` in core; placeholders can use the derived `items[].amount`, `vat_breakdown`, `subtotal`, `tax` and `total` without writing formulas (see [Invoices](profiles-themes-layouts.md#invoices)). Formulas can use the derived item amounts and totals too: they are injected before formulas run when the document omits them, so for example `deposit: =total / 2` works. A document's own `subtotal`, `tax` or `total` formula stays in place, is evaluated, and is then checked against the shared calculation.

## Directives

These use the generic Markdown directive syntax. Unknown directives produce a warning.

| Directive | Meaning |
|---|---|
| `::pagebreak` | Start a new page. |
| `:::signatures` … `:::` | A signature block that is never split across pages. |
| `::signature{party name role}` | One signer inside `:::signatures`. All attributes are optional and may contain placeholders. An empty attribute becomes a blank line to sign on. |
| `::qr{value label size}` | A QR code generated locally and drawn as vector graphics. `value` is required and may contain placeholders. `label` is printed under the code. `size` is the width in millimetres (default 35, minimum 20, maximum 100). A link value (`http://`, `https://`, `mailto:` or `tel:`) prints its address under the code too. The code is always dark on light with a quiet zone, whatever the theme colours. A missing or blank value, an invalid size, an unresolved placeholder or a value too long for a QR code blocks export. "Copy as formatted text" keeps the label and value as readable text. |
| `::payment-qr{amount reference}` | An EPC QR code ("Zahlen mit Code", GiroCode) for a SEPA credit transfer, generated locally. Account holder (`profile.account_holder`, defaulting to `profile.name`), IBAN and optional BIC come from the profile and cannot be overridden. `amount` defaults to `total`; `reference` defaults to the invoice `number`; both may contain placeholders. Prints the account holder, IBAN, amount and reference as text beside the code. Euro only: other currencies print no code and give a warning. The payload follows EPC069-12 version 002 (UTF-8, SCT, BIC optional, amount `EUR123.45`, reference as unstructured remittance text, error correction M, QR version 13 at most). A missing or invalid IBAN or BIC, missing account holder name, name over 70 characters, missing, invalid, zero, negative or out-of-range amount (0.01 to 999999999.99), reference over 140 characters or data that needs a larger QR version blocks export. "Copy as formatted text" shows the amount and reference as readable text. The built-in invoice prints the code next to the payment terms automatically when the profile has an IBAN, unless `payment_qr: false` or the body has its own `::payment-qr`. |

```md
:::signatures
::signature{party="{{ profile.name }}" name="Felix Beer" role="Managing Director"}
::signature{party="{{ counterparty.name }}"}
:::
```

```md
::qr{value="{{ profile.website }}" label="Book a call"}
```

```md
::payment-qr{amount="50" reference="Deposit for invoice {{ number }}"}
```

## References

Label a heading with `{#id}` and reference it with `[](#id)`. Wisch fills in the current number, such as "Section 4", so inserting a clause renumbers every reference. A broken reference blocks export.

```md
## Confidentiality {#confidentiality}

This obligation survives termination; see [](#confidentiality).
```
