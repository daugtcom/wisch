import { describe, expect, it } from 'vitest'
import { recordEntry } from '../history'
import { listEntries, readEntry } from '../../core-wasm/history'
import { MemoryWorkspace } from '../storage/memory'
import type { StorageProvider } from '../storage/provider'
import { moveDocument, renameEntity } from './index'
import { resolveTarget } from './paths'

async function readFile(workspace: MemoryWorkspace, path: string): Promise<string> {
  const result = await workspace.open().read(path)
  if (!result.ok) throw new Error(`Could not read ${path}: ${result.error.code}`)
  return new TextDecoder().decode(result.value.bytes)
}

async function filePaths(workspace: MemoryWorkspace): Promise<string[]> {
  const result = await workspace.open().list()
  if (!result.ok) throw new Error(`Could not list workspace: ${result.error.code}`)
  return result.value
    .flatMap(entry => entry.kind === 'file' ? [entry.path] : [])
    .sort()
}

describe('renameEntity', () => {
  it('renames a profile and updates matching documents and wisch.json byte-preservingly', async () => {
    const docA = '---\ntitle: A # keep this comment\nprofile: daugt\n---\nBody mentions daugt.\n'
    const docB = '---\r\ntitle: B\r\nprofile: daugt\r\n---\r\nCRLF body\r\n'
    const docC = 'No frontmatter here\nprofile: daugt\n'
    const otherDoc = '---\nprofile: other\n---\nUntouched\n'
    const nullDoc = '---\nprofile: null\n---\nUntouched too\n'
    const wisch = '{\n  "profile": "daugt",\n  "theme": "classic",\n  "locale": "de"\n}\n'
    const workspace = new MemoryWorkspace({
      'profiles/daugt.json': '{"name":"Daugt"}\n',
      'profiles/other.json': '{"name":"Other"}\n',
      'wisch.json': wisch,
      'docs/a.md': docA,
      'docs/b.md': docB,
      'docs/c.md': docC,
      'docs/other.md': otherDoc,
      'docs/null.md': nullDoc,
    })
    const provider = workspace.open()

    const result = await renameEntity(provider, 'profile', 'daugt', 'neu')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.diagnostics).toEqual([])
    expect(result.value.changed).toContain('profiles/neu.json')
    expect(result.value.changed).toContain('docs/a.md')
    expect(result.value.changed).toContain('docs/b.md')
    expect(result.value.changed).toContain('wisch.json')
    expect(result.value.changed).not.toContain('docs/c.md')
    expect(result.value.changed).not.toContain('docs/other.md')
    expect(result.value.changed).not.toContain('docs/null.md')

    expect(await filePaths(workspace)).not.toContain('profiles/daugt.json')
    expect(await readFile(workspace, 'profiles/neu.json')).toBe('{"name":"Daugt"}\n')
    expect(await readFile(workspace, 'docs/a.md')).toBe(docA.replace('profile: daugt', 'profile: neu'))
    expect(await readFile(workspace, 'docs/b.md')).toBe(docB.replace('profile: daugt', 'profile: neu'))
    expect(await readFile(workspace, 'docs/c.md')).toBe(docC)
    expect(await readFile(workspace, 'docs/other.md')).toBe(otherDoc)
    expect(await readFile(workspace, 'docs/null.md')).toBe(nullDoc)
    expect(await readFile(workspace, 'wisch.json')).toBe(wisch.replace('"daugt"', '"neu"'))
  })

  it('leaves profile: null untouched', async () => {
    const source = '---\nprofile: null\ntitle: No profile\n---\nBody\n'
    const workspace = new MemoryWorkspace({
      'profiles/daugt.json': '{}\n',
      'docs/a.md': source,
      'wisch.json': '{"profile": null}\n',
    })
    const result = await renameEntity(workspace.open(), 'profile', 'daugt', 'neu')
    expect(result.ok).toBe(true)
    expect(await readFile(workspace, 'docs/a.md')).toBe(source)
    expect(await readFile(workspace, 'wisch.json')).toBe('{"profile": null}\n')
  })

  it('moves a whole theme folder and updates theme references', async () => {
    const themeJson = '{\n  "id": "daugt",\n  "name": "Daugt"\n}\n'
    const logo = new Uint8Array([1, 2, 3, 255])
    const font = new Uint8Array([0, 10, 20])
    const doc = '---\ntheme: daugt\nlayout: plain\n---\nBody theme: daugt stays.\n'
    const untouched = '---\ntheme: other\n---\nOther\n'
    const wisch = '{\n  "theme": "daugt",\n  "locale": "de"\n}\n'
    const workspace = new MemoryWorkspace({
      'themes/daugt/theme.json': themeJson,
      'themes/daugt/logo.svg': logo,
      'themes/daugt/fonts/inter.ttf': font,
      'themes/other/theme.json': '{}\n',
      'docs/a.md': doc,
      'docs/other.md': untouched,
      'wisch.json': wisch,
    })

    const result = await renameEntity(workspace.open(), 'theme', 'daugt', 'modern')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.changed).toEqual(expect.arrayContaining([
      'themes/modern/theme.json',
      'themes/modern/logo.svg',
      'themes/modern/fonts/inter.ttf',
      'docs/a.md',
      'wisch.json',
    ]))
    const paths = await filePaths(workspace)
    expect(paths).not.toContain('themes/daugt/theme.json')
    expect(paths).not.toContain('themes/daugt/logo.svg')
    expect(paths).not.toContain('themes/daugt/fonts/inter.ttf')
    expect(await readFile(workspace, 'themes/modern/theme.json')).toBe(themeJson)
    const movedLogo = await workspace.open().read('themes/modern/logo.svg')
    expect(movedLogo.ok && movedLogo.value.bytes).toEqual(logo)
    const movedFont = await workspace.open().read('themes/modern/fonts/inter.ttf')
    expect(movedFont.ok && movedFont.value.bytes).toEqual(font)
    expect(await readFile(workspace, 'docs/a.md')).toBe(doc.replace('theme: daugt', 'theme: modern'))
    expect(await readFile(workspace, 'docs/other.md')).toBe(untouched)
    expect(await readFile(workspace, 'wisch.json')).toBe(wisch.replace('"daugt"', '"modern"'))
  })

  it('renames layouts and templates, including nested template ids', async () => {
    const layout = '// layout bytes\n'
    const template = '---\nlayout: old\n---\nTemplate body\n'
    const doc1 = '---\nlayout: old\ntemplate: nda\n---\nOne\n'
    const doc2 = '---\ntemplate: contracts/nda\n---\nTwo\n'
    const doc3 = '---\ntemplate: other\n---\nThree\n'
    const workspace = new MemoryWorkspace({
      'layouts/old.typ': layout,
      'layouts/other.typ': '// other\n',
      'templates/nda.md': template,
      'templates/contracts/nda.md': '---\n---\nNested\n',
      'templates/other.md': 'Other\n',
      'docs/one.md': doc1,
      'docs/two.md': doc2,
      'docs/three.md': doc3,
    })
    const provider = workspace.open()

    const layoutResult = await renameEntity(provider, 'layout', 'old', 'new')
    expect(layoutResult.ok).toBe(true)
    expect(await filePaths(workspace)).not.toContain('layouts/old.typ')
    expect(await readFile(workspace, 'layouts/new.typ')).toBe(layout)
    expect(await readFile(workspace, 'docs/one.md')).toBe(doc1.replace('layout: old', 'layout: new'))
    expect(await readFile(workspace, 'templates/nda.md')).toBe(template.replace('layout: old', 'layout: new'))

    const templateResult = await renameEntity(provider, 'template', 'nda', 'agreement')
    expect(templateResult.ok).toBe(true)
    expect(await filePaths(workspace)).not.toContain('templates/nda.md')
    expect(await readFile(workspace, 'templates/agreement.md')).toBe(template.replace('layout: old', 'layout: new'))
    expect(await readFile(workspace, 'docs/one.md')).toBe(doc1.replace('layout: old', 'layout: new').replace('template: nda', 'template: agreement'))

    const nestedResult = await renameEntity(provider, 'template', 'contracts/nda', 'contracts/nda-v2')
    expect(nestedResult.ok).toBe(true)
    expect(await filePaths(workspace)).not.toContain('templates/contracts/nda.md')
    expect(await readFile(workspace, 'templates/contracts/nda-v2.md')).toBe('---\n---\nNested\n')
    expect(await readFile(workspace, 'docs/two.md')).toBe(doc2.replace('contracts/nda', 'contracts/nda-v2'))
    expect(await readFile(workspace, 'docs/three.md')).toBe(doc3)
  })

  it('refuses to rename onto an existing target', async () => {
    const oldProfile = '{"name":"Old"}\n'
    const newProfile = '{"name":"Existing"}\n'
    const doc = '---\nprofile: old\n---\nBody\n'
    const workspace = new MemoryWorkspace({
      'profiles/old.json': oldProfile,
      'profiles/new.json': newProfile,
      'docs/a.md': doc,
    })
    const result = await renameEntity(workspace.open(), 'profile', 'old', 'new')
    expect(result).toEqual({ ok: false, error: { code: 'target-exists', path: 'profiles/new.json' } })
    expect(await readFile(workspace, 'profiles/old.json')).toBe(oldProfile)
    expect(await readFile(workspace, 'profiles/new.json')).toBe(newProfile)
    expect(await readFile(workspace, 'docs/a.md')).toBe(doc)

    const themeWorkspace = new MemoryWorkspace({
      'themes/old/theme.json': '{}',
      'themes/new/logo.svg': 'logo',
    })
    const themeResult = await renameEntity(themeWorkspace.open(), 'theme', 'old', 'new')
    expect(themeResult).toEqual({ ok: false, error: { code: 'target-exists', path: 'themes/new' } })
  })

  it('refuses invalid names and reports a missing source', async () => {
    const workspace = new MemoryWorkspace({
      'profiles/daugt.json': '{}\n',
      'templates/nda.md': 'N\n',
    })
    const provider = workspace.open()
    for (const invalid of ['', 'a/b', '.hidden', '..', 'a//b']) {
      const result = await renameEntity(provider, 'profile', 'daugt', invalid)
      expect(result.ok).toBe(false)
    }
    const badOld = await renameEntity(provider, 'profile', 'a/b', 'x')
    expect(badOld.ok).toBe(false)

    const missing = await renameEntity(provider, 'profile', 'missing', 'x')
    expect(missing).toEqual({ ok: false, error: { code: 'not-found', path: 'profiles/missing.json' } })

    const nestedOk = await renameEntity(provider, 'template', 'nda', 'contracts/nda')
    expect(nestedOk.ok).toBe(true)
    expect(await filePaths(workspace)).toContain('templates/contracts/nda.md')
  })

  it('leaves references untouched when updateReferences is false', async () => {
    const doc = '---\nprofile: daugt\n---\nBody\n'
    const wisch = '{\n  "profile": "daugt"\n}\n'
    const workspace = new MemoryWorkspace({
      'profiles/daugt.json': '{}\n',
      'docs/a.md': doc,
      'wisch.json': wisch,
    })

    const result = await renameEntity(workspace.open(), 'profile', 'daugt', 'neu', { updateReferences: false })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.changed).toEqual(expect.arrayContaining(['profiles/daugt.json', 'profiles/neu.json']))
    expect(result.value.changed).not.toContain('docs/a.md')
    expect(result.value.changed).not.toContain('wisch.json')
    expect(await readFile(workspace, 'docs/a.md')).toBe(doc)
    expect(await readFile(workspace, 'wisch.json')).toBe(wisch)
  })

  it('writes document updates with the tag read from the provider', async () => {
    const doc = '---\nprofile: daugt\n---\nBody\n'
    const workspace = new MemoryWorkspace({
      'profiles/daugt.json': '{}\n',
      'docs/a.md': doc,
    })
    const base = workspace.open()
    const before = await base.read('docs/a.md')
    if (!before.ok) throw new Error('read failed')
    const expectedTags: (string | null | undefined)[] = []
    const provider: StorageProvider = {
      list: () => base.list(),
      read: path => base.read(path),
      write: (path, bytes, expected) => {
        if (path === 'docs/a.md') expectedTags.push(expected)
        return base.write(path, bytes, expected)
      },
      delete: (path, expected) => base.delete(path, expected),
      watch: listener => base.watch(listener),
    }
    const result = await renameEntity(provider, 'profile', 'daugt', 'neu')
    expect(result.ok).toBe(true)
    expect(expectedTags).toEqual([before.value.versionTag])
  })
})

