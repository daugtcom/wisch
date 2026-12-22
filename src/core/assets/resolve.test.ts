import { describe, expect, it } from 'vitest'
import { markdownToTypst } from '../markdown'
import { MemoryWorkspace } from '../storage/memory'
import type { StorageProvider } from '../storage/provider'
import { collectMediaReferences, resolveRenderAssets, rewriteTypstImagePaths } from './resolve'

function spyProvider(workspace: MemoryWorkspace) {
  const base = workspace.open()
  const reads: string[] = []
  const provider: StorageProvider = {
    list: () => base.list(),
    read: path => {
      reads.push(path)
      return base.read(path)
    },
    write: (path, bytes, expected) => base.write(path, bytes, expected),
    delete: (path, expected) => base.delete(path, expected),
    watch: listener => base.watch(listener),
  }
  return { provider, reads }
}

const bytes = (text: string) => new TextEncoder().encode(text)

describe('collectMediaReferences', () => {
  it('collects inline and reference-style images with their line numbers', () => {
    const body = [
      'Intro',
      '',
      '![Site plan](site-plan.png)',
      '',
      '![Plan][plan]',
      '',
      '![Missing][nope]',
      '',
      '[plan]: images/plan.svg',
      '[plan]: images/ignored.svg',
    ].join('\n')

    expect(collectMediaReferences(body)).toEqual([
      { path: 'site-plan.png', line: 3 },
      { path: 'images/plan.svg', line: 5 },
    ])
  })

  it('collects images inside nested blocks and reference images before their definition', () => {
    const body = [
      '![Map][map]',
      '',
      '- item ![Nested](./nested.png)',
      '',
      '> ![Quote](../shared/quote.png)',
      '',
      '[map]: ../shared/map.png',
    ].join('\n')

    expect(collectMediaReferences(body)).toEqual([
      { path: '../shared/map.png', line: 1 },
      { path: './nested.png', line: 3 },
      { path: '../shared/quote.png', line: 5 },
    ])
  })
})

