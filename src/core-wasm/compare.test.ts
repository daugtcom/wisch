import { describe, expect, it } from 'vitest'
import { MemoryWorkspace } from '../storage/memory'
import { type HistoryEntryKind, recordEntry } from './history'
import { compareEntries, compareSources, latestSentEntry } from './history'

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
) {
  const result = await recordEntry(workspace.open(), path, source, { kind, now, ...extra })
  if (!result.ok) throw new Error(`recordEntry failed: ${result.error.code}`)
  return result.value
}

const FRONT = (fields: Record<string, unknown>) => {
  const lines = Object.entries(fields).map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
  return `---\n${lines.join('\n')}\n---\n# Title\n`
}

describe('compare sources', () => {
  it('detects added, removed and changed fields', async () => {
    const before = `---\ntitle: "Angebot"\nterm_months: 12\n---\n# Angebot\n\nHello world\n`
    const after = `---\ntitle: "Angebot"\nterm_months: 24\nrecipient: "Stadt Wien"\n---\n# Angebot\n\nHello there world\n`

    const result = await compareSources(before, after, DOC)
    expect(result.fieldsUnavailable).toBeUndefined()

    const byPath = Object.fromEntries(result.fields.map(f => [f.path, f]))
    expect(byPath['term_months']).toEqual({
      path: 'term_months',
      kind: 'changed',
      before: 12,
      after: 24,
    })
    expect(byPath['recipient']).toEqual({
      path: 'recipient',
      kind: 'added',
      after: 'Stadt Wien',
    })
  })

  it('reports the deepest nested path, not whole parents', async () => {
    const before = FRONT({ term_months: 12, recipient: { name: 'X' } }) + '# Title\n\nbody\n'
    const after = FRONT({ term_months: 24, recipient: { name: 'Y' } }) + '# Title\n\nbody\n'

    const result = await compareSources(before, after, DOC)
    const byPath = Object.fromEntries(result.fields.map(f => [f.path, f]))
    expect(byPath['recipient.name']).toEqual({
      path: 'recipient.name',
      kind: 'changed',
      before: 'X',
      after: 'Y',
    })
    expect(byPath['recipient']).toBeUndefined()
    expect(result.fields.length).toBe(2)
  })

  it('compares arrays by index', async () => {
    const before = FRONT({ items: [{ unit_price: 10 }] }) + '# Title\n\nbody\n'
    const after = FRONT({ items: [{ unit_price: 15 }] }) + '# Title\n\nbody\n'

    const result = await compareSources(before, after, DOC)
    const byPath = Object.fromEntries(result.fields.map(f => [f.path, f]))
    expect(byPath['items.0.unit_price']).toEqual({
      path: 'items.0.unit_price',
      kind: 'changed',
      before: 10,
      after: 15,
    })
    expect(byPath['items.0']).toBeUndefined()
  })

  it('adds an array element at its index path', async () => {
    const before = FRONT({ items: [] }) + '# Title\n\nbody\n'
    const after = FRONT({ items: [{ unit_price: 99 }] }) + '# Title\n\nbody\n'

    const result = await compareSources(before, after, DOC)
    const byPath = Object.fromEntries(result.fields.map(f => [f.path, f]))
    expect(byPath['items.0.unit_price']).toEqual({
      path: 'items.0.unit_price',
      kind: 'added',
      after: 99,
    })
  })

  it('performs a word-level diff of the bodies', async () => {
    const before = `---\ntitle: A\n---\n# Title\n\nHello world\n`
    const after = `---\ntitle: A\n---\n# Title\n\nHello there world\n`

    const result = await compareSources(before, after, DOC)
    const changed = result.text.filter(c => c.kind !== 'equal')
    expect(changed).toEqual([{ kind: 'added', value: 'there ' }])
    // The body also shows up as equal chunks around it.
    expect(result.text.some(c => c.kind === 'equal' && c.value.includes('Hello '))).toBe(true)
  })

  it('unchanged documents give no changes', async () => {
    const source = `---\ntitle: A\n---\n# Title\n\nbody\n`
    const result = await compareSources(source, source, DOC)
    expect(result.fields).toEqual([])
    // Only an equal chunk, nothing added or removed.
    expect(result.text.filter(c => c.kind !== 'equal')).toEqual([])
    expect(result.text.length).toBe(1)
  })

  it('malformed frontmatter still diffs bodies with fieldsUnavailable', async () => {
    const before = '---\ntitle: "bad [yaml\n---\n# Title\n\nHello world\n'
    const after = '---\ntitle: "good yaml\n---\n# Title\n\nHello there world\n'

    const result = await compareSources(before, after, DOC)
    expect(result.fieldsUnavailable).toBe(true)
    expect(result.fields).toEqual([])
    expect(result.text.some(c => c.kind === 'added' && c.value.includes('there '))).toBe(true)
  })

  it('sorts fields by path', async () => {
    const before = FRONT({ zebra: 1, alpha: 2, term_months: 3 }) + '# Title\n\nbody\n'
    const after = FRONT({ zebra: 9, alpha: 8, term_months: 7 }) + '# Title\n\nbody\n'

    const result = await compareSources(before, after, DOC)
    expect(result.fields.map(f => f.path)).toEqual(['alpha', 'term_months', 'zebra'])
  })
})

