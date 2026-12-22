# Launch criteria

Status: settled ([decision](https://github.com/daugtcom/wisch/issues/10)).

## Browsers

- Current and previous version of Chrome, Edge, Firefox and Safari on desktop.
- Browser workspace everywhere; folder workspaces in Chrome and Edge only.
- Phones are usable, not optimized.
- End-to-end tests run in Chromium, Firefox and WebKit.

## Assistants

- **Guaranteed:** "Copy for AI" and the folder `AGENTS.md` work with ChatGPT and Claude.
- **Best effort:** WebMCP tools ship behind feature detection and are tested through Chrome's WebMCP flag and the DevTools bridge. Real assistant clients are verified when available; they do not block launch.

## Hosting

- Everything on Cloudflare Pages at `wisch.daugt.com`, as a static build with a catch-all rewrite to the app shell.
- Pages limits single files to 25 MiB. The Typst compiler WASM (about 27 MiB) is split into parts at build time and reassembled in the browser before it is instantiated.
- Long-lived caching for hashed assets. A service worker keeps the app and the compiler available offline after the first visit.

## Launch gate

The basics work when all of these hold:

1. The example letter, proposal and agreement each go from pasted text to a downloaded PDF, and from an agent (Copy for AI, and the WebMCP test bridge) to a downloaded PDF, in end-to-end tests.
2. After the first visit, Wisch works offline.
3. On broadband, the editor is usable within 2 seconds and the first preview appears within about 5 seconds of a first visit.
4. WCAG 2.2 AA basics: full keyboard use, contrast, labels and focus visibility.
5. CI is green: lint, typecheck, unit tests, browser tests and end-to-end tests.

## Gate coverage in e2e

- `e2e/launch.spec.ts` runs the example letter, proposal (pricing table and signature) and agreement (numbered reference and signature block) through every path: paste → create → preview → Download, Copy for AI → simulated assistant reply → Paste from AI → preview update → Download, and the WebMCP test bridge (`create_document`, `write_document`, `prepare_export` → "PDF ready — Download") in Chromium only. The first two paths run in Chromium, Firefox and WebKit. Every downloaded PDF starts with `%PDF-`, passes pdfjs text extraction, and contains the expected recipient, table total, signature or reference text.
- `e2e/accessibility.spec.ts` runs axe-core (WCAG 2.0/2.1/2.2 A and AA tags) on the start screen and on the editor with a document open, in light and dark colour schemes, failing on serious and critical violations. It also walks the start screen → Create document → editor → Copy menu → Paste from AI dialog → Download PDF by keyboard only and checks a visible focus indicator at each step (WebKit uses Option+Tab, Safari's keyboard setting for buttons and links).
- `e2e/performance.spec.ts` measures a first visit in Chromium (see below).

Accessibility fixes made for the gate: CodeMirror's base theme painted `.cm-placeholder` `#888` over the field colours, which failed contrast in both schemes; the placeholder rules are now scoped to `.code-editor` so the `--field` and `--field-soft` tokens apply. The scrollable preview desk is now a focusable region (`Preview pages`) so keyboard users can scroll it.

## Measured results

Measured on a local macOS machine (10 cores), Chromium, 1440×900, first visit in a fresh context with service workers blocked. The throttled run uses a 1.6 Mbps down / 750 kbps up / 150 ms RTT profile shaped by a local token-bucket proxy, because page-level CDP network throttling does not shape Web Worker fetches (the Typst WASM parts arrived in ~50 ms under CDP while the page was throttled). The e2e static server serves gzip like Cloudflare Pages, so the WASM parts count as ~10.4 MiB on the wire (the raw parts are 27 MiB).

| Measure (from navigation start, first visit) | Localhost, unthrottled | 1.6 Mbps / 150 ms RTT |
| --- | --- | --- |
| Editor usable: paste box accepts text and Create document is enabled | ~120–210 ms | ~2.0–2.1 s (1995 ms alone, 2110 ms in the full parallel suite) |
| First preview: page 1 painted | ~0.6–1.6 s | ~62 s (61.8 s measured) |
| Typst compiler WASM on the wire | local files | 10.4 MiB gzip in 51.8 s |
| Preview compile / render+paint | ~0.2–0.8 s / ~0.23–0.87 s | 52.5 s / 57.0 s |

What this says about gate item 3:

- **Editor usable:** passes on localhost (well under 2 s). At 1.6 Mbps it straddles the 2 s line: the ~340 KiB of start-screen JS and CSS already takes ~1.7 s at line rate plus 150 ms RTT (1995 ms measured alone, 2110 ms in the full parallel suite). The test asserts a 2.5 s no-regression bound on the throttled profile and prints if the 2 s goal itself is missed; localhost asserts 2 s and 5 s strictly.
- **First preview:** passes on localhost (under 5 s). It does **not** meet the ~5 s goal on the 1.6 Mbps profile: the compiler is a 10.4 MiB compressed download on first use, which alone needs about 52 s at 1.6 Mbps. That is recorded honestly in the test output rather than hidden behind a loose threshold. It is also tight on 25 Mbps broadband (~3.3 s of transfer before the app and compile finish). The first-preview part of gate item 3 is open until compiler delivery gets smaller or faster; the test reports the number without a hard failure for now.
