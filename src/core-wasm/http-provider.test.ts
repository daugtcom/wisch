import { describe, expect, it, vi } from 'vitest'
import { createHttpCore } from './http-provider'
import type { StorageEntry } from '../storage/provider'

interface Call {
  operation: string
  args: unknown[]
  authorization: string | null
  contentType: string | null
}

type Handlers = Record<string, (args: unknown[]) => unknown | Promise<unknown>>

function server(handlers: Handlers) {
  const calls: Call[] = []
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async (url, init) => {
    const operation = url.slice(url.lastIndexOf('/') + 1)
    const args = JSON.parse(String(init.body)) as unknown[]
    const headers = init.headers as Record<string, string>
    calls.push({
      operation,
      args,
      authorization: headers.Authorization ?? null,
      contentType: headers['Content-Type'] ?? null,
    })
    const handler = handlers[operation]
    if (!handler) {
      return new Response(JSON.stringify({ ok: false, error: 'Unknown operation.' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    try {
      return new Response(JSON.stringify({ ok: true, value: await handler(args) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    } catch (error) {
      return new Response(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
  })
  return { calls, fetch, provider: createHttpCore({ base: 'http://local.test', fetch, token: () => 'secret' }) }
}

const THEME = {
  name: 'Classic',
  colors: { text: '#1a1a1a', accent: '#165949', muted: '#526253' },
  fonts: { body: 'Inter', heading: 'Literata' },
  sizes: { body: 11, small: 9, h1: 24, h2: 16, h3: 13 },
  spacing: { paragraph: 3, margin: { top: 22, right: 22, bottom: 22, left: 22 } },
}

function staticHandlers(): Handlers {
  return {
    builtin_theme_ids: () => ['classic', 'modern'],
    builtin_theme: args => (args[0] === 'modern' ? { ...THEME, name: 'Modern' } : THEME),
    builtin_layout_ids: () => ['plain', 'letter'],
    builtin_layout_source: args => (args[0] === 'letter' ? '#set page()' : '// plain'),
    paper_formats: () => ['a4', 'letter'],
    default_paper_format: () => 'a4',
    default_theme: () => THEME,
    agentsMdPath: () => 'AGENTS.md',
    agentsMdMarker: () => '<!-- marker -->',
    agentsFormatGuide: () => '# Format guide',
  }
}

describe('the HTTP core provider', () => {
  it('authenticates with the session token and sends positional JSON arguments', async () => {
    const { calls, provider } = server({
      markdown_to_html: args => `<h1>${String(args[0])}</h1>`,
    })
    const html = await provider.core.markdownToHtml('# Hi')
    expect(html).toBe('<h1># Hi</h1>')
    expect(calls).toEqual([{
      operation: 'markdown_to_html',
      args: ['# Hi'],
      authorization: 'Bearer secret',
      contentType: 'application/json',
    }])
    expect(provider.core.synchronous).toBe(false)
  })

  it('prefetches static lookups once and answers them synchronously', async () => {
    const { calls, provider } = server(staticHandlers())
    await provider.prefetchStatic()
    const before = calls.length

    expect(provider.core.builtinThemeIds()).toEqual(['classic', 'modern'])
    expect(provider.core.builtinTheme('modern')?.name).toBe('Modern')
    expect(provider.core.builtinTheme('modern')?.name).toBe('Modern')
    expect(provider.core.builtinTheme('missing')).toBeNull()
    expect(provider.core.isBuiltinTheme('classic')).toBe(true)
    expect(provider.core.isBuiltinTheme('missing')).toBe(false)
    expect(provider.core.builtinLayoutIds()).toEqual(['plain', 'letter'])
    expect(provider.core.builtinLayoutSource('letter')).toBe('#set page()')
    expect(provider.core.builtinLayoutSource('missing')).toBeNull()
    expect(provider.core.paperFormats()).toEqual(['a4', 'letter'])
    expect(provider.core.defaultPaperFormat()).toBe('a4')
    expect(provider.core.isPaperFormat('a4')).toBe(true)
    expect(provider.core.isPaperFormat('tabloid')).toBe(false)
    expect(provider.core.defaultTheme().name).toBe('Classic')
    expect(provider.core.agentsMdPath()).toBe('AGENTS.md')
    expect(provider.core.agentsMdMarker()).toBe('<!-- marker -->')
    expect(provider.core.agentsFormatGuide()).toBe('# Format guide')
    // Static calls made no further requests.
    expect(calls).toHaveLength(before)
    // Returned arrays and objects are copies.
    provider.core.builtinThemeIds().push('modern')
    provider.core.builtinLayoutIds().push('letter')
    ;(provider.core.builtinTheme('classic') as { name: string }).name = 'Changed'
    expect(provider.core.builtinThemeIds()).toEqual(['classic', 'modern'])
    expect(provider.core.builtinTheme('classic')?.name).toBe('Classic')
  })

  it('maps frontmatter edits, explicit nulls, omissions and errors', async () => {
    const { calls, provider } = server({
      set_frontmatter_field: args => ({ source: `${args[0]}|${args.length}`, changed: true }),
      replace_frontmatter: args => ({ source: args[1], changed: true }),
      parse_theme: () => ({ theme: THEME, diagnostics: [] }),
      validate_profile: () => [{
        severity: 'error', code: 'invalid-iban', message: 'Invalid IBAN: bad', path: 'iban',
      }],
    })

    expect(await provider.core.setFieldValue('s', ['title'], { value: 'X' })).toEqual({
      source: 's|3', changed: true,
    })
    expect(await provider.core.setFieldValue('s', ['title'], { value: null })).toEqual({
      source: 's|3', changed: true,
    })
    expect(await provider.core.setFieldValue('s', ['title'], { remove: true })).toEqual({
      source: 's|2', changed: true,
    })
    expect(calls.slice(-3).map(call => call.args)).toEqual([
      ['s', ['title'], 'X'],
      ['s', ['title'], null],
      ['s', ['title']],
    ])
    expect(await provider.core.setFieldValue('\uD800', ['title'], { value: 'X' })).toEqual({
      source: '\uD800', changed: false, error: 'Source contains an unpaired surrogate',
    })
    expect(await provider.core.setFieldValue('s', ['title'], { value: undefined })).toEqual({
      source: 's', changed: false, error: 'Expected a JSON value',
    })

    expect(await provider.core.replaceFrontmatterText('s', 'title: X')).toEqual({ source: 'title: X', changed: true })
    expect(calls.at(-1)?.args).toEqual(['s', 'title: X'])
    expect(await provider.core.replaceFrontmatterText('s', '\uD800')).toEqual({
      source: 's', changed: false, error: 'Source contains an unpaired surrogate',
    })

    expect((await provider.core.parseTheme({ name: 'X' })).theme.name).toBe('Classic')
    expect(calls.at(-1)?.args).toEqual([{ name: 'X' }])

    expect(await provider.core.validateProfile({ iban: 'bad' })).toEqual([{
      severity: 'error', code: 'invalid-iban', message: 'Invalid IBAN: bad', path: 'iban',
    }])
    expect(calls.at(-1)?.args).toEqual([{ iban: 'bad' }])
  })

  it('maps history, template, move and agent operations to their argument shapes', async () => {
    const { calls, provider } = server({
      history_entries: () => ({ need: '.wisch/history/index.json' }),
      pruneEntries: () => ({ actions: [], result: { kept: [], removed: [] } }),
      restoreField: () => ({ actions: [], result: { corrupt: 'bad' } }),
      recordEntry: () => ({ actions: [], result: { ok: true, value: null } }),
      moveDocument: () => ({ actions: [], result: { ok: true, value: { changed: [], diagnostics: [] } } }),
      renameEntity: () => ({ actions: [], result: { ok: true, value: { changed: [], diagnostics: [] } } }),
      agentCommand: () => ({ actions: [], result: { ok: false, error: { code: 'not-found' } } }),
      collectCopyForAiText: () => ({ actions: [], result: 'text' }),
      agentsMdContent: args => (args.length === 0 ? 'default' : `custom:${String(args[0])}`),
      writeAgentsMd: () => ({ actions: [], result: { status: 'written' } }),
      set_template_field: () => { throw new Error('bad template id') },
      remove_template_field: () => 'removed',
    })
    const files = { 'a.md': { text: '# A', tag: 't1' } }
    const entries: StorageEntry[] = [{ kind: 'file', path: 'a.md', size: 1, versionTag: 't1' }]

    await provider.core.historyEntries('doc.md', { '.wisch/history/x': '# hi' })
    expect(calls.at(-1)?.args).toEqual(['doc.md', { '.wisch/history/x': '# hi' }])
    await provider.core.pruneEntries('doc.md', '2026-01-01T00:00:00.000Z', files)
    expect(calls.at(-1)?.args).toEqual(['doc.md', { now: '2026-01-01T00:00:00.000Z' }, files])
    await provider.core.restoreField('doc.md', 'e1', 'title', 't1', '2026-01-01T00:00:00.000Z', files)
    expect(calls.at(-1)?.args).toEqual(['doc.md', 'e1', {
      field: 'title', expected: 't1', now: '2026-01-01T00:00:00.000Z',
    }, files])
    await provider.core.recordEntry('doc.md', '# A', { kind: 'created', now: '2026-01-01T00:00:00.000Z' }, files)
    expect(calls.at(-1)?.args).toEqual(['doc.md', '# A', { kind: 'created', now: '2026-01-01T00:00:00.000Z' }, files])
    const moveOptions = { expectedVersionTag: 't1', moveOwnMedia: true, updateReferences: false }
    await provider.core.moveDocument('a.md', 'b.md', moveOptions, entries, files)
    expect(calls.at(-1)?.args).toEqual(['a.md', 'b.md', moveOptions, entries, files])
    await provider.core.renameEntity('theme', 'old', 'new', true, entries, files)
    expect(calls.at(-1)?.args).toEqual(['theme', 'old', 'new', true, entries, files])
    await provider.core.agentCommand('read_file', undefined, {
      browserLocale: 'en', now: '2026-01-01T00:00:00.000Z', today: '2026-01-01',
    }, entries, files)
    expect(calls.at(-1)?.args[1]).toBeNull()
    await provider.core.collectCopyForAiText([{ kind: 'document', path: 'doc.md' }], 'doc.md', '# A', files)
    expect(calls.at(-1)?.args).toEqual([[{ kind: 'document', path: 'doc.md' }], 'doc.md', '# A', files])
    expect(await provider.core.agentsMdContent()).toBe('default')
    expect(calls.at(-1)?.args).toEqual([])
    expect(await provider.core.agentsMdContent('X')).toBe('custom:X')
    expect(calls.at(-1)?.args).toEqual(['X'])
    await expect(provider.core.setTemplateField('Body', 'bad id')).rejects.toThrow('bad template id')
    expect(await provider.core.removeTemplateField('Body')).toBe('removed')
  })

  it('runs the workspace index on a server handle and drops it once', async () => {
    const calls: Call[] = []
    let handle = 0
    const serverOps: Handlers = {
      'index.create': () => 7,
      'index.load': () => null,
      'index.setSettings': () => null,
      'index.apply': () => true,
      'index.snapshot': () => ({ files: [], directories: ['docs'], settings: null, diagnostics: [] }),
      'index.resolve': args => ({ kind: 'profile', id: String(args[2]), path: `profiles/${String(args[2])}.json` }),
      'index.drop': () => null,
      builtin_theme_ids: () => [], builtin_layout_ids: () => [], paper_formats: () => ['a4'],
      default_paper_format: () => 'a4', default_theme: () => THEME,
      agentsMdPath: () => 'AGENTS.md', agentsMdMarker: () => '', agentsFormatGuide: () => '',
    }
    handle = 7
    const fake = server(serverOps)
    calls.push(...fake.calls)
    const state = await fake.provider.core.createWorkspaceIndexState()
    await state.load([{ kind: 'directory', path: 'docs' }])
    await state.setSettings('{"theme":"modern"}')
    expect(await state.apply([{ type: 'created', path: 'docs/a.md', versionTag: 't1' }])).toBe(true)
    expect(await state.snapshot()).toMatchObject({ directories: ['docs'] })
    expect(await state.resolve('profile', 'daugt')).toEqual({ kind: 'profile', id: 'daugt', path: 'profiles/daugt.json' })
    await state.dispose?.()
    await state.dispose?.()
    const operations = fake.calls.map(call => [call.operation, call.args])
    expect(operations).toEqual([
      ['index.create', []],
      ['index.load', [handle, [{ kind: 'directory', path: 'docs' }]]],
      ['index.setSettings', [handle, '{"theme":"modern"}']],
      ['index.apply', [handle, [{ type: 'created', path: 'docs/a.md', versionTag: 't1' }]]],
      ['index.snapshot', [handle]],
      ['index.resolve', [handle, 'profile', 'daugt']],
      ['index.drop', [handle]],
    ])
  })

  it('runs the document tracker on a server handle, duplicates it and frees idempotently', async () => {
    const fake = server({
      'tracker.create': () => 11,
      'tracker.path': () => 'doc.md',
      'tracker.baseVersionTag': () => 't1',
      'tracker.savedSource': () => '# Hi',
      'tracker.isDirty': () => false,
      'tracker.edit': () => null,
      'tracker.confirmTag': () => null,
      'tracker.duplicate': () => 12,
      'tracker.apply': () => ({ need: 'other.md' }),
      'tracker.save': () => ({ actions: [], result: { kind: 'saved', versionTag: { kind: 'action', index: 0 } } }),
      'tracker.resolveConflict': () => ({ actions: [], result: { kind: 'resolved', source: '# Hi', versionTag: { kind: 'any' } } }),
      'tracker.free': () => null,
    })
    const state = await fake.provider.core.createDocumentTracker('doc.md', { text: '# Hi', tag: 't1' })
    expect(await state.path()).toBe('doc.md')
    expect(await state.baseVersionTag()).toBe('t1')
    expect(await state.savedSource()).toBe('# Hi')
    expect(await state.isDirty()).toBe(false)
    await state.edit('# Changed')
    await state.confirmTag('t2')
    expect(await state.apply(
      [{ type: 'created', path: 'other.md', versionTag: 'x' }],
      { 'other.md': { text: 'other', tag: 'x' } },
    )).toEqual({ need: 'other.md' })
    expect(await state.save('# Next', { 'doc.md': { text: '', tag: 't2' } })).toMatchObject({ result: { kind: 'saved' } })
    expect(await state.resolveConflict('keep-mine', '# Next', { 'doc.md': { text: 'x', tag: 'y' } }))
      .toMatchObject({ result: { kind: 'resolved' } })
    const copy = await state.duplicate()
    await copy.free()
    await copy.free()
    await state.free()
    await state.free()

    expect(fake.calls.map(call => [call.operation, call.args[0]])).toEqual([
      ['tracker.create', 'doc.md'],
      ['tracker.path', 11],
      ['tracker.baseVersionTag', 11],
      ['tracker.savedSource', 11],
      ['tracker.isDirty', 11],
      ['tracker.edit', 11],
      ['tracker.confirmTag', 11],
      ['tracker.apply', 11],
      ['tracker.save', 11],
      ['tracker.resolveConflict', 11],
      ['tracker.duplicate', 11],
      ['tracker.free', 12],
      ['tracker.free', 11],
    ])
    expect(fake.calls.find(call => call.operation === 'tracker.create')?.args)
      .toEqual(['doc.md', { text: '# Hi', tag: 't1' }])
  })

  it('reports an operation error to the caller', async () => {
    const { provider } = server({
      builtin_theme_ids: () => [], builtin_layout_ids: () => [], paper_formats: () => ['a4'],
      default_paper_format: () => 'a4', default_theme: () => THEME,
      agentsMdPath: () => 'AGENTS.md', agentsMdMarker: () => '', agentsFormatGuide: () => '',
    })
    await expect(provider.core.classifyFile('a.md')).rejects.toThrow('Unknown operation.')
  })
})
