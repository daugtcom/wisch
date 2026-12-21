/**
 * A read-only view of a storage provider with draft files laid over it, used
 * by the Brand area to render live previews through the real pipeline before
 * an edit has been saved. Writes and deletes still go to the real provider.
 */
import { normalizePath, type StorageProvider } from '../../core/storage'

export type OverrideContent = string | Uint8Array

export function withOverrides(
  base: StorageProvider,
  overrides: Record<string, OverrideContent>,
): StorageProvider {
  const encoder = new TextEncoder()
  const drafts = new Map<string, Uint8Array>()
  for (const [rawPath, content] of Object.entries(overrides)) {
    const normalized = normalizePath(rawPath)
    if (!normalized.ok) continue
    drafts.set(normalized.value, typeof content === 'string' ? encoder.encode(content) : content.slice())
  }

  return {
    async list() {
      const result = await base.list()
      if (!result.ok) return result
      const entries = result.value.filter(entry => !(entry.kind === 'file' && drafts.has(entry.path)))
      const known = new Set(entries.map(entry => entry.path))
      for (const [path, bytes] of drafts) {
        entries.push({ kind: 'file', path, size: bytes.length, versionTag: 'draft' })
        for (let i = path.indexOf('/'); i !== -1; i = path.indexOf('/', i + 1)) {
          const parent = path.slice(0, i)
          if (known.has(parent)) continue
          known.add(parent)
          entries.push({ kind: 'directory', path: parent })
        }
      }
      return { ok: true, value: entries }
    },
    async read(path) {
      const normalized = normalizePath(path)
      if (normalized.ok) {
        const draft = drafts.get(normalized.value)
        if (draft) return { ok: true, value: { bytes: draft.slice(), versionTag: 'draft' } }
      }
      return base.read(path)
    },
    write: (path, bytes, expected) => base.write(path, bytes, expected),
    delete: (path, expected) => base.delete(path, expected),
    watch: listener => base.watch(listener),
  }
}
