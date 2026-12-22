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
// Agreement layout: centered title and date, the two parties side by side,
// the term, numbered headings throughout the body, and side-by-side signature
// lines for the profile and the counterparty, unless the body brings its own
// `:::signatures` block.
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

// Layout labels follow the document language; English is the fallback.
#let _locale = lower(str(doc.at("locale", default: "en")))
#let _lang = _locale.split(regex("[-_]")).first()
#let _t(en, de, fr, es, it) = (de: de, fr: fr, es: es, it: it).at(_lang, default: en)
#set text(lang: _lang) if _lang in ("en", "de", "fr", "es", "it")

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

#let _label(body) = text(size: 0.75em, weight: "bold", tracking: 0.06em, fill: wisch-theme.muted, upper(body))

// Whole numbers print without a fraction; decimals use the locale's comma.
#let _number(value) = {
  let shown = if type(value) == float and calc.fract(value) == 0 { str(int(value)) } else { str(value) }
  if _lang in ("de", "fr", "es", "it") { shown.replace(".", ",") } else { shown }
}

#let _party(label, name, address) = stack(
  spacing: 2mm,
  _label(label),
  {
    if name != "" { strong(name) }
    if address != "" {
      if name != "" { linebreak() }
      _multiline(address)
    }
  },
)

// A signature line drawn like `:::signatures` lines: space to sign, the
// line, the name.
#let _signature(name) = block(breakable: false, width: 100%, {
  v(14mm)
  line(length: 100%, stroke: 0.5pt)
  name
})

#set page(footer: context {
  let total = counter(page).final().first()
  if total > 1 {
    set text(size: 0.75em, fill: wisch-theme.muted)
    grid(columns: (1fr, auto), [#_title], [#counter(page).display() / #total])
  }
})

// Sections may start at `#` or `##`: levels above the first used one are
// dropped, so `##` sections read "1.", "2." rather than "0.1.".
#set heading(numbering: (..nums) => {
  let parts = nums.pos()
  while parts.len() > 1 and parts.first() == 0 { parts = parts.slice(1) }
  numbering("1.", ..parts)
})

// Title block: centered title in the theme heading face, date beneath.
#if _title != "" or _date != "" {
  align(center, {
    if _title != "" {
      show heading: set block(above: 0pt, below: 0pt)
      text(fill: wisch-theme.accent, heading(level: 1, numbering: none, outlined: false, _title))
    }
    if _title != "" and _date != "" { v(3mm) }
    if _date != "" { text(size: 0.88em, fill: wisch-theme.muted, _date) }
  })
  v(10mm)
}

// Parties and term, closed off from the body by a hairline.
#if _name != "" or _address != "" or _counterparty-name != "" or _counterparty-address != "" {
  grid(
    columns: (1fr, 1fr),
    column-gutter: 12mm,
    _party(_t("Between", "Zwischen", "Entre", "Entre", "Tra"), _name, _address),
    _party(_t("And", "Und", "Et", "Y", "E"), _counterparty-name, _counterparty-address),
  )
  v(6mm)
}

#if _term != none {
  let singular = _term == 1
  let unit = if singular {
    _t("month", "Monat", "mois", "mes", "mese")
  } else {
    _t("months", "Monate", "mois", "meses", "mesi")
  }
  let lead = _t("Term:", "Laufzeit:", "Durée\u{00A0}:", "Duración:", "Durata:")
  [#lead #_number(_term) #unit]
  v(6mm)
}

#if _title != "" or _date != "" or _name != "" or _counterparty-name != "" or _term != none {
  line(length: 100%, stroke: 0.4pt + wisch-theme.muted.lighten(55%))
  v(8mm, weak: true)
}

#include "body.typ"

// Skipped when the body has its own signature block, so nobody signs twice.
#if not read("body.typ").contains("#wisch-signatures(") {
  v(8mm, weak: true)
  block(breakable: false, width: 100%, grid(
    columns: (1fr, 1fr),
    column-gutter: 12mm,
    _signature(_name),
    _signature(_counterparty-name),
  ))
}
