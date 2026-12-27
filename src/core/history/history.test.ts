import { describe, expect, it } from 'vitest'
import { MemoryWorkspace } from '../storage/memory'
import { readText } from '../storage/provider'
import { HISTORY_INDEX_PATH, HISTORY_ROOT, isoWeekKey, pruneEntries, recordEntry, renameDocumentHistory, selectEntriesToKeep, type HistoryEntry, type HistoryEntryKind } from '.'
import { listEntries, readEntry } from '../../core-wasm/history'

const DOC = 'bids/2026-12-stadt-wien/response.md'

function at(iso: string): Date {
  return new Date(iso)
}

async function record(
  workspace: MemoryWorkspace,
  source: string,
  kind: HistoryEntryKind,
  now: Date,
  extra: { name?: string; note?: string } = {},
  path = DOC,
): Promise<HistoryEntry | null> {
  const result = await recordEntry(workspace.open(), path, source, { kind, now, ...extra })
  if (!result.ok) throw new Error(`recordEntry failed: ${result.error.code}`)
  return result.value
}

async function entries(workspace: MemoryWorkspace, path = DOC): Promise<HistoryEntry[]> {
  const result = await listEntries(workspace.open(), path)
  if (!result.ok) throw new Error(`listEntries failed: ${result.error.code}`)
  return result.value
}

async function filePaths(workspace: MemoryWorkspace): Promise<string[]> {
  const result = await workspace.open().list()
  if (!result.ok) throw new Error('list failed')
  return result.value
    .filter(entry => entry.kind === 'file')
    .map(entry => entry.path)
    .sort()
}

