---
profile: daugt
layout: agreement
locale: en-GB
title: Service Agreement
counterparty:
  name: Orchard & Co.
  address: 1 Orchard Lane, Bristol
  signatory: Jamie Patel
term_months: 24
notice_days: 90
fee: 2400
currency: EUR
---
This agreement is made between {{ profile.name }} ("Provider") and
{{ counterparty.name }}, {{ counterparty.address }} ("Customer").

## Definitions {#definitions}

In this agreement:

- **Services** means the maintenance and support described in the
  [schedule](#schedule).
- **Working day** means Monday to Friday, excluding public holidays in
  Vienna.
- **Incident** means any failure of the website that stops customers from
  using it.

## Services {#services}

The Provider maintains the Customer's website and answers support requests.
The Provider will:

1. apply security updates within two working days of their release;
2. keep a daily backup for at least thirty days;
3. respond to incidents as set out below.

| Priority | Example | Response | Fix |
|---|---|--:|--:|
| Critical | Website down | 1 hour | 8 hours |
| High | Checkout fails | 4 hours | 2 days |
| Normal | Typo on a page | 1 day | 5 days |

Response times apply on working days between 08:00 and 18:00.[^times]

## Fees {#fees}

The Customer pays a monthly fee of {{ fee | money }} plus VAT.
Invoices are due within fourteen days. Work outside the
[services](#services) is charged at the rates agreed in writing.

## Term and termination {#term}

This agreement runs for {{ term_months }} months from signature. Either party
may end it with {{ notice_days }} days' notice to the end of a month. Either
party may end it at once if the other seriously breaches it and does not
remedy the breach within thirty days.

::pagebreak

## Confidentiality {#confidentiality}

Each party keeps the other's confidential information secret and uses it
only for this agreement. This obligation survives termination for two
years.[^survive]

## Liability {#liability}

Neither party is liable for indirect loss. Each party's total liability in
any year is limited to the fees paid in that year. Nothing limits liability
for death, personal injury or fraud.

## Data protection {#data}

The Provider processes personal data only on the Customer's instructions
and as described in the data processing agreement attached to this
agreement. See also [](#confidentiality).

## General {#general}

1. Changes to this agreement must be in writing.
2. If a clause is invalid, the rest of the agreement stays in force.
3. Austrian law applies. The courts of Vienna have jurisdiction.

## Schedule {#schedule}

The services cover:

- the public website and its content management system;
- the newsletter sign-up form;
- the connection to the payment provider.

They do not cover new features, redesigns or content changes.

:::signatures
::signature{party="{{ profile.name }}" name="Sam Novak" role="Managing Director"}
::signature{party="{{ profile.name }}" name="Lea Brandt" role="Head of Operations"}
::signature{party="{{ counterparty.name }}" name="{{ counterparty.signatory }}"}
:::

[^times]: Central European Time.
[^survive]: See also the definitions in [](#definitions).
