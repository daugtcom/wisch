/**
 * The native core behind `wisch ui`, reached over the local server's JSON API.
 *
 * Every operation is `POST /api/core/<operation>` with a JSON array of
 * positional arguments, authenticated like the storage API with the tab's
 * session token. Values arrive as JSON directly (not as JSON-encoded strings
 * as at the WASM boundary). Static lookups the UI uses during render (built-in
 * themes and layouts, paper formats, AGENTS.md names) are fetched once when the
 * core loads and answered synchronously afterwards.
 */
import { localToken, startSession } from '../storage/local-ui'
import type {
  ActiveSettings,
  AgentAnalyzeOptions,
  AgentCommandOptions,
  BuiltinLayoutId,
  BuiltinThemeId,
  Core,
  DocumentTrackerState,
  FieldEdit,
  FieldPath,
  HistoryFiles,
  HistoryWriteFiles,
  LayoutDeclaration,
  LineMap,
  PaperFormat,
  ParsedDocument,
  Theme,
  TrackerFile,
  TrackerFiles,
  WorkspaceIndexState,
  WorkspaceSnapshot,
} from './index'
import type { WorkspaceKind } from './workspace'
import type { EntityKind, MoveOptionsJson } from './move'
import type { RecordJson } from './history'

export interface HttpCoreOptions {
  /** The server's origin; empty for the page's own. */
  base?: string
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  token?: () => string
}

