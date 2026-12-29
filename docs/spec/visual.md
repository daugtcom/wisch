# Visual direction

Status: settled ([decision](https://github.com/daugtcom/wisch/issues/12)). `DESIGN.md` is written from the built app shell, not before it.

## World

Wisch lives in the daugt.com world and adds one signature of its own.

- **Type:** Hanken Grotesk for the whole interface: the start screen headline, wordmark and empty-state titles in ExtraBold (800), document and panel titles in Bold (700), quiet labels and the gloss in SemiBold (600), and every control, list, field and label. JetBrains Mono for source text only: the code editor, paste box and inline code chips. Literata, Manrope and Inter remain bundled **document** theme families for PDFs, not UI fonts.
- **Ground and ink:** calm, slightly green-tinted neutrals with daugt's green ink (see daugt.com: ink `#263a2b`, ground `#f8f9f5`).
- **Modes:** light and dark at launch, following the system setting. The PDF preview follows the mode too: paper stays paper-white in light mode and is shown dimmed in dark mode so it sits in the dark room without glare while the text stays crisp and readable (review feedback, #63/#64).
- **Color strategy:** restrained, meaning neutrals plus one accent.

## Signature: paper on the desk

The first "passt" stamp in the status bar was rejected on review (2026-12-21): it read as odd UI, not as character. The stamp is gone and is not replaced by another mark or gimmick. Wisch's signature is the paper itself, staged with restraint:

- the **"Wisch" wordmark** without a full stop, and the letterhead rule on the start screen pairing it with the gloss "Austrian, for a piece of paperwork.";
- the **paste box as the first sheet** on the desk: a raised paper surface with a soft sheet shadow, its monospace placeholder showing plain text before it becomes paper;
- the **PDF preview as paper on a tinted desk**, with a slim "Preview" header, a quiet sheet skeleton while the typesetter wakes, and one authored moment: the first sheet settles onto the desk (reduced motion skips it). In dark mode the sheet is dimmed, never inverted;
- a **ledger-like Recent list** on the start screen (hairlines, no tiles) and quiet sheet marks in empty states.

No second ornament. Colour and motion still carry meaning and state only; the desk stays calm.

## Meaning of color

| Color | Means |
|---|---|
| Draft blue | Agent edits, focus |
| daugt green | Placeholders and fields |
| Red | Errors only |
| Amber | Warnings only |

## Must not feel like

- an IDE (dark chrome, tabs and panels everywhere);
- a Word or Google Docs clone (ribbons, formatting toolbars);
- a generic AI app (purple gradients, sparkles, glowing chat bubbles);
- cute or playful (mascots, bouncy motion, emoji);
- so minimal it is hard to use: prefer clear labels over mystery icons.

Motion is for state changes only (the first sheet settling onto the desk is the one authored entrance).

## Printed themes

Built in, all fonts open-licensed and bundled offline. These are document fonts for PDFs; the interface itself is set in Hanken Grotesk.

| Theme | Body | Headings | For |
|---|---|---|---|
| `classic` (default) | Literata | Literata | Letters, agreements |
| `modern` | Manrope | Literata | Proposals, bids |
| `compact` | Manrope, dense | Manrope | Long agreements, tender forms |

## Credit

Quiet but persistent: "Provided by daugt" in the start screen footer and in the editor's status bar (with `daugt` set in Hanken Grotesk ExtraBold 800 as a lowercase wordmark), linking to https://daugt.com. The start footer pairs it with "Local. No account."

## Components

Base UI primitives with Wisch's own styling. No shadcn.