describe('history storage', () => {
  it('records every kind with its metadata and exact source', async () => {
    const workspace = new MemoryWorkspace()
    const source = '---\ntitle: "Angebot"\nterm_months: 12\n---\n# Angebot\n\nGrüße\n\n'
    const base = at('2026-12-01T09:00:00.000Z')

    const cases: { kind: HistoryEntryKind; extra: { name?: string; note?: string }; offset: number }[] = [
      { kind: 'created', extra: {}, offset: 0 },
      { kind: 'agent-edit', extra: {}, offset: 1 },
      { kind: 'export', extra: {}, offset: 2 },
      { kind: 'idle', extra: {}, offset: 3 },
      { kind: 'named', extra: { name: 'Draft for review' }, offset: 4 },
      { kind: 'sent', extra: { note: 'Sent to Stadt Wien' }, offset: 5 },
    ]

    for (const { kind, extra } of cases) {
      const entry = await record(workspace, `${source}${kind}`, kind, new Date(base.getTime() + cases.find(c => c.kind === kind)!.offset * 1000), extra)
      expect(entry).not.toBeNull()
      expect(entry!.kind).toBe(kind)
      expect(entry!.id).toMatch(new RegExp(`-${kind}$`))
      expect(entry!.file).toBe(`${entry!.id}.md`)
      expect(entry!.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      if (extra.name) expect(entry!.name).toBe(extra.name)
      else expect(entry!.name).toBeUndefined()
      if (extra.note) expect(entry!.note).toBe(extra.note)
      else expect(entry!.note).toBeUndefined()

      const text = await readEntry(workspace.open(), DOC, entry!.id)
      expect(text).toEqual({ ok: true, value: `${source}${kind}` })
    }

    // Every entry file and manifest lives under .wisch/history/.
    const paths = await filePaths(workspace)
    expect(paths.length).toBeGreaterThan(0)
    for (const path of paths) expect(path.startsWith(`${HISTORY_ROOT}/`)).toBe(true)
    expect(paths).toContain(HISTORY_INDEX_PATH)
  })

  it('writes a human-readable index and manifest', async () => {
    const workspace = new MemoryWorkspace()
    const entry = await record(workspace, '# Hello\n', 'created', at('2026-12-19T09:30:00.000Z'))
    expect(entry).not.toBeNull()

    const provider = workspace.open()
    const indexText = await readText(provider, HISTORY_INDEX_PATH)
    expect(indexText.ok).toBe(true)
    if (!indexText.ok) return
    const index = JSON.parse(indexText.value.text)
    expect(Object.keys(index)).toEqual([DOC])
    expect(index[DOC]).toMatch(/^response-[0-9a-f]{8}$/)
    expect(indexText.value.text.endsWith('\n')).toBe(true)
    expect(indexText.value.text).toContain('\n  "')

    const folder = index[DOC] as string
    const manifestText = await readText(provider, `${HISTORY_ROOT}/${folder}/entries.json`)
    expect(manifestText.ok).toBe(true)
    if (!manifestText.ok) return
    expect(manifestText.value.text).toContain('\n  {')
    const manifest = JSON.parse(manifestText.value.text)
    expect(manifest).toEqual([
      {
        id: entry!.id,
        createdAt: '2026-12-19T09:30:00.000Z',
        kind: 'created',
        file: entry!.file,
      },
    ])
    expect(entry!.file).toBe('2026-12-19T09-30-00.000Z-created.md')

    const source = await readText(provider, `${HISTORY_ROOT}/${folder}/${entry!.file}`)
    expect(source.ok).toBe(true)
    if (source.ok) expect(source.value.text).toBe('# Hello\n')
  })

  it('derives a stable folder id and keeps it across entries', async () => {
    const workspace = new MemoryWorkspace()
    const first = await record(workspace, 'one', 'created', at('2026-12-19T09:00:00.000Z'))
    const second = await record(workspace, 'two', 'export', at('2026-12-19T09:01:00.000Z'))
    expect(first).not.toBeNull()
    expect(second).not.toBeNull()
    expect(second!.kind).toBe('export')

    const paths = await filePaths(workspace)
    const folders = new Set(
      paths
        .filter(path => path.startsWith(`${HISTORY_ROOT}/`) && path !== HISTORY_INDEX_PATH)
        .map(path => path.slice(`${HISTORY_ROOT}/`.length).split('/')[0]),
    )
    expect(folders.size).toBe(1)
  })

  it('skips identical automatic sources but always records named and sent', async () => {
    const workspace = new MemoryWorkspace()
    const t0 = at('2026-12-19T09:00:00.000Z')
    const source = '# Same\n'

    expect(await record(workspace, source, 'created', t0)).not.toBeNull()
    expect(await record(workspace, source, 'agent-edit', new Date(t0.getTime() + 1000))).toBeNull()
    expect(await record(workspace, source, 'export', new Date(t0.getTime() + 2000))).toBeNull()
    expect(await record(workspace, source, 'idle', new Date(t0.getTime() + 3000))).toBeNull()
    expect(await record(workspace, source, 'created', new Date(t0.getTime() + 4000))).toBeNull()

    const named = await record(workspace, source, 'named', new Date(t0.getTime() + 5000), { name: 'v1' })
    expect(named).not.toBeNull()
    const sent = await record(workspace, source, 'sent', new Date(t0.getTime() + 6000), { note: 'Sent' })
    expect(sent).not.toBeNull()
    const sentAgain = await record(workspace, source, 'sent', new Date(t0.getTime() + 7000), { note: 'Sent again' })
    expect(sentAgain).not.toBeNull()
    const namedAgain = await record(workspace, source, 'named', new Date(t0.getTime() + 8000), { name: 'v2' })
    expect(namedAgain).not.toBeNull()

    // An automatic entry after a named entry compares against that latest entry.
    expect(await record(workspace, source, 'export', new Date(t0.getTime() + 9000))).toBeNull()
    expect(await record(workspace, `${source}\nchanged`, 'export', new Date(t0.getTime() + 10000))).not.toBeNull()

    expect((await entries(workspace)).map(entry => entry.kind)).toEqual([
      'export',
      'named',
      'sent',
      'sent',
      'named',
      'created',
    ])
  })

  it('always records the first entry even for an empty source', async () => {
    const workspace = new MemoryWorkspace()
    const entry = await record(workspace, '', 'created', at('2026-12-19T09:00:00.000Z'))
    expect(entry).not.toBeNull()
    const text = await readEntry(workspace.open(), DOC, entry!.id)
    expect(text).toEqual({ ok: true, value: '' })
  })

  it('lists entries newest first, including same-timestamp entries in insertion order', async () => {
    const workspace = new MemoryWorkspace()
    const same = at('2026-12-19T09:03:00.000Z')
    const a = await record(workspace, 'a', 'agent-edit', at('2026-12-19T09:00:00.000Z'))
    const b = await record(workspace, 'b', 'agent-edit', at('2026-12-19T09:01:00.000Z'))
    const c1 = await record(workspace, 'c', 'named', same, { name: 'c1' })
    const c2 = await record(workspace, 'd', 'named', same, { name: 'c2' })
    expect(c1!.id).not.toBe(c2!.id)

    const listed = await entries(workspace)
    expect(listed.map(entry => entry.id)).toEqual([c2!.id, c1!.id, b!.id, a!.id])
  })

  it('reads entries and reports missing ones as not-found', async () => {
    const workspace = new MemoryWorkspace()
    const entry = await record(workspace, 'exact\r\nsource', 'created', at('2026-12-19T09:00:00.000Z'))
    expect(entry).not.toBeNull()

    expect(await readEntry(workspace.open(), DOC, entry!.id)).toEqual({ ok: true, value: 'exact\r\nsource' })
    const missingEntry = await readEntry(workspace.open(), DOC, 'nope')
    expect(missingEntry.ok).toBe(false)
    if (!missingEntry.ok) expect(missingEntry.error.code).toBe('not-found')

    const missingDoc = await readEntry(workspace.open(), 'other.md', entry!.id)
    expect(missingDoc.ok).toBe(false)
    if (!missingDoc.ok) expect(missingDoc.error.code).toBe('not-found')

    const list = await listEntries(workspace.open(), 'other.md')
    expect(list).toEqual({ ok: true, value: [] })
  })

  it('compares sources byte-for-byte', async () => {
    const workspace = new MemoryWorkspace()
    const t = at('2026-12-19T09:00:00.000Z')
    await record(workspace, 'line\n', 'created', t)
    // Different bytes (CRLF) are not identical.
    const crlf = await record(workspace, 'line\r\n', 'export', new Date(t.getTime() + 1000))
    expect(crlf).not.toBeNull()
  })

  it('rename keeps history and only changes the mapping', async () => {
    const workspace = new MemoryWorkspace()
    const entry = await record(workspace, 'source one', 'created', at('2026-12-19T09:00:00.000Z'))
    const second = await record(workspace, 'source two', 'named', at('2026-12-19T10:00:00.000Z'), { name: 'v1' })
    expect(entry).not.toBeNull()
    expect(second).not.toBeNull()
    const before = await filePaths(workspace)

    const moved = await renameDocumentHistory(
      workspace.open(),
      DOC,
      'bids/2027/renamed.md',
    )
    expect(moved).toEqual({ ok: true, value: true })

    // Entry files stay where they were.
    const after = await filePaths(workspace)
    for (const path of before) {
      if (path === HISTORY_INDEX_PATH) continue
      expect(after).toContain(path)
    }

    expect(await entries(workspace)).toEqual([])
    const listed = await entries(workspace, 'bids/2027/renamed.md')
    expect(listed.map(item => item.id)).toEqual([second!.id, entry!.id])
    expect(await readEntry(workspace.open(), 'bids/2027/renamed.md', entry!.id)).toEqual({
      ok: true,
      value: 'source one',
    })

    // New entries after the rename go into the same history folder.
    const third = await record(
      workspace,
      'source three',
      'export',
      at('2026-12-20T09:00:00.000Z'),
      {},
      'bids/2027/renamed.md',
    )
    expect(third).not.toBeNull()
    expect((await entries(workspace, 'bids/2027/renamed.md')).map(item => item.id)).toEqual([
      third!.id,
      second!.id,
      entry!.id,
    ])

    const indexText = await readText(workspace.open(), HISTORY_INDEX_PATH)
    expect(indexText.ok).toBe(true)
    if (indexText.ok) {
      expect(Object.keys(JSON.parse(indexText.value.text))).toEqual(['bids/2027/renamed.md'])
    }
  })

  it('renaming a document without history is a no-op', async () => {
    const workspace = new MemoryWorkspace()
    const result = await renameDocumentHistory(workspace.open(), 'a.md', 'b.md')
    expect(result).toEqual({ ok: true, value: false })
    expect(await filePaths(workspace)).toEqual([])
  })
})

describe('history retention', () => {
  const NOW = at('2026-12-21T12:00:00.000Z')

  function entry(
    id: string,
    createdAt: string,
    kind: HistoryEntryKind = 'agent-edit',
  ): HistoryEntry {
    return { id, createdAt, kind, file: `${id}.md` }
  }

  it('keeps every automatic entry up to exactly 7 days old', () => {
    const entries = [
      entry('now', '2026-12-21T12:00:00.000Z'),
      entry('six-days', '2026-12-15T08:00:00.000Z'),
      entry('seven-days-minus-1ms', '2026-12-14T12:00:00.001Z'),
      // Exactly 7 days old is still within the kept week.
      entry('seven-days', '2026-12-14T12:00:00.000Z'),
    ]
    expect(selectEntriesToKeep(entries, NOW).map(e => e.id)).toEqual([
      'now',
      'six-days',
      'seven-days-minus-1ms',
      'seven-days',
    ])
  })

  it('thins automatic entries just older than 7 days to the newest per UTC day', () => {
    const entries = [
      // Exactly 7 days old: kept as recent.
      entry('exactly-7', '2026-12-14T12:00:00.000Z'),
      // Just over 7 days old, same UTC day: only newest survives.
      entry('day-older', '2026-12-14T09:00:00.000Z'),
      entry('day-newest', '2026-12-14T11:00:00.000Z'),
      // Another older day with one entry.
      entry('other-day', '2026-12-10T23:00:00.000Z'),
    ]
    expect(selectEntriesToKeep(entries, NOW).map(e => e.id)).toEqual([
      'exactly-7',
      'day-newest',
      'other-day',
    ])
  })

  it('keeps the newest per day at exactly 37 days and the newest per ISO week older than that', () => {
    // NOW is Monday 2026-12-21T12:00Z. 37 days earlier is Saturday 2026-11-14T12:00Z,
    // in ISO week 2026-W46.
    expect(isoWeekKey(at('2026-11-14T12:00:00.000Z'))).toBe('2026-W46')
    const entries = [
      // Older than 37 days, ISO week 2026-W46: newest weekly entry survives.
      entry('w46-older', '2026-11-10T10:00:00.000Z'),
      entry('w46-oldest-kept', '2026-11-13T23:00:00.000Z'),
      // Exactly 37 days old: still in the daily range, so it loses to a later entry the same day.
      entry('exactly-37', '2026-11-14T12:00:00.000Z'),
      entry('same-day-later', '2026-11-14T13:00:00.000Z'),
      // Next day, still in the daily range.
      entry('next-day', '2026-11-15T08:00:00.000Z'),
      // Older than 37 days, ISO week 2026-W45: only the newest survives.
      entry('w45-older', '2026-11-04T10:00:00.000Z'),
      entry('w45-newer', '2026-11-05T10:00:00.000Z'),
    ]
    expect(selectEntriesToKeep(entries, NOW).map(e => e.id)).toEqual([
      'w46-oldest-kept',
      'same-day-later',
      'next-day',
      'w45-newer',
    ])
  })

  it('places only entries up to exactly 37 days old in the daily bucket', () => {
    const entries = [
      entry('same-day-earlier', '2026-11-14T12:00:00.001Z'),
      entry('exactly-37', '2026-11-14T12:00:00.000Z'),
      entry('exactly-37-minus-1ms', '2026-11-14T11:59:59.999Z'),
    ]
    // The 11:59:59.999 entry is older than 37 days and falls into the weekly bucket,
    // where it is the only entry; the daily bucket keeps 12:00:00.001.
    expect(selectEntriesToKeep(entries, NOW).map(e => e.id)).toEqual([
      'same-day-earlier',
      'exactly-37-minus-1ms',
    ])
  })

  it('groups older entries by ISO week across year boundaries', () => {
    const now = at('2026-03-01T00:00:00.000Z')
    // 2026-01-01 is in ISO week 2026-W01; 2025-12-29 is also 2026-W01.
    expect(isoWeekKey(at('2025-12-29T12:00:00.000Z'))).toBe('2026-W01')
    expect(isoWeekKey(at('2026-01-01T12:00:00.000Z'))).toBe('2026-W01')
    expect(isoWeekKey(at('2026-01-05T12:00:00.000Z'))).toBe('2026-W02')
    const entries = [
      entry('w01-a', '2025-12-29T12:00:00.000Z'),
      entry('w01-b', '2026-01-01T12:00:00.000Z'),
      entry('w02-a', '2026-01-05T12:00:00.000Z'),
      entry('w02-b', '2026-01-06T12:00:00.000Z'),
    ]
    expect(selectEntriesToKeep(entries, now).map(e => e.id)).toEqual(['w01-b', 'w02-b'])
  })

  it('never removes named or sent entries, however old', () => {
    const entries = [
      entry('old-agent', '2024-01-01T10:00:00.000Z'),
      entry('old-agent-newer', '2024-01-01T11:00:00.000Z'),
      entry('old-named', '2024-02-01T10:00:00.000Z', 'named'),
      entry('old-sent', '2024-03-01T10:00:00.000Z', 'sent'),
      entry('old-sent-2', '2024-03-01T11:00:00.000Z', 'sent'),
    ]
    expect(selectEntriesToKeep(entries, NOW).map(e => e.id)).toEqual([
      'old-agent-newer',
      'old-named',
      'old-sent',
      'old-sent-2',
    ])
  })

  it('prunes storage, deletes files and keeps the manifest in sync', async () => {
    const workspace = new MemoryWorkspace()
    const old = at('2024-01-01T10:00:00.000Z')
    const olderSameWeek = at('2024-01-01T11:00:00.000Z')
    const oldNamed = at('2024-02-01T10:00:00.000Z')
    const oldSent = at('2024-03-01T10:00:00.000Z')
    const recent = at('2026-12-20T10:00:00.000Z')

    const removedAgent = await record(workspace, 'agent old', 'agent-edit', old)
    const keptAgent = await record(workspace, 'agent newer', 'agent-edit', olderSameWeek)
    const keptNamed = await record(workspace, 'named old', 'named', oldNamed, { name: 'Signed' })
    const keptSent = await record(workspace, 'sent old', 'sent', oldSent, { note: 'Sent to Stadt Wien' })
    const keptRecent = await record(workspace, 'recent', 'created', recent)

    const result = await pruneEntries(workspace.open(), DOC, NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.kept.map(e => e.id)).toEqual([
      keptAgent!.id,
      keptNamed!.id,
      keptSent!.id,
      keptRecent!.id,
    ])
    expect(result.value.removed.map(e => e.id)).toEqual([removedAgent!.id])

    expect((await entries(workspace)).map(e => e.id)).toEqual([
      keptRecent!.id,
      keptSent!.id,
      keptNamed!.id,
      keptAgent!.id,
    ])

    const paths = await filePaths(workspace)
    for (const kept of [keptAgent!, keptNamed!, keptSent!, keptRecent!]) {
      expect(paths.some(path => path.endsWith(`/${kept.file}`))).toBe(true)
      const read = await readEntry(workspace.open(), DOC, kept.id)
      expect(read.ok).toBe(true)
    }
    expect(paths.some(path => path.endsWith(`/${removedAgent!.file}`))).toBe(false)

    // Every remaining file is still under .wisch/history/.
    for (const path of paths) expect(path.startsWith(`${HISTORY_ROOT}/`)).toBe(true)
  })

  it('pruning a document without history is a no-op', async () => {
    const workspace = new MemoryWorkspace()
    expect(await pruneEntries(workspace.open(), 'none.md', NOW)).toEqual({
      ok: true,
      value: { kept: [], removed: [] },
    })
  })

  it('pruning when nothing is old enough keeps everything', async () => {
    const workspace = new MemoryWorkspace()
    const first = await record(workspace, 'one', 'created', at('2026-12-20T10:00:00.000Z'))
    const second = await record(workspace, 'two', 'export', at('2026-12-20T11:00:00.000Z'))
    const result = await pruneEntries(workspace.open(), DOC, NOW)
    expect(result).toEqual({
      ok: true,
      value: { kept: [first, second], removed: [] },
    })
  })
})

describe('history edge cases', () => {
  it('returns invalid-path for invalid document paths', async () => {
    const workspace = new MemoryWorkspace()
    const bad = '/absolute.md'
    const recorded = await recordEntry(workspace.open(), bad, 'x', { kind: 'created' })
    expect(recorded.ok).toBe(false)
    if (!recorded.ok) expect(recorded.error).toEqual({ code: 'invalid-path', path: bad })

    const listed = await listEntries(workspace.open(), bad)
    expect(listed.ok).toBe(false)
    if (!listed.ok) expect(listed.error).toEqual({ code: 'invalid-path', path: bad })

    const read = await readEntry(workspace.open(), bad, 'x')
    expect(read.ok).toBe(false)
    if (!read.ok) expect(read.error).toEqual({ code: 'invalid-path', path: bad })

    const renamed = await renameDocumentHistory(workspace.open(), bad, 'b.md')
    expect(renamed.ok).toBe(false)
    if (!renamed.ok) expect(renamed.error).toEqual({ code: 'invalid-path', path: bad })

    const pruned = await pruneEntries(workspace.open(), bad, new Date())
    expect(pruned.ok).toBe(false)
    if (!pruned.ok) expect(pruned.error).toEqual({ code: 'invalid-path', path: bad })
  })

  it('normalizes document paths so equivalent spellings share history', async () => {
    const workspace = new MemoryWorkspace()
    const entry = await record(workspace, 'source', 'created', at('2026-12-19T09:00:00.000Z'), {}, './bids//response.md')
    expect(entry).not.toBeNull()
    const listed = await entries(workspace, 'bids/response.md')
    expect(listed.map(item => item.id)).toEqual([entry!.id])
  })

  it('gives same-timestamp entries unique ids and files', async () => {
    const workspace = new MemoryWorkspace()
    const t = at('2026-12-19T09:00:00.000Z')
    const first = await record(workspace, 'one', 'named', t, { name: 'a' })
    const second = await record(workspace, 'two', 'named', t, { name: 'b' })
    expect(first!.id).not.toBe(second!.id)
    expect(first!.file).not.toBe(second!.file)
    expect(second!.id).toBe(`${first!.id}-2`)
    expect(await readEntry(workspace.open(), DOC, first!.id)).toEqual({ ok: true, value: 'one' })
    expect(await readEntry(workspace.open(), DOC, second!.id)).toEqual({ ok: true, value: 'two' })
  })

  it('propagates permission-lost errors', async () => {
    const workspace = new MemoryWorkspace()
    await record(workspace, 'source', 'created', at('2026-12-19T09:00:00.000Z'))
    workspace.revokeAccess()
    const listed = await listEntries(workspace.open(), DOC)
    expect(listed.ok).toBe(false)
    if (!listed.ok) expect(listed.error.code).toBe('permission-lost')
  })

  it('pruneEntries works with a numeric now', async () => {
    const workspace = new MemoryWorkspace()
    const old = await record(workspace, 'old', 'agent-edit', at('2024-01-01T10:00:00.000Z'))
    const oldNewer = await record(workspace, 'old newer', 'agent-edit', at('2024-01-01T11:00:00.000Z'))
    const oldNamed = await record(workspace, 'named', 'named', at('2024-01-02T10:00:00.000Z'), { name: 'x' })
    const result = await pruneEntries(workspace.open(), DOC, at('2026-12-21T12:00:00.000Z').getTime())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.removed.map(e => e.id)).toEqual([old!.id])
    expect((await entries(workspace)).map(e => e.id)).toEqual([oldNamed!.id, oldNewer!.id])
  })
})

