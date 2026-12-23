import { collectMediaReferences, resolveRenderAssets, type RenderAssets, type RenderThemeAssets } from '../assets'
import { withDocumentDates } from '../date'
import {
  canExport,
  collect,
  fromFrontmatter,
  fromMarkdown,
  fromTheme,
  type Diagnostic,
} from '../diagnostics'
import { computeFormulas } from '../formulas'
import { parseDocument } from '../frontmatter'
import { BUILTIN_LAYOUTS, parseLayoutFields, validateAgainstLayout, type BuiltinLayoutId, type LayoutDeclaration } from '../layouts'
import { markdownToTypst } from '../markdown'
import { DEFAULT_PAPER_FORMAT, isPaperFormat } from '../paper'
import { fillPlaceholders } from '../placeholders'
import { BUILTIN_THEMES, resolveSettings } from '../settings/resolve'
import { normalizePath, readText, type StorageError, type StorageProvider, type VersionTag } from '../storage/provider'
import { parseTheme } from '../theme'
import { classifyFile, type WorkspaceEntry, type WorkspaceFile, type WorkspaceIndex, type WorkspaceKind, type WorkspaceSettings } from '../workspace'
import type { AgentError, AgentResult, DocumentAnalysis } from './types'

/** Maps provider errors to command errors; conflicts become typed `stale` errors. */
export function storageError(error: StorageError): AgentError {
  switch (error.code) {
    case 'conflict':
      return { code: 'stale', currentVersionTag: error.actualVersionTag }
    case 'invalid-path':
      return { code: 'invalid-path', message: `Invalid path '${error.path}'.`, path: error.path }
    case 'not-found':
      return { code: 'not-found', message: `File '${error.path}' was not found.`, path: error.path }
    case 'permission-lost':
      return { code: 'permission-lost', message: 'Workspace access was lost.' }
    case 'target-exists':
      return { code: 'target-exists', message: `A file already exists at '${error.path}'.`, path: error.path }
    case 'missing-template':
      return { code: 'not-found', message: `Template '${error.path}' was not found.`, path: error.path }
  }
}

export function normalizeDocumentPath(input: unknown): AgentResult<string> {
  if (typeof input !== 'string') {
    return { ok: false, error: { code: 'invalid-input', message: 'path must be a string.' } }
  }
  const normalized = normalizePath(input)
  if (!normalized.ok) {
    return { ok: false, error: { code: 'invalid-path', message: `Invalid path '${input}'.`, path: input } }
  }
  const path = normalized.value
  if (!path.endsWith('.md')) {
    return { ok: false, error: { code: 'path-not-allowed', message: 'Document paths must end in .md.', path } }
  }
  const segments = path.split('/')
  if (segments.some(segment => segment.startsWith('.') || segment === 'node_modules')) {
    return {
      ok: false,
      error: { code: 'path-not-allowed', message: `Path '${path}' is inside an ignored folder.`, path },
    }
  }
  if (segments.length > 1 && ['profiles', 'themes', 'layouts', 'templates'].includes(segments[0])) {
    return {
      ok: false,
      error: { code: 'path-not-allowed', message: `Path '${path}' is reserved for workspace files, not documents.`, path },
    }
  }
  return { ok: true, value: path }
}

export function normalizeWritableFilePath(input: unknown): AgentResult<string> {
  if (typeof input !== 'string') {
    return { ok: false, error: { code: 'invalid-input', message: 'path must be a string.' } }
  }
  const normalized = normalizePath(input)
  if (!normalized.ok) {
    return { ok: false, error: { code: 'invalid-path', message: `Invalid path '${input}'.`, path: input } }
  }
  const path = normalized.value
  const segments = path.split('/')
  if (segments.some(segment => segment.startsWith('.') || segment === 'node_modules')) {
    return {
      ok: false,
      error: { code: 'path-not-allowed', message: `Path '${path}' is not a writable workspace file.`, path },
    }
  }
  if (path === 'wisch.json') return { ok: true, value: path }
  if (segments.length >= 2 && ['profiles', 'themes', 'layouts', 'templates'].includes(segments[0])) {
    return { ok: true, value: path }
  }
  return {
    ok: false,
    error: {
      code: 'path-not-allowed',
      message: 'Only profiles/, themes/, layouts/, templates/ and wisch.json can be written with write_file.',
      path,
    },
  }
}

export function missingVersionTag(input: unknown): AgentResult<VersionTag | null> {
  if (input === null) return { ok: true, value: null }
  if (typeof input === 'string') return { ok: true, value: input }
  return { ok: false, error: { code: 'invalid-input', message: 'baseVersionTag must be a version tag string or null.' } }
}

