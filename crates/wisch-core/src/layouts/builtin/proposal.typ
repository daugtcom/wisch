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
//   vat_id: { type: string, label: VAT ID }
//   iban: { type: string, label: IBAN }
//   bic: { type: string, label: BIC }
//   account_holder: { type: string, label: Account holder, help: Defaults to the profile name. }
// ---
// Proposal layout: theme logo, the title in the heading face over a fine
// accent rule, recipient and date, the document body (prose and pricing
// tables driven by Liquid placeholders) and a signature line for the profile,
// unless the body brings its own `:::signatures` block.
// Input convention: the pipeline defines `doc` and `profile` dictionaries and
// maps the converted document body to /body.typ. See README.md in this folder.

#let _profile = profile
#let _name = _profile.at("name", default: "")
#let _address = _profile.at("address", default: "")
#let _vat-id = _profile.at("vat_id", default: "")
#let _iban = _profile.at("iban", default: "")
#let _bic = _profile.at("bic", default: "")
#let _account-holder = _profile.at("account_holder", default: "")
#let _title = doc.at("title", default: "")
#let _date = doc.at("date", default: "")
#let _recipient = doc.at("recipient", default: (:))
#let _recipient-name = _recipient.at("name", default: "")
#let _recipient-address = _recipient.at("address", default: "")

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
    grid(columns: (1fr, auto), [#_title], [#counter(page).display() / #total])
  }
})

// Title block: logo, title in the theme heading face, accent rule.
#if wisch-theme.logo != none {
  image(wisch-theme.logo, height: 12mm)
  v(8mm)
}
#if _title != "" {
  show heading: set block(above: 0pt, below: 0pt)
  text(fill: wisch-theme.accent, heading(level: 1, numbering: none, outlined: false, _title))
  v(5mm)
}
#if wisch-theme.logo != none or _title != "" {
  line(length: 100%, stroke: 0.6pt + wisch-theme.accent)
  v(7mm)
}

// Meta row: who the proposal is for on the left, the date on the right.
#if _recipient-name != "" or _recipient-address != "" or _date != "" {
  grid(
    columns: (1fr, auto),
    column-gutter: 10mm,
    align: (left + top, right + top),
    if _recipient-name != "" or _recipient-address != "" {
      stack(
        spacing: 2mm,
        _label(_t("Prepared for", "Erstellt für", "Préparé pour", "Preparado para", "Preparato per")),
        {
          if _recipient-name != "" { strong(_recipient-name) }
          if _recipient-address != "" {
            if _recipient-name != "" { linebreak() }
            _multiline(_recipient-address)
          }
        },
      )
    },
    if _date != "" {
      stack(spacing: 2mm, _label(_t("Date", "Datum", "Date", "Fecha", "Data")), _date)
    },
  )
  v(11mm, weak: true)
}

#include "body.typ"

// Signature line for the sender, drawn like `:::signatures` lines. Skipped
// when the body has its own signature block, so nobody signs twice.
#let _body-signs = read("body.typ").contains("#wisch-signatures(")
#if _name != "" and not _body-signs {
  v(8mm, weak: true)
  block(breakable: false, width: 72mm, {
    v(14mm)
    line(length: 100%, stroke: 0.5pt)
    _name
  })
}

#if _sender-details.len() > 0 {
  v(8mm, weak: true)
  block(breakable: false, stack(
    spacing: 1.5mm,
    .._sender-details.map(row => text(size: 0.85em, fill: wisch-theme.muted, [#row.at(0): #row.at(1)])),
  ))
}
