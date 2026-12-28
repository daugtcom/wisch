# Built-in themes

Status: implementation of [Theme JSON](theme.md). Wisch ships three printed themes that work offline without workspace files. Their definitions live in `crates/wisch-core/src/theme/builtin.rs` and use the same `Theme` shape as parsed `theme.json`.

| Id | Name | Body | Headings | Body size | Paragraph | Margins | For |
|---|---|---|---|---|---|---|---|
| `classic` (default) | Classic | Literata | Literata | 11 pt | 3 mm | 22 mm | Letters, agreements |
| `modern` | Modern | Manrope | Literata | 11 pt | 3.2 mm | 20 mm | Proposals, bids |
| `compact` | Compact | Manrope | Manrope | 9.5 pt | 1.6 mm | 16 mm | Long agreements, tender forms |

All three share the daugt ink palette: text `#1a1a1a`, accent `#263a2b`, muted `#526253`, no logo.

| Id | h1 | h2 | h3 | Small |
|---|---|---|---|---|
| `classic` | 22 pt | 15 pt | 12.5 pt | 9 pt |
| `modern` | 23 pt | 15.5 pt | 12.5 pt | 9 pt |
| `compact` | 16 pt | 12 pt | 10.5 pt | 8 pt |

Wisch bundles three base families as static Regular and Bold TTF files: Literata and Manrope from the Google Fonts repository (`ofl/literata`, `ofl/manrope`), and Inter 4.1 from the official release (`rsms/inter`, `extras/ttf`). All are under the SIL Open Font License 1.1; licences ship next to the files in `src/render/fonts/`. `BUNDLED_FONT_FILES` in `src/render/font-urls.ts` lists their same-origin asset URLs, and the Typst worker loads all of them for every compile, so workspace themes can use the same families as the built-in ones. Inter is the default family of new themes and the fallback. Workspace themes add their own families through `fonts.files`.