export interface ClassifiedFiles {
  files: WorkspaceFile[]
}

export async function listClassifiedFiles(
  provider: StorageProvider,
): Promise<AgentResult<ClassifiedFiles>> {
  const listed = await provider.list()
  if (!listed.ok) return { ok: false, error: storageError(listed.error) }
  const files: WorkspaceFile[] = []
  for (const entry of listed.value) {
    if (entry.kind !== 'file') continue
    const classified = classifyFile(entry.path)
    if (classified.kind !== 'ignored') files.push(classified)
  }
  return { ok: true, value: { files } }
}

export function findLiveEntry(
  files: readonly WorkspaceFile[],
  kind: WorkspaceKind,
  name: string,
): WorkspaceEntry | undefined {
  const found = files.find(file => file.kind === kind && 'id' in file && file.id === name)
  if (!found || !('id' in found)) return undefined
  return found as WorkspaceEntry
}

export function missingEntryDiagnostic(
  index: WorkspaceIndex | undefined,
  kind: WorkspaceKind,
  name: string,
): { severity: 'error'; code: string; message: string; suggestion?: string } {
  if (index) {
    const fromIndex = index.resolve(kind, name)
    if ('severity' in fromIndex) return fromIndex
  }
  return {
    severity: 'error',
    code: `missing-${kind}`,
    message: `No ${kind} named '${name}' in this workspace.`,
  }
}

