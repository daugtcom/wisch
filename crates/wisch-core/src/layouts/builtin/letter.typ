// ---
// fields:
//   recipient.name: { type: string, label: Recipient }
//   recipient.address: { type: text, label: Recipient address }
//   date: { type: date, label: Date }
//   subject: { type: string, label: Subject, help: Optional subject line above the body. }
// profile:
//   name: { type: string, label: Name }
//   address: { type: text, label: Address }
//   vat_id: { type: string, label: VAT ID }
//   iban: { type: string, label: IBAN }
//   bic: { type: string, label: BIC }
//   account_holder: { type: string, label: Account holder, help: Defaults to the profile name. }
// ---
// Letter layout: letterhead with the theme logo, the profile name and the
// sender address, a fine accent rule, the recipient block, the date set right,
// an optional subject line and the body.
// Input convention: the pipeline defines `doc` and `profile` dictionaries and
// maps the converted document body to /body.typ. See README.md in this folder.

#let _profile = profile
#let _name = _profile.at("name", default: "")
#let _address = _profile.at("address", default: "")
#let _vat-id = _profile.at("vat_id", default: "")
#let _iban = _profile.at("iban", default: "")
#let _bic = _profile.at("bic", default: "")
#let _account-holder = _profile.at("account_holder", default: "")
#let _recipient = doc.at("recipient", default: (:))
#let _recipient-name = _recipient.at("name", default: "")
#let _recipient-address = _recipient.at("address", default: "")
#let _date = doc.at("date", default: "")
#let _subject = doc.at("subject", default: "")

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

// Sender legal and bank details, printed only when present.
#let _sender-details = {
  let rows = ()
  if _vat-id != "" { rows.push((_t("VAT ID", "USt-IdNr.", "N° TVA", "NIF-IVA", "Partita IVA"), _vat-id)) }
  if _iban != "" { rows.push(("IBAN", _iban)) }
  if _bic != "" { rows.push(("BIC", _bic)) }
  if _iban != "" or _bic != "" {
    let holder = if _account-holder != "" { _account-holder } else { _name }
    if holder != "" { rows.push((_t("Account holder", "Kontoinhaber", "Titulaire du compte", "Titular de la cuenta", "Intestatario"), holder)) }
  }
  rows
}

#set page(footer: context {
  let total = counter(page).final().first()
  if total > 1 {
    set text(size: 0.75em, fill: wisch-theme.muted)
    grid(columns: (1fr, auto), [#_name], [#counter(page).display() / #total])
  }
})

// Letterhead: mark and name on the left, sender address set right.
#if wisch-theme.logo != none or _name != "" or _address != "" or _sender-details.len() > 0 {
  grid(
    columns: (1fr, auto),
    column-gutter: 10mm,
    align: (left + bottom, right + bottom),
    {
      if wisch-theme.logo != none {
        image(wisch-theme.logo, height: 12mm)
        if _name != "" { v(3mm) }
      }
      if _name != "" { text(size: 1.3em, weight: "bold", fill: wisch-theme.accent, _name) }
    },
    {
      if _sender-details.len() == 0 {
        text(size: 0.85em, fill: wisch-theme.muted, _multiline(_address))
      } else {
        text(size: 0.85em, fill: wisch-theme.muted, {
          if _address != "" {
            _multiline(_address)
            linebreak()
          }
          for (index, row) in _sender-details.enumerate() {
            if index > 0 { linebreak() }
            [#row.at(0): #row.at(1)]
          }
        })
      }
    },
  )
  v(4mm)
}
#line(length: 100%, stroke: 0.7pt + wisch-theme.accent)
#v(10mm)

// Recipient block, then the date on its own line, set right.
#if _recipient-name != "" or _recipient-address != "" {
  stack(
    spacing: 2mm,
    _label(_t("To", "An", "À", "Para", "Destinatario")),
    {
      if _recipient-name != "" { strong(_recipient-name) }
      if _recipient-address != "" {
        if _recipient-name != "" { linebreak() }
        _multiline(_recipient-address)
      }
    },
  )
  v(6mm, weak: true)
}

#if _date != "" {
  align(right, _date)
  v(8mm, weak: true)
}

#if _subject != "" {
  block(below: 1.2em, text(weight: "bold", _subject))
}

#include "body.typ"
