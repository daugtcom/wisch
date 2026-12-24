// A minimal StorageProvider over a real folder, for the interop test only:
// the TypeScript core writes and reads history as real files, like the
// Rust core does through filekit. No watch, no locking.
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { normalizePath } from '../src/core/storage/provider'

function normalized(path) {
  const result = normalizePath(path)
  return result.ok ? result.value : null
}

export function nodeFolder(root) {
  // Tags of files this provider wrote, with the stat they were written at,
  // so two writes in the same millisecond still get different tags.
  const written = new Map()
  let counter = 0

  async function tagOf(path) {
    try {
      const info = await stat(join(root, path), { bigint: true })
      if (!info.isFile()) return null
      const fingerprint = `${info.mtimeNs}:${info.size}:${info.ino}`
      const mine = written.get(path)
      return mine && mine.fingerprint === fingerprint ? mine.tag : `stat:${fingerprint}`
    } catch {
      return null
    }
  }

  async function walk(dir, prefix, out) {
    // readdir order differs between filesystems; fixtures must be byte-identical.
    const entries = await readdir(join(root, dir), { withFileTypes: true })
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        out.push({ kind: 'directory', path })
        await walk(path, path, out)
      } else if (entry.isFile()) {
        const info = await stat(join(root, path))
        out.push({ kind: 'file', path, size: info.size, versionTag: await tagOf(path) })
      }
    }
  }

  return {
    async list() {
      const out = []
      await walk('', '', out)
      return { ok: true, value: out }
    },
    async read(input) {
      const path = normalized(input)
      if (!path) return { ok: false, error: { code: 'invalid-path', path: input } }
      const versionTag = await tagOf(path)
      if (versionTag === null) return { ok: false, error: { code: 'not-found', path } }
      return { ok: true, value: { bytes: new Uint8Array(await readFile(join(root, path))), versionTag } }
    },
    async write(input, bytes, expected) {
      const path = normalized(input)
      if (!path) return { ok: false, error: { code: 'invalid-path', path: input } }
      const actual = await tagOf(path)
      if (expected !== undefined && expected !== actual) {
        return { ok: false, error: { code: 'conflict', path, actualVersionTag: actual } }
      }
      await mkdir(dirname(join(root, path)), { recursive: true })
      await writeFile(join(root, path), bytes)
      const info = await stat(join(root, path), { bigint: true })
      const tag = `w${++counter}`
      written.set(path, { tag, fingerprint: `${info.mtimeNs}:${info.size}:${info.ino}` })
      return { ok: true, value: tag }
    },
    async delete(input, expected) {
      const path = normalized(input)
      if (!path) return { ok: false, error: { code: 'invalid-path', path: input } }
      const actual = await tagOf(path)
      if (actual === null && expected === undefined) return { ok: false, error: { code: 'not-found', path } }
      if (expected !== undefined && expected !== actual) {
        return { ok: false, error: { code: 'conflict', path, actualVersionTag: actual } }
      }
      await rm(join(root, path))
      written.delete(path)
      return { ok: true, value: undefined }
    },
    async watch() {
      return { ok: true, value: () => {} }
    },
  }
}