describe('moveDocument', () => {
  it('moves a document and keeps its history under the new path', async () => {
    const source = '---\ntitle: Doc\n---\n# Doc\n'
    const workspace = new MemoryWorkspace({ 'docs/a.md': source })
    const provider = workspace.open()
    const recorded = await recordEntry(provider, 'docs/a.md', source, {
      kind: 'named',
      name: 'Saved',
      now: new Date('2026-12-01T09:00:00.000Z'),
    })
    if (!recorded.ok || !recorded.value) throw new Error('recordEntry failed')

    const result = await moveDocument(provider, 'docs/a.md', 'archive/a.md')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.diagnostics).toEqual([])
    expect(result.value.changed).toEqual(expect.arrayContaining(['docs/a.md', 'archive/a.md']))
    expect(await filePaths(workspace)).not.toContain('docs/a.md')
    expect(await readFile(workspace, 'archive/a.md')).toBe(source)

    const movedEntries = await listEntries(provider, 'archive/a.md')
    expect(movedEntries.ok).toBe(true)
    if (movedEntries.ok) {
      expect(movedEntries.value).toHaveLength(1)
      expect(movedEntries.value[0].id).toBe(recorded.value.id)
    }
    const oldEntries = await listEntries(provider, 'docs/a.md')
    expect(oldEntries).toEqual({ ok: true, value: [] })
    const read = await readEntry(provider, 'archive/a.md', recorded.value.id)
    expect(read).toEqual({ ok: true, value: source })
  })

  it('rewrites relative media links in the moved document while shared media stay in place', async () => {
    const doc = '# Doc\n\n![Img](../img.png)\n'
    const other = '![Img](bids/img.png)\n'
    const workspace = new MemoryWorkspace({
      'bids/a/doc.md': doc,
      'bids/img.png': 'img-bytes',
      'other.md': other,
    })
    const provider = workspace.open()

    const result = await moveDocument(provider, 'bids/a/doc.md', 'archive/2026/doc.md')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.diagnostics).toEqual([])
    expect(result.value.movableMedia).toBeUndefined()
    expect(await readFile(workspace, 'archive/2026/doc.md')).toBe('# Doc\n\n![Img](../../bids/img.png)\n')
    expect(await filePaths(workspace)).not.toContain('bids/a/doc.md')
    expect(await filePaths(workspace)).toContain('bids/img.png')
    expect(await filePaths(workspace)).not.toContain('archive/2026/img.png')
    expect(await readFile(workspace, 'bids/img.png')).toBe('img-bytes')
    expect(await readFile(workspace, 'other.md')).toBe(other)

    const before = resolveTarget('bids/a/doc.md', '../img.png')
    const after = resolveTarget('archive/2026/doc.md', '../../bids/img.png')
    expect(before?.workspacePath).toBe('bids/img.png')
    expect(after?.workspacePath).toBe(before?.workspacePath)
  })

  it('rewrites reference-style image definitions in the moved document', async () => {
    const workspace = new MemoryWorkspace({
      'bids/a/doc.md': '![Plan][plan]\n\n[plan]: ../img.png\n',
      'bids/img.png': 'img',
      'other.md': '![Plan](bids/img.png)\n',
    })
    const result = await moveDocument(workspace.open(), 'bids/a/doc.md', 'archive/2026/doc.md')
    expect(result.ok).toBe(true)
    expect(await readFile(workspace, 'archive/2026/doc.md')).toBe('![Plan][plan]\n\n[plan]: ../../bids/img.png\n')
    expect(await readFile(workspace, 'bids/img.png')).toBe('img')
  })

  it('moves single-use media with the document when moveOwnMedia is true', async () => {
    const workspace = new MemoryWorkspace({
      'bids/a/doc.md': '# Doc\n\n![Pic](media/pic.png)\n\nAgain ![Pic](media/pic.png)\n',
      'bids/a/media/pic.png': 'pic-bytes',
    })

    const result = await moveDocument(workspace.open(), 'bids/a/doc.md', 'archive/2026/doc.md')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.movableMedia).toBeUndefined()
    expect(result.value.diagnostics).toEqual([])
    const paths = await filePaths(workspace)
    expect(paths).not.toContain('bids/a/doc.md')
    expect(paths).not.toContain('bids/a/media/pic.png')
    expect(paths).toContain('archive/2026/doc.md')
    expect(paths).toContain('archive/2026/media/pic.png')
    expect(await readFile(workspace, 'archive/2026/media/pic.png')).toBe('pic-bytes')
    expect(await readFile(workspace, 'archive/2026/doc.md')).toBe(
      '# Doc\n\n![Pic](media/pic.png)\n\nAgain ![Pic](media/pic.png)\n',
    )
    expect(result.value.changed).toEqual(expect.arrayContaining([
      'archive/2026/media/pic.png',
      'bids/a/media/pic.png',
    ]))
  })

  it('keeps single-use media in place and lists it in movableMedia when moveOwnMedia is false', async () => {
    const workspace = new MemoryWorkspace({
      'bids/a/doc.md': '# Doc\n\n![Pic](media/pic.png)\n',
      'bids/a/media/pic.png': 'pic-bytes',
    })

    const result = await moveDocument(workspace.open(), 'bids/a/doc.md', 'archive/2026/doc.md', {
      moveOwnMedia: false,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.movableMedia).toEqual(['bids/a/media/pic.png'])
    expect(result.value.diagnostics).toEqual([])
    const paths = await filePaths(workspace)
    expect(paths).toContain('bids/a/media/pic.png')
    expect(paths).not.toContain('archive/2026/media/pic.png')
    expect(await readFile(workspace, 'archive/2026/doc.md')).toBe('# Doc\n\n![Pic](../../bids/a/media/pic.png)\n')
    expect(resolveTarget('archive/2026/doc.md', '../../bids/a/media/pic.png')?.workspacePath).toBe('bids/a/media/pic.png')
  })

  it('updates Markdown links to the document in other documents', async () => {
    const other = 'See [x](../bids/a/doc.md), [y](../bids/a/doc.md#top) and [z][ref].\n\n[ref]: ../bids/a/doc.md "title"\n'
    const skipped = '`[x](../bids/a/doc.md)` and [ext](https://example.com/bids/a/doc.md) and ![img](../bids/a/doc.md).\n'
    const workspace = new MemoryWorkspace({
      'bids/a/doc.md': '# Doc\n',
      'notes/other.md': other,
      'notes/skip.md': skipped,
    })

    const result = await moveDocument(workspace.open(), 'bids/a/doc.md', 'archive/2026/doc.md')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.changed).toContain('notes/other.md')
    expect(await readFile(workspace, 'notes/other.md')).toBe(
      'See [x](../archive/2026/doc.md), [y](../archive/2026/doc.md#top) and [z][ref].\n\n[ref]: ../archive/2026/doc.md "title"\n',
    )
    expect(await readFile(workspace, 'notes/skip.md')).toBe(skipped)
  })

  it('leaves links in other documents alone when updateReferences is false', async () => {
    const other = 'See [x](../bids/a/doc.md).\n'
    const workspace = new MemoryWorkspace({
      'bids/a/doc.md': '# Doc\n',
      'notes/other.md': other,
    })
    const result = await moveDocument(workspace.open(), 'bids/a/doc.md', 'archive/2026/doc.md', {
      updateReferences: false,
    })
    expect(result.ok).toBe(true)
    expect(await readFile(workspace, 'notes/other.md')).toBe(other)
    expect(await filePaths(workspace)).toContain('archive/2026/doc.md')
  })

  it('reports broken media as a diagnostic without failing', async () => {
    const source = '---\ntitle: Doc\n---\n# Doc\n\n![Missing](missing.png)\n'
    const workspace = new MemoryWorkspace({ 'bids/a/doc.md': source })

    const result = await moveDocument(workspace.open(), 'bids/a/doc.md', 'x/doc.md')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.diagnostics).toEqual([
      {
        severity: 'error',
        code: 'missing-media',
        message: 'Media "missing.png" is missing (looked for "bids/a/missing.png").',
        source: 'media',
        location: { line: 6 },
      },
    ])
    expect(await readFile(workspace, 'x/doc.md')).toBe(source)
  })

  it('preserves CRLF bytes in moved and referencing documents', async () => {
    const doc = '---\r\ntitle: Doc\r\n---\r\nLine\r\n![Pic](../img.png)\r\n'
    const other = 'See [doc](../bids/a/doc.md)\r\nNext\r\n'
    const workspace = new MemoryWorkspace({
      'bids/a/doc.md': doc,
      'bids/img.png': 'img',
      'root.md': '![Also](bids/img.png)\n',
      'notes/other.md': other,
    })

    const result = await moveDocument(workspace.open(), 'bids/a/doc.md', 'archive/2026/doc.md')

    expect(result.ok).toBe(true)
    expect(await readFile(workspace, 'archive/2026/doc.md')).toBe(
      '---\r\ntitle: Doc\r\n---\r\nLine\r\n![Pic](../../bids/img.png)\r\n',
    )
    expect(await readFile(workspace, 'notes/other.md')).toBe('See [doc](../archive/2026/doc.md)\r\nNext\r\n')
  })

  it('skips remote URLs, fragments, absolute and escaping media paths', async () => {
    const source = '![Remote](https://example.com/a.png)\n![Abs](/a.png)\n![Frag](#x)\n![Up](../x.png)\n'
    const workspace = new MemoryWorkspace({ 'doc.md': source })

    const result = await moveDocument(workspace.open(), 'doc.md', 'sub/doc.md')

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.diagnostics).toEqual([])
    expect(await readFile(workspace, 'sub/doc.md')).toBe(source)
  })

  it('refuses existing targets and invalid paths', async () => {
    const a = '# A\n'
    const b = '# B\n'
    const workspace = new MemoryWorkspace({ 'a.md': a, 'b.md': b })
    const provider = workspace.open()

    expect(await moveDocument(provider, 'a.md', 'b.md')).toEqual({
      ok: false,
      error: { code: 'target-exists', path: 'b.md' },
    })
    expect(await readFile(workspace, 'a.md')).toBe(a)
    expect(await readFile(workspace, 'b.md')).toBe(b)

    const missing = await moveDocument(provider, 'missing.md', 'c.md')
    expect(missing).toEqual({ ok: false, error: { code: 'not-found', path: 'missing.md' } })

    const invalid = await moveDocument(provider, 'a.md', '../escape.md')
    expect(invalid).toEqual({ ok: false, error: { code: 'invalid-path', path: '../escape.md' } })
  })
})