describe('resolveRenderAssets media', () => {
  it('resolves media relative to the document folder', async () => {
    const workspace = new MemoryWorkspace({
      'bids/2026-12-stadt-wien/response.md': '# Response',
      'bids/2026-12-stadt-wien/site-plan.png': bytes('plan'),
    })
    const { provider, reads } = spyProvider(workspace)

    const result = await resolveRenderAssets(provider, {
      documentPath: 'bids/2026-12-stadt-wien/response.md',
      media: [{ path: 'site-plan.png', line: 2 }],
      theme: null,
    })

    expect(result.diagnostics).toEqual([])
    expect(result.pathMap).toEqual({
      'site-plan.png': 'media/bids/2026-12-stadt-wien/site-plan.png',
    })
    expect(result.files).toEqual({
      'media/bids/2026-12-stadt-wien/site-plan.png': bytes('plan'),
    })
    expect(result.fonts).toEqual([])
    expect(reads).toEqual(['bids/2026-12-stadt-wien/site-plan.png'])
  })

  it('resolves parent-relative paths and root documents', async () => {
    const workspace = new MemoryWorkspace({
      'bids/response.md': '# Response',
      'shared/x.png': bytes('shared'),
      'doc.md': '# Root',
      'root.png': bytes('root'),
    })

    const nested = await resolveRenderAssets(workspace.open(), {
      documentPath: 'bids/response.md',
      media: [{ path: '../shared/x.png', line: 1 }],
      theme: null,
    })
    expect(nested.diagnostics).toEqual([])
    expect(nested.pathMap).toEqual({ '../shared/x.png': 'media/shared/x.png' })
    expect(nested.files).toEqual({ 'media/shared/x.png': bytes('shared') })

    const root = await resolveRenderAssets(workspace.open(), {
      documentPath: 'doc.md',
      media: [{ path: 'root.png', line: 1 }],
      theme: null,
    })
    expect(root.diagnostics).toEqual([])
    expect(root.pathMap).toEqual({ 'root.png': 'media/root.png' })
    expect(root.files).toEqual({ 'media/root.png': bytes('root') })
  })

  it('normalizes paths relative to nested document folders', async () => {
    const workspace = new MemoryWorkspace({
      'a/b/c/doc.md': '# Deep',
      'a/b/c/assets/logo.png': bytes('logo'),
    })

    const result = await resolveRenderAssets(workspace.open(), {
      documentPath: './a//b/c/doc.md',
      media: [{ path: './assets/../assets/logo.png', line: 3 }],
      theme: null,
    })

    expect(result.diagnostics).toEqual([])
    expect(result.pathMap).toEqual({
      './assets/../assets/logo.png': 'media/a/b/c/assets/logo.png',
    })
    expect(result.files).toEqual({ 'media/a/b/c/assets/logo.png': bytes('logo') })
  })

  it('reports a missing file with its line and resolved path', async () => {
    const workspace = new MemoryWorkspace({ 'bids/doc.md': '# Doc' })
    const result = await resolveRenderAssets(workspace.open(), {
      documentPath: 'bids/doc.md',
      media: [{ path: 'site-plan.png', line: 7 }],
      theme: null,
    })

    expect(result.files).toEqual({})
    expect(result.pathMap).toEqual({})
    expect(result.diagnostics).toEqual([
      {
        severity: 'error',
        code: 'missing-media',
        message: expect.stringContaining('site-plan.png'),
        source: 'media',
        location: { line: 7 },
      },
    ])
    expect(result.diagnostics[0].message).toContain('bids/site-plan.png')
  })

  it('reports paths escaping the workspace as missing media without reading', async () => {
    const workspace = new MemoryWorkspace({
      'bids/doc.md': '# Doc',
      'outside.png': bytes('outside'),
    })
    const { provider, reads } = spyProvider(workspace)
    const result = await resolveRenderAssets(provider, {
      documentPath: 'bids/doc.md',
      media: [{ path: '../../outside.png', line: 4 }],
      theme: null,
    })

    expect(reads).toEqual([])
    expect(result.files).toEqual({})
    expect(result.pathMap).toEqual({})
    expect(result.diagnostics).toHaveLength(1)
    expect(result.diagnostics[0]).toMatchObject({
      severity: 'error',
      code: 'missing-media',
      source: 'media',
      location: { line: 4 },
    })
    expect(result.diagnostics[0].message).toContain('../../outside.png')
    expect(result.diagnostics[0].message).toContain('outside the workspace')
  })

  it('rejects absolute and backslash paths as missing media', async () => {
    const workspace = new MemoryWorkspace({ 'doc.md': '# Doc' })
    const { provider, reads } = spyProvider(workspace)
    const result = await resolveRenderAssets(provider, {
      documentPath: 'doc.md',
      media: [
        { path: '/etc/passwd', line: 1 },
        { path: 'images\\plan.png', line: 2 },
      ],
      theme: null,
    })

    expect(reads).toEqual([])
    expect(result.diagnostics.map(d => [d.code, d.location])).toEqual([
      ['missing-media', { line: 1 }],
      ['missing-media', { line: 2 }],
    ])
  })

  it.each([
    'http://example.com/site-plan.png',
    'https://example.com/site-plan.png',
    'HTTPS://EXAMPLE.COM/site-plan.png',
    '//cdn.example.com/site-plan.png',
    'data:image/png;base64,AAAA',
  ])('reports %j as remote media without fetching', async path => {
    const workspace = new MemoryWorkspace({ 'bids/doc.md': '# Doc' })
    const { provider, reads } = spyProvider(workspace)
    const result = await resolveRenderAssets(provider, {
      documentPath: 'bids/doc.md',
      media: [{ path, line: 5 }],
      theme: null,
    })

    expect(reads).toEqual([])
    expect(result.files).toEqual({})
    expect(result.pathMap).toEqual({})
    expect(result.diagnostics).toEqual([
      {
        severity: 'error',
        code: 'remote-media',
        message: expect.stringContaining(path),
        source: 'media',
        location: { line: 5 },
      },
    ])
  })

  it('reads a file once even when referenced several times', async () => {
    const workspace = new MemoryWorkspace({
      'bids/doc.md': '# Doc',
      'bids/site-plan.png': bytes('plan'),
    })
    const { provider, reads } = spyProvider(workspace)
    const result = await resolveRenderAssets(provider, {
      documentPath: 'bids/doc.md',
      media: [
        { path: 'site-plan.png', line: 1 },
        { path: './site-plan.png', line: 3 },
        { path: 'site-plan.png', line: 5 },
      ],
      theme: null,
    })

    expect(result.diagnostics).toEqual([])
    expect(reads).toEqual(['bids/site-plan.png'])
    expect(Object.keys(result.files)).toEqual(['media/bids/site-plan.png'])
    expect(result.pathMap).toEqual({
      'site-plan.png': 'media/bids/site-plan.png',
      './site-plan.png': 'media/bids/site-plan.png',
    })
  })
})

