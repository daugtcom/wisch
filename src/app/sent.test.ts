import { describe, expect, it, vi } from 'vitest'
import { listEntries, readEntry, compareEntries, latestSentEntry } from '../core-wasm/history'
import type { Analysis, EngineWorkspace } from '../render/engine/workspace'
import { MemoryWorkspace } from '../storage/memory'
import {
  applySentDate,
  isSentDate,
  localDateString,
  markSent,
  renderSentPdf,
  saveSentPdf,
  sentEntryDate,
  sentEntryFields,
  sentFileName,
  sentStatusLabel,
} from './sent'

const DOC = 'bids/2026/response.md'
const SOURCE = '---\ntitle: Offer\n---\n# Offer\n\nHello there.\n'

const text = (bytes: Uint8Array | undefined) => bytes === undefined ? '' : new TextDecoder().decode(bytes)

describe('sent helpers', () => {
  it('changes only the sent date, preserving comments, key order and body', async () => {
    const source = '---\ntitle: Offer\n# Agreed date\ndate: 2026-01-01 # keep\nclient: Alex\n---\n{{ currentDate }}'
    expect(await applySentDate(source, '2026-12-19')).toEqual({
      ok: true, source: source.replace('2026-01-01', '2026-12-19'),
    })
    expect(await applySentDate('# Offer', '2026-12-19')).toEqual({ ok: true, source: '---\ndate: 2026-12-19\n---\n# Offer' })
    expect((await applySentDate('---\ntitle: unclosed', '2026-12-19')).ok).toBe(false)
    expect((await applySentDate(source, '2026-02-30')).ok).toBe(false)
  })

  it('builds the PDF name next to the document with collision suffixes', () => {
    expect(sentFileName('response.md', '2026-12-19')).toBe('response.2026-12-19.pdf')
    expect(sentFileName('bids/2026/response.md', '2026-12-19')).toBe('bids/2026/response.2026-12-19.pdf')
    expect(sentFileName('bids/2026/response.md', '2026-12-19', 1)).toBe('bids/2026/response.2026-12-19.pdf')
    expect(sentFileName('bids/2026/response.md', '2026-12-19', 2)).toBe('bids/2026/response.2026-12-19-2.pdf')
    expect(sentFileName('Offer.MD', '2026-01-02', 3)).toBe('Offer.2026-01-02-3.pdf')
    expect(sentFileName('empty.md', '2026-01-02')).toBe('empty.2026-01-02.pdf')
  })

  it('formats local dates and validates calendar dates', async () => {
    expect(localDateString(new Date(2026, 11, 19, 15, 4, 5))).toBe('2026-12-19')
    expect(await isSentDate('2026-12-19')).toBe(true)
    expect(await isSentDate('2026-02-30')).toBe(false)
    expect(await isSentDate('2026-13-01')).toBe(false)
    expect(await isSentDate('19.12.2026')).toBe(false)
  })

  it('builds sent entry fields with the note as name or a date fallback', async () => {
    const now = new Date(2026, 11, 21, 10, 30, 15, 250)
    const withNote = await sentEntryFields('  Sent to Stadt Wien  ', '2026-12-19', now)
    expect(withNote.name).toBe('Sent to Stadt Wien')
    expect(withNote.note).toBe('Sent to Stadt Wien')
    expect(localDateString(withNote.now)).toBe('2026-12-19')
    expect(withNote.now.getHours()).toBe(10)
    expect(withNote.now.getMinutes()).toBe(30)

    const withoutNote = await sentEntryFields('   ', '2026-12-19', now)
    expect(withoutNote.name).toBe('Sent 2026-12-19')
    expect(withoutNote.note).toBeUndefined()

    await expect(sentEntryFields('', '2026-02-30', now)).rejects.toThrow('Choose a valid date.')
  })

  it('labels the latest sent entry as "Sent <date>" in local time', () => {
    const entry = { createdAt: new Date(2026, 11, 19, 15, 0, 0).toISOString() }
    expect(sentEntryDate(entry)).toBe('2026-12-19')
    expect(sentStatusLabel(entry)).toBe('Sent 2026-12-19')
    expect(sentStatusLabel({ createdAt: 'not a date' })).toBe('Sent')
  })
})

