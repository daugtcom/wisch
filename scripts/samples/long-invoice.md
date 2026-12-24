---
profile: daugt
layout: invoice
locale: en-GB
title: Invoice
number: "2026-031"
date: 2026-12-21
currency: EUR
recipient:
  name: Orchard & Co.
items:
  - { description: Discovery workshop, quantity: 2, unit_price: 800 }
  - { description: Wireframes, quantity: 3, unit_price: 800 }
  - { description: Visual design, quantity: 4, unit_price: 800 }
  - { description: Component library, quantity: 3, unit_price: 800 }
  - { description: Front-end development, quantity: 10, unit_price: 750 }
  - { description: Billing connection, quantity: 5, unit_price: 750 }
  - { description: Meter photo upload, quantity: 2, unit_price: 750 }
  - { description: Invoice archive, quantity: 2, unit_price: 750 }
  - { description: Tariff change, quantity: 3, unit_price: 750 }
  - { description: Accessibility review, quantity: 1, unit_price: 900 }
  - { description: User testing, quantity: 2, unit_price: 700 }
  - { description: Bug fixing after tests, quantity: 3, unit_price: 750 }
  - { description: Launch support, quantity: 1, unit_price: 750 }
  - { description: Documentation, quantity: 1.5, unit_price: 600 }
  - { description: Project management, quantity: 4, unit_price: 650 }
  - { description: Test server, quantity: 3, unit_price: 49.9 }
tax_rate: 20
subtotal: =sum(items, quantity * unit_price)
tax: =round(subtotal * tax_rate / 100, 2)
total: =subtotal + tax
---
Thank you for working with us on the customer portal. This invoice covers
all work up to the launch on 14 December 2026.

## Work delivered

{% for item in items %}
- {{ item.description }}: {{ item.quantity }} × {{ item.unit_price | money }}
{% endfor %}

## Summary

| | Amount |
|---|--:|
| Subtotal | {{ subtotal | money }} |
| VAT {{ tax_rate }} % | {{ tax | money }} |
| **Total** | **{{ total | money }}** |

## Payment

Please pay **{{ total | money }}** within fourteen days to the account below,
quoting invoice number {{ number }}.[^reference]

- Bank: Erste Bank
- IBAN: AT61 1904 3002 3457 3201
- BIC: GIBAATWWXXX

## Notes

1. The test server is invoiced monthly until it is switched off.
2. Documentation was delivered as a PDF and in the shared folder.
   - User guide for customer service
   - Technical notes for your IT team
3. The warranty period of three months starts on the launch date.

::pagebreak

## Time sheet

| Week | Discovery | Design | Development | Testing |
|---|--:|--:|--:|--:|
| 45 | 2 | 1 | 0 | 0 |
| 46 | 0 | 3 | 0 | 0 |
| 47 | 0 | 3 | 2 | 0 |
| 48 | 0 | 0 | 5 | 0 |
| 49 | 0 | 0 | 5 | 1 |
| 50 | 0 | 0 | 3 | 2 |
| 51 | 0 | 0 | 2 | 1 |

> If anything on this invoice is unclear, call us at +43 1 234 56 78. We
> would rather answer a question than chase a payment.

[^reference]: The invoice number lets us match your payment automatically.