describe('compare entries via history API', () => {
  it('compares two recorded entries', async () => {
    const workspace = new MemoryWorkspace()
    const beforeSource = FRONT({ term_months: 12 }) + '# Title\n\nbody v1\n'
    const afterSource = FRONT({ term_months: 24 }) + '# Title\n\nbody v2\n'

    const beforeEntry = await record(workspace, beforeSource, 'created', at('2026-12-21T09:00:00.000Z'))
    const afterEntry = await record(workspace, afterSource, 'agent-edit', at('2026-12-21T10:00:00.000Z'))
    expect(beforeEntry).not.toBeNull()
    expect(afterEntry).not.toBeNull()

    const provider = workspace.open()
    const result = await compareEntries(provider, DOC, beforeEntry!.id, afterEntry!.id)
    const byPath = Object.fromEntries(result.fields.map(f => [f.path, f]))
    expect(byPath['term_months']).toEqual({ path: 'term_months', kind: 'changed', before: 12, after: 24 })
  })

  it('compares an entry with the current source', async () => {
    const workspace = new MemoryWorkspace()
    const beforeSource = FRONT({ term_months: 12 }) + '# Title\n\nbody v1\n'
    const currentSource = FRONT({ term_months: 24 }) + '# Title\n\nbody v2\n'

    const entry = await record(workspace, beforeSource, 'created', at('2026-12-21T09:00:00.000Z'))
    expect(entry).not.toBeNull()

    const provider = workspace.open()
    const result = await compareEntries(provider, DOC, entry!.id, 'current', currentSource)
    const byPath = Object.fromEntries(result.fields.map(f => [f.path, f]))
    expect(byPath['term_months']).toEqual({ path: 'term_months', kind: 'changed', before: 12, after: 24 })
  })
})

describe('latest sent entry', () => {
  it('returns null when there are no sent entries', async () => {
    const workspace = new MemoryWorkspace()
    await record(workspace, '# Title\n', 'created', at('2026-12-21T09:00:00.000Z'))
    await record(workspace, '# Title v2\n', 'agent-edit', at('2026-12-21T10:00:00.000Z'))
    await record(workspace, '# Title v3\n', 'named', at('2026-12-21T11:00:00.000Z'), { name: 'v3' })

    const result = await latestSentEntry(workspace.open(), DOC)
    expect(result).toBeNull()
  })

  it('returns the newest sent entry', async () => {
    const workspace = new MemoryWorkspace()
    const oldSent = await record(
      workspace,
      '# Title v1\n',
      'sent',
      at('2026-12-21T09:00:00.000Z'),
      { note: 'Sent first' },
    )
    const middle = await record(
      workspace,
      '# Title v2\n',
      'agent-edit',
      at('2026-12-21T10:00:00.000Z'),
    )
    const newSent = await record(
      workspace,
      '# Title v3\n',
      'sent',
      at('2026-12-21T11:00:00.000Z'),
      { note: 'Sent again' },
    )
    expect(oldSent).not.toBeNull()
    expect(middle).not.toBeNull()
    expect(newSent).not.toBeNull()

    const latest = await latestSentEntry(workspace.open(), DOC)
    expect(latest?.id).toBe(newSent!.id)
    expect(latest?.kind).toBe('sent')
    expect(latest?.note).toBe('Sent again')
  })

  it('ignores older automatic entries when selecting the newest sent', async () => {
    const workspace = new MemoryWorkspace()
    const oldAgent = await record(
      workspace,
      '# Title old\n',
      'agent-edit',
      at('2026-12-21T11:30:00.000Z'),
    )
    const sent = await record(
      workspace,
      '# Title sent\n',
      'sent',
      at('2026-12-21T09:00:00.000Z'),
      { note: 'Sent' },
    )
    expect(oldAgent).not.toBeNull()
    expect(sent).not.toBeNull()

    const latest = await latestSentEntry(workspace.open(), DOC)
    expect(latest?.id).toBe(sent!.id)
    expect(latest?.kind).toBe('sent')
  })
})
