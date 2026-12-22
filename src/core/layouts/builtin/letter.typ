// ---
// fields:
//   recipient.name: { type: string, label: Recipient }
//   recipient.address: { type: text, label: Recipient address }
//   date: { type: date, label: Date }
//   subject: { type: string, label: Subject, help: Optional subject line above the body. }
// profile:
//   name: { type: string, label: Name }
//   address: { type: text, label: Address }
// ---
// Letter layout: classic letterhead with the profile name and address (plus
// the theme logo when set), the date right-aligned, the recipient block on
// the left, an optional subject line and the document body.
// Input convention: the pipeline defines `doc` and `profile` dictionaries and
// maps the converted document body to /body.typ. See README.md in this folder.

#let _profile = profile
#let _name = _profile.at("name", default: "")
#let _address = _profile.at("address", default: "")
#let _recipient = doc.at("recipient", default: (:))
#let _recipient-name = _recipient.at("name", default: "")
#let _recipient-address = _recipient.at("address", default: "")
#let _date = doc.at("date", default: "")
#let _subject = doc.at("subject", default: "")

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

#set page(footer: context {
  let total = counter(page).final().first()
  if total > 1 {
    set text(size: 0.8em, fill: wisch-theme.muted)
    grid(
      columns: (1fr, 1fr),
      [#_name],
      align(right)[#counter(page).display() / #total],
    )
  }
})

#block(below: 5mm)[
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
        text(size: 1.5em, weight: "bold", fill: wisch-theme.accent, _name)
      }
      if _address != "" {
        v(1.5mm)
        text(size: 0.88em, fill: wisch-theme.muted, _multiline(_address))
      }
    },
    {
      if _date != "" {
        text(size: 0.88em, fill: wisch-theme.muted, _date)
      }
    },
  )
]

#line(length: 100%, stroke: 0.8pt + wisch-theme.accent)
#v(7mm)

#if _recipient-name != "" or _recipient-address != "" {
  block(below: 7mm)[
    #text(size: 0.72em, weight: "bold", fill: wisch-theme.muted)[TO] \
    #v(1mm)
    #if _recipient-name != "" [*#_recipient-name*]
    #if _recipient-address != "" {
      if _recipient-name != "" { linebreak() }
      _multiline(_recipient-address)
    }
  ]
}

#if _subject != "" {
  block(below: 6mm)[
    #text(weight: "bold", size: 1.05em, fill: wisch-theme.accent, _subject)
  ]
}

#include "body.typ"