describe('saving the sent PDF next to the document', () => {
  it('writes to the document folder and never overwrites an existing file', async () => {
    const existing = 'not ours'
    const workspace = new MemoryWorkspace({ 'bids/2026/response.2026-12-19.pdf': existing })
    const provider = workspace.open()

    const firstPdf = new TextEncoder().encode('%PDF-1.7 first')
    const first = await saveSentPdf(provider, DOC, '2026-12-19', firstPdf)
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.value.path).toBe('bids/2026/response.2026-12-19-2.pdf')

    const secondPdf = new TextEncoder().encode('%PDF-1.7 second')
    const second = await saveSentPdf(provider, DOC, '2026-12-19', secondPdf)
    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.value.path).toBe('bids/2026/response.2026-12-19-3.pdf')

    const original = await provider.read('bids/2026/response.2026-12-19.pdf')
    expect(original.ok && text(original.value.bytes)).toBe(existing)
    const saved = await provider.read(first.value.path)
    expect(saved.ok && text(saved.value.bytes)).toBe('%PDF-1.7 first')
  })

  it('uses the plain name when nothing is there yet', async () => {
    const workspace = new MemoryWorkspace({ 'response.md': '# Response\n' })
    const provider = workspace.open()
    const result = await saveSentPdf(provider, 'response.md', '2026-12-19', new TextEncoder().encode('%PDF'))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.path).toBe('response.2026-12-19.pdf')
  })

  it('reports lost access', async () => {
    const workspace = new MemoryWorkspace({ 'response.md': '# Response\n' })
    const provider = workspace.open()
    workspace.revokeAccess()
    const result = await saveSentPdf(provider, 'response.md', '2026-12-19', new TextEncoder().encode('%PDF'))
    expect(result).toEqual({ ok: false, error: { code: 'permission-lost' } })
  })
})

