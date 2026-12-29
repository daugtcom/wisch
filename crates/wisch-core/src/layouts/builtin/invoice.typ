// ---
// capabilities: [invoice]
// fields:
//   title: { type: string, label: Title }
//   number: { type: string, required: true, label: Number }
//   date: { type: date, required: true, label: Date }
//   service_date: { type: date, label: Service date, help: "Date the service was provided. Or give a service period." }
//   service_period:
//     type: object
//     label: Service period
//     fields:
//       start: { type: date, label: Start }
//       end: { type: date, label: End }
//   due_date: { type: date, required: true, label: Due date }
//   recipient.name: { type: string, required: true, label: Recipient }
//   recipient.address: { type: text, required: true, label: Recipient address }
//   recipient.vat_id: { type: string, label: Recipient VAT ID }
//   currency: { type: string, default: EUR, label: Currency }
//   reverse_charge: { type: boolean, default: false, label: Reverse charge, help: "Zero VAT, both VAT IDs and a reverse charge note." }
//   items:
//     type: list
//     required: true
//     label: Items
//     of:
//       description: { type: string, required: true }
//       quantity: { type: number, required: true }
//       unit_price: { type: number, required: true }
//       vat_rate: { type: number, required: true, label: VAT rate }
//       amount: { type: number, help: "Calculated line amount, or an explicit value that must match quantity times unit price." }
//   tax_rate: { type: number, label: Tax rate, help: "Kept for older documents; it must match a single item VAT rate." }
//   subtotal: { type: number, label: Subtotal, help: "Calculated from the items; if set, it must match." }
//   tax: { type: number, label: VAT, help: "Calculated from the items; if set, it must match." }
//   total: { type: number, label: Total, help: "Calculated from the items; if set, it must match." }
//   payment_qr: { type: boolean, default: true, label: Payment QR code, help: "Print an EPC payment QR code next to the payment terms when the profile has an IBAN." }
//   payment_terms: { type: text, label: Payment terms }
// profile:
//   name: { type: string, required: true, label: Name }
//   address: { type: text, required: true, label: Address }
//   vat_id: { type: string, required: true, label: VAT ID }
//   iban: { type: string, label: IBAN }
//   bic: { type: string, label: BIC }
//   account_holder: { type: string, label: Account holder, help: "Defaults to the profile name." }
// ---
// Invoice layout for an Austrian sole trader: sender on the left and title,
// number, invoice date, service date or period and due date on the right over
// a fine accent rule, the billing address with any recipient VAT ID, the
// document body, an items table from the frontmatter `items` with a VAT rate
// and line amount per item, totals per VAT rate (net, VAT, gross) or a net
// total and reverse charge note, optional payment terms with an EPC payment
// QR code (unless the body has its own `::payment-qr` or `payment_qr: false`)
// and bank details. All amounts come from the shared core calculation (crates/wisch-core/src/
// invoice.rs) or document formulas; this layout only formats them and never
// calculates tax or totals itself.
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
#let _service-date = doc.at("service_date", default: "")
#let _service-period = doc.at("service_period", default: (:))
#let _service-start = _service-period.at("start", default: "")
#let _service-end = _service-period.at("end", default: "")
#let _due-date = doc.at("due_date", default: "")
#let _recipient = doc.at("recipient", default: (:))
#let _recipient-name = _recipient.at("name", default: "")
#let _recipient-address = _recipient.at("address", default: "")
#let _recipient-vat-id = _recipient.at("vat_id", default: "")
#let _currency = doc.at("currency", default: "")
#let _reverse-charge = doc.at("reverse_charge", default: false) == true
#let _items = doc.at("items", default: ())
#let _tax-rate = doc.at("tax_rate", default: none)
#let _breakdown = doc.at("vat_breakdown", default: ())
#let _subtotal = doc.at("subtotal", default: none)
#let _tax = doc.at("tax", default: none)
#let _total = doc.at("total", default: none)
#let _payment-terms = doc.at("payment_terms", default: "")
#let _payment-qr-enabled = doc.at("payment_qr", default: true) != false
#let _payment-qr-code = doc.at("payment_qr_code", default: none)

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

// Formats to whole cents for display only; the amounts arrive already
// rounded from the shared core calculation or document formulas. Ties go
// away from zero, like the formula `round`. The tiny nudge makes binary
// near-ties such as 1.5 × 99.99 = 149.98499… count as the tie they are in
// decimal.
#let _cents(value) = {
  let scaled = float(value) * 100
  int(calc.round(scaled + if scaled < 0 { -1e-6 } else { 1e-6 }))
}

