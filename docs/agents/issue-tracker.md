# GitHub Issues

Use the local `gh` login. Target `daugtcom/wisch` explicitly with `-R daugtcom/wisch` for issue commands and `repos/daugtcom/wisch` for API calls.

Publish tickets and specs with `gh issue create`. Read them with `gh issue view <number> --comments`. Use `gh issue list`, `edit`, `comment` and `close` for updates.

PRs as a request surface: no.

## Implementation tickets

Build work is a sub-issue of [Wisch v1 implementation](https://github.com/daugtcom/wisch/issues/15), labelled `implementation`, with acceptance criteria under **Done when**. Create one only from a settled decision, and block it on the Wayfinder ticket for any decision it still needs. A ticket is ready when it has no open blockers.

When a Wayfinder ticket closes, move its outcome into `docs/spec/` and link the spec from `SPEC.md`.

## Wayfinding operations

Create a `wayfinder:map` issue with native sub-issues labelled `wayfinder:grilling`, `wayfinder:prototype`, `wayfinder:research` or `wayfinder:task`.
Use native blocked-by dependencies with numeric database IDs.
If unavailable, use a map task list and `Part of #<map>` / `Blocked by: #<blocker>` lines.

Take the first open, unassigned child in map order with no open blockers.
Claim it first with `gh issue edit <number> -R daugtcom/wisch --add-assignee @me`.
Comment the resolution, close the ticket and link its title and gist under Decisions so far.
