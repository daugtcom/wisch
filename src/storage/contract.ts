import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readText, writeText } from './provider'
import type { StorageEvent, StorageProvider, StorageResult } from './provider'

/** Changes a workspace behind its providers' backs, like an editor, agent or Git would. */
export interface OutsideWriter {
  write(path: string, bytes: Uint8Array): Promise<void>
  /** Removes a file, or a directory with everything inside it. */
  remove(path: string): Promise<void>
}

export interface StorageFixture {
  /** A provider on an empty workspace. */
  provider: StorageProvider
  outside: OutsideWriter
  /** Makes the provider lose access, if the provider can simulate that. */
  revokeAccess?: () => void | Promise<void>
  cleanup?: () => void | Promise<void>
}

export interface ContractOptions {
  /** How long to wait for watch events, in milliseconds. Raise it for polling providers. */
  watchTimeout?: number
}

const encode = (text: string) => new TextEncoder().encode(text)

function unwrap<T>(result: StorageResult<T>): T {
  if (!result.ok) throw new Error(`Unexpected storage error: ${JSON.stringify(result.error)}`)
  return result.value
}

/** Runs the storage provider contract. Each `factory` call must return a fresh, empty workspace. */
export function describeStorageProvider(
  name: string,
  factory: () => StorageFixture | Promise<StorageFixture>,
  { watchTimeout = 1000 }: ContractOptions = {},
) {
  describe(`${name} storage provider contract`, () => {
    let fixture: StorageFixture
    let provider: StorageProvider

    beforeEach(async () => {
      fixture = await factory()
      provider = fixture.provider
      return fixture.cleanup
    })

    async function tagOf(path: string) {
      return unwrap(await provider.read(path)).versionTag
    }

    /** Collects watch results; `next` waits for an expected result after the previous one. */
    async function watcher() {
      const results: StorageResult<StorageEvent>[] = []
      const stop = unwrap(await provider.watch(result => results.push(result)))
      let seen = 0
      return {
        results,
        stop,
        async next(...expected: StorageResult<StorageEvent>[]) {
          await vi.waitFor(() => {
            for (const result of expected) expect(results.slice(seen)).toContainEqual(result)
          }, { timeout: watchTimeout })
          seen = results.length
        },
      }
    }

    const event = (value: StorageEvent) => ({ ok: true, value }) as const

    describe('list', () => {
      it('starts empty', async () => {
        expect(unwrap(await provider.list())).toEqual([])
      })

      it('lists files and directories recursively with sizes and current tags', async () => {
        const bytes = encode('Grüße')
        const docTag = unwrap(await provider.write('bids/2026/response.md', bytes))
        const emptyTag = unwrap(await provider.write('empty', new Uint8Array()))
        await fixture.outside.write('templates/nda.md', encode('NDA'))
        const ndaTag = await tagOf('templates/nda.md')

        const entries = unwrap(await provider.list())
        expect(entries).toHaveLength(6)
        expect(entries).toEqual(expect.arrayContaining([
          { kind: 'directory', path: 'bids' },
          { kind: 'directory', path: 'bids/2026' },
          { kind: 'file', path: 'bids/2026/response.md', size: bytes.length, versionTag: docTag },
          { kind: 'file', path: 'empty', size: 0, versionTag: emptyTag },
          { kind: 'directory', path: 'templates' },
          { kind: 'file', path: 'templates/nda.md', size: 3, versionTag: ndaTag },
        ]))
      })

      it('drops deleted files', async () => {
        const tag = unwrap(await provider.write('a/doc.md', encode('x')))
        unwrap(await provider.delete('a/doc.md', tag))
        expect(unwrap(await provider.list()).map(entry => entry.path)).not.toContain('a/doc.md')
      })
    })

    describe('read and write', () => {
      it('round-trips bytes and text under normalized paths', async () => {
        const versionTag = unwrap(await writeText(provider, './a//b/../c/doc.md', 'Grüße'))
        expect(unwrap(await readText(provider, 'a/c/doc.md'))).toEqual({ text: 'Grüße', versionTag })
        expect(unwrap(await provider.read('a/./c/doc.md/'))).toEqual({ bytes: encode('Grüße'), versionTag })
      })

      it('copies bytes on write and read', async () => {
        const bytes = Uint8Array.of(0, 255, 128)
        unwrap(await provider.write('image.png', bytes))
        bytes.fill(1)
        unwrap(await provider.read('image.png')).bytes.fill(2)
        expect(unwrap(await provider.read('image.png')).bytes).toEqual(Uint8Array.of(0, 255, 128))
      })

      it('overwrites unconditionally and issues a new tag on every write', async () => {
        const tags = new Set<string>()
        for (const text of ['one', 'two', 'two']) {
          tags.add(unwrap(await writeText(provider, 'doc.md', text)))
        }
        expect(tags.size).toBe(3)
        expect(unwrap(await readText(provider, 'doc.md')).text).toBe('two')
      })

      it('reports a missing file as not found', async () => {
        const missing = { ok: false, error: { code: 'not-found', path: 'missing.md' } }
        expect(await provider.read('./missing.md')).toEqual(missing)
        expect(await readText(provider, 'missing.md')).toEqual(missing)
      })
    })

    describe('conflicts', () => {
      it('creates only when absent if the expected tag is null', async () => {
        const tag = unwrap(await writeText(provider, 'doc.md', 'one', null))
        expect(await writeText(provider, 'doc.md', 'two', null)).toEqual({
          ok: false, error: { code: 'conflict', path: 'doc.md', actualVersionTag: tag },
        })
        expect(unwrap(await readText(provider, 'doc.md')).text).toBe('one')
      })

      it('refuses stale writes and deletes after an outside change', async () => {
        const mine = unwrap(await writeText(provider, 'doc.md', 'mine'))
        await fixture.outside.write('doc.md', encode('theirs'))
        const theirs = await tagOf('doc.md')
        expect(theirs).not.toBe(mine)

        const conflict = { ok: false, error: { code: 'conflict', path: 'doc.md', actualVersionTag: theirs } }
        expect(await writeText(provider, './doc.md', 'overwrite', mine)).toEqual(conflict)
        expect(await provider.delete('doc.md', mine)).toEqual(conflict)
        expect(unwrap(await readText(provider, 'doc.md'))).toEqual({ text: 'theirs', versionTag: theirs })

        const merged = unwrap(await writeText(provider, 'doc.md', 'merged', theirs))
        unwrap(await provider.delete('doc.md', merged))
        expect((await provider.read('doc.md')).ok).toBe(false)
      })

      it('refuses to recreate or delete a file removed outside', async () => {
        const tag = unwrap(await writeText(provider, 'doc.md', 'draft'))
        await fixture.outside.remove('doc.md')

        const conflict = { ok: false, error: { code: 'conflict', path: 'doc.md', actualVersionTag: null } }
        expect(await writeText(provider, 'doc.md', 'draft', tag)).toEqual(conflict)
        expect(await provider.delete('doc.md', tag)).toEqual(conflict)
        expect(await provider.delete('doc.md')).toEqual({
          ok: false, error: { code: 'not-found', path: 'doc.md' },
        })
        expect(unwrap(await provider.list())).not.toContainEqual(expect.objectContaining({ path: 'doc.md' }))
      })
    })

    describe('paths', () => {
      const invalidPaths = ['', '.', './', 'a/..', '..', '../x', 'a/../../x', '/x', '//host/x', 'C:/x', 'c:x', 'a\\b', 'a\0b']

      it.each(invalidPaths)('rejects %j without side effects', async path => {
        const invalid = { ok: false, error: { code: 'invalid-path', path } }
        expect(await provider.write(path, encode('x'))).toEqual(invalid)
        expect(await provider.write(path, encode('x'), null)).toEqual(invalid)
        expect(await provider.read(path)).toEqual(invalid)
        expect(await provider.delete(path)).toEqual(invalid)
        expect(unwrap(await provider.list())).toEqual([])
      })

      it('rejects a directory or a path below a file as a file path', async () => {
        unwrap(await writeText(provider, 'dir/file', 'safe'))
        for (const path of ['dir', 'dir/', 'dir/file/child']) {
          const invalid = { ok: false, error: { code: 'invalid-path', path: path.replace(/\/$/, '') } }
          expect(await provider.write(path, encode('x'))).toEqual(invalid)
          expect(await provider.read(path)).toEqual(invalid)
          expect(await provider.delete(path)).toEqual(invalid)
        }
        expect(unwrap(await readText(provider, 'dir/file')).text).toBe('safe')
      })
    })

    describe('watch', () => {
      it('reports outside creates, changes and deletes with current tags', async () => {
        const watch = await watcher()
        await fixture.outside.write('bids/doc.md', encode('one'))
        await watch.next(event({ type: 'created', path: 'bids/doc.md', versionTag: await tagOf('bids/doc.md') }))
        await fixture.outside.write('bids/doc.md', encode('two'))
        await watch.next(event({ type: 'changed', path: 'bids/doc.md', versionTag: await tagOf('bids/doc.md') }))
        await fixture.outside.remove('bids/doc.md')
        await watch.next(event({ type: 'deleted', path: 'bids/doc.md' }))
        watch.stop()
      })

      it('reports its own writes and deletes', async () => {
        const watch = await watcher()
        const created = unwrap(await writeText(provider, './notes//a.md', 'one'))
        await watch.next(event({ type: 'created', path: 'notes/a.md', versionTag: created }))
        const changed = unwrap(await writeText(provider, 'notes/a.md', 'two', created))
        await watch.next(event({ type: 'changed', path: 'notes/a.md', versionTag: changed }))
        unwrap(await provider.delete('notes/a.md', changed))
        await watch.next(event({ type: 'deleted', path: 'notes/a.md' }))
        watch.stop()
      })

      it('reports each file of a directory removed outside', async () => {
        unwrap(await writeText(provider, 'bid/response.md', 'r'))
        unwrap(await writeText(provider, 'bid/media/site-plan.png', 'p'))
        unwrap(await writeText(provider, 'other.md', 'o'))
        const watch = await watcher()
        await fixture.outside.remove('bid')
        await watch.next(
          event({ type: 'deleted', path: 'bid/response.md' }),
          event({ type: 'deleted', path: 'bid/media/site-plan.png' }),
        )
        expect(unwrap(await provider.list())).toEqual([
          { kind: 'file', path: 'other.md', size: 1, versionTag: await tagOf('other.md') },
        ])
        watch.stop()
      })

      it('stops reporting after unsubscribe while other watchers continue', async () => {
        const stopped = await watcher()
        const active = await watcher()
        stopped.stop()
        await fixture.outside.write('doc.md', encode('one'))
        await active.next(event({ type: 'created', path: 'doc.md', versionTag: await tagOf('doc.md') }))
        expect(stopped.results).toEqual([])
        active.stop()
      })

      it('does not report rejected operations', async () => {
        const tag = unwrap(await writeText(provider, 'doc.md', 'one'))
        const watch = await watcher()
        expect((await writeText(provider, 'doc.md', 'two', null)).ok).toBe(false)
        expect((await provider.delete('doc.md', `${tag}-stale`)).ok).toBe(false)
        expect((await provider.write('../escape', encode('x'))).ok).toBe(false)
        await fixture.outside.write('marker', encode('m'))
        await watch.next(event({ type: 'created', path: 'marker', versionTag: await tagOf('marker') }))
        expect(watch.results.filter(result => !result.ok || result.value.path !== 'marker')).toEqual([])
        watch.stop()
      })
    })

    describe('permission lost', () => {
      it('fails every operation and ends watchers', async ({ skip }) => {
        if (!fixture.revokeAccess) return skip('provider cannot simulate losing access')
        unwrap(await writeText(provider, 'doc.md', 'one'))
        const watch = await watcher()
        await fixture.revokeAccess()

        const lost = { ok: false, error: { code: 'permission-lost' } } as const
        await watch.next(lost)
        expect(await provider.list()).toEqual(lost)
        expect(await provider.read('doc.md')).toEqual(lost)
        expect(await provider.write('doc.md', encode('two'))).toEqual(lost)
        expect(await provider.delete('doc.md')).toEqual(lost)
        expect(await provider.watch(() => {})).toEqual(lost)
      })
    })
  })
}