// Formats a unit price with at least two decimals and as many more as the
// value itself has, so the printed unit price times the printed quantity
// matches the printed line amount: 0.335 prints 0.335, not 0.34, and 99.5
// prints 99.50 like other money amounts.
#let _unit-price(value) = {
  if value == none { return "" }
  let raw = if type(value) == float and calc.fract(value) == 0 { str(int(value)) } else { str(value) }
  let negative = raw.starts-with("-")
  let unsigned = if negative { raw.slice(1) } else { raw }
  let parts = unsigned.split(".")
  let whole = parts.at(0)
  let fraction = if parts.len() > 1 { parts.at(1) } else { "" }
  while fraction.len() < 2 { fraction = fraction + "0" }
  let group-sep = if _decimal-comma { "." } else { "," }
  let decimal-sep = if _decimal-comma { "," } else { "." }
  let grouped = ""
  for index in range(whole.len()) {
    if index > 0 and calc.rem(whole.len() - index, 3) == 0 { grouped += group-sep }
    grouped += whole.at(index)
  }
  let formatted = (if negative { "-" } else { "" }) + grouped + decimal-sep + fraction
  if _currency != "" { formatted + " " + _currency } else { formatted }
}

// Formats a number in a money style using `currency`, with a comma or point
// thousands separator according to the document locale.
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

#let _vat-rate-label(rate) = _plain-number(rate) + (if _lang in ("de", "fr", "es") { "\u{00A0}%" } else { "%" })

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
#let _reverse-charge-note = _t(
  "Reverse charge: VAT is accounted for by the recipient (Article 196 of Council Directive 2006/112/EC; section 11(1a) Austrian UStG).",
  "Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge): Die Umsatzsteuer schuldet der Leistungsempfänger (Art. 196 der Richtlinie 2006/112/EG; § 11 Abs 1a UStG).",
  "Autoliquidation : la TVA est due par le preneur (article 196 de la directive 2006/112/CE ; § 11(1a) UStG autrichien).",
  "Inversión del sujeto pasivo: el IVA lo liquida el destinatario (artículo 196 de la Directiva 2006/112/CE; § 11(1a) UStG austriaco).",
  "Inversione contabile: l'IVA è assolta dal committente (articolo 196 della direttiva 2006/112/CE; § 11(1a) UStG austriaco).",
)