describe('markSent', () => {
  it('records a kept sent entry and saves the PDF next to the document, not in history', async () => {
    const dated = await applySentDate(SOURCE, '2026-12-19')
    if (!dated.ok) throw new Error(dated.message)
    const workspace = new MemoryWorkspace({ [DOC]: dated.source })
    const provider = workspace.open()
    const pdf = new TextEncoder().encode('%PDF-1.7 sent')

    const result = await markSent({
      provider,
      path: DOC,
      source: dated.source,
      note: 'Sent to Stadt Wien',
      date: '2026-12-19',
      pdf,
      now: new Date(2026, 11, 21, 10, 30, 0),
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entry).toMatchObject({
      kind: 'sent',
      name: 'Sent to Stadt Wien',
      note: 'Sent to Stadt Wien',
    })
    expect(sentEntryDate(result.entry)).toBe('2026-12-19')
    expect(result.pdfPath).toBe('bids/2026/response.2026-12-19.pdf')

    const savedPdf = await provider.read('bids/2026/response.2026-12-19.pdf')
    expect(savedPdf.ok && savedPdf.value.bytes).toEqual(pdf)

    // History keeps the exact source only; the PDF lives next to the document.
    const entries = await listEntries(provider, DOC)
    expect(entries.ok).toBe(true)
    if (!entries.ok) return
    expect(entries.value).toHaveLength(1)
    expect(entries.value[0]).toMatchObject({ id: result.entry.id, kind: 'sent' })
    const entrySource = await readEntry(provider, DOC, result.entry.id)
    expect(entrySource).toEqual({ ok: true, value: dated.source })
    expect(dated.source).toContain('date: 2026-12-19')

    const listed = await provider.list()
    const historyFiles = listed.ok
      ? listed.value.filter(entry => entry.kind === 'file' && entry.path.startsWith('.wisch/history/')).map(entry => entry.path)
      : []
    expect(historyFiles.length).toBeGreaterThan(0)
    expect(historyFiles.every(path => !path.endsWith('.pdf'))).toBe(true)
  })

  it('falls back to "Sent <date>" without a note and skips the PDF when none is given', async () => {
    const workspace = new MemoryWorkspace({ [DOC]: SOURCE })
    const provider = workspace.open()
    const result = await markSent({
      provider,
      path: DOC,
      source: SOURCE,
      note: '   ',
      date: '2026-12-19',
      now: new Date(2026, 11, 21, 10, 30, 0),
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entry.name).toBe('Sent 2026-12-19')
    expect(result.entry.note).toBeUndefined()
    expect(result.pdfPath).toBeUndefined()
    const listed = await provider.list()
    expect(listed.ok && listed.value.some(entry => entry.path.endsWith('.pdf'))).toBe(false)
  })

  it('does not overwrite an existing PDF and keeps the history entry', async () => {
    const existing = 'previous export'
    const workspace = new MemoryWorkspace({
      [DOC]: SOURCE,
      'bids/2026/response.2026-12-19.pdf': existing,
    })
    const provider = workspace.open()
    const result = await markSent({
      provider,
      path: DOC,
      source: SOURCE,
      note: 'Sent again',
      date: '2026-12-19',
      pdf: new TextEncoder().encode('%PDF-1.7 new'),
      now: new Date(2026, 11, 21, 11, 0, 0),
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.pdfPath).toBe('bids/2026/response.2026-12-19-2.pdf')
    const original = await provider.read('bids/2026/response.2026-12-19.pdf')
    expect(original.ok && text(original.value.bytes)).toBe(existing)
    const entries = await listEntries(provider, DOC)
    expect(entries.ok && entries.value).toHaveLength(1)
  })

  it('rejects an invalid date without recording anything', async () => {
    const workspace = new MemoryWorkspace({ [DOC]: SOURCE })
    const provider = workspace.open()
    const result = await markSent({
      provider,
      path: DOC,
      source: SOURCE,
      note: '',
      date: '2026-02-30',
    })
    expect(result).toEqual({ ok: false, message: 'Choose a valid date.' })
    const entries = await listEntries(provider, DOC)
    expect(entries.ok && entries.value).toEqual([])
  })

  it('feeds "Since sent" comparisons and the latest sent entry', async () => {
    const workspace = new MemoryWorkspace({ [DOC]: SOURCE })
    const provider = workspace.open()
    const first = await markSent({
      provider,
      path: DOC,
      source: SOURCE,
      note: 'Sent to Stadt Wien',
      date: '2026-12-19',
      now: new Date(2026, 11, 19, 9, 0, 0),
    })
    expect(first.ok).toBe(true)
    if (!first.ok) return

    const latest = await latestSentEntry(provider, DOC)
    expect(latest).toEqual(first.entry)

    const changed = SOURCE.replace('Hello there.', 'Hello there, again.')
    const comparison = await compareEntries(provider, DOC, first.entry.id, 'current', changed)
    expect(comparison.text.some(change => change.kind === 'added' && change.value.includes('again'))).toBe(true)

    const second = await markSent({
      provider,
      path: DOC,
      source: changed,
      note: 'Sent again',
      date: '2026-12-20',
      now: new Date(2026, 11, 20, 9, 0, 0),
    })
    expect(second.ok).toBe(true)
    if (!second.ok) return
    const newest = await latestSentEntry(provider, DOC)
    expect(newest?.id).toBe(second.entry.id)
    const olderSource = await readEntry(provider, DOC, first.entry.id)
    expect(olderSource).toEqual({ ok: true, value: SOURCE })
  })
})

describe('renderSentPdf', () => {
  const request = { path: 'letter.md', source: '# Letter', locale: 'en' }
  const bytes = (value: string) => new TextEncoder().encode(value)
  const analysis = (changes: Partial<Analysis> = {}): Analysis => ({
    ...request, today: '2026-12-19', paths: ['letter.md'], files: new Map([['themes/own/theme.json', bytes('{}')]]),
    diagnostics: [], blocking: [], canExport: true, body: '', bodyStartLine: 1, markdown: '', lineMap: {},
    layout: { declaration: { fields: {}, profile: {} } },
    settings: { profile: null, theme: 'own', layout: 'plain', locale: 'en', paper: 'a4' },
    ...changes,
  })

  function engine(current: Analysis) {
    return {
      analyze: vi.fn<EngineWorkspace['analyze']>(async () => current),
      render: vi.fn<EngineWorkspace['render']>(async () => ({ pdf: bytes('new'), pageCount: 1 })),
    }
  }

  it('saves the preview\'s bytes when nothing changed since it was made', async () => {
    const fake = engine(analysis())
    const shown = { analysis: analysis(), pdf: bytes('shown') }

    await expect(renderSentPdf(fake, request, shown)).resolves.toEqual({ ok: true, pdf: shown.pdf })
    expect(fake.analyze).toHaveBeenCalledWith(request, { keep: true })
    expect(fake.render).not.toHaveBeenCalled()
  })

  it.each([
    ['the text', { source: '# Older' }],
    ['a theme file', { files: new Map([['themes/own/theme.json', bytes('{"name":"Old"}')]]) }],
    ['the list of files', { paths: [] }],
  ])('renders again when %s changed since the preview', async (_, older) => {
    const fake = engine(analysis())

    const result = await renderSentPdf(fake, request, { analysis: analysis(older), pdf: bytes('shown') })

    expect(result).toEqual({ ok: true, pdf: bytes('new') })
    expect(fake.render).toHaveBeenCalledWith(analysis(), { keep: true })
  })

  it('blocks when diagnostics block export and explains why', async () => {
    const problem = { severity: 'error' as const, code: 'missing-field', message: 'Fill it.', source: 'layout' as const }
    const fake = engine(analysis({ canExport: false, blocking: [problem, problem] }))

    const result = await renderSentPdf(fake, request, { analysis: analysis(), pdf: bytes('shown') })

    expect(result).toEqual({ ok: false, message: 'The PDF cannot be saved while 2 problems block export.' })
    expect(fake.render).not.toHaveBeenCalled()
  })

  it('reports why typesetting failed', async () => {
    const fake = engine(analysis())
    fake.render.mockRejectedValue(new Error('unknown variable'))

    await expect(renderSentPdf(fake, request)).resolves.toEqual({ ok: false, message: 'unknown variable' })
  })
})
