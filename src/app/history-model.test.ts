import { describe, expect, it } from 'vitest'
import { compareSources } from '../core-wasm/history'
import {
  buildDiffView,
  diffFieldView,
  formatFieldValue,
  formatHistoryTime,
  historyEntryDetail,
  historyEntryLabel,
  historyKindLabel,
  toggleTextSelection,
} from './history-model'

describe('history labels', () => {
  it('names every entry kind', () => {
    expect(historyKindLabel('created')).toBe('Created')
    expect(historyKindLabel('agent-edit')).toBe('Agent edit')
    expect(historyKindLabel('export')).toBe('Export')
    expect(historyKindLabel('idle')).toBe('Idle save')
    expect(historyKindLabel('named')).toBe('Named')
    expect(historyKindLabel('sent')).toBe('Sent')
  })

  it('prefers the name, then the note, then the kind label', () => {
    expect(historyEntryLabel({ kind: 'named', name: 'v1' })).toBe('v1')
    expect(historyEntryLabel({ kind: 'sent', name: 'Sent to Stadt Wien' })).toBe('Sent to Stadt Wien')
    expect(historyEntryLabel({ kind: 'sent', note: 'Sent to Stadt Wien' })).toBe('Sent to Stadt Wien')
    expect(historyEntryLabel({ kind: 'named', name: '  ' })).toBe('Named')
    expect(historyEntryLabel({ kind: 'created' })).toBe('Created')
    expect(historyEntryDetail({ name: 'Sent 2026-12-19', note: 'Sent 2026-12-19' })).toBeUndefined()
    expect(historyEntryDetail({ name: 'Sent 2026-12-19', note: 'By post' })).toBe('By post')
  })
})

describe('history time', () => {
  const now = new Date(2026, 11, 21, 15, 30)

  it('formats today, yesterday and older entries in local time', () => {
    expect(formatHistoryTime(new Date(2026, 11, 21, 9, 5).toISOString(), now)).toBe('Today 09:05')
    expect(formatHistoryTime(new Date(2026, 11, 20, 23, 59).toISOString(), now)).toBe('Yesterday 23:59')
    expect(formatHistoryTime(new Date(2026, 11, 19, 8, 0).toISOString(), now)).toBe('2026-12-19 08:00')
    expect(formatHistoryTime(new Date(2026, 0, 2, 14, 7).toISOString(), now)).toBe('2026-01-02 14:07')
  })

  it('leaves unparseable timestamps alone', () => {
    expect(formatHistoryTime('not a date', now)).toBe('not a date')
  })
})

describe('field change rows', () => {
  it('formats values and the path: before → after row', () => {
    expect(formatFieldValue(undefined)).toBe('—')
    expect(formatFieldValue('Stadt Wien')).toBe('Stadt Wien')
    expect(formatFieldValue('')).toBe('""')
    expect(formatFieldValue(12)).toBe('12')
    expect(formatFieldValue(false)).toBe('false')
    expect(formatFieldValue([1, 2])).toBe('[1,2]')
    expect(diffFieldView({ path: 'term_months', kind: 'changed', before: 12, after: 24 }).text).toBe('term_months: 12 → 24')
    expect(diffFieldView({ path: 'recipient.name', kind: 'added', after: 'Stadt Wien' }).text).toBe('recipient.name: — → Stadt Wien')
    expect(diffFieldView({ path: 'old', kind: 'removed', before: 'x' }).text).toBe('old: x → —')
  })
})

describe('diff view', () => {
  const before = '---\ntitle: Offer\nterm_months: 12\n---\n# Offer\n\nHello world\n'
  const after = '---\ntitle: Offer\ntheme: modern\nterm_months: 24\n---\n# Offer\n\nHello there world\n'

  it('lists changed fields first and keeps word-diff indexes aligned with the compare result', async () => {
    const result = await compareSources(before, after, 'offer.md')
    const view = buildDiffView(result)
    expect(view.fieldsUnavailable).toBe(false)
    expect(view.fields.map(field => field.text)).toEqual([
      'term_months: 12 → 24',
      'theme: — → modern',
    ])
    expect(view.segments.map(segment => segment.index)).toEqual(result.text.map((_, index) => index))
    const changed = view.segments.filter(segment => segment.changed)
    expect(changed.length).toBeGreaterThan(0)
    expect(changed.every(segment => segment.changeNumber !== undefined)).toBe(true)
    expect(view.changedIndexes).toEqual(
      result.text.flatMap((change, index) => change.kind === 'equal' ? [] : [index]),
    )
    const restoredText = view.segments
      .filter(segment => segment.kind !== 'added')
      .map(segment => segment.value)
      .join('')
    expect(restoredText).toContain('Hello world')
    expect(view.hasChanges).toBe(true)
  })

  it('reports unchanged documents and unavailable fields', async () => {
    const same = buildDiffView(await compareSources(before, before, 'offer.md'))
    expect(same.hasChanges).toBe(false)
    expect(same.changedIndexes).toEqual([])
    const broken = buildDiffView(await compareSources('---\ntitle: : bad\n---\nBody\n', before, 'offer.md'))
    expect(broken.fieldsUnavailable).toBe(true)
    expect(broken.fields).toEqual([])
  })

  it('toggles a text change selection without duplicates', () => {
    expect(toggleTextSelection([], 3)).toEqual([3])
    expect(toggleTextSelection([3, 1], 2)).toEqual([1, 2, 3])
    expect(toggleTextSelection([1, 2, 3], 2)).toEqual([1, 3])
  })
})