export async function loadWorkspaceSettings(
  provider: StorageProvider,
): Promise<AgentResult<{ settings: WorkspaceSettings | null; diagnostics: Diagnostic[] }>> {
  const result = await readText(provider, 'wisch.json')
  if (!result.ok) {
    if (result.error.code === 'not-found') {
      return { ok: true, value: { settings: null, diagnostics: [] } }
    }
    return { ok: false, error: storageError(result.error) }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(result.value.text)
  } catch (error) {
    return {
      ok: true,
      value: {
        settings: null,
        diagnostics: [{
          severity: 'error',
          code: 'invalid-workspace-settings',
          message: `wisch.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
          source: 'workspace',
          location: { file: 'wisch.json' },
        }],
      },
    }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {
      ok: true,
      value: {
        settings: null,
        diagnostics: [{
          severity: 'error',
          code: 'invalid-workspace-settings',
          message: 'wisch.json must contain a JSON object.',
          source: 'workspace',
          location: { file: 'wisch.json' },
        }],
      },
    }
  }
  return { ok: true, value: { settings: parsed as WorkspaceSettings, diagnostics: [] } }
}

interface LoadedProfile {
  id: string
  path: string
  data: Record<string, unknown>
}

async function readProfileFile(
  provider: StorageProvider,
  path: string,
): Promise<AgentResult<Record<string, unknown> | null>> {
  const result = await readText(provider, path)
  if (!result.ok) {
    if (result.error.code === 'not-found') return { ok: true, value: null }
    return { ok: false, error: storageError(result.error) }
  }
  try {
    const parsed: unknown = JSON.parse(result.value.text)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return { ok: true, value: parsed as Record<string, unknown> }
    }
  } catch {
    // Invalid profile JSON is treated as an empty profile; document settings diagnostics cover missing files.
  }
  return { ok: true, value: {} }
}

function shiftLineDiagnostics(diagnostics: readonly Diagnostic[], offset: number): Diagnostic[] {
  if (offset === 0) return diagnostics.map(diagnostic => ({ ...diagnostic }))
  return diagnostics.map(diagnostic => {
    if (diagnostic.location && 'line' in diagnostic.location) {
      return {
        ...diagnostic,
        location: { ...diagnostic.location, line: diagnostic.location.line + offset },
      }
    }
    return { ...diagnostic }
  })
}

/** Runs the full validation pipeline and returns every intermediate needed for rendering. */
export async function analyzeDocument(
  provider: StorageProvider,
  index: WorkspaceIndex | undefined,
  documentPath: string,
  browserLocale = 'en',
  now?: Date,
): Promise<AgentResult<DocumentAnalysis>> {
  const pathResult = normalizeDocumentPath(documentPath)
  if (!pathResult.ok) return pathResult
  const path = pathResult.value

  const read = await readText(provider, path)
  if (!read.ok) return { ok: false, error: storageError(read.error) }
  return analyzeSource(provider, index, path, read.value.text, read.value.versionTag, browserLocale, now)
}

/**
 * Runs the same validation pipeline as `analyzeDocument` on `source` as given,
 * such as unsaved editor text. Settings, profiles, themes, layouts and media
 * still come from the workspace.
 */
export async function analyzeSource(
  provider: StorageProvider,
  index: WorkspaceIndex | undefined,
  documentPath: string,
  source: string,
  versionTag: VersionTag | null,
  browserLocale = 'en',
  now?: Date,
): Promise<AgentResult<DocumentAnalysis>> {
  const pathResult = normalizeDocumentPath(documentPath)
  if (!pathResult.ok) return pathResult
  const path = pathResult.value

  const parsed = parseDocument(source, path)
  const frontmatterDiagnostics = fromFrontmatter(parsed.diagnostics)
  const data = parsed.data as Record<string, unknown>

  const classified = await listClassifiedFiles(provider)
  if (!classified.ok) return classified
  const files = classified.value.files

  const ws = await loadWorkspaceSettings(provider)
  if (!ws.ok) return ws
  const workspaceSettings = ws.value.settings
  const workspaceDiagnostics = ws.value.diagnostics

  // Resolution must see live files, even before the index's watch events arrive.
  const resolveAdapter: Pick<WorkspaceIndex, 'resolve'> = {
    resolve(kind, name) {
      const entry = findLiveEntry(files, kind, name)
      if (entry) return entry
      return missingEntryDiagnostic(index, kind, name)
    },
  }

  const documentSettings: {
    profile?: string | null
    theme?: string
    layout?: string
    locale?: string
  } = {}
  if (typeof data.profile === 'string' || data.profile === null) {
    documentSettings.profile = data.profile as string | null
  }
  if (typeof data.theme === 'string') documentSettings.theme = data.theme
  if (typeof data.layout === 'string') documentSettings.layout = data.layout
  if (typeof data.locale === 'string') documentSettings.locale = data.locale

  // Pre-read the profile that resolution is about to select, for its suggested theme.
  const candidateProfileId =
    documentSettings.profile !== undefined
      ? documentSettings.profile
      : workspaceSettings?.profile !== undefined
        ? workspaceSettings.profile
        : null
  let candidateProfile: LoadedProfile | null = null
  if (typeof candidateProfileId === 'string') {
    const entry = findLiveEntry(files, 'profile', candidateProfileId)
    if (entry) {
      const profileData = await readProfileFile(provider, entry.path)
      if (!profileData.ok) return profileData
      if (profileData.value !== null) {
        candidateProfile = { id: candidateProfileId, path: entry.path, data: profileData.value }
      }
    }
  }

  const resolved = resolveSettings({
    document: documentSettings,
    workspace: workspaceSettings,
    index: resolveAdapter,
    readProfileSuggestedTheme: (id) =>
      candidateProfile && candidateProfile.id === id && typeof candidateProfile.data.theme === 'string'
        ? candidateProfile.data.theme
        : undefined,
    browserLocale,
  })

  const settings = {
    ...resolved.settings,
    paper: isPaperFormat(workspaceSettings?.paper) ? workspaceSettings.paper : DEFAULT_PAPER_FORMAT,
  }
  const settingsDiagnostics: Diagnostic[] = resolved.diagnostics.map(diagnostic => ({
    severity: diagnostic.severity,
    code: diagnostic.code,
    message: diagnostic.message,
    source: 'settings',
    ...(diagnostic.suggestion !== undefined ? { suggestion: diagnostic.suggestion } : {}),
  }))

  // Selected profile data (may differ from the candidate only when resolution changed it).
  let profile: DocumentAnalysis['profile'] = null
  if (typeof settings.profile === 'string') {
    if (candidateProfile && candidateProfile.id === settings.profile) {
      profile = { id: candidateProfile.id, data: candidateProfile.data }
    } else {
      const entry = findLiveEntry(files, 'profile', settings.profile)
      if (entry) {
        const profileData = await readProfileFile(provider, entry.path)
        if (!profileData.ok) return profileData
        if (profileData.value !== null) profile = { id: settings.profile, data: profileData.value }
      }
    }
  }

  // A workspace layout file wins over the built-in layout with the same id.
  let layoutSource: string | null = null
  const layoutEntry = findLiveEntry(files, 'layout', settings.layout)
  if (layoutEntry) {
    const layoutRead = await readText(provider, layoutEntry.path)
    if (!layoutRead.ok) {
      if (layoutRead.error.code !== 'not-found') return { ok: false, error: storageError(layoutRead.error) }
    } else {
      layoutSource = layoutRead.value.text
    }
  }
  if (layoutSource === null && Object.hasOwn(BUILTIN_LAYOUTS, settings.layout)) {
    layoutSource = BUILTIN_LAYOUTS[settings.layout as BuiltinLayoutId].source
  }
  let layoutDeclaration: LayoutDeclaration = { fields: {}, profile: {} }
  let layoutParseDiagnostics: Diagnostic[] = []
  if (layoutSource !== null) {
    const parsedLayout = parseLayoutFields(layoutSource)
    layoutDeclaration = parsedLayout.declaration
    layoutParseDiagnostics = parsedLayout.diagnostics
  }

  // Theme for rendering assets and theme diagnostics.
  let theme: DocumentAnalysis['theme'] = { id: settings.theme, theme: null, source: null }
  let themeDiagnostics: Diagnostic[] = []
  if (!BUILTIN_THEMES.includes(settings.theme)) {
    const entry = findLiveEntry(files, 'theme', settings.theme)
    if (entry) {
      const themeRead = await readText(provider, entry.path)
      if (!themeRead.ok) {
        if (themeRead.error.code !== 'not-found') return { ok: false, error: storageError(themeRead.error) }
      } else {
        let parsedJson: unknown = null
        let jsonOk = true
        try {
          parsedJson = JSON.parse(themeRead.value.text)
        } catch {
          jsonOk = false
        }
        if (jsonOk) {
          const parsedTheme = parseTheme(parsedJson)
          theme = { id: settings.theme, theme: parsedTheme.theme, source: themeRead.value.text }
          themeDiagnostics = fromTheme(parsedTheme.diagnostics, entry.path)
        } else {
          theme = { id: settings.theme, theme: null, source: themeRead.value.text }
          themeDiagnostics = [{
            severity: 'error',
            code: 'invalid-theme',
            message: 'Theme file is not valid JSON.',
            source: 'theme',
            location: { file: entry.path },
          }]
        }
      }
    }
  }

  const formulaResult = computeFormulas(withDocumentDates(data, now))
  const computed = formulaResult.data
  const formulaDiagnostics: Diagnostic[] = formulaResult.diagnostics.map(diagnostic => ({
    severity: diagnostic.severity,
    code: diagnostic.code,
    message: diagnostic.message,
    source: 'formula',
    location: { field: diagnostic.path },
  }))

  const locale = settings.locale
  const fill = fillPlaceholders(
    parsed.body,
    {
      data: computed,
      profile: profile ? profile.data : null,
      locale,
    },
    { mode: 'preview' },
  )
  const placeholderDiagnostics = shiftLineDiagnostics(fill.diagnostics, parsed.bodyStartLine - 1)

  const markdownResult = markdownToTypst(fill.markdown)
  const markdownDiagnostics = fromMarkdown(markdownResult.diagnostics, parsed.bodyStartLine)

  const layoutFieldDiagnostics = validateAgainstLayout(layoutDeclaration, computed, profile ? profile.data : null)

  const themeAssets: RenderThemeAssets | null =
    theme.theme !== null
      ? {
          id: theme.id,
          ...(theme.theme.logo !== undefined ? { logo: theme.theme.logo } : {}),
          ...(theme.theme.fonts.files !== undefined ? { fonts: { files: theme.theme.fonts.files } } : {}),
        }
      : null
  const media = collectMediaReferences(fill.markdown)
  const assetResult = await resolveRenderAssets(provider, {
    documentPath: path,
    media,
    theme: themeAssets,
  })
  const mediaDiagnostics = shiftLineDiagnostics(assetResult.diagnostics, parsed.bodyStartLine - 1)

  const diagnostics = collect(
    frontmatterDiagnostics,
    workspaceDiagnostics,
    settingsDiagnostics,
    formulaDiagnostics,
    placeholderDiagnostics,
    markdownDiagnostics,
    layoutParseDiagnostics,
    layoutFieldDiagnostics,
    themeDiagnostics,
    mediaDiagnostics,
  )
  const exportCheck = canExport(diagnostics)
  const blocking = exportCheck.ok ? [] : exportCheck.blocking

  const assets: RenderAssets = assetResult

  return {
    ok: true,
    value: {
      path,
      source,
      versionTag,
      data,
      computed,
      body: parsed.body,
      bodyStartLine: parsed.bodyStartLine,
      markdown: fill.markdown,
      typst: markdownResult.typst,
      lineMap: markdownResult.lineMap,
      settings,
      profile,
      theme,
      layout: { id: settings.layout, source: layoutSource, declaration: layoutDeclaration },
      assets,
      diagnostics,
      canExport: exportCheck.ok,
      blocking,
    },
  }
}
