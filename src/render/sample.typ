#set page(paper: "a4", margin: 22mm, numbering: "1 / 1")
#set text(font: "Atkinson Hyperlegible", size: 11pt)
#let green = rgb("#165949")
#image("logo.svg", width: 18mm)

#text(size: 24pt, fill: green)[Orchard handover]

Field inventory / North garden

Each row follows the planting order from the gate to the fence.
Check the labels and counts before signing for the trees.

#let varieties = ("Bramley", "Discovery", "Cox", "Egremont Russet")
#table(
  columns: (18%, 1fr, 20%),
  stroke: (bottom: 0.5pt + luma(200)),
  inset: 7pt,
  fill: (_, y) => if y == 0 { green },
  table.header(..("Row", "Apple variety", "Trees").map(label => text(white, label))),
  ..range(1, 86).map(i => (
    str(i), varieties.at(calc.rem(i - 1, 4)), str(10 + calc.rem(i, 7)),
  )).flatten(),
)

// With 85 rows this block straddles a page break unless it is unbreakable.
#block(breakable: false, width: 100%)[
  #v(8mm)
  #text(size: 16pt, fill: green)[Acceptance]

  I confirm the handover of all 85 rows listed above.
  #v(14mm)
  #line(length: 100%)
  Site manager's signature #h(1fr) Date
]
