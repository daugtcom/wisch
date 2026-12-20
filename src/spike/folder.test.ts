import { describe, expect, it } from 'vitest'
import { change, copyPath, includeEntry, list, read, save, version, type Directory, type Draft, type Snapshot } from './folder'

type Tree = { [name: string]: string | Tree }

const notFound = () => new DOMException('missing', 'NotFoundError')

/** In-memory stand-in for a directory handle. Writes are staged until close(), as in Chrome. */
function directory(tree: Tree, staging?: () => void): Directory {
  let clock = 1
  const file = (parent: Tree, name: string) => ({
    kind: 'file' as const,
    name,
    async getFile() {
      const bytes = new TextEncoder().encode(parent[name] as string)
      return { lastModified: clock, size: bytes.length, arrayBuffer: async () => bytes.buffer }
    },
    async createWritable() {
      let staged = ''
      return {
        async write(bytes: Uint8Array) {
          staged += new TextDecoder().decode(bytes)
          staging?.()
        },
        async close() { parent[name] = staged; clock++ },
        async abort() {},
      }
    },
  })
  const handle = (node: Tree, name: string): unknown => ({
    kind: 'directory',
    name,
    async *values() {
      for (const [key, value] of Object.entries(node)) {
        yield typeof value === 'string' ? file(node, key) : handle(value, key)
      }
    },
    async getDirectoryHandle(key: string) {
      if (typeof node[key] !== 'object') throw notFound()
      return handle(node[key], key)
    },
    async getFileHandle(key: string, options?: { create?: boolean }) {
      if (options?.create && !(key in node)) node[key] = ''
      if (typeof node[key] !== 'string') throw notFound()
      return file(node, key)
    },
    async removeEntry(key: string) { delete node[key] },
    async queryPermission() { return 'granted' },
    async requestPermission() { return 'granted' },
  })
  return handle(tree, 'root') as Directory
}

const snapshot = async (text: string): Promise<Snapshot> =>
  ({ text, tag: await version(new TextEncoder().encode(text)), stamp: '' })

describe('includeEntry', () => {
  it('keeps markdown files and ordinary folders', () => {
    expect(includeEntry('file', 'response.md')).toBe(true)
    expect(includeEntry('file', 'NOTES.MD')).toBe(true)
    expect(includeEntry('directory', 'bids')).toBe(true)
  })

  it('skips other files, dot-folders and node_modules', () => {
    expect(includeEntry('file', 'site-plan.png')).toBe(false)
    expect(includeEntry('file', 'wisch.json')).toBe(false)
    expect(includeEntry('directory', '.git')).toBe(false)
    expect(includeEntry('directory', 'node_modules')).toBe(false)
  })
})

describe('list', () => {
  it('lists markdown files recursively by path', async () => {
    const root = directory({
      'b.md': '',
      'wisch.json': '{}',
      bids: { '2026': { 'response.md': '', 'plan.png': '' } },
      templates: { 'nda.md': '' },
      '.git': { 'HEAD.md': '' },
      node_modules: { 'readme.md': '' },
      'a.md': '',
    })
    expect(await list(root)).toEqual(['a.md', 'b.md', 'bids/2026/response.md', 'templates/nda.md'])
  })
})

describe('version', () => {
  it('depends on content only', async () => {
    const a = await version(new TextEncoder().encode('Hello'))
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(await version(new TextEncoder().encode('Hello'))).toBe(a)
    expect(await version(new TextEncoder().encode('Hello!'))).not.toBe(a)
  })
})

describe('change', () => {
  it('ignores a disk version that matches the base', async () => {
    const base = await snapshot('one')
    expect(change({ path: 'a.md', text: 'edited', base }, { ...base, stamp: 'touched' })).toBe('unchanged')
  })

  it('reloads a clean draft or one that already matches the disk', async () => {
    const base = await snapshot('one')
    expect(change({ path: 'a.md', text: 'one', base }, await snapshot('two'))).toBe('reload')
    expect(change({ path: 'a.md', text: 'two', base }, await snapshot('two'))).toBe('reload')
    expect(change({ path: 'a.md', text: 'one', base }, null)).toBe('reload')
  })

  it('reports a conflict when both sides changed', async () => {
    const base = await snapshot('one')
    expect(change({ path: 'a.md', text: 'mine', base }, await snapshot('theirs'))).toBe('conflict')
    expect(change({ path: 'a.md', text: 'mine', base }, null)).toBe('conflict')
  })
})

describe('copyPath', () => {
  it('adds the Wisch suffix before the extension', () => {
    expect(copyPath('bids/response.md')).toBe('bids/response (Wisch).md')
    expect(copyPath('notes')).toBe('notes (Wisch)')
  })
})

describe('save', () => {
  it('writes when the disk still matches the base', async () => {
    const tree: Tree = { docs: { 'a.md': 'one' } }
    const root = directory(tree)
    const base = (await read(root, 'docs/a.md'))!
    const result = await save(root, { path: 'docs/a.md', text: 'two', base })
    expect(tree).toEqual({ docs: { 'a.md': 'two' } })
    expect(result).toEqual({ saved: { path: 'docs/a.md', text: 'two', base: await read(root, 'docs/a.md') } })
  })

  it('refuses to overwrite a file changed outside Wisch', async () => {
    const tree: Tree = { 'a.md': 'one' }
    const root = directory(tree)
    const base = (await read(root, 'a.md'))!
    tree['a.md'] = 'agent'
    const result = await save(root, { path: 'a.md', text: 'mine', base })
    expect(result).toEqual({ conflict: expect.objectContaining({ text: 'agent' }) })
    expect(tree['a.md']).toBe('agent')
  })

  it('aborts when a write lands while its own bytes are staged', async () => {
    const tree: Tree = { 'a.md': 'one' }
    const root = directory(tree, () => { tree['a.md'] = 'git checkout' })
    const base = (await read(root, 'a.md'))!
    const result = await save(root, { path: 'a.md', text: 'mine', base })
    expect(result).toEqual({ conflict: expect.objectContaining({ text: 'git checkout' }) })
    expect(tree['a.md']).toBe('git checkout')
  })

  it('refuses to recreate a file deleted outside Wisch', async () => {
    const tree: Tree = { 'a.md': 'one' }
    const root = directory(tree)
    const base = (await read(root, 'a.md'))!
    delete tree['a.md']
    expect(await save(root, { path: 'a.md', text: 'mine', base })).toEqual({ conflict: null })
    expect(tree).toEqual({})
  })

  it('creates a new file only if it does not exist', async () => {
    const tree: Tree = { 'a (Wisch).md': 'older copy' }
    const root = directory(tree)
    const copy: Draft = { path: 'a (Wisch).md', text: 'mine', base: null }
    expect(await save(root, copy)).toEqual({ conflict: expect.objectContaining({ text: 'older copy' }) })
    delete tree['a (Wisch).md']
    expect(await save(root, copy)).toHaveProperty('saved.base.text', 'mine')
    expect(tree['a (Wisch).md']).toBe('mine')
  })
})
