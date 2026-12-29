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
//   vat_id: { type: string, label: VAT ID }
//   iban: { type: string, label: IBAN }
//   bic: { type: string, label: BIC }
//   account_holder: { type: string, label: Account holder, help: Defaults to the profile name. }
// ---
// Invoice layout: sender on the left and title, number and date on the
// right over a fine accent rule, the billing address, the document body, an
// items table from the frontmatter `items` with a line amount per item,
// subtotal, tax and total rows (values come from frontmatter formulas, this
// layout only formats them), and optional payment terms.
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

// Layout labels follow the document language; English is the fallback.
#let _locale = lower(str(doc.at("locale", default: "en")))
#let _lang = _locale.split(regex("[-_]")).first()
#let _t(en, de, fr, es, it) = (de: de, fr: fr, es: es, it: it).at(_lang, default: en)
#set text(lang: _lang) if _lang in ("en", "de", "fr", "es", "it")
// Locales that write 1.234,56 rather than 1,234.56.
#let _decimal-comma = _lang in ("de", "fr", "es", "it", "nl")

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
#let _hairline = 0.4pt + wisch-theme.muted.lighten(55%)

// Whole numbers print without a fraction; decimals use the locale's comma.
#let _plain-number(value) = {
  if value == none { return "" }
  let shown = if type(value) == float and calc.fract(value) == 0 { str(int(value)) } else { str(value) }
  if _decimal-comma { shown.replace(".", ",") } else { shown }
}

// Rounds to whole cents, ties away from zero like the formula `round`. The
// tiny nudge makes binary near-ties such as 1.5 × 99.99 = 149.98499… count
// as the tie they are in decimal.
#let _cents(value) = {
  let scaled = float(value) * 100
  int(calc.round(scaled + if scaled < 0 { -1e-6 } else { 1e-6 }))
}

// Formats a number in a money style using `currency`, with a comma or point
// thousands separator according to the document locale. Numbers arrive
// already computed by frontmatter formulas; this helper only displays them.
#let _money(value) = {
  if value == none { return "" }
  let cents = _cents(value)
  let whole = str(calc.quo(calc.abs(cents), 100))
  let fraction = str(calc.rem(calc.abs(cents), 100))
  if fraction.len() < 2 { fraction = "0" + fraction }
  let group-sep = if _decimal-comma { "." } else { "," }
  let decimal-sep = if _decimal-comma { "," } else { "." }
  let grouped = ""
  for index in range(whole.len()) {
    if index > 0 and calc.rem(whole.len() - index, 3) == 0 { grouped += group-sep }
    grouped += whole.at(index)
  }
  let formatted = (if cents < 0 { "-" } else { "" }) + grouped + decimal-sep + fraction
  if _currency != "" { formatted + " " + _currency } else { formatted }
}

// Bank details for payment, printed only when an IBAN or BIC is set.
#let _bank-rows = {
  let rows = ()
  if _iban != "" { rows.push(("IBAN", _iban)) }
  if _bic != "" { rows.push(("BIC", _bic)) }
  if _iban != "" or _bic != "" {
    let holder = if _account-holder != "" { _account-holder } else { _name }
    if holder != "" { rows.push((_t("Account holder", "Kontoinhaber", "Titulaire du compte", "Titular de la cuenta", "Intestatario"), holder)) }
  }
  rows
}

#let _heading-title = if _title != "" { _title } else { _t("Invoice", "Rechnung", "Facture", "Factura", "Fattura") }
#let _number-label = _t("No.", "Nr.", "N°", "N.º", "N.")

