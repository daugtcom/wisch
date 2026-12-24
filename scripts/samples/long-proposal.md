---
profile: daugt
theme: modern
layout: proposal
locale: en-GB
title: Offer – customer portal and support
date: 2026-12-21
recipient:
  name: Stadtwerke Linz
  contact: Ms Huber
days_design: 6
days_build: 18
day_rate: 800
currency: EUR
design: =days_design * day_rate
build: =days_build * day_rate
total: =design + build
---
Dear {{ recipient.contact }},

thank you for inviting us to offer for the new customer portal of
{{ recipient.name }}. This offer describes what we will build, how we will
work with your team, and what it costs.[^scope]

## Summary

We propose to replace the current self-service pages with a portal where
customers can read meters, see invoices and change their tariff. The work
takes about **{{ days_design }} days of design** and **{{ days_build }} days
of development**, spread over ten weeks.

> The portal should feel like a service, not like a form. Every page answers
> one question a customer actually has.

## What we will do

1. **Discovery.** Two workshops with customer service and billing.
   - Collect the ten most frequent support requests.
   - Agree on the measures of success.
2. **Design.** Wireframes, then two rounds of visual design.
   - Accessible colours and type sizes from the start.
   - A small component library your team can extend.
3. **Development.** Front end and the connection to your billing system.
   1. Meter readings with photo upload.
   2. Invoice archive with PDF download.
   3. Tariff change with a clear summary before confirming.
4. **Launch.** Test with twenty customers, fix what they find, go live.

## Schedule

| Phase | Weeks | Result |
|---|:-:|---|
| Discovery | 1–2 | Prioritised list of tasks |
| Design | 2–4 | Approved screens |
| Development | 4–9 | Working portal on a test server |
| Launch | 10 | Portal live for all customers |

Each phase ends with a short review. Nothing moves on without your
approval.[^reviews]

::pagebreak

## Costs

| Item | Days | Amount |
|---|--:|--:|
| Design | {{ days_design }} | {{ design | money }} |
| Development | {{ days_build }} | {{ build | money }} |
| **Total** | | **{{ total | money }}** |

All amounts are net. Travel within Linz is included; other travel is
charged at cost.

### What is not included

- Changes to the billing system itself.
- Hosting and operation after launch. We are happy to offer this
  separately.
- Translation into languages other than German and English.

## How we work

We work in two-week cycles. At the end of each cycle you see working
software, not slides. Your team has one contact person at Daugt for the
whole project, and we answer questions within one working day.

We keep a shared list of open questions and decisions, so nobody has to
search old emails to find out why something was built the way it was.

## Next steps

If this offer works for you, please sign below. We can start in the second
week of January.

:::signatures
::signature{party="{{ profile.name }}" name="Sam Novak" role="Managing Director"}
::signature{party="{{ recipient.name }}" name="{{ recipient.contact }}"}
:::

[^scope]: The scope follows the tender documents of 2 December 2026.
[^reviews]: Reviews take at most one hour and can be held online.
