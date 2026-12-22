# Visual direction

Status: settled ([decision](https://github.com/daugtcom/wisch/issues/12)). `DESIGN.md` is written from the built app shell, not before it.

## World

Wisch lives in the daugt.com world and adds one signature of its own.

- **Type:** Literata (serif) for titles and documents: start screen headline, document and panel titles, empty states, printed themes. Manrope for every control: buttons, fields, lists, the file tree, labels. A monospace face in the code editor.
- **Ground and ink:** calm, slightly green-tinted neutrals with daugt's green ink (see daugt.com: ink `#263a2b`, ground `#f8f9f5`).
- **Modes:** light and dark at launch, following the system setting. In both modes the PDF preview is real white paper on the tinted ground.
- **Color strategy:** restrained, meaning neutrals plus one accent.

## Signature: the stamp

- A "passt" stamp in **Amtsstempel blue**, a deep office-stamp blue, as the one accent.
- The stamp shows when a document has no problems and is pressed onto the page on export.
- The same blue marks focus and agent edits.

## Meaning of color

| Color | Means |
|---|---|
| Stamp blue | Agent edits, focus, the stamp |
| daugt green | Placeholders and fields |
| Red | Errors only |
| Amber | Warnings only |

## Must not feel like

- an IDE (dark chrome, tabs and panels everywhere);
- a Word or Google Docs clone (ribbons, formatting toolbars);
- a generic AI app (purple gradients, sparkles, glowing chat bubbles);
- cute or playful (mascots, bouncy motion, emoji);
- so minimal it is hard to use: prefer clear labels over mystery icons.

Motion is for state changes only, plus the stamp press.

## Printed themes

Built in, all fonts open-licensed and bundled offline:

| Theme | Body | Headings | For |
|---|---|---|---|
| `classic` (default) | Literata | Literata | Letters, agreements |
| `modern` | Manrope | Literata | Proposals, bids |
| `compact` | Manrope, dense | Manrope | Long agreements, tender forms |

## Components

Base UI primitives with Wisch's own styling. No shadcn.