#set page(footer: context {
  let total = counter(page).final().first()
  if total > 1 {
    set text(size: 0.75em, fill: wisch-theme.muted)
    let left = if _number != "" { [#_heading-title · #_number-label #_number] } else { [#_heading-title] }
    grid(columns: (1fr, auto), left, [#counter(page).display() / #total])
  }
})

// Header: sender on the left; title, number and date on the right.
#grid(
  columns: (1fr, auto),
  column-gutter: 10mm,
  align: (left + bottom, right + bottom),
  {
    if wisch-theme.logo != none {
      image(wisch-theme.logo, height: 12mm)
      if _name != "" or _address != "" or _vat-id != "" { v(4mm) }
    }
    if _name != "" { text(size: 1.1em, weight: "bold", _name) }
    if _address != "" {
      if _name != "" { linebreak() }
      text(size: 0.85em, fill: wisch-theme.muted, _multiline(_address))
    }
    if _vat-id != "" {
      if _name != "" or _address != "" { linebreak() }
      text(size: 0.85em, fill: wisch-theme.muted, _t("VAT ID", "USt-IdNr.", "N° TVA", "NIF-IVA", "Partita IVA") + ": " + _vat-id)
    }
  },
  {
    show heading: set block(above: 0pt, below: 0pt)
    text(fill: wisch-theme.accent, heading(level: 1, numbering: none, outlined: false, _heading-title))
    let meta = ()
    if _number != "" { meta += (text(fill: wisch-theme.muted, _number-label), [#_number]) }
    if _date != "" { meta += (text(fill: wisch-theme.muted, _t("Date", "Datum", "Date", "Fecha", "Data")), [#_date]) }
    if meta.len() > 0 {
      v(3mm)
      set text(size: 0.88em)
      grid(columns: 2, column-gutter: 4mm, row-gutter: 1.6mm, align: (right, right), ..meta)
    }
  },
)
#v(5mm)
#line(length: 100%, stroke: 0.6pt + wisch-theme.accent)
#v(8mm)

#if _recipient-name != "" or _recipient-address != "" {
  stack(
    spacing: 2mm,
    _label(_t("Bill to", "Rechnung an", "Facturer à", "Facturar a", "Destinatario")),
    {
      if _recipient-name != "" { strong(_recipient-name) }
      if _recipient-address != "" {
        if _recipient-name != "" { linebreak() }
        _multiline(_recipient-address)
      }
    },
  )
  v(10mm, weak: true)
}

#include "body.typ"

// The item's own `amount`, or quantity × unit price when it has none, so
// every row shows what it adds to the subtotal.
#let _line-amount(item) = {
  let amount = item.at("amount", default: none)
  if amount != none { return amount }
  let quantity = item.at("quantity", default: none)
  let price = item.at("unit_price", default: none)
  if type(quantity) in (int, float) and type(price) in (int, float) { _cents(quantity * price) / 100 } else { none }
}

// Items: description left, numeric columns right-aligned and flush with the
// text edges; the header repeats when the table breaks across pages.
#let _headers = (
  _t("Description", "Beschreibung", "Description", "Descripción", "Descrizione"),
  _t("Quantity", "Menge", "Quantité", "Cantidad", "Quantità"),
  _t("Unit price", "Einzelpreis", "Prix unitaire", "Precio unitario", "Prezzo unitario"),
  _t("Amount", "Betrag", "Montant", "Importe", "Importo"),
)
#let _last = _headers.len() - 1
#let _cells = ()
#for item in _items {
  _cells.push([#item.at("description", default: "")])
  _cells.push(_plain-number(item.at("quantity", default: none)))
  _cells.push(_money(item.at("unit_price", default: none)))
  _cells.push(_money(_line-amount(item)))
}

// Figures in the table and totals share one width so amounts line up.
#show table: set text(number-width: "tabular")
#show grid: set text(number-width: "tabular")

#if _items.len() > 0 {
  v(6mm, weak: true)
  table(
    columns: (1fr,) + (auto,) * _last,
    align: (x, y) => if x == 0 { left + top } else { right + top },
    inset: (x, y) => (
      left: if x == 0 { 0pt } else { 8pt },
      right: if x == _last { 0pt } else { 8pt },
      y: 6pt,
    ),
    stroke: (x, y) => (bottom: if y == 0 { 0.6pt + wisch-theme.accent } else { _hairline }),
    table.header(.._headers.map(header => text(size: 0.85em, weight: "bold", fill: wisch-theme.muted, header))),
    .._cells,
  )
}

// Totals: a right-hand block with a rule above the total.
#let _sums = ()
#if _subtotal != none {
  _sums += (_t("Subtotal", "Zwischensumme", "Sous-total", "Subtotal", "Subtotale"), _money(_subtotal))
}
#if _tax != none {
  let name = _t("Tax", "USt.", "TVA", "IVA", "IVA")
  let rate-gap = if _lang in ("de", "fr", "es") { "\u{00A0}" } else { "" }
  let label = if _tax-rate != none { name + " (" + _plain-number(_tax-rate) + rate-gap + "%)" } else { name }
  _sums += (label, _money(_tax))
}
#if _total != none {
  if _sums.len() > 0 { _sums.push(grid.hline(stroke: 0.6pt + wisch-theme.accent)) }
  _sums += (
    text(weight: "bold", _t("Total", "Gesamtbetrag", "Total", "Total", "Totale")),
    text(weight: "bold", _money(_total)),
  )
}
#if _sums.len() > 0 {
  v(4mm, weak: true)
  align(right, block(breakable: false, width: 50%, grid(
    columns: (1fr, auto),
    column-gutter: 8mm,
    inset: (y: 5pt),
    align: (left, right),
    .._sums,
  )))
}

#if _payment-terms != "" {
  v(12mm, weak: true)
  block(breakable: false, stack(
    spacing: 2mm,
    _label(_t("Payment terms", "Zahlungsbedingungen", "Conditions de paiement", "Condiciones de pago", "Condizioni di pagamento")),
    _multiline(_payment-terms),
  ))
}

#if _bank-rows.len() > 0 {
  v(12mm, weak: true)
  block(breakable: false, stack(
    spacing: 2mm,
    _label(_t("Bank details", "Bankverbindung", "Coordonnées bancaires", "Datos bancarios", "Coordinate bancarie")),
    stack(
      spacing: 1.5mm,
      .._bank-rows.map(row => text(size: 0.9em, [#row.at(0): #row.at(1)])),
    ),
  ))
}