describe('history after a failed index write', () => {
  /** A provider whose first write of the history index fails. */
  function failIndexOnce(workspace: MemoryWorkspace) {
    const provider = workspace.open()
    let failed = false
    return {
      ...provider,
      write: (path: string, bytes: Uint8Array, expected?: string | null) => {
        if (path === HISTORY_INDEX_PATH && !failed) {
          failed = true
          return Promise.resolve({ ok: false as const, error: { code: 'permission-lost' as const } })
        }
        return provider.write(path, bytes, expected)
      },
    } as typeof provider
  }

  it('lists the entries again after the next automatic record of the same text', async () => {
    const workspace = new MemoryWorkspace()
    const failing = failIndexOnce(workspace)
    const first = await recordEntry(failing, DOC, '# Draft\n', { kind: 'created', now: at('2026-12-01T09:00:00.000Z') })
    expect(first.ok).toBe(false)
    expect(await entries(workspace)).toEqual([])

    // The next save records the same text: skipped as unchanged, but the mapping is repaired.
    expect(await record(workspace, '# Draft\n', 'export', at('2026-12-01T09:05:00.000Z'))).toBeNull()
    const listed = await entries(workspace)
    expect(listed.map(entry => entry.kind)).toEqual(['created'])
  })

  it('lists the entries again after the next record of different text', async () => {
    const workspace = new MemoryWorkspace()
    const failing = failIndexOnce(workspace)
    await recordEntry(failing, DOC, '# Draft\n', { kind: 'created', now: at('2026-12-01T09:00:00.000Z') })
    await record(workspace, '# Draft 2\n', 'export', at('2026-12-01T09:05:00.000Z'))
    expect((await entries(workspace)).map(entry => entry.kind)).toEqual(['export', 'created'])
  })
})
