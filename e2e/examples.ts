/**
 * Example documents from docs/spec, one per built-in layout, used by the
 * pipeline's unit tests and the end-to-end tests. Not part of the app bundle.
 */
/** The `daugt` profile the examples select, as `profiles/daugt.json`. */
export const EXAMPLE_PROFILE = JSON.stringify({ name: 'Daugt GmbH', address: 'Hauptstraße 1\n1010 Wien', theme: 'classic' })

// document-format.md (letter), the starter offer (proposal), templates.md
// (agreement) and markdown-and-variables.md (invoice).
export const SPEC_EXAMPLES: Record<string, string> = {
  'letter.md': `---
profile: daugt
theme: classic
layout: letter
locale: en-GB
title: Offer for Alex – internal review
date: 2026-12-21
recipient:
  name: Alex
---
Dear {{ recipient.name }},

thank you for your time.
`,
  'proposal.md': `---
profile: daugt
theme: modern
layout: proposal
locale: en-GB
title: Offer – website relaunch
date: 2026-12-21
recipient:
  name: Orchard & Co.
---
Dear Ms Berger,

## What we will do

1. **Content review.** We go through the current pages with you.
2. **Design.** Two rounds of layouts.

| Item | Days | Amount |
|---|--:|--:|
| Content review | 2 | EUR 1,600 |
| **Total** | **2** | **EUR 1,600** |

:::signatures
::signature{party="{{ profile.name }}" name="Sam Novak" role="Managing Director"}
::signature{party="{{ recipient.name }}"}
:::
`,
  'agreement.md': `---
profile: daugt
layout: agreement
locale: en-GB
title: Mutual NDA
counterparty:
  name: Orchard & Co.
  address: 1 Orchard Lane, Bristol
term_months: 24
---
This agreement is made between {{ profile.name }}
and {{ counterparty.name }}, {{ counterparty.address }}.

## Confidentiality {#confidentiality}

Confidentiality lasts {{ term_months }} months.

## Term

This obligation survives termination; see [](#confidentiality).
`,
  'invoice.md': `---
profile: daugt
layout: invoice
locale: en-GB
title: Invoice
number: "2026-014"
date: 2026-12-21
currency: EUR
recipient:
  name: Orchard & Co.
items:
  - { description: Website redesign, quantity: 24, unit_price: 150 }
  - { description: Hosting setup, quantity: 1, unit_price: 99.5 }
tax_rate: 20
subtotal: =sum(items, quantity * unit_price)
tax: =round(subtotal * tax_rate / 100, 2)
total: =subtotal + tax
---
{% for item in items %}
- {{ item.description }}: {{ item.quantity }} × {{ item.unit_price | money }}
{% endfor %}

Total: {{ total | money }}
`,
}
