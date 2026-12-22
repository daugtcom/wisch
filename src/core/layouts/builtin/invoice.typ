// ---
// fields:
//   title: { type: string, label: Title }
//   number: { type: string, label: Number }
//   date: { type: date, label: Date }
//   recipient.name: { type: string, required: true, label: Recipient }
//   recipient.address: { type: text, label: Recipient address }
//   currency: { type: string, default: EUR, label: Currency }
//   items:
//     type: list
//     required: true
//     label: Items
//     of:
//       description: { type: string, required: true }
//       quantity: { type: number, required: true }
//       unit_price: { type: number, required: true }
//       amount: { type: number }
//   tax_rate: { type: number, label: Tax rate }
//   subtotal: { type: number, required: true }
//   tax: { type: number }
//   total: { type: number, required: true }
//   payment_terms: { type: text, label: Payment terms }
// profile:
//   name: { type: string, required: true, label: Name }
//   address: { type: text, label: Address }
// ---
// Invoice layout: sender and recipient blocks, invoice title/number/date, the
// document body, an items table from the frontmatter `items`, subtotal, tax
// and total rows (values come from frontmatter formulas, this layout only
// formats them), and optional payment terms.
// Input convention: the pipeline defines `doc` and `profile` dictionaries and
// maps the converted document body to /body.typ. See README.md in this folder.

#let _profile = profile
#let _name = _profile.at("name", default: "")
#let _address = _profile.at("address", default: "")
#let _title = doc.at("title", default: "")
#let _number = doc.at("number", default: "")
#let _date = doc.at("date", default: "")
#let _recipient = doc.at("recipient", default: (:))
#let _recipient-name = _recipient.at("name", default: "")
#let _recipient-address = _recipient.at("address", default: "")
#let _currency = doc.at("currency", default: "")
#let _items = doc.at("items", default: ())
#let _tax-rate = doc.at("tax_rate", default: none)
#let _subtotal = doc.at("subtotal", default: none)
#let _tax = doc.at("tax", default: none)
#let _total = doc.at("total", default: none)
#let _payment-terms = doc.at("payment_terms", default: "")
#let _locale = doc.at("locale", default: "en")

#let _lines(value) = {
  if value == none { () }
  else {
    let raw = if type(value) == str { value } else { str(value) }
    raw.split("\n").map(line => line.trim()).filter(line => line != "")
  }
}

#let _multiline(value) = {
  let lines = _lines(value)
  for (index, line) in lines.enumerate() {
    if index > 0 { linebreak() }
    [#line]
  }
}

// Formats a number in a money style using `currency`, with a comma or point
// thousands separator according to the document locale. Numbers arrive
// already computed by frontmatter formulas; this helper only displays them.
#let _money(value) = {
  if value == none { return "" }
  let amount = float(value)
  let negative = amount < 0
  let amount = calc.abs(amount)
  let fixed = str(calc.round(amount, digits: 2))
  let parts = fixed.split(".")
  let whole = parts.at(0, default: "0")
  let fraction = parts.at(1, default: "")
  while fraction.len() < 2 { fraction = fraction + "0" }
  if fraction.len() > 2 { fraction = fraction.slice(0, 2) }
  let de = _locale.starts-with("de") or _locale.starts-with("fr") or _locale.starts-with("es") or _locale.starts-with("it") or _locale.starts-with("nl")
  let group-sep = if de { "." } else { "," }
  let decimal-sep = if de { "," } else { "." }
  let grouped = ""
  let length = whole.len()
  for index in range(length) {
    if index > 0 and calc.rem(length - index, 3) == 0 {
      grouped = grouped + group-sep
    }
    grouped = grouped + whole.at(index)
  }
  let formatted = grouped + decimal-sep + fraction
  if negative { formatted = "-" + formatted }
  if _currency != "" {
    return formatted + " " + _currency
  }
  return formatted
}

