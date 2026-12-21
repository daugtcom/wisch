// ---
// fields:
//   title: { type: string, required: true, label: Title }
//   date: { type: date, label: Date }
//   recipient.name: { type: string, label: Recipient }
//   recipient.address: { type: text, label: Recipient address }
//   currency: { type: string, default: EUR, label: Currency }
//   items:
//     type: list
//     label: Items
//     of:
//       description: { type: string, required: true }
//       quantity: { type: number, required: true }
//       unit_price: { type: number, required: true }
//       amount: { type: number }
//   tax_rate: { type: number, label: Tax rate }
//   subtotal: { type: number }
//   tax: { type: number }
//   total: { type: number }
// profile:
//   name: { type: string, required: true, label: Name }
//   address: { type: text, label: Address }
// ---
// Proposal layout: title block with an accent rule, recipient and date, the
// document body (prose and pricing tables driven by Liquid placeholders) and
// a signature block for the profile.
// Input convention: the pipeline defines `doc` and `profile` dictionaries and
// maps the converted document body to /body.typ. See README.md in this folder.

#let _profile = profile
#let _name = _profile.at("name", default: "")
#let _address = _profile.at("address", default: "")
#let _title = doc.at("title", default: "")
#let _date = doc.at("date", default: "")
#let _recipient = doc.at("recipient", default: (:))
#let _recipient-name = _recipient.at("name", default: "")
#let _recipient-address = _recipient.at("address", default: "")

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

#block(below: 3mm)[
  #if wisch-theme.logo != none {
    image(wisch-theme.logo, height: 14mm)
    v(2mm)
  }
  #if _title != "" {
    text(fill: wisch-theme.accent, heading(level: 1, numbering: none, outlined: false, _title))
  }
]

#line(length: 100%, stroke: 1.4pt + wisch-theme.accent)
#v(5mm)

#if _recipient-name != "" or _recipient-address != "" or _date != "" {
  grid(
    columns: (1fr, auto),
    align: (left + top, right + top),
    column-gutter: 8mm,
    {
      if _recipient-name != "" or _recipient-address != "" {
        text(size: 0.72em, weight: "bold", fill: wisch-theme.muted)[PREPARED FOR]
        v(1mm)
        if _recipient-name != "" { strong(_recipient-name) }
        if _recipient-address != "" {
          if _recipient-name != "" { linebreak() }
          _multiline(_recipient-address)
        }
      }
    },
    {
      if _date != "" {
        text(size: 0.72em, weight: "bold", fill: wisch-theme.muted)[DATE]
        linebreak()
        v(1mm)
        _date
      }
    },
  )
  v(6mm)
}

#include "body.typ"

#v(12mm)
#block(breakable: false)[
  #text(size: 0.8em, fill: wisch-theme.muted)[Signature] \
  #v(9mm)
  #line(length: 75mm, stroke: 0.6pt + wisch-theme.muted)
  #v(1.5mm)
  #if _name != "" [*#_name*]
  #if _address != "" {
    if _name != "" { linebreak() }
    text(size: 0.85em, fill: wisch-theme.muted, _multiline(_address))
  }
]
