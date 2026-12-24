# wisch-core

The Rust core of Wisch: read a document, check it and create its PDF. It has
no file system, network, clock or environment access, so the same code serves
the command line tool, the MCP server and, through WebAssembly, the web app.
Workspace files and today's date are passed in by the caller.

The TypeScript core in `src/core` is the reference. Modules mirror it:

| Rust | TypeScript |
|---|---|
| `document.rs` | `frontmatter/parse.ts`, `frontmatter/record.ts` |
| `diagnostics.rs` | `diagnostics/` |
| `settings.rs` | `settings/resolve.ts` |
| `formulas.rs` | `formulas/` |
| `placeholders/` | `placeholders/` (MiniJinja instead of Liquid) |
| `markdown/` | `markdown/` (`markdown` crate plus our directives) |
| `theme/` | `theme/` |
| `layouts/` | `layouts/` (the `.typ` files are shared) |
| `assets.rs` | `assets/resolve.ts` |
| `workspace.rs` | `classifyFile` and name suggestions in `workspace/index.ts` |
| `pipeline.rs` | `analyzeSource` in `agent-commands/analyze.ts`, `pipeline/index.ts` |
| `render.rs` | the Typst worker (Typst 0.14.2, in memory) |
| `wasm.rs` | the browser interface: `new Engine(fonts)`, `check`, `render` |

The shared crates `frontmatter` (YAML edits that keep comments and layout) and
`numbers` (exact decimals, number, money and date formats) contain no Wisch
rules.

## Tests

```sh
cargo test --workspace --all-features   # includes the reference replay
node scripts/compare-pdfs.mjs           # PDF text of the samples, after the tests
node scripts/compare-engines.mjs        # both engines on fixtures/core/compare-cases.json
node scripts/wasm-size.mjs              # browser download size
node scripts/wasm-check.mjs             # the browser engine survives deep input, after wasm-size
```

`compare-engines.mjs` runs the same cases through the TypeScript core and
the Rust core (`examples/compare.rs`) and prints which agree. A case that is
meant to differ says why in `differs`; any other difference fails. Add a
case whenever a bug is found in either engine.

`npx vitest run --config scripts/fixtures.config.mjs` records every call to
the reference functions made by the TypeScript tests into
`fixtures/core/calls.jsonl`, and renders the sample documents into
`fixtures/core/samples.json`. `tests/reference.rs` replays every call; the
`frontmatter` crate replays the YAML edit calls. `tests/pdf.rs` runs the
samples through the whole pipeline, compares `main.typ`, `body.typ`, settings
and problems, and writes the PDFs that `compare-pdfs.mjs` checks.

## Templates

