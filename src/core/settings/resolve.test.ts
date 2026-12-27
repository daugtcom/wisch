import { describe, it, expect } from 'vitest'
import { resolveSettings } from './resolve'
import { builtinLayoutIds, builtinThemeIds } from '../../core-wasm'
import type { WorkspaceEntry, WorkspaceDiagnostic } from '../../core-wasm/workspace'

type AnyIndexResolve = (kind: 'profile' | 'theme' | 'layout', name: string) => WorkspaceEntry | WorkspaceDiagnostic

interface FakeIndexOptions {
  entries?: Array<{ kind: 'profile' | 'theme' | 'layout'; id: string; path: string }>
  suggestions?: Record<string, string>
}

function makeIndex(options: FakeIndexOptions = {}) {
  const entries = options.entries ?? []
  const suggestions = options.suggestions ?? {}
  const calls: string[] = []
  const resolve: AnyIndexResolve = (kind, name) => {
    calls.push(`${kind}:${name}`)
    const entry = entries.find(e => e.kind === kind && e.id === name)
    if (entry) return entry
    const suggestion = suggestions[`${kind}:${name}`]
    return {
      severity: 'error' as const,
      code: `missing-${kind}`,
      message: `No ${kind} named '${name}' in this workspace.`,
      ...(suggestion !== undefined ? { suggestion } : {}),
    }
  }
  return { index: { resolve }, calls }
}

function suggestedThemeCalls() {
  const ids: string[] = []
  return {
    fn: (profileId: string) => {
      ids.push(profileId)
      return undefined
    },
    ids,
  }
}