describe('resolveRenderAssets theme', () => {
  it('loads the theme logo and font files from the theme folder', async () => {
    const workspace = new MemoryWorkspace({
      'themes/daugt/theme.json': '{}',
      'themes/daugt/logo.svg': '<svg/>',
      'themes/daugt/fonts/Inter-Regular.otf': bytes('font-regular'),
      'themes/daugt/fonts/Inter-Bold.otf': bytes('font-bold'),
      'logo.svg': '<svg>workspace root must not be used</svg>',
    })
    const { provider, reads } = spyProvider(workspace)

    const result = await resolveRenderAssets(provider, {
      documentPath: 'doc.md',
      media: [],
      theme: {
        id: 'daugt',
        logo: 'logo.svg',
        fonts: { files: ['fonts/Inter-Regular.otf', 'fonts/Inter-Bold.otf'] },
      },
    })

    expect(result.diagnostics).toEqual([])
    expect(result.files).toEqual({ 'theme/logo.svg': bytes('<svg/>') })
    expect(result.fonts).toEqual([bytes('font-regular'), bytes('font-bold')])
    expect(reads).toEqual([
      'themes/daugt/logo.svg',
      'themes/daugt/fonts/Inter-Regular.otf',
      'themes/daugt/fonts/Inter-Bold.otf',
    ])
  })

  it('reports a missing logo and missing font files with file locations', async () => {
    const workspace = new MemoryWorkspace({
      'themes/daugt/theme.json': '{}',
    })
    const result = await resolveRenderAssets(workspace.open(), {
      documentPath: 'doc.md',
      media: [],
      theme: {
        id: 'daugt',
        logo: 'logo.svg',
        fonts: { files: ['fonts/Missing.otf'] },
      },
    })

    expect(result.files).toEqual({})
    expect(result.fonts).toEqual([])
    expect(result.diagnostics).toEqual([
      {
        severity: 'error',
        code: 'missing-media',
        message: expect.stringContaining('logo.svg'),
        source: 'media',
        location: { file: 'themes/daugt/logo.svg' },
      },
      {
        severity: 'error',
        code: 'missing-font',
        message: expect.stringContaining('fonts/Missing.otf'),
        source: 'media',
        location: { file: 'themes/daugt/fonts/Missing.otf' },
      },
    ])
  })

  it('reads duplicate font entries once and drops the duplicate', async () => {
    const workspace = new MemoryWorkspace({
      'themes/daugt/fonts/a.otf': bytes('font'),
    })
    const { provider, reads } = spyProvider(workspace)
    const result = await resolveRenderAssets(provider, {
      documentPath: 'doc.md',
      media: [],
      theme: {
        id: 'daugt',
        fonts: { files: ['fonts/a.otf', './fonts/a.otf'] },
      },
    })

    expect(result.diagnostics).toEqual([])
    expect(result.fonts).toEqual([bytes('font')])
    expect(reads).toEqual(['themes/daugt/fonts/a.otf'])
  })

  it('rejects theme paths escaping the theme folder', async () => {
    const workspace = new MemoryWorkspace({
      'themes/logo.svg': '<svg/>',
      'themes/font.otf': bytes('font'),
    })
    const { provider, reads } = spyProvider(workspace)
    const result = await resolveRenderAssets(provider, {
      documentPath: 'doc.md',
      media: [],
      theme: {
        id: 'daugt',
        logo: '../logo.svg',
        fonts: { files: ['../font.otf'] },
      },
    })

    expect(reads).toEqual([])
    expect(result.files).toEqual({})
    expect(result.fonts).toEqual([])
    expect(result.diagnostics.map(d => d.code)).toEqual(['missing-media', 'missing-font'])
  })

  it('ignores theme-less documents', async () => {
    const workspace = new MemoryWorkspace({ 'doc.md': '# Doc' })
    const result = await resolveRenderAssets(workspace.open(), {
      documentPath: 'doc.md',
      media: [],
      theme: null,
    })

    expect(result).toEqual({ files: {}, fonts: [], pathMap: {}, diagnostics: [] })
  })
})

