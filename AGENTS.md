## Commits

Every commit message follows [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/): `<type>(<optional scope>): <description>`.

- Types: `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `style`, `revert`.
- Description: imperative, lowercase, no trailing period, at most 72 characters for the whole subject line.
- Mark breaking changes with `!` after the type or scope and a `BREAKING CHANGE:` footer.
- Use scopes for areas of the app, such as `core`, `editor`, `render`, `storage`, `spec` or `research`.
- One logical change per commit. No AI attribution or co-author trailers.

Examples: `feat(core): parse yaml frontmatter`, `docs(spec): specify templates and layouts`, `build: set up tanstack start spa`.

## Agent skills

### Issue tracker

Use GitHub Issues in `daugtcom/wisch`. See `docs/agents/issue-tracker.md`.

### Domain docs

Use the single root glossary and decision records. See `docs/agents/domain.md`.