export interface HttpCore {
  core: Core
  /** Loads the static lookups; the core is ready afterwards. */
  prefetchStatic(): Promise<void>
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Matches the WASM boundary: strings are UTF-8; lone surrogates would be replaced. */
const loneSurrogate = /[\uD800-\uDFFF]/u

function trackerState(call: <T>(operation: string, args: unknown[]) => Promise<T>, handle: number): DocumentTrackerState {
  let freed = false
  return {
    path: () => call<string>('tracker.path', [handle]),
    baseVersionTag: () => call<string | null>('tracker.baseVersionTag', [handle]),
    savedSource: () => call<string | null>('tracker.savedSource', [handle]),
    isDirty: () => call<boolean>('tracker.isDirty', [handle]),
    edit: source => call<void>('tracker.edit', [handle, source]),
    confirmTag: tag => call<void>('tracker.confirmTag', [handle, tag]),
    duplicate: async () => trackerState(call, await call<number>('tracker.duplicate', [handle])),
    free: async () => {
      if (freed) return
      freed = true
      // A tracker replaced by restore/discard may already be gone.
      await call<void>('tracker.free', [handle]).catch(() => undefined)
    },
    apply: (events: unknown[], files: TrackerFiles) => call('tracker.apply', [handle, events, files]),
    save: (source, files) => call('tracker.save', [handle, source, files]),
    resolveConflict: (choice, mine, files) => call('tracker.resolveConflict', [handle, choice, mine, files]),
  }
}

export function createHttpCore(options: HttpCoreOptions = {}): HttpCore {
  const base = options.base ?? ''
  const send = options.fetch ?? ((url, init) => fetch(url, init))
  const token = options.token ?? localToken

  let themeIds: BuiltinThemeId[] = []
  let themeCache = new Map<string, Theme | null>()
  let layoutIds: BuiltinLayoutId[] = []
  let layoutSources = new Map<string, string | null>()
  let papers: PaperFormat[] = []
  let defaultPaper: PaperFormat = 'a4'
  let defaultThemeValue: Theme = {
    name: 'Classic',
    colors: { text: '#1a1a1a', accent: '#165949', muted: '#526253' },
    fonts: { body: 'Inter', heading: 'Literata' },
    sizes: { body: 11, small: 9, h1: 24, h2: 16, h3: 13 },
    spacing: { paragraph: 3, margin: { top: 22, right: 22, bottom: 22, left: 22 } },
  }
  let mdPath = 'AGENTS.md'
  let mdMarker = ''
  let formatGuide = ''

  async function call<T>(operation: string, args: unknown[]): Promise<T> {
    let response: Response
    try {
      response = await send(`${base}/api/core/${operation}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token()}`,
        },
        body: JSON.stringify(args),
      })
    } catch {
      throw new Error('The local core could not be reached.')
    }
    const answer = await response.json().catch(() => null) as
      | { ok?: boolean; value?: unknown; error?: string }
      | null
    if (answer?.ok === true) return answer.value as T
    throw new Error(answer?.error ?? `The local core answered ${response.status} for ${operation}.`)
  }

  const core: Core = {
    synchronous: false,

    createDocumentTracker: async (path: string, file: TrackerFile | null) =>
      trackerState(call, await call<number>('tracker.create', [path, file])),
    workspaceIdentity: parts => call<string>('workspaceIdentity', [parts.map(part => Array.from(part))]),
    classifyFile: path => call('classifyFile', [path]),
    createWorkspaceIndexState: async (): Promise<WorkspaceIndexState> => {
      const handle = await call<number>('index.create', [])
      let disposed = false
      return {
        load: entries => call<void>('index.load', [handle, entries]),
        apply: events => call<boolean>('index.apply', [handle, events]),
        setSettings: text => call<void>('index.setSettings', [handle, text]),
        snapshot: () => call<WorkspaceSnapshot>('index.snapshot', [handle]),
        resolve: (kind: WorkspaceKind, name: string) => call('index.resolve', [handle, kind, name]),
        dispose: async () => {
          if (disposed) return
          disposed = true
          await call<void>('index.drop', [handle]).catch(() => undefined)
        },
      }
    },

    historyEntries: (documentPath: string, files: HistoryFiles) =>
      call('history_entries', [documentPath, files]),
    historyEntryPath: (documentPath: string, entryId: string, files: HistoryFiles) =>
      call('history_entry_path', [documentPath, entryId, files]),
    compareSources: (before: string, after: string, filename: string) =>
      call('compare_sources', [before, after, filename]),
    recordEntry: (documentPath: string, source: string, entry: RecordJson, files: HistoryWriteFiles) =>
      call('recordEntry', [documentPath, source, entry, files]),
    renameDocumentHistory: (from: string, to: string, files: HistoryWriteFiles) =>
      call('renameDocumentHistory', [from, to, files]),
    pruneEntries: (documentPath: string, now: string, files: HistoryWriteFiles) =>
      call('pruneEntries', [documentPath, { now }, files]),
    restoreEntry: (documentPath: string, entryId: string, expected: string | null, now: string, files: HistoryWriteFiles) =>
      call('restoreEntry', [documentPath, entryId, { expected, now }, files]),
    restoreField: (documentPath: string, entryId: string, field: string, expected: string | null, now: string, files: HistoryWriteFiles) =>
      call('restoreField', [documentPath, entryId, { field, expected, now }, files]),
    restoreTextChanges: (documentPath: string, entryId: string, selected: number[], expected: string | null, now: string, files: HistoryWriteFiles) =>
      call('restoreTextChanges', [documentPath, entryId, { selected, expected, now }, files]),
    createFromTemplate: (templateId: string, target: string, files: HistoryWriteFiles) =>
      call('createFromTemplate', [templateId, target, files]),
    duplicateDocument: (sourcePath: string, target: string, files: HistoryWriteFiles) =>
      call('duplicateDocument', [sourcePath, target, files]),
    saveAsTemplate: (documentPath: string, templateId: string, files: HistoryWriteFiles) =>
      call('saveAsTemplate', [documentPath, templateId, files]),
    moveDocument: (from: string, to: string, moveOptions: MoveOptionsJson, entries: unknown[], files: HistoryWriteFiles) =>
      call('moveDocument', [from, to, moveOptions, entries, files]),
    renameEntity: (kind: EntityKind, oldName: string, newName: string, updateReferences: boolean, entries: unknown[], files: HistoryWriteFiles) =>
      call('renameEntity', [kind, oldName, newName, updateReferences, entries, files]),
    removeTemplateField: source => call<string>('remove_template_field', [source]),

    parseDocument: (source: string, file: string) => call<ParsedDocument>('parse_document', [source, file]),
    frontmatterRegion: source => call('frontmatter_region', [source]),
    frontmatterFieldLine: (source: string, field: string) => call<number | null>('frontmatter_field_line', [source, field]),
    setFieldValue: async (source: string, path: FieldPath, edit: FieldEdit) => {
      if (loneSurrogate.test(source)) return { source, changed: false, error: 'Source contains an unpaired surrogate' }
      let args: unknown[]
      if ('value' in edit) {
        const json = JSON.stringify(edit.value)
        if (json === undefined) return { source, changed: false, error: 'Expected a JSON value' }
        args = [source, path, JSON.parse(json)]
      } else {
        // Omitting the value argument removes the field; an explicit null sets JSON null.
        args = [source, path]
      }
      try {
        return await call('set_frontmatter_field', args)
      } catch (error) {
        return { source, changed: false, error: messageOf(error) }
      }
    },
    replaceFrontmatterText: async (source: string, text: string) => {
      if (loneSurrogate.test(source) || loneSurrogate.test(text)) {
        return { source, changed: false, error: 'Source contains an unpaired surrogate' }
      }
      return await call('replace_frontmatter', [source, text])
    },
    getFieldValue: (data: unknown, path: FieldPath) => call('get_frontmatter_field', [data, path]),
    formatScalar: async (value: unknown) => {
      const json = JSON.stringify(value)
      if (json === undefined) throw new Error('Expected a JSON value')
      return await call<string>('format_frontmatter_scalar', [JSON.parse(json)])
    },
    documentSettingsFromData: data => call('document_settings', [data]),
    resolveSettings: input => call('resolve_settings', [input]),
    recordSettings: async (source: string, file: string, active: ActiveSettings) =>
      loneSurrogate.test(source)
        ? { source, recorded: false }
        : await call('record_settings', [source, file, active]),
    setTemplateField: async (source: string, id: string) => {
      if (loneSurrogate.test(source) || loneSurrogate.test(id)) throw new Error('Source contains an unpaired surrogate')
      try {
        return await call<string>('set_template_field', [source, id])
      } catch (error) {
        throw new Error(messageOf(error), { cause: error })
      }
    },

    computeFormulas: data => call('compute_formulas', [data]),
    markdownToHtml: body => call<string>('markdown_to_html', [body]),
    markdownToTypst: async (body: string) => {
      const parsed = await call<{ typst: string; diagnostics: unknown[]; lineMap?: LineMap }>('markdown_to_typst', [body])
      return {
        typst: parsed.typst,
        diagnostics: parsed.diagnostics as never,
        lineMap: parsed.lineMap ?? {},
      }
    },
    parseLayoutFields: source => call('parse_layout_fields', [source]),

    // Static lookups, answered synchronously from the cache filled on load.
    builtinLayoutIds: () => [...layoutIds],
    builtinLayoutSource: (id: string) => layoutSources.get(id) ?? null,
    validateAgainstLayout: (declaration: LayoutDeclaration, data: Record<string, unknown>, profile: Record<string, unknown> | null) =>
      call('validate_layout_fields', [declaration, data, profile]),
    validateProfile: profile => call('validate_profile', [profile]),
    isCalendarDate: async (value: unknown) => typeof value === 'string' ? await call<boolean>('is_calendar_date', [value]) : false,
    isBlankDate: async (value: unknown) => {
      if (value == null) return true
      if (typeof value !== 'string') return false
      return await call<boolean>('is_blank_date', [value])
    },
    withDocumentDates: (data: Record<string, unknown>, today: string) =>
      call('with_document_dates', [data, today]),
    paperFormats: () => [...papers],
    defaultPaperFormat: () => defaultPaper,
    isPaperFormat: (value): value is PaperFormat =>
      typeof value === 'string' && (papers as readonly string[]).includes(value),
    typstPaper: format => call<'a4' | 'us-letter'>('typst_paper', [format]),

    defaultTheme: () => structuredClone(defaultThemeValue),
    typstString: value => call<string>('typst_string', [value]),
    builtinThemeIds: () => [...themeIds],
    parseTheme: async (source: unknown) => {
      const parsed = await call<{ theme: Theme; diagnostics: never[] }>('parse_theme', [source === undefined ? null : source])
      return { theme: parsed.theme, diagnostics: parsed.diagnostics }
    },
    isBuiltinTheme: (id): id is BuiltinThemeId =>
      typeof id === 'string' && (themeIds as readonly string[]).includes(id),
    builtinTheme: (id: string) => {
      const theme = themeCache.get(id)
      return theme == null ? null : structuredClone(theme)
    },

    agentToolSchemas: () => call('agentToolSchemas', []),
    agentCommand: (name: string, input: unknown, commandOptions: AgentCommandOptions, entries: unknown[], files: HistoryWriteFiles) =>
      call('agentCommand', [name, input ?? null, commandOptions, entries, files]),
    agentAnalyze: (analyzeOptions: AgentAnalyzeOptions, entries: unknown[], files: HistoryWriteFiles) =>
      call('agentAnalyze', [analyzeOptions, entries, files]),
    agentDocumentPath: input => call('agentDocumentPath', [input ?? null]),
    agentsMdPath: () => mdPath,
    agentsMdMarker: () => mdMarker,
    agentsFormatGuide: () => formatGuide,
    agentsMdContent: (guide?: string) => call<string>('agentsMdContent', guide === undefined ? [] : [guide]),
    agentFenceFor: (content: string, language: string) => call('agentFenceFor', [content, language]),
    buildCopyForAiText: input => call<string>('buildCopyForAiText', [input ?? null]),
    extractMarkdownFromAiAnswer: answer => call<string>('extractMarkdownFromAiAnswer', [answer]),
    writeAgentsMd: (content: string, files: HistoryWriteFiles) => call('writeAgentsMd', [content, files]),
    collectCopyForAiText: (files, documentPath: string, source: string, supplied: HistoryWriteFiles) =>
      call('collectCopyForAiText', [files, documentPath, source, supplied]),
  }

  async function prefetchStatic() {
    const [
      nextThemeIds,
      nextLayoutIds,
      nextPapers,
      nextDefaultPaper,
      nextDefaultTheme,
      nextMdPath,
      nextMdMarker,
      nextGuide,
    ] = await Promise.all([
      call<BuiltinThemeId[]>('builtin_theme_ids', []),
      call<BuiltinLayoutId[]>('builtin_layout_ids', []),
      call<PaperFormat[]>('paper_formats', []),
      call<PaperFormat>('default_paper_format', []),
      call<Theme>('default_theme', []),
      call<string>('agentsMdPath', []),
      call<string>('agentsMdMarker', []),
      call<string>('agentsFormatGuide', []),
    ])
    const [themeEntries, layoutEntries] = await Promise.all([
      Promise.all(nextThemeIds.map(async id => [id, await call<Theme | null>('builtin_theme', [id])] as const)),
      Promise.all(nextLayoutIds.map(async id => [id, await call<string | null>('builtin_layout_source', [id])] as const)),
    ])
    themeIds = nextThemeIds
    layoutIds = nextLayoutIds
    papers = nextPapers
    defaultPaper = nextDefaultPaper
    defaultThemeValue = nextDefaultTheme
    mdPath = nextMdPath
    mdMarker = nextMdMarker
    formatGuide = nextGuide
    themeCache = new Map(themeEntries)
    layoutSources = new Map(layoutEntries)
  }

  return { core, prefetchStatic }
}

/** Waits for the tab's session, builds the HTTP backend and loads its static lookup tables. */
export async function loadCoreProvider(): Promise<Core> {
  if (!(await startSession())) {
    throw new Error('The Wisch core has no access to the local folder. Run `wisch ui` again and use the address it prints.')
  }
  const provider = createHttpCore()
  await provider.prefetchStatic()
  return provider.core
}