describe('rewriteTypstImagePaths', () => {
  it('rewrites #image arguments containing quotes and backslashes', () => {
    const input = String.raw`#image("a\"b\\c.png", width: 100%)`
    const output = rewriteTypstImagePaths(input, {
      'a"b\\c.png': 'media/a"b\\c.png',
    })

    expect(output).toBe(String.raw`#image("media/a\"b\\c.png", width: 100%)`)
  })

  it('rewrites only real #image string arguments', () => {
    const typst = [
      '#link("site-plan.png")[site-plan.png]',
      '#image("site-plan.png", width: 100%)',
      '#image("other.png", width: 100%)',
      String.raw`\#image("site-plan.png")`,
      '`#image("site-plan.png")`',
      '```typ',
      '#image("site-plan.png")',
      '```',
      '// #image("site-plan.png")',
    ].join('\n')

    const output = rewriteTypstImagePaths(typst, {
      'site-plan.png': 'media/bids/site-plan.png',
    })

    expect(output).toBe([
      '#link("site-plan.png")[site-plan.png]',
      '#image("media/bids/site-plan.png", width: 100%)',
      '#image("other.png", width: 100%)',
      String.raw`\#image("site-plan.png")`,
      '`#image("site-plan.png")`',
      '```typ',
      '#image("site-plan.png")',
      '```',
      '// #image("site-plan.png")',
    ].join('\n'))
  })

  it('still rewrites #image after an unmatched quote in markup text', () => {
    const input = '5" wide\n\n#image("site-plan.png", width: 100%)'
    expect(rewriteTypstImagePaths(input, { 'site-plan.png': 'media/site-plan.png' })).toBe(
      '5" wide\n\n#image("media/site-plan.png", width: 100%)',
    )
  })

  it('rewrites paths emitted by markdownToTypst using the resolver path map', async () => {
    const markdown = '![Plan](images/site-plan.png)\n'
    const workspace = new MemoryWorkspace({
      'docs/response.md': markdown,
      'docs/images/site-plan.png': bytes('plan'),
    })
    const media = collectMediaReferences(markdown)
    const { typst } = markdownToTypst(markdown)
    const assets = await resolveRenderAssets(workspace.open(), {
      documentPath: 'docs/response.md',
      media,
      theme: null,
    })

    expect(assets.diagnostics).toEqual([])
    expect(rewriteTypstImagePaths(typst, assets.pathMap)).toBe(
      '#image("media/docs/images/site-plan.png", width: 100%)',
    )
  })

  it('finds media whose names contain spaces', async () => {
    const workspace = new MemoryWorkspace({ 'bids/site plan.png': new Uint8Array([1, 2]) })
    const media = collectMediaReferences('![Plan](<site plan.png>)')
    const result = await resolveRenderAssets(workspace.open(), { documentPath: 'bids/response.md', media, theme: null })
    expect(result.diagnostics).toEqual([])
    expect(Object.keys(result.files)).toEqual(['media/bids/site plan.png'])
    expect(result.pathMap[media[0]!.path]).toBe('media/bids/site plan.png')
  })
})
