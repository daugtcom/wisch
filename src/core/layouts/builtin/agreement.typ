// ---
// fields:
//   title: { type: string, required: true, label: Title }
//   date: { type: date, label: Date }
//   counterparty.name: { type: string, required: true, label: Counterparty }
//   counterparty.address: { type: text, label: Counterparty address }
//   term_months: { type: number, label: Term (months) }
// profile:
//   name: { type: string, required: true, label: Name }
//   address: { type: text, label: Address }
// ---
// Agreement layout: centered document title, parties block, numbered headings
// throughout the body, and side-by-side signature lines for the profile and
// the counterparty.
// Input convention: the pipeline defines `doc` and `profile` dictionaries and
// maps the converted document body to /body.typ. See README.md in this folder.

#let _profile = profile
#let _name = _profile.at("name", default: "")
#let _address = _profile.at("address", default: "")
#let _title = doc.at("title", default: "")
#let _date = doc.at("date", default: "")
#let _term = doc.at("term_months", default: none)
#let _counterparty = doc.at("counterparty", default: (:))
#let _counterparty-name = _counterparty.at("name", default: "")
#let _counterparty-address = _counterparty.at("address", default: "")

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

// The document title is centered in the theme heading face; body sections
// are numbered from one.
#show heading.where(level: 1): set align(center)
// Sections may start at `#` or `##`: levels above the first used one are
// dropped, so `##` sections read "1.", "2." rather than "0.1.".
#set heading(numbering: (..nums) => {
  let parts = nums.pos()
  while parts.len() > 1 and parts.first() == 0 { parts = parts.slice(1) }
  numbering("1.", ..parts)
})

#if _title != "" {
  align(center)[
    #text(heading(level: 1, numbering: none, outlined: false, _title))
  ]
  v(1mm)
}
#if _date != "" {
  align(center)[
    #text(size: 0.88em, fill: wisch-theme.muted, _date)
  ]
}
#v(6mm)

#if _name != "" or _counterparty-name != "" {
  block(below: 5mm)[
    #grid(
      columns: (1fr, 1fr),
      column-gutter: 10mm,
      align: left,
      {
        text(size: 0.72em, weight: "bold", fill: wisch-theme.muted)[BETWEEN]
        v(1mm)
        if _name != "" { strong(_name) }
        if _address != "" {
          if _name != "" { linebreak() }
          text(size: 0.92em, fill: wisch-theme.muted, _multiline(_address))
        }
      },
      {
        text(size: 0.72em, weight: "bold", fill: wisch-theme.muted)[AND]
        v(1mm)
        if _counterparty-name != "" { strong(_counterparty-name) }
        if _counterparty-address != "" {
          if _counterparty-name != "" { linebreak() }
          text(size: 0.92em, fill: wisch-theme.muted, _multiline(_counterparty-address))
        }
      },
    )
  ]
}

#if _term != none {
  block(below: 5mm)[
    #text(size: 0.88em, fill: wisch-theme.muted)[Term: #_term months]
  ]
}

#include "body.typ"

#v(14mm)
#block(breakable: false, width: 100%)[
  #grid(
    columns: (1fr, 1fr),
    column-gutter: 14mm,
    {
      text(size: 0.72em, weight: "bold", fill: wisch-theme.muted)[SIGNATURE]
      v(11mm)
      line(length: 100%, stroke: 0.6pt + wisch-theme.muted)
      v(1.5mm)
      if _name != "" { strong(_name) }
      if _address != "" {
        if _name != "" { linebreak() }
        text(size: 0.85em, fill: wisch-theme.muted, _multiline(_address))
      }
    },
    {
      text(size: 0.72em, weight: "bold", fill: wisch-theme.muted)[SIGNATURE]
      v(11mm)
      line(length: 100%, stroke: 0.6pt + wisch-theme.muted)
      v(1.5mm)
      if _counterparty-name != "" { strong(_counterparty-name) }
      if _counterparty-address != "" {
        if _counterparty-name != "" { linebreak() }
        text(size: 0.85em, fill: wisch-theme.muted, _multiline(_counterparty-address))
      }
    },
  )
]
