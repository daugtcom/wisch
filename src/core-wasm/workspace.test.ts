import {
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest'
import { MemoryWorkspace } from '../core/storage/memory'
import type { Unsubscribe } from '../core/storage/provider'
import {
  createWorkspaceIndex,
  classifyFile,
  type WorkspaceDiagnostic,
  type WorkspaceFile,
  type WorkspaceIndex,
} from './workspace'

async function flush(): Promise<void> {
  await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
}

function files(records: Record<string, string | Uint8Array>) {
  return new MemoryWorkspace(records)
}

function fileBytes(content: string) {
  return new TextEncoder().encode(content)
}

async function collectChanged(index: WorkspaceIndex): Promise<{ stop: Unsubscribe; seen: { files: WorkspaceFile[]; diagnostics: readonly WorkspaceDiagnostic[] }[] }> {
  const seen: { files: WorkspaceFile[]; diagnostics: readonly WorkspaceDiagnostic[] }[] = []
  const stop = index.onChange(() => {
    seen.push({ files: [...index.files], diagnostics: [...index.diagnostics] })
  })
  return { stop, seen }
}

describe('workspace index', () => {
  describe('classifyFile', () => {
    it('classifies every kind', () => {
      expect(classifyFile('wisch.json')).toEqual({ kind: 'workspace-settings', path: 'wisch.json' })
      expect(classifyFile('profiles/daugt.json')).toEqual({ kind: 'profile', id: 'daugt', path: 'profiles/daugt.json' })
      expect(classifyFile('themes/daugt/theme.json')).toEqual({ kind: 'theme', id: 'daugt', path: 'themes/daugt/theme.json' })
      expect(classifyFile('layouts/tender-response.typ')).toEqual({ kind: 'layout', id: 'tender-response', path: 'layouts/tender-response.typ' })
      expect(classifyFile('templates/nda.md')).toEqual({ kind: 'template', id: 'nda', path: 'templates/nda.md' })
      expect(classifyFile('bids/2026/response.md')).toEqual({ kind: 'document', path: 'bids/2026/response.md' })
      expect(classifyFile('logo.png')).toEqual({ kind: 'asset', path: 'logo.png' })
      expect(classifyFile('.wisch/history.json')).toEqual({ kind: 'ignored', path: '.wisch/history.json' })
      expect(classifyFile('node_modules/pkg/index.js')).toEqual({ kind: 'ignored', path: 'node_modules/pkg/index.js' })
    })

    it('classifies nested documents and templates', () => {
      expect(classifyFile('bids/2026-12-stadt-wien/response.md')).toEqual({
        kind: 'document',
        path: 'bids/2026-12-stadt-wien/response.md',
      })
      expect(classifyFile('templates/contracts/nda.md')).toEqual({
        kind: 'template',
        id: 'contracts/nda',
        path: 'templates/contracts/nda.md',
      })
      expect(classifyFile('templates/sub/deep/memo.md')).toEqual({
        kind: 'template',
        id: 'sub/deep/memo',
        path: 'templates/sub/deep/memo.md',
      })
    })

    it('treats a dot-file at top level as ignored', () => {
      expect(classifyFile('.env')).toEqual({ kind: 'ignored', path: '.env' })
      expect(classifyFile('.gitignore')).toEqual({ kind: 'ignored', path: '.gitignore' })
    })

    it('treats a file directly under node_modules as ignored', () => {
      expect(classifyFile('node_modules/react/index.js')).toEqual({ kind: 'ignored', path: 'node_modules/react/index.js' })
    })

    it('treats a dot-segment anywhere as ignored', () => {
      expect(classifyFile('bids/.tmp/response.md')).toEqual({ kind: 'ignored', path: 'bids/.tmp/response.md' })
    })
  })

  describe('createWorkspaceIndex', () => {
    it('classifies every kind and ignores dot-folders and node_modules', async () => {
      const workspace = files({
        'wisch.json': '{}',
        'profiles/daugt-gmbh.json': '{}',
        'profiles/alice.json': '{}',
        'themes/daugt/theme.json': '{}',
        'themes/daugt/logo.png': fileBytes('image'),
        'layouts/tender-response.typ': '',
        'templates/nda.md': '---\nNDA\n',
        'templates/invoice.md': '---\nInvoice\n',
        'bids/2026/response.md': '# Response\n',
        'bids/2026/site-plan.png': fileBytes('png'),
        'notes/readme.md': '# Notes\n',
        '.wisch/history.json': '{}',
        'node_modules/pkg/index.js': 'console.log(1)',
      })
      const index = await createWorkspaceIndex(workspace.open())

      const kinds = new Map<string, string[]>()
      for (const file of index.files) {
        const list = kinds.get(file.kind) ?? []
        list.push((file as { id?: string; path: string }).path ?? file.path)
        kinds.set(file.kind, list)
      }

      expect(kinds.get('workspace-settings')).toEqual(['wisch.json'])
      expect(kinds.get('profile')).toEqual(['profiles/alice.json', 'profiles/daugt-gmbh.json'])
      expect(kinds.get('theme')).toEqual(['themes/daugt/theme.json'])
      expect(kinds.get('layout')).toEqual(['layouts/tender-response.typ'])
      expect(kinds.get('template')).toEqual(['templates/invoice.md', 'templates/nda.md'])
      expect(kinds.get('document')).toEqual(['bids/2026/response.md', 'notes/readme.md'])
      expect(kinds.get('asset')).toEqual(['bids/2026/site-plan.png', 'themes/daugt/logo.png'])
      expect(kinds.get('ignored')).toEqual(['.wisch/history.json', 'node_modules/pkg/index.js'])
      expect(index.diagnostics).toEqual([])
    })

    it('missing wisch.json is valid and produces no settings', async () => {
      const workspace = files({ 'profiles/daugt.json': '{}' })
      const index = await createWorkspaceIndex(workspace.open())

      expect(index.files.some(f => f.kind === 'workspace-settings')).toBe(false)
      expect(index.diagnostics).toEqual([])
    })

    it('invalid wisch.json produces a diagnostic, not a throw', async () => {
      const workspace = files({ 'wisch.json': '{not valid json' })
      await expect(createWorkspaceIndex(workspace.open())).resolves.toBeDefined()
      const index = await createWorkspaceIndex(workspace.open())

      expect(index.diagnostics).toHaveLength(1)
      expect(index.diagnostics[0]).toMatchObject({
        severity: 'error',
        code: 'invalid-workspace-settings',
        message: expect.stringContaining('not valid JSON'),
      })
      expect(index.files.some(f => f.kind === 'workspace-settings')).toBe(true)
    })
  })

  describe('resolve', () => {
    let index: WorkspaceIndex

    beforeEach(async () => {
      const workspace = files({
        'wisch.json': '{}',
        'profiles/daugt-gmbh.json': '{}',
        'profiles/alice.json': '{}',
        'themes/daugt/theme.json': '{}',
        'themes/plain/theme.json': '{}',
        'layouts/plain.typ': '',
        'layouts/tender-response.typ': '',
        'templates/nda.md': 'NDA\n',
        'templates/invoice.md': 'Invoice\n',
      })
      index = await createWorkspaceIndex(workspace.open())
    })

    it('hits for profile, theme, layout and template', () => {
      const profile = index.resolve('profile', 'daugt-gmbh') as { kind: string }
      expect(profile.kind).toBe('profile')
      expect((index.resolve('profile', 'alice') as { kind: string }).kind).toBe('profile')
      expect((index.resolve('theme', 'daugt') as { kind: string }).kind).toBe('theme')
      expect((index.resolve('theme', 'plain') as { kind: string }).kind).toBe('theme')
      expect((index.resolve('layout', 'plain') as { kind: string }).kind).toBe('layout')
      expect((index.resolve('layout', 'tender-response') as { kind: string }).kind).toBe('layout')
      expect((index.resolve('template', 'nda') as { kind: string }).kind).toBe('template')
      expect((index.resolve('template', 'invoice') as { kind: string }).kind).toBe('template')
    })

    it('misses without a suggestion when nothing is similar', () => {
      const result = index.resolve('profile', 'nonexistent') as { code: string; message: string; suggestion?: string }
      expect(result.code).toBe('missing-profile')
      expect(result.message).toContain("nonexistent")
      expect(result.suggestion).toBeUndefined()
    })

    it('suggests the closest existing name', () => {
      const result = index.resolve('profile', 'daugt') as { code: string; suggestion?: string }
      expect(result.code).toBe('missing-profile')
      expect(result.suggestion).toBe('daugt-gmbh')
    })

    it('suggests a prefix match', () => {
      const result = index.resolve('template', 'nd') as { code: string; suggestion?: string }
      expect(result.code).toBe('missing-template')
      expect(result.suggestion).toBe('nda')
    })
  })

  describe('incremental updates', () => {
    it('adds a file after an outside write', async () => {
      const workspace = files({ 'profiles/daugt-gmbh.json': '{}' })
      const index = await createWorkspaceIndex(workspace.open())
      const { stop, seen } = await collectChanged(index)

      await workspace.outside.write('profiles/new.json', fileBytes('{}'))
      await flush()

      expect(index.files.some(f => f.kind === 'profile' && f.path === 'profiles/new.json')).toBe(true)
      expect(seen.length).toBeGreaterThan(0)
      expect(seen[seen.length - 1].files.some(f => f.kind === 'profile' && f.path === 'profiles/new.json')).toBe(true)
      stop()
    })

    it('removes a file after an outside delete', async () => {
      const workspace = files({ 'profiles/daugt-gmbh.json': '{}', 'profiles/old.json': '{}' })
      const index = await createWorkspaceIndex(workspace.open())
      const { stop, seen } = await collectChanged(index)

      await workspace.outside.remove('profiles/old.json')
      await flush()

      expect(index.files.some(f => f.path === 'profiles/old.json')).toBe(false)
      expect(index.files.some(f => f.path === 'profiles/daugt-gmbh.json')).toBe(true)
      expect(seen.length).toBeGreaterThan(0)
      stop()
    })

    it('updates resolve results after an outside write', async () => {
      const workspace = files({ 'profiles/daugt-gmbh.json': '{}' })
      const index = await createWorkspaceIndex(workspace.open())

      await workspace.outside.write('profiles/alice.json', fileBytes('{}'))
      await flush()

      expect((index.resolve('profile', 'alice') as { kind: string }).kind).toBe('profile')
    })

    it('stops updating after dispose', async () => {
      const workspace = files({ 'profiles/daugt-gmbh.json': '{}' })
      const index = await createWorkspaceIndex(workspace.open())
      const { stop, seen } = await collectChanged(index)

      index.dispose()
      await workspace.outside.write('profiles/new.json', fileBytes('{}'))
      await flush()

      expect(index.files.some(f => f.path === 'profiles/new.json')).toBe(false)
      expect(seen.length).toBe(0)
      stop()
    })
  })

  describe('settings and ordering', () => {
    it('exposes parsed wisch.json settings', async () => {
      const index = await createWorkspaceIndex(files({ 'wisch.json': '{"profile":"daugt","layout":"letter","paper":"letter"}' }).open())
      expect(index.settings).toEqual({ profile: 'daugt', layout: 'letter', paper: 'letter' })
    })

    it('diagnoses an unsupported paper format in wisch.json', async () => {
      const index = await createWorkspaceIndex(files({ 'wisch.json': '{"paper":"tabloid"}' }).open())
      expect(index.settings).toEqual({})
      expect(index.diagnostics).toEqual([expect.objectContaining({ code: 'invalid-workspace-settings', message: "The paper setting must be 'a4' or 'letter'." })])
    })

    it('rejects a wisch.json that is not an object', async () => {
      const index = await createWorkspaceIndex(files({ 'wisch.json': '[1]' }).open())
      expect(index.settings).toBeNull()
      expect(index.diagnostics[0]?.code).toBe('invalid-workspace-settings')
    })

    it('re-reads settings when wisch.json changes outside', async () => {
      const workspace = files({ 'wisch.json': '{"theme":"a"}' })
      const index = await createWorkspaceIndex(workspace.open())
      await workspace.outside.write('wisch.json', fileBytes('{"theme":"b"}'))
      await flush()
      await flush()
      expect(index.settings).toEqual({ theme: 'b' })
    })

    it('applies a burst of outside changes in order', async () => {
      const workspace = files({})
      const index = await createWorkspaceIndex(workspace.open())
      for (let i = 0; i < 20; i++) await workspace.outside.write(`docs/${i}.md`, fileBytes('x'))
      for (let i = 0; i < 10; i++) await workspace.outside.remove(`docs/${i}.md`)
      await flush()
      await flush()
      expect(index.files.filter(f => f.kind === 'document').map(f => f.path)).toEqual(
        Array.from({ length: 10 }, (_, i) => `docs/${i + 10}.md`).sort((a, b) => a.localeCompare(b)),
      )
    })

    it('prefers the closest prefix match', async () => {
      const index = await createWorkspaceIndex(
        files({ 'profiles/daugt-gmbh-holding.json': '{}', 'profiles/daugt-gmbh.json': '{}' }).open(),
      )
      expect((index.resolve('profile', 'daugt') as WorkspaceDiagnostic).suggestion).toBe('daugt-gmbh')
    })
  })
})
