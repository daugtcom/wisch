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