#block(below: 6mm)[
  #grid(
    columns: (1fr, auto),
    align: (left + top, right + top),
    column-gutter: 8mm,
    {
      if wisch-theme.logo != none {
        image(wisch-theme.logo, height: 14mm)
        v(2mm)
      }
      if _name != "" {
        strong(text(size: 1.15em, _name))
      }
      if _address != "" {
        if _name != "" { linebreak() }
        text(size: 0.88em, fill: wisch-theme.muted, _multiline(_address))
      }
    },
    {
      align(right)[
        #{ text(fill: wisch-theme.accent, heading(level: 1, numbering: none, outlined: false, if _title != "" { _title } else { "Invoice" })) }
        #v(1mm)
        #if _number != "" [
          #text(size: 0.88em, fill: wisch-theme.muted)[No. #_number] \
        ]
        #if _date != "" [
          #text(size: 0.88em, fill: wisch-theme.muted, _date)
        ]
      ]
    },
  )
]

#line(length: 100%, stroke: 0.8pt + wisch-theme.accent)
#v(5mm)

#if _recipient-name != "" or _recipient-address != "" {
  grid(
    columns: (1fr, 1fr),
    {
      text(size: 0.72em, weight: "bold", fill: wisch-theme.muted)[BILL TO]
      v(1mm)
      if _recipient-name != "" { strong(_recipient-name) }
      if _recipient-address != "" {
        if _recipient-name != "" { linebreak() }
        _multiline(_recipient-address)
      }
    },
    [],
  )
  v(6mm)
}

#include "body.typ"

#let _has-amount = _items.any(item => item.at("amount", default: none) != none)
#let _columns = if _has-amount { (1fr, auto, auto, auto) } else { (1fr, auto, auto) }
#let _row-align = if _has-amount { (left, right, right, right) } else { (left, right, right) }
#let _headers = if _has-amount {
  ("Description", "Quantity", "Unit price", "Amount")
} else {
  ("Description", "Quantity", "Unit price")
}
#let _header-cells = _headers.map(header => text(size: 0.78em, weight: "bold", fill: wisch-theme.muted, header))
#let _cells = ()
#for item in _items {
  _cells.push(item.at("description", default: ""))
  _cells.push(str(item.at("quantity", default: "")))
  _cells.push(_money(item.at("unit_price", default: none)))
  if _has-amount {
    _cells.push(_money(item.at("amount", default: none)))
  }
}

#v(6mm)
#if _items.len() > 0 {
  table(
    columns: _columns,
    inset: (x: 4pt, y: 6pt),
    align: _row-align,
    stroke: (x: none, y: 0.4pt + luma(225)),
    table.header(.._header-cells),
    table.hline(stroke: 0.6pt + wisch-theme.accent),
    .._cells,
  )
}

#v(4mm)
#let _total-cells = ()
#if _subtotal != none {
  _total-cells.push([Subtotal])
  _total-cells.push(align(right)[#_money(_subtotal)])
}
#if _tax != none {
  let label = if _tax-rate != none { [Tax (#_tax-rate%)] } else { [Tax] }
  _total-cells.push(label)
  _total-cells.push(align(right)[#_money(_tax)])
}
#if _total != none {
  _total-cells.push([*Total*])
  _total-cells.push(align(right)[*#_money(_total)*])
}
#if _total-cells.len() > 0 {
  align(right)[
    #table(
      columns: (auto, auto),
      inset: (x: 0pt, y: 2.5pt),
      stroke: none,
      column-gutter: 10pt,
      align: (right, right),
      .._total-cells,
    )
  ]
}

#if _payment-terms != "" {
  v(9mm)
  block(width: 100%, inset: (x: 4mm, y: 3mm), fill: luma(246))[
    #text(size: 0.72em, weight: "bold", fill: wisch-theme.muted)[PAYMENT TERMS] \
    #v(1mm)
    #_multiline(_payment-terms)
  ]
}
