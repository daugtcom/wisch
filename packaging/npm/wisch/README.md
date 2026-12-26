# wisch

Small npm starter for the [Wisch](https://wisch.daugt.com) Markdown-to-PDF CLI
and MCP server. The starter is pure JavaScript — it resolves the matching
native binary package (`@daugt/wisch-darwin-arm64`, `@daugt/wisch-darwin-x64`,
`@daugt/wisch-linux-arm64`, `@daugt/wisch-linux-x64` or
`@daugt/wisch-windows-x64`) and runs it.
Node.js is only needed to run this starter; the binary itself needs no Node.

The `@daugt` npm scope must be verified/owned before publication.

## Usage once published

```sh
npx -y wisch@<version> mcp --workspace /path/to/docs
npx -y wisch@<version> init --name "My practice" --language en-GB
npx -y wisch@<version> render bids/offer.md
npx -y wisch@<version> ui bids/offer.md
```

Nothing has been published yet; see `packaging/README.md` for the manual release checklist.

## Platform support

- macOS arm64 / x64
- Linux x64 / arm64
- Windows x64

Unsupported platforms get a clear error message instead of a crash.

## License

MIT License