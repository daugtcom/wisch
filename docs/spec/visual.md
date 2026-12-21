# Visual direction

Status: settled ([decision](https://github.com/daugtcom/wisch/issues/12)). `DESIGN.md` is written from the built app shell, not before it.

## World

Wisch lives in the daugt.com world and adds one signature of its own.

- **Type:** Literata (serif) for titles and documents: start screen headline, document and panel titles, empty states, printed themes. Manrope for every control: buttons, fields, lists, the file tree, labels. A monospace face in the code editor.
- **Ground and ink:** calm, slightly green-tinted neutrals with daugt's green ink (see daugt.com: ink `#263a2b`, ground `#f8f9f5`).
- **Modes:** light and dark at launch, following the system setting. The PDF preview follows the mode too: paper stays paper-white in light mode and is shown dimmed in dark mode (review feedback, #63).
- **Color strategy:** restrained, meaning neutrals plus one accent.

## Signature: still open

The first "passt" stamp in the status bar was rejected on review (2026-12-21): it read as odd UI, not as character. The stamp is removed for now; Wisch's own signature is an open design question to be explored in the app itself (#63).

## Meaning of color

| Color | Means |
|---|---|
| Accent blue | Agent edits, focus |
| daugt green | Placeholders and fields |
| Red | Errors only |
| Amber | Warnings only |

## Must not feel like

- an IDE (dark chrome, tabs and panels everywhere);
- a Word or Google Docs clone (ribbons, formatting toolbars);
- a generic AI app (purple gradients, sparkles, glowing chat bubbles);
- cute or playful (mascots, bouncy motion, emoji);
- so minimal it is hard to use: prefer clear labels over mystery icons.

Motion is for state changes only.

## Printed themes

Built in, all fonts open-licensed and bundled offline:

| Theme | Body | Headings | For |
|---|---|---|---|
| `classic` (default) | Literata | Literata | Letters, agreements |
| `modern` | Manrope | Literata | Proposals, bids |
| `compact` | Manrope, dense | Manrope | Long agreements, tender forms |

## Credit

Somewhere persistent but quiet (start screen footer and about/help), say that Wisch is provided by daugt, linking to daugt.com.

## Components

Base UI primitives with Wisch's own styling. No shadcn.
