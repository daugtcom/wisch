# filekit

`Storage` works on a single tree of plain files. Start with `Memory::default()`
and clone it to share files. Enable `folder` for `Folder::open(existing_directory)`.
The default build has no runtime dependencies and supports `wasm32-unknown-unknown`.

```rust
use filekit::{Expected, Result, Storage};

async fn save(store: &impl Storage) -> Result<()> {
    let tag = store.write("a/b", b"first", Expected::Absent).await?;
    store.write("a/b", b"second", Expected::Tag(&tag)).await?;
    Ok(())
}
```

Paths are UTF-8 and relative, with `/` separators. `normalize` resolves `.` and
inner `..` and rejects escapes. Writes create parents. `Expected::Any` ignores
the initial version. `delete` takes an optional tag; `delete_directory` removes
only empty directories. A conflict includes the current tag, or `None` if the
file is missing. Compare tags only for equality at the same path.

## Scheduling and change detection

`Storage` uses native async trait methods without a `Send` requirement. A browser
provider can await JavaScript promises on the main thread and use the default
watch implementation. Use static dispatch (`impl Storage`). The native folder
methods do blocking I/O, including lock acquisition; run them on a worker when
using an event loop.

`let mut watch = store.watch().await?` records the initial file tags. Call
`watch.poll().await?` after a filesystem notification, after saving, and on a
timer to catch missed notifications. The caller supplies those hints; there is
no background task. Every poll lists metadata and returns the difference from
the preceding snapshot. Repeated hints are silent. Changes between scans can
coalesce, including a creation followed by deletion. Errors end the watch;
drop it to unsubscribe.

## Folder guarantees and limits

- The root is a directory handle fixed at open. Each component is opened
  relative to its parent without following links. Listing skips links, special
  files and Windows reparse points (including junctions and some cloud
  placeholders). Windows also rejects streams and trailing spaces or dots.
- Listing never reads file contents. Unix tags use device, inode, size, mtime
  and ctime with nanoseconds. Windows uses size, last-write time and creation
  time in 100 ns units. Creation time is **not** Unix ctime. Outside changes
  that preserve all these fields are indistinguishable.
- Writers take an exclusive OS lock on `.filekit.lock`. Its modification
  time records the highest timestamp reserved for a write, even across a
  deletion or restart. The staged file receives a later, verified timestamp;
  coarse clocks can push it into the future. If the clock cannot advance the
  write fails before rename. Keep the lock file intact and use a filesystem
  with reliable locking, timestamps and same-directory replacement. Locks
  coordinate processes on the same filesystem, not synced copies.
- Writes flush and sync a sibling temporary file, recheck the original tag,
  then rename. An editor ignoring the lock can still win the race between
  the last check and rename or delete, losing its edit. An ordinary failure
  attempts cleanup. Process death before rename leaves the original intact
  and can leave an orphan temporary file. `.filekit.lock` and names beginning
  `.filekit-tmp-` are reserved and hidden. There is no directory sync or
  guarantee against power loss. Replacement preserves Unix permission bits
  but does not copy ownership, ACLs or extended attributes.

Run `cargo test -p filekit --features folder`. To exercise another provider,
define `fresh()` returning the provider and an `Outside` writer on a fresh
tree, then include `tests/shared/contract.rs` as in `tests/providers.rs`.