Placeholders use [MiniJinja](https://docs.rs/minijinja) 3.1 without loaders,
includes, imports or macros. Fuel bounds the work and memory, and the output
is limited to 1 000 000 bytes. Most documents only use `{{ field }}`, which
is unchanged. Differences from the Liquid syntax used before:

| Liquid | MiniJinja |
|---|---|
| `{{ total \| money: "USD" }}` | `{{ total \| money("USD") }}` |
| `{{ n \| number: 1, 3 }}` | `{{ n \| number(1, 3) }}` |
| `{{ name \| upcase }}`, `downcase` | `upper`, `lower` |
| `{% unless x %}` | `{% if not x %}` |
| `{% elsif %}` | `{% elif %}` |
| `{% assign x = 1 %}` | `{% set x = 1 %}` |
| `forloop.index`, `forloop.last` | `loop.index`, `loop.last` |
| `{% for i in (1..3) %}` | `{% for i in range(1, 4) %}` |
| `items.size`, `items.first`, `items.last` | `items \| length`, `\| first`, `\| last` |
| `a contains b` | `b in a` |
| `x == empty`, `x == blank`, `nil` | `not x`, `none` |
| `{% capture %}`, `{% case %}`, `{% comment %}`, `{% echo %}` | `{% set x = … %}`, `{% if %}`/`{% elif %}`, `{## … ##}`, `{{ … }}` |

Every tag is checked before rendering, so old forms get a problem that names
the new form wherever they are used, also in conditions. Only code inside
tags counts: plain text, string literals and raw blocks are never checked.
`items.size` is only an old form when `items` is a list; a field that is
really called `size` stays a field. Comments are `{## … ##}`, because `{#id}`
labels headings. Filters: `upper`, `lower`, `trim`, `length`, `join`, `first`,
`last`, `default`, `money`, `number`, `date`. Block `{% set x %}…{% endset %}`
and `{% filter %}` blocks are rejected with a message: captured output would
hide placeholder problems.

What a placeholder prints:

- A blank or unknown field gives a blocking problem and prints `⟨name⟩`, also
  when a filter or operator follows, as in `{{ note | upper }}` or
  `{{ qty * price }}`. Each field the expression reads directly is checked,
  not filter arguments and not the condition of an inline `if`.
- `default(…)` covers blank and missing fields, like Liquid's `default`: it
  also replaces none and empty text. When the first name of the path is
  unknown, as in a typo, the default is used and a warning stays.
- Booleans print as `true` and `false`. Printing a list or an object is a
  blocking problem; print one item or field, or use `join`.
- Conditions follow MiniJinja: `0`, empty text, empty lists and none are
  false. In Liquid only `false` and none were, so
  `{% if discount %}` with `discount: 0` now leaves the sentence out.

Arithmetic works on whole numbers. A decimal from frontmatter, such as
`19.99`, is not used for arithmetic in templates; the problem points to
formulas, which stay the exact way to calculate.

A tag alone on its line disappears with that line; an inline tag keeps the
line break that follows it, as before.

## Numbers

Formula results are stored like the TypeScript core stores them: as 64-bit
floating point numbers, computed exactly first with 64 significant digits.
Results with up to 15 significant digits print unchanged, and `=10 / 3`
prints `3.3333333333333335`, not 64 digits.

Decimal values typed in frontmatter keep the digits as written: `0.10` prints
`0.10` and `150.00` prints `150.00`, and money formatting uses the exact
value.

## Intended differences from the TypeScript core

1. Template syntax, as in the table above. The 13 recorded cases are listed
   with reasons in `tests/differences.json`. The loop limit is fuel instead of
   exactly 10 000 iterations; at least 10 000 iterations with a few
   placeholders each work.
2. Templates as described under "What a placeholder prints": conditions,
   `default(…)`, lists and objects, and blank fields behind filters.
3. Decimal frontmatter values print as written (`0.10`, `150.00`); the
   TypeScript core prints JavaScript numbers (`0.1`, `150`). Numbers with
   leading zeros stay text: `zip: 01234` prints `01234`, where TypeScript
   prints `1234`.
4. A text directive needs a label: `:name[label]`. A bare `:name` stays text.
   The TypeScript core drops `:30` from `10:30` and `:b` from `a:b`.
5. A block directive after a list marker (`- ::pagebreak`) stays text.
6. Directive attributes decode numeric character references and `&amp;`,
   `&lt;`, `&gt;`, `&quot;`, `&apos;` and `&nbsp;`, not every HTML entity.
7. YAML syntax errors come from a different YAML library. The common
   messages (duplicate keys, missing quote, unclosed `[` or `{`) are worded as
   before; others use the new library's wording and may name another line.
8. The detail of an invalid `wisch.json` comes from `serde_json`.
9. A missing profile, theme or layout always gets the closest existing name
   as a suggestion, as the app's workspace index does.
10. Money and numbers: a negative amount that rounds to zero prints without
    a minus sign (`0,00 €`, not `-0,00 €`). Text such as `0x10` is not a
    number. A date and time without an offset, such as `2026-12-31T00:30`,
    prints the day as written; TypeScript reads it in the machine's time
    zone, which can give the day before.
11. A formula in a list item looks for names in its own item first, then
    outward to the document. (The same rule is being added to TypeScript.)
    Chains such as `a + b + c` may have up to 256 terms.
12. Markdown nested more than 100 levels deep (quotes, lists, containers),
    or with more than 400 open emphasis markers or brackets, gets the
    blocking problem `nesting-too-deep` and the body is shown as plain text.
    The code is new; the editor's list of problem codes does not know it yet.
13. Currency symbols come from ICU4X data: `JP¥` where Intl writes `JPY` in
    French, Spanish and Italian, and `€` where Intl writes `EUR` in de-CH.

## Known gaps

Small differences that are not fixed yet, with what people see:

- A YAML alias of a decimal loses the written digits: `a: &v 1.10` prints
  `1.10`, `b: *v` prints `1.1`.
- In a GFM table, a row that starts with `$` (`$5 | ok`) ends the table; the
  row is printed as a paragraph after it, with its `|`.
- `{%- if x -%}` with whitespace control trims all surrounding whitespace,
  as Jinja does; Liquid kept the indentation of the next line.
- YAML edits refuse what would lose comments or anchors: replacing a mapping
  that contains a comment with a single value, turning a value into a
  mapping, or changing an anchored value. The edit fails and the source stays
  unchanged; the TypeScript core makes the edit and drops the comment.
- The line of a duplicate YAML key can point at an earlier key with the same
  name in another mapping, and an odd number of `"` in the frontmatter can
  make any syntax error read "Missing closing quote".
- Filter arguments must have the right type: `number("2")` or `number(2.5)`
  stops the template with a MiniJinja message, where TypeScript accepted them.
- The marker of an indexed path keeps the brackets: `⟨items[5].n⟩`, where
  TypeScript writes `⟨items.5.n⟩`.

## TypeScript tests without a Rust counterpart

All other test cases of the ported parts are covered by the recorded calls or
by the Rust tests in `tests/`.

- `diagnostics.test.ts`, the three `DIAGNOSTIC_CODES` tests: the code registry
  is editor metadata. The blocking rule itself is replayed through every
  recorded `isBlocking` and `canExport` call.
- `pipeline.test.ts`, "counts PDF pages from the page tree": Typst reports the
  page count directly.
- `theme/parse.test.ts`, "exposes a complete zod schema" and "keeps the
  built-in fonts constant": TypeScript-only schema objects and constants.
- `pipeline.test.ts`, two `typstValue` calls with a JavaScript `Date` and
  `NaN`: neither can come from YAML or JSON input.
- `layouts/builtin/builtin.test.ts` and `pipeline.test.ts` compile layouts
  with every built-in theme through typst.ts. Rust compiles the five sample
  documents, which cover every built-in layout with the default theme.
