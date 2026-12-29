/**
 * The index on wisch-core against the TypeScript index it replaced: the same
 * changes to the same workspaces must give the same snapshots.
 * `workspace.parity.json` holds what the TypeScript index answered, recorded
 * while this test still ran both side by side (commit a48b55c).
 */
import { describe, expect, it } from 'vitest'
import { MemoryWorkspace } from '../storage/memory'
import { createWorkspaceIndex, type WorkspaceIndex } from './workspace'
import expected from './workspace.parity.json'
import { sync } from './test-sync'

const flush = () => new Promise(resolve => setTimeout(resolve, 0))
const bytes = (text: string) => new TextEncoder().encode(text)

const PATHS = [
  'wisch.json', 'profiles/daugt.json', 'profiles/daugt-gmbh.json', 'profiles/Daugt.json', 'profiles/müller.json', 'profiles/.json',
  'themes/daugt/theme.json', 'themes/daugt/logo.png', 'themes/plain/theme.json', 'layouts/plain.typ', 'layouts/tender-response.typ',
  'templates/nda.md', 'templates/contracts/nda.md', 'templates/.md', 'bids/2026/response.md', 'bids/2026/site-plan.png',
  'Angebot Müller.md', 'angebot muller.md', 'Zebra.md', 'apple.md', 'Äpfel.md', 'a_b.md', 'a-b.md', 'a b.md', 'a.b.md', 'ab.md',
  'file (2).md', 'file 10.md', 'file 2.md', '€.md', '£.md', '日本.md', '.env', '.wisch/history/index.json',
  'node_modules/pkg/index.js', 'bids/.tmp/draft.md', 'notes/README.MD', 'x.typ', 'layouts/sub/y.typ', 'ß.md', 'ss.md', 'sz.md',
]

const SETTINGS = [
  '{}', '{"profile":"daugt","theme":"plain","layout":"letter","locale":"de-AT","paper":"letter"}', '{"profile":null}',
  '{"profile":1}', '{"theme":""}', '{"layout":false,"theme":"x"}', '{"paper":"tabloid"}', '{"locale":"not a locale"}',
  '{"locale":""}', '{"locale":"en"}', '[1]', 'null', '"x"', '{not json', '', '\uFEFF{"theme":"bom"}', '{"other":true}',
]

const NAMES = ['', 'daugt', 'Daugt', 'daug', 'daugt-gmbh-holding', 'muller', 'müllr', 'plain', 'plian', 'nda', 'contracts/nd', 'tender', 'zzzzzzzz']

function snapshot(index: WorkspaceIndex) {
  return {
    files: index.files.map(file => `${file.kind} ${file.path}${'id' in file ? ` ${file.id}` : ''}`).join('\n'),
    directories: index.directories.join('\n'),
    settings: index.settings,
    // The JSON parsers word their errors differently.
    diagnostics: index.diagnostics.map(d => d.message.replace(/(not valid JSON).*/s, '$1')),
    resolved: (['profile', 'theme', 'layout', 'template'] as const).flatMap(kind => NAMES.map(name => {
      const found = sync(index.resolve(kind, name))
      return 'path' in found ? found.path : found.suggestion ? `? ${found.suggestion}` : '-'
    })).join('|'),
  }
}

/** A small seeded generator, so that a failure repeats. */
function random(seed: number) {
  let state = seed
  return (below: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor((state / 2 ** 32) * below)
  }
}

describe('workspace index parity', () => {
  it.each(Array.from({ length: 6 }, (_, seed) => seed + 1))('matches the TypeScript index through random changes, seed %i', async seed => {
    const next = random(seed * 7919)
    const content = (path: string) => bytes(path === 'wisch.json' ? SETTINGS[next(SETTINGS.length)] : `${next(1000)}`)
    const initial: Record<string, Uint8Array> = {}
    for (const path of PATHS) if (next(2)) initial[path] = content(path)
    const workspace = new MemoryWorkspace(initial)
    const connection = workspace.open()
    await connection.mkdir!('empty/nested')
    await connection.mkdir!('.hidden')

    const rust = await createWorkspaceIndex(workspace.open())
    const recorded = expected[String(seed) as keyof typeof expected]
    expect(snapshot(rust)).toEqual(recorded[0])

    const present = new Set(Object.keys(initial))
    for (let step = 0; step < 12; step++) {
      // Bursts as well as single events.
      for (let burst = next(4) === 0 ? 5 : 1; burst > 0; burst--) {
        const path = PATHS[next(PATHS.length)]
        if (present.has(path) && next(3) === 0) {
          await workspace.outside.remove(path)
          present.delete(path)
        } else {
          await workspace.outside.write(path, content(path))
          present.add(path)
        }
      }
      await flush()
      expect(snapshot(rust), `step ${step}`).toEqual(recorded[step + 1])
    }

    await rust.refresh()
    expect(snapshot(rust), 'after refresh').toEqual(recorded.at(-1))
    rust.dispose()
  })

  it('tells listeners which paths changed', async () => {
    const workspace = new MemoryWorkspace()
    const index = await createWorkspaceIndex(workspace.open())
    const changed: string[] = []
    index.onChange((_, path) => changed.push(path))
    await workspace.outside.write('a.md', bytes('a'))
    await workspace.outside.write('b.md', bytes('b'))
    await workspace.outside.write('a.md', bytes('c'))
    await flush()
    expect(new Set(changed)).toEqual(new Set(['a.md', 'b.md']))
    await index.refresh()
    expect(changed.at(-1)).toBe('')
  })
})
