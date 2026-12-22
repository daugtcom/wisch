# Built-in themes

Status: implementation of [Theme JSON](theme.md). Wisch ships three printed themes that work offline without workspace files. Their definitions live in `src/core/theme/builtin.ts` and use the same `Theme` shape as parsed `theme.json`.

| Id | Name | Body | Headings | Body size | Paragraph | Margins | For |
|---|---|---|---|---|---|---|---|
| `classic` (default) | Classic | Literata | Literata | 11 pt | 3 mm | 22 mm | Letters, agreements |
| `modern` | Modern | Manrope | Literata | 11 pt | 3.2 mm | 20 mm | Proposals, bids |
| `compact` | Compact | Manrope | Manrope | 9.5 pt | 1.6 mm | 16 mm | Long agreements, tender forms |

All three share the daugt ink palette: text `#1a1a1a`, accent `#263a2b`, muted `#526253`, no logo.

| Id | h1 | h2 | h3 | Small | Bundled fonts |
|---|---|---|---|---|---|
| `classic` | 22 pt | 15 pt | 12.5 pt | 9 pt | Literata Regular, Bold |
| `modern` | 23 pt | 15.5 pt | 12.5 pt | 9 pt | Manrope Regular, Bold; Literata Regular, Bold |
| `compact` | 16 pt | 12 pt | 10.5 pt | 8 pt | Manrope Regular, Bold |

Fonts are bundled static instances from the Google Fonts repository (`ofl/literata`, `ofl/manrope`) under the SIL Open Font License 1.1; licences ship next to the files in `src/render/fonts/`. `BUILTIN_THEME_FONT_FILES` in `src/core/theme/builtin.ts` maps each theme id to the same-origin asset URLs the renderer loads before compiling. Workspace themes still provide their own font files through `fonts.files`; the bundled `Atkinson Hyperlegible` remains available as the fallback family.
