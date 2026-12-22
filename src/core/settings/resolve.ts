import type { WorkspaceIndex, WorkspaceDiagnostic } from '../workspace/index'

/** Themes always available without a workspace file. */
export const BUILTIN_THEMES: readonly string[] = ['classic', 'modern', 'compact'] as const

/** Layouts always available without a workspace file. */
export const BUILTIN_LAYOUTS: readonly string[] = ['plain', 'letter', 'proposal', 'agreement', 'invoice'] as const

/** Built-in defaults applied when neither document nor workspace sets a field. */
const BUILTIN_PROFILE: string | null = null
const BUILTIN_THEME = 'classic'
const BUILTIN_LAYOUT = 'plain'

/** A non-throwing signal that a resolved setting cannot be satisfied. */
export interface Diagnostic {
  severity: 'error' | 'warning'
  code: string
  message: string
  suggestion?: string
}

export interface ResolveSettingsInput {
  document: {
    profile?: string | null
    theme?: string
    layout?: string
    locale?: string
  }
  workspace: {
    profile?: string | null
    theme?: string
    layout?: string
    locale?: string
  } | null
  index: Pick<WorkspaceIndex, 'resolve'>
  readProfileSuggestedTheme: (profileId: string) => string | undefined
  browserLocale: string
}

export interface ResolveSettingsResult {
  settings: {
    profile: string | null
    theme: string
    layout: string
    locale: string
  }
  sources: Record<'profile' | 'theme' | 'layout' | 'locale', 'document' | 'workspace' | 'profile' | 'builtin'>
  diagnostics: Diagnostic[]
}

/** The result of `index.resolve(kind, name)`: an entry or a diagnostic. */
type Resolved = ReturnType<Pick<WorkspaceIndex, 'resolve'>['resolve']>

/** Returns the diagnostic from a resolution, or undefined for an entry. */
function asDiagnostic(result: Resolved): WorkspaceDiagnostic | undefined {
  return 'severity' in result ? result : undefined
}

function missingDiagnostic(
  code: 'missing-profile' | 'missing-theme' | 'missing-layout',
  result: WorkspaceDiagnostic,
): Diagnostic {
  return {
    severity: 'error',
    code,
    message: result.message,
    ...(result.suggestion !== undefined ? { suggestion: result.suggestion } : {}),
  }
}

/**
 * Resolve a document's settings against workspace defaults and built-in
 * defaults, reporting provenance and any missing references.
 *
 * Precedence per field: document value → workspace default → built-in default.
 * A profile selects its suggested theme unless the document sets its own.
 * Built-in themes and layouts are never looked up in the index; anything else
 * must exist via `index.resolve(kind, name)` or a diagnostic is added without
 * substituting a different value.
 */
export function resolveSettings(input: ResolveSettingsInput): ResolveSettingsResult {
  const { document, workspace, index, readProfileSuggestedTheme, browserLocale } = input
  const diagnostics: Diagnostic[] = []
  const sources = {} as ResolveSettingsResult['sources']

  // --- profile ---
  let profile: string | null
  if (document.profile !== undefined) {
    profile = document.profile
    sources.profile = 'document'
  } else if (workspace?.profile !== undefined) {
    profile = workspace.profile
    sources.profile = 'workspace'
  } else {
    profile = BUILTIN_PROFILE
    sources.profile = 'builtin'
  }

  // --- theme ---
  let theme: string
  if (document.theme !== undefined) {
    theme = document.theme
    sources.theme = 'document'
  } else if (profile !== null) {
    const suggested = readProfileSuggestedTheme(profile)
    if (suggested !== undefined) {
      theme = suggested
      sources.theme = 'profile'
    } else if (workspace?.theme !== undefined) {
      theme = workspace.theme
      sources.theme = 'workspace'
    } else {
      theme = BUILTIN_THEME
      sources.theme = 'builtin'
    }
  } else if (workspace?.theme !== undefined) {
    theme = workspace.theme
    sources.theme = 'workspace'
  } else {
    theme = BUILTIN_THEME
    sources.theme = 'builtin'
  }

  // --- layout ---
  let layout: string
  if (document.layout !== undefined) {
    layout = document.layout
    sources.layout = 'document'
  } else if (workspace?.layout !== undefined) {
    layout = workspace.layout
    sources.layout = 'workspace'
  } else {
    layout = BUILTIN_LAYOUT
    sources.layout = 'builtin'
  }

  // --- locale ---
  let locale: string
  if (document.locale !== undefined) {
    locale = document.locale
    sources.locale = 'document'
  } else if (workspace?.locale !== undefined) {
    locale = workspace.locale
    sources.locale = 'workspace'
  } else {
    locale = browserLocale
    sources.locale = 'builtin'
  }

  // --- validate referenced profile/theme/layout exist (never substitute) ---
  if (profile !== null) {
    const missing = asDiagnostic(index.resolve('profile', profile))
    if (missing) diagnostics.push(missingDiagnostic('missing-profile', missing))
  }

  if (!BUILTIN_THEMES.includes(theme)) {
    const missing = asDiagnostic(index.resolve('theme', theme))
    if (missing) diagnostics.push(missingDiagnostic('missing-theme', missing))
  }

  if (!BUILTIN_LAYOUTS.includes(layout)) {
    const missing = asDiagnostic(index.resolve('layout', layout))
    if (missing) diagnostics.push(missingDiagnostic('missing-layout', missing))
  }

  // --- validate locale (any source) ---
  try {
    Intl.getCanonicalLocales(locale)
  } catch {
    diagnostics.push({
      severity: 'error',
      code: 'invalid-locale',
      message: `Invalid locale '${locale}'.`,
    })
  }

  return { settings: { profile, theme, layout, locale }, sources, diagnostics }
}