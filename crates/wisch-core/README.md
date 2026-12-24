# wisch-core

The Rust core of Wisch: read a document, check it and create its PDF. It has
no file system, network, clock or environment access, so the same code serves
the command line tool, the MCP server and, through WebAssembly, the web app.
Workspace files and today's date are passed in by the caller.

The TypeScript core in `src/core` is the reference. Modules mirror it:

| Rust | TypeScript |
|---|---|
| `document/` | `frontmatter/parse.ts`, `validate.ts`, `record.ts` |
| `diagnostics.rs` | `diagnostics/` |
| `settings.rs` | `settings/resolve.ts` |
| `formulas/` | `formulas/` |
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
node scripts/wasm-size.mjs              # browser download size
```

`npx vitest run --config scripts/fixtures.config.mjs` records every call to
the reference functions made by the TypeScript tests into
`fixtures/core/calls.jsonl`, and renders the sample documents (the spec
examples and the longer ones in `scripts/samples/`) into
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
| `items.size` | `items \| length` |
| `a contains b` | `b in a` |

Old forms get a problem that names the new form. Comments are `{## … ##}`,
because `{#id}` labels headings. Filters: `upper`, `lower`, `trim`, `length`,
`join`, `first`, `last`, `default`, `money`, `number`, `date`.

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
   exactly 10 000 iterations; at least 10 000 simple iterations work.
2. Decimal frontmatter values print as written (`0.10`, `150.00`); the
   TypeScript core prints JavaScript numbers (`0.1`, `150`).
3. A text directive needs a label: `:name[label]`. Without one it stays
   text, as typed. Both cores keep `10:30` and `a:b`; for `:name{x=1}`
   the TypeScript core drops the text and warns about an unknown directive.
4. A block directive after a list marker (`- ::pagebreak`) stays text.
5. Directive attributes decode numeric character references and `&amp;`,
   `&lt;`, `&gt;`, `&quot;`, `&apos;` and `&nbsp;`, not every HTML entity.
6. YAML syntax errors come from a different YAML library. The common
   messages (duplicate keys, missing quote, unclosed `[` or `{`) are worded as
   before; others use the new library's wording and may name another line.
7. The detail of an invalid `wisch.json` comes from `serde_json`.
8. A missing profile, theme or layout always gets the closest existing name
   as a suggestion, as the app's workspace index does.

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
  with every built-in theme through typst.ts. Rust compiles the eight sample
  documents, which cover every built-in layout with the default theme.
