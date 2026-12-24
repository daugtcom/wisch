# filekit

`Storage` works on a single tree of plain files. Start with `Memory::default()`
and clone it to share files. Enable `folder` for `Folder::open(root, state_dir)`.
The default build has no runtime dependencies and supports `wasm32-unknown-unknown`.

Both directories must exist. Pass a private local application state directory
outside the tree and outside cloud sync. All writers on this machine should use
the same directory. Filekit creates a subdirectory per root, keyed by filesystem
and directory ID. Keep that state directory in place while the folder is open.

`read_limited` rejects a file larger than the requested byte count. Folder
checks the opened file size and also caps the actual read in case it grows.
`folder.clone().with_read_limits(per_file, total)` gives one operation a
budget shared by its clones. The default trait implementation for providers
without bounded I/O checks after reading.

```rust
use filekit::{Expected, Result, Storage};

async fn save(store: &impl Storage) -> Result<()> {
    let tag = store.write("a/b", b"first", Expected::Absent).await?;
    store.write("a/b", b"second", Expected::Tag(&tag)).await?;
    Ok(())
}
```

Paths are UTF-8 and relative, with `/` separators. `normalize` resolves `.` and
inner `..` and rejects escapes. Path errors retain the input spelling. Writes
create parents. Both providers enforce Windows filename rules for writes and
directory creation, including reserved device names. Existing nonportable
names can still be read on Unix if representable as storage paths.
`Expected::Any` ignores
the initial version. `delete` takes an optional tag; `delete_directory` removes
only empty directories (`DirectoryNotEmpty` otherwise). A conflict includes the current tag, or `None` if the
file is missing. Compare tags only for equality at the same path.

## Scheduling and change detection

`Storage` uses native async trait methods without a `Send` requirement. A browser
provider can await JavaScript promises on the main thread and use the default
watch implementation. Use static dispatch (`impl Storage`). The native folder
methods do blocking I/O, including lock acquisition; run them on a worker when
using an event loop.

`let mut watch = store.watch().await?` records the initial file tags.
`Watch<Folder>` owns a cheap clone of the connection and can live alongside
the folder in an application struct. Call
`watch.poll().await?` after a filesystem notification, after saving, and on a
timer to catch missed notifications. The caller supplies those hints; there is
no background task. Every poll lists metadata and returns the difference from
the preceding snapshot. Repeated hints are silent. Changes between scans can
coalesce, including a creation followed by deletion. Errors end the watch;
drop it to unsubscribe.

## Folder guarantees and limits

### Access and listing

The open root handle fixes the tree. Its original location must still identify
that directory, or access ends with `PermissionLost`. `PermissionDenied` is
local to an entry. Components are opened relative to their parents without
following links. Listing ignores symlinks, junctions and special files, but
allows non-link Windows cloud placeholders. It never reads file contents.
`Entry::Skipped` reports an unreadable or unrepresentable entry with its native
path and error kind. A watch retains known tags below skipped paths rather
than inferring deletion.

### Versions and locking

Tags contain file ID (Unix inode or Windows file index), byte length and mtime
in nanoseconds (Windows last-write time has 100 ns resolution). Device, ctime
and creation time do not participate. Changing attributes or permissions
alone does not cause a conflict. An outside rewrite preserving ID, length and
mtime is invisible, including same-size edits within one coarse clock tick.

Writers serialize on the keyed state directory on Unix and a non-deletable
open lock file there on Windows. After three seconds a waiter gets
`LockTimeout`. This does not coordinate machines or different state directories.
The local `floor` file's mtime records the latest reserved timestamp across
deletes and restarts. Writers wait for the filesystem clock to advance instead
of assigning future dates. A floor over two seconds ahead is discarded.
After a clock rollback, state loss or remount with a different device ID,
reusing a file ID, size and timestamp could repeat a historical tag.

### Replacement and recovery

`commit(path, expected, changes)` checks the source version and applies
conditional replacements in order. On Folder one writer lock covers that
check, the changes and any rollback. The default for other providers is the
same sequence without a lock. Put the primary file last: on an error, earlier
files are restored in reverse order only if their tags still match. Restoration
changes tags. Undo stops and reports the affected path if it cannot restore
a file, because it may still point to an earlier one. Empty directories can
remain. Readers can observe intermediate states. There is no multi-file
crash journal; callers must make each prefix recoverable.

Writes sync a sibling temporary file, check the target again, then rename.
Editors ignoring the lock can still lose an edit between the last check and
rename or delete. A successful rename is the commit point. Unix parent
directory sync after rename and deletion is best effort; a later sync failure
cannot roll back the change. This is not a guarantee against power loss.

Only `.filekit-tmp-` followed by exactly 32 hexadecimal digits is reserved.
On the next mutation after a crash, the writer checks the local pending record
under the lock and only removes a matching single-link regular file. A crash
before recording the file ID can leave an untracked temporary file. No
prefix-based cleanup is performed. A pre-existing `.filekit.lock` in the
user folder is now an ordinary file.

New Unix files respect the umask. Replacement preserves ordinary Unix mode
bits, Finder tags and other supported extended attributes (Linux `user.*`).
**Replacement does not preserve ownership, ACLs, Windows alternate streams,
or protected system attributes.** Unix attribute-copy errors abort before
rename, except on filesystems without attribute support.

Run `cargo test -p filekit --features folder`. To exercise another provider,
define `fresh()` returning the provider and an `Outside` writer on a fresh
tree, then include `tests/shared/contract.rs` as in `tests/providers.rs`.