describe('resolveSettings', () => {
  describe('built-in defaults', () => {
    it('uses built-in defaults when document and workspace are empty', () => {
      const { index, calls } = makeIndex()
      const result = resolveSettings({
        document: {},
        workspace: null,
        index,
        readProfileSuggestedTheme: () => undefined,
        browserLocale: 'en',
      })
      expect(result.settings).toEqual({
        profile: null,
        theme: 'classic',
        layout: 'plain',
        locale: 'en',
      })
      expect(result.sources).toEqual({
        profile: 'builtin',
        theme: 'builtin',
        layout: 'builtin',
        locale: 'builtin',
      })
      expect(result.diagnostics).toEqual([])
      expect(calls).toEqual([])
    })
  })

  describe('precedence', () => {
    it('document values win over workspace defaults', () => {
      const { index, calls } = makeIndex({
        entries: [
          { kind: 'profile', id: 'daugt', path: 'profiles/daugt.json' },
          { kind: 'theme', id: 'ocean', path: 'themes/ocean/theme.json' },
          { kind: 'layout', id: 'letter', path: 'layouts/letter.typ' }
        ]
      })
      const result = resolveSettings({
        document: { profile: 'daugt', theme: 'ocean', layout: 'letter', locale: 'de' },
        workspace: { profile: null, theme: 'classic', layout: 'plain', locale: 'en' },
        index,
        readProfileSuggestedTheme: () => undefined,
        browserLocale: 'en',
      })
      expect(result.settings).toEqual({
        profile: 'daugt',
        theme: 'ocean',
        layout: 'letter',
        locale: 'de',
      })
      expect(result.sources).toEqual({
        profile: 'document',
        theme: 'document',
        layout: 'document',
        locale: 'document',
      })
      expect(result.diagnostics).toEqual([])
      expect(calls).toEqual(['profile:daugt', 'theme:ocean'])
    })

    it('workspace defaults win over built-in defaults', () => {
      const { index, calls } = makeIndex({
        entries: [
          { kind: 'theme', id: 'ocean', path: 'themes/ocean/theme.json' },
          { kind: 'layout', id: 'letter', path: 'layouts/letter.typ' }
        ]
      })
      const result = resolveSettings({
        document: {},
        workspace: { profile: null, theme: 'ocean', layout: 'letter', locale: 'fr' },
        index,
        readProfileSuggestedTheme: () => undefined,
        browserLocale: 'en',
      })
      expect(result.settings).toEqual({
        profile: null,
        theme: 'ocean',
        layout: 'letter',
        locale: 'fr',
      })
      expect(result.sources).toEqual({
        profile: 'workspace',
        theme: 'workspace',
        layout: 'workspace',
        locale: 'workspace',
      })
      expect(result.diagnostics).toEqual([])
      expect(calls).toEqual(['theme:ocean'])
    })

    it('workspace profile is used when the document does not set one', () => {
      const { index, calls } = makeIndex({
        entries: [
          { kind: 'profile', id: 'daugt', path: 'profiles/daugt.json' },
          { kind: 'theme', id: 'ocean', path: 'themes/ocean/theme.json' }
        ]
      })
      const result = resolveSettings({
        document: {},
        workspace: { profile: 'daugt' },
        index,
        readProfileSuggestedTheme: (id) => (id === 'daugt' ? 'ocean' : undefined),
        browserLocale: 'en',
      })
      expect(result.settings.profile).toBe('daugt')
      expect(result.sources.profile).toBe('workspace')
      expect(result.settings.theme).toBe('ocean')
      expect(result.sources.theme).toBe('profile')
      expect(result.diagnostics).toEqual([])
      expect(calls).toEqual(['profile:daugt', 'theme:ocean'])
    })

    it('document locale wins over workspace and browser locale', () => {
      const result = resolveSettings({
        document: { locale: 'de' },
        workspace: { locale: 'fr' },
        index: { resolve: () => ({ kind: 'asset', path: 'x' }) },
        readProfileSuggestedTheme: () => undefined,
        browserLocale: 'en',
      })
      expect(result.settings.locale).toBe('de')
      expect(result.sources.locale).toBe('document')
      expect(result.diagnostics).toEqual([])
    })

    it('workspace locale wins over browser locale', () => {
      const result = resolveSettings({
        document: {},
        workspace: { locale: 'fr' },
        index: { resolve: () => ({ kind: 'asset', path: 'x' }) },
        readProfileSuggestedTheme: () => undefined,
        browserLocale: 'en',
      })
      expect(result.settings.locale).toBe('fr')
      expect(result.sources.locale).toBe('workspace')
    })

    it('browser locale is used when nothing else sets locale', () => {
      const result = resolveSettings({
        document: {},
        workspace: null,
        index: { resolve: () => ({ kind: 'asset', path: 'x' }) },
        readProfileSuggestedTheme: () => undefined,
        browserLocale: 'en-GB',
      })
      expect(result.settings.locale).toBe('en-GB')
      expect(result.sources.locale).toBe('builtin')
    })
  })

  describe('profile null', () => {
    it('profile: null in the document is an explicit choice of no letterhead', () => {
      const { index, calls } = makeIndex()
      const result = resolveSettings({
        document: { profile: null },
        workspace: { profile: 'daugt' },
        index,
        readProfileSuggestedTheme: () => 'ocean',
        browserLocale: 'en',
      })
      expect(result.settings.profile).toBeNull()
      expect(result.sources.profile).toBe('document')
      expect(result.settings.theme).toBe('classic')
      expect(result.sources.theme).toBe('builtin')
      expect(calls).toEqual([])
    })

    it('workspace profile: null means no letterhead', () => {
      const { index, calls } = makeIndex()
      const result = resolveSettings({
        document: {},
        workspace: { profile: null },
        index,
        readProfileSuggestedTheme: () => 'ocean',
        browserLocale: 'en',
      })
      expect(result.settings.profile).toBeNull()
      expect(result.sources.profile).toBe('workspace')
      expect(calls).toEqual([])
    })
  })

  describe('profile-suggested theme', () => {
    it('profile-suggested theme beats the workspace theme', () => {
      const { index, calls } = makeIndex({
        entries: [
          { kind: 'profile', id: 'daugt', path: 'profiles/daugt.json' },
          { kind: 'theme', id: 'ocean', path: 'themes/ocean/theme.json' }
        ]
      })
      const result = resolveSettings({
        document: {},
        workspace: { profile: 'daugt', theme: 'classic' },
        index,
        readProfileSuggestedTheme: (id) => (id === 'daugt' ? 'ocean' : undefined),
        browserLocale: 'en',
      })
      expect(result.settings.theme).toBe('ocean')
      expect(result.sources.theme).toBe('profile')
      expect(result.diagnostics).toEqual([])
      expect(calls).toEqual(['profile:daugt', 'theme:ocean'])
    })

    it('the document theme wins over the profile-suggested theme', () => {
      const { index, calls } = makeIndex({
        entries: [
          { kind: 'profile', id: 'daugt', path: 'profiles/daugt.json' },
          { kind: 'theme', id: 'letterpress', path: 'themes/letterpress/theme.json' }
        ]
      })
      const result = resolveSettings({
        document: { theme: 'letterpress' },
        workspace: { profile: 'daugt', theme: 'classic' },
        index,
        readProfileSuggestedTheme: (id) => (id === 'daugt' ? 'ocean' : undefined),
        browserLocale: 'en',
      })
      expect(result.settings.theme).toBe('letterpress')
      expect(result.sources.theme).toBe('document')
      expect(result.diagnostics).toEqual([])
      expect(calls).toEqual(['profile:daugt', 'theme:letterpress'])
    })
  })

  describe('missing references', () => {
    it('reports missing profile with the index suggestion and does not substitute', () => {
      const { index, calls } = makeIndex({
        entries: [{ kind: 'profile', id: 'daugt', path: 'profiles/daugt.json' }],
        suggestions: { 'profile:nope': 'daugt' },
      })
      const result = resolveSettings({
        document: { profile: 'nope' },
        workspace: null,
        index,
        readProfileSuggestedTheme: () => undefined,
        browserLocale: 'en',
      })
      expect(result.settings.profile).toBe('nope')
      expect(result.sources.profile).toBe('document')
      expect(result.diagnostics).toEqual([
        {
          severity: 'error',
          code: 'missing-profile',
          message: "No profile named 'nope' in this workspace.",
          suggestion: 'daugt',
        },
      ])
      expect(calls).toEqual(['profile:nope'])
    })

    it('reports missing theme with the index suggestion and does not substitute', () => {
      const { index, calls } = makeIndex({
        suggestions: { 'theme:nope': 'ocean' },
      })
      const result = resolveSettings({
        document: { theme: 'nope' },
        workspace: null,
        index,
        readProfileSuggestedTheme: () => undefined,
        browserLocale: 'en',
      })
      expect(result.settings.theme).toBe('nope')
      expect(result.sources.theme).toBe('document')
      expect(result.diagnostics).toEqual([
        {
          severity: 'error',
          code: 'missing-theme',
          message: "No theme named 'nope' in this workspace.",
          suggestion: 'ocean',
        },
      ])
      expect(calls).toEqual(['theme:nope'])
    })

    it('reports missing layout with the index suggestion and does not substitute', () => {
      const { index, calls } = makeIndex({
        suggestions: { 'layout:nope': 'letter' },
      })
      const result = resolveSettings({
        document: { layout: 'nope' },
        workspace: null,
        index,
        readProfileSuggestedTheme: () => undefined,
        browserLocale: 'en',
      })
      expect(result.settings.layout).toBe('nope')
      expect(result.sources.layout).toBe('document')
      expect(result.diagnostics).toEqual([
        {
          severity: 'error',
          code: 'missing-layout',
          message: "No layout named 'nope' in this workspace.",
          suggestion: 'letter',
        },
      ])
      expect(calls).toEqual(['layout:nope'])
    })

    it('reports a missing workspace profile without substituting', () => {
      const { index, calls } = makeIndex({
        entries: [],
        suggestions: { 'profile:daugt': 'daugt' },
      })
      const result = resolveSettings({
        document: {},
        workspace: { profile: 'daugt' },
        index,
        readProfileSuggestedTheme: () => undefined,
        browserLocale: 'en',
      })
      expect(result.settings.profile).toBe('daugt')
      expect(result.sources.profile).toBe('workspace')
      expect(result.diagnostics).toEqual([
        {
          severity: 'error',
          code: 'missing-profile',
          message: "No profile named 'daugt' in this workspace.",
          suggestion: 'daugt',
        },
      ])
      expect(calls).toEqual(['profile:daugt'])
    })

    it('built-ins never looked up', () => {
      const { index, calls } = makeIndex()
      const result = resolveSettings({
        document: { theme: 'classic', layout: 'plain' },
        workspace: null,
        index,
        readProfileSuggestedTheme: () => undefined,
        browserLocale: 'en',
      })
      expect(result.settings.theme).toBe('classic')
      expect(result.settings.layout).toBe('plain')
      expect(result.diagnostics).toEqual([])
      expect(calls).toEqual([])
    })

    it('exports the built-in themes and layouts', () => {
      expect(builtinThemeIds()).toEqual(['classic', 'modern', 'compact'])
      expect(builtinLayoutIds()).toEqual(['plain', 'letter', 'proposal', 'agreement', 'invoice'])
    })
  })

  describe('invalid locale', () => {
    it('reports invalid locale from the document', () => {
      const { index } = makeIndex()
      const result = resolveSettings({
        document: { locale: '' },
        workspace: null,
        index,
        readProfileSuggestedTheme: () => undefined,
        browserLocale: 'en',
      })
      expect(result.settings.locale).toBe('')
      expect(result.diagnostics).toEqual([
        { severity: 'error', code: 'invalid-locale', message: "Invalid locale ''.", },
      ])
    })

    it('reports invalid locale from the workspace', () => {
      const { index } = makeIndex()
      const result = resolveSettings({
        document: {},
        workspace: { locale: 'not a locale' },
        index,
        readProfileSuggestedTheme: () => undefined,
        browserLocale: 'en',
      })
      expect(result.settings.locale).toBe('not a locale')
      expect(result.diagnostics).toEqual([
        { severity: 'error', code: 'invalid-locale', message: "Invalid locale 'not a locale'.", },
      ])
    })

    it('accepts valid locales', () => {
      const { index } = makeIndex()
      const result = resolveSettings({
        document: { locale: 'en-GB' },
        workspace: null,
        index,
        readProfileSuggestedTheme: () => undefined,
        browserLocale: 'en',
      })
      expect(result.diagnostics).toEqual([])
    })
  })

  describe('readProfileSuggestedTheme', () => {
    it('is not called for null profiles and does not override an explicit theme', () => {
      const tracker = suggestedThemeCalls()
      const { index } = makeIndex({ entries: [{ kind: 'profile', id: 'daugt', path: 'profiles/daugt.json' }] })
      const result = resolveSettings({
        document: { profile: null, theme: 'ocean' },
        workspace: { profile: 'daugt' },
        index,
        readProfileSuggestedTheme: tracker.fn,
        browserLocale: 'en',
      })
      expect(tracker.ids).toEqual([])
      expect(result.settings.theme).toBe('ocean')
      expect(result.sources.theme).toBe('document')
    })
  })
})
