# Storage provider

Status: settled ([issue](https://github.com/daugtcom/wisch/issues/32)). Builds on [Workspace](workspace.md).

A storage provider gives Wisch file access to one workspace. The contract lives in `src/core/storage/provider.ts` and is plain TypeScript: no browser APIs, no React. Everything else (indexing, references, conflict handling, recovery drafts) is built on top.

## Operations

| Operation | Result |
| --- | --- |
| `list()` | Every file and directory, recursively, in any order. Files carry `size` in bytes and their `versionTag`; directories carry only `path`. |
| `read(path)` | The file's bytes and `versionTag`. `readText` decodes UTF-8. |
| `write(path, bytes, expected?)` | The new `versionTag`. Creates missing parent directories. |
| `delete(path, expected?)` | Nothing. Deletes files only. |
| `watch(listener)` | An unsubscribe function. |

Every operation returns a `StorageResult`: `{ ok: true, value }` or `{ ok: false, error }`. Providers never throw for the errors below.

## Paths

- Workspace-relative POSIX paths, such as `bids/2026/response.md`.
- Inputs are normalized: `.`, empty segments, trailing slashes and inner `..` are resolved, so `./a//b/../c.md` is `a/c.md`. Results, errors and events use normalized paths.
- `invalid-path` for an empty path, an absolute path (`/x`, `//host/x`, `C:/x`), a backslash, NUL, or `..` leaving the workspace. The error carries the input as given.
- `invalid-path` also when a file operation names a directory, or a path below a file. The error carries the normalized path.
- Dot-folders and `node_modules` are listed like anything else; ignoring them is the indexer's job.

## Version tags

- An opaque string per file, chosen by the provider. Callers only compare tags for equality.
- Every successful write produces a tag different from every earlier tag of that path, even when the content is identical or the file was deleted and recreated. A tag built from modification time and size alone does not guarantee this: add a counter or content hash.
- `list`, `read`, the `write` result and watch events agree on a file's current tag.

## Conflicts

`write` and `delete` take an optional expected tag:

- Omitted: unconditional.
- A tag: succeeds only if the file exists with that tag.
- `null` (write only): succeeds only if the file does not exist.

On mismatch nothing changes and the result is `conflict` with `actualVersionTag`, which is `null` when the file is gone. A delete without a tag on a missing file is `not-found`. Callers pass the tag they last read, so outside changes are never overwritten.

## Errors

| Code | When |
| --- | --- |
| `invalid-path` | See Paths. |
| `not-found` | `read`, or an untagged `delete`, of a missing file. |
| `conflict` | The expected tag does not match. |
| `permission-lost` | Access to the workspace was withdrawn, such as a revoked folder permission. Any operation can return it. |

## Watch

- Reports changes by every writer: this provider, other tabs, editors, agents and Git.
- Events are per file: `created` and `changed` carry the new tag, `deleted` carries only the path. Removing a folder reports `deleted` for each file inside. Directory changes are not reported.
- Delivered asynchronously, never inside the operation that caused them. Rejected operations report nothing.
- Providers may coalesce rapid changes or repeat an event, but the last event for a path describes its current state.
- A failed result, such as `permission-lost`, ends the subscription.

## Testing a provider

Run the shared suite from `src/core/storage/contract.ts` in the provider's test file:

```ts
describeStorageProvider('Folder', async () => ({
  provider,        // a provider on a fresh, empty workspace
  outside,         // write(path, bytes) and remove(path) that bypass the provider
  revokeAccess,    // optional: makes the provider lose access
  cleanup,         // optional
}), { watchTimeout: 3000 })
```

`MemoryWorkspace` in `src/core/storage/memory.ts` is the reference implementation and backs all core tests. Each `open()` is an independent connection to the same files; `outside` and `revokeAccess()` simulate other writers and lost access.