#set page(footer: context {
  let total = counter(page).final().first()
  if total > 1 {
    set text(size: 0.75em, fill: wisch-theme.muted)
    let left = if _number != "" { [#_heading-title · #_number-label #_number] } else { [#_heading-title] }
    grid(columns: (1fr, auto), left, [#counter(page).display() / #total])
  }
})

// Header: sender on the left; title, number and dates on the right.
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
    if _service-date != "" {
      meta += (text(fill: wisch-theme.muted, _t("Service date", "Leistungsdatum", "Date de prestation", "Fecha del servicio", "Data del servizio")), [#_service-date])
    } else if _service-start != "" and _service-end != "" {
      meta += (
        text(fill: wisch-theme.muted, _t("Service period", "Leistungszeitraum", "Période de prestation", "Periodo del servicio", "Periodo di servizio")),
        [#_service-start – #_service-end],
      )
    }
    if _due-date != "" {
      meta += (text(fill: wisch-theme.muted, _t("Due date", "Fälligkeitsdatum", "Échéance", "Vencimiento", "Scadenza")), [#_due-date])
    }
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
      if _recipient-vat-id != "" {
        if _recipient-name != "" or _recipient-address != "" { linebreak() }
        text(size: 0.9em, _t("VAT ID", "USt-IdNr.", "N° TVA", "NIF-IVA", "Partita IVA") + ": " + _recipient-vat-id)
      }
    },
  )
  v(10mm, weak: true)
}

#include "body.typ"

// The shared core calculation sets each item's `amount`; the layout never
// calculates one itself.
#let _line-amount(item) = item.at("amount", default: none)

// Items: description left, numeric columns right-aligned and flush with the
// text edges; the header repeats when the table breaks across pages.
#let _headers = (
  _t("Description", "Beschreibung", "Description", "Descripción", "Descrizione"),
  _t("Quantity", "Menge", "Quantité", "Cantidad", "Quantità"),
  _t("Unit price", "Einzelpreis", "Prix unitaire", "Precio unitario", "Prezzo unitario"),
  _t("VAT rate", "USt.-Satz", "Taux TVA", "Tipo IVA", "Aliquota IVA"),
  _t("Amount", "Betrag", "Montant", "Importe", "Importo"),
)
#let _last = _headers.len() - 1
#let _cells = ()
#for item in _items {
  _cells.push([#item.at("description", default: "")])
  _cells.push(_plain-number(item.at("quantity", default: none)))
  _cells.push(_unit-price(item.at("unit_price", default: none)))
  _cells.push(_vat-rate-label(item.at("vat_rate", default: none)))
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

// Totals: per VAT rate net, VAT and gross from the shared calculation, or a
// net total only for reverse charge. Older documents without per-item rates
// fall back to their own subtotal/tax/total fields until their rates are set.
#if _reverse-charge and _total != none {
  v(4mm, weak: true)
  align(right, block(breakable: false, width: 50%, grid(
    columns: (1fr, auto),
    column-gutter: 8mm,
    inset: (y: 5pt),
    align: (left, right),
    text(weight: "bold", _t("Total (net)", "Gesamtbetrag (netto)", "Total (HT)", "Total (neto)", "Totale (netto)")),
    text(weight: "bold", _money(_total)),
  )))
} else if _breakdown.len() > 0 {
  let total-header = (size: 0.8em, weight: "bold", fill: wisch-theme.muted)
  let rate-header = (
    text(..total-header, _t("VAT rate", "USt.-Satz", "Taux TVA", "Tipo IVA", "Aliquota IVA")),
    text(..total-header, _t("Net", "Netto", "HT", "Base imponible", "Imponibile")),
    text(..total-header, _t("VAT", "USt.", "TVA", "IVA", "IVA")),
    text(..total-header, _t("Gross", "Brutto", "TTC", "Total con IVA", "Totale IVA incl.")),
  )
  let total-cells = rate-header
  for row in _breakdown {
    total-cells += (
      _vat-rate-label(row.at("rate", default: none)),
      _money(row.at("net", default: none)),
      _money(row.at("tax", default: none)),
      _money(row.at("gross", default: none)),
    )
  }
  total-cells += (grid.hline(stroke: 0.6pt + wisch-theme.accent),)
  total-cells += (
    text(weight: "bold", _t("Total", "Gesamtbetrag", "Total", "Total", "Totale")),
    text(weight: "bold", _money(_subtotal)),
    text(weight: "bold", _money(_tax)),
    text(weight: "bold", _money(_total)),
  )
  v(4mm, weak: true)
  align(right, block(breakable: false, width: 82%, grid(
    columns: (1fr, auto, auto, auto),
    column-gutter: 8mm,
    inset: (y: 4pt),
    align: (x, y) => if x == 0 { left } else { right },
    ..total-cells,
  )))
} else {
  // Fallback while older invoices are being updated: these values come from
  // the document's own subtotal/tax/total fields, still never calculated here.
  let sums = ()
  if _subtotal != none {
    sums += (_t("Subtotal", "Zwischensumme", "Sous-total", "Subtotal", "Subtotale"), _money(_subtotal))
  }
  if _tax != none {
    let name = _t("Tax", "USt.", "TVA", "IVA", "IVA")
    let label = if _tax-rate != none { name + " (" + _vat-rate-label(_tax-rate) + ")" } else { name }
    sums += (label, _money(_tax))
  }
  if _total != none {
    if sums.len() > 0 { sums.push(grid.hline(stroke: 0.6pt + wisch-theme.accent)) }
    sums += (
      text(weight: "bold", _t("Total", "Gesamtbetrag", "Total", "Total", "Totale")),
      text(weight: "bold", _money(_total)),
    )
  }
  if sums.len() > 0 {
    v(4mm, weak: true)
    align(right, block(breakable: false, width: 50%, grid(
      columns: (1fr, auto),
      column-gutter: 8mm,
      inset: (y: 5pt),
      align: (left, right),
      ..sums,
    )))
  }
}

#if _reverse-charge {
  v(8mm, weak: true)
  block(breakable: false, text(size: 0.9em, _reverse-charge-note))
}

// Payment terms with the automatic EPC payment QR code beside them. Skipped
// when the body has its own `::payment-qr`, so there is never a second code.
#let _show-payment-qr = _payment-qr-enabled and _payment-qr-code != none and not read("body.typ").contains("#wisch-payment-qr(")
#if _payment-terms != "" and _show-payment-qr {
  v(12mm, weak: true)
  grid(
    columns: (1fr, auto),
    column-gutter: 10mm,
    align: (left + top, right + top),
    block(breakable: false, stack(
      spacing: 2mm,
      _label(_t("Payment terms", "Zahlungsbedingungen", "Conditions de paiement", "Condiciones de pago", "Condizioni di pagamento")),
      _multiline(_payment-terms),
    )),
    wisch-payment-qr(_payment-qr-code),
  )
} else if _payment-terms != "" {
  v(12mm, weak: true)
  block(breakable: false, stack(
    spacing: 2mm,
    _label(_t("Payment terms", "Zahlungsbedingungen", "Conditions de paiement", "Condiciones de pago", "Condizioni di pagamento")),
    _multiline(_payment-terms),
  ))
}
#if _payment-terms == "" and _show-payment-qr {
  v(12mm, weak: true)
  block(breakable: false, wisch-payment-qr(_payment-qr-code))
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
