/**
 * The main-thread WASM backend: wisch-core compiled without Typst.
 *
 * Only the hosted website imports this module; the `ui` build resolves
 * `virtual:wisch-core-provider` to `http-provider.ts` instead, so none of the
 * `virtual:wisch-light-engine-*` modules are resolved there.
 */
import * as glue from 'virtual:wisch-light-engine-glue'
import url from 'virtual:wisch-light-engine-wasm'
import type { StorageEntry } from '../storage/provider'
import type {
  BuiltinThemeId,
  Core,
  DocumentTrackerState,
  PaperFormat,
  Theme,
  TrackerFile,
  WorkspaceIndexState,
} from './index'
import { wasmModule } from './module'

const module = wasmModule(glue, url)
// Wasm strings use UTF-8. Reject lone surrogates on writes before the bridge
// can turn them into replacement characters in an otherwise unrelated line.
const loneSurrogate = /[\uD800-\uDFFF]/u

/**
 * The index lives in WASM memory, which is lost when any call traps. Its
 * inputs are kept here to build it again.
 */
function workspaceIndexState(): WorkspaceIndexState {
  const entries = new Map<string, StorageEntry>()
  let settings: string | null = null
  let index = module.guard(() => new glue.WorkspaceIndex())

  function call<T>(use: () => T): T {
    try {
      return module.guard(use)
    } catch {
      index = module.guard(() => new glue.WorkspaceIndex())
      module.guard(() => {
        index.load(JSON.stringify([...entries.values()]))
        index.setSettings(settings)
      })
      return module.guard(use)
    }
  }

  return {
    load: next => {
      entries.clear()
      for (const entry of next) entries.set(entry.path, entry)
      call(() => index.load(JSON.stringify(next)))
    },
    apply: events => {
      for (const event of events) {
        if (event.type === 'deleted') entries.delete(event.path)
        else entries.set(event.path, { kind: 'file', path: event.path, size: 0, versionTag: event.versionTag })
      }
      return call(() => index.apply(JSON.stringify(events)))
    },
    setSettings: text => {
      settings = text
      call(() => index.setSettings(text))
    },
    snapshot: () => JSON.parse(call(() => index.snapshot())),
    resolve: (kind, name) => JSON.parse(call(() => index.resolve(kind, name))),
  }
}

function documentTrackerState(path: string, file: TrackerFile | null): DocumentTrackerState {
  const initialFiles = JSON.stringify({ [path]: file })
  const initial = module.guard(() => {
    try {
      return new glue.DocumentTracker(path, initialFiles)
    } catch (error) {
      if (typeof error === 'string') throw new Error(error, { cause: error })
      throw error
    }
  })
  const wrap = (tracker: glue.DocumentTracker): DocumentTrackerState => ({
    path: () => module.guard(() => tracker.path()),
    baseVersionTag: () => module.guard(() => tracker.baseVersionTag() ?? null),
    savedSource: () => module.guard(() => tracker.savedSource() ?? null),
    isDirty: () => module.guard(() => tracker.isDirty()),
    edit: source => module.guard(() => tracker.edit(source)),
    confirmTag: tag => module.guard(() => tracker.confirmTag(tag)),
    duplicate: () => wrap(module.guard(() => tracker.duplicate())),
    free: () => tracker.free(),
    apply: (events, supplied) => JSON.parse(module.guard(() => tracker.apply(JSON.stringify(events), JSON.stringify(supplied)))),
    save: (source, supplied) => JSON.parse(module.guard(() => tracker.save(source, JSON.stringify(supplied)))),
    resolveConflict: (choice, mine, supplied) => JSON.parse(
      module.guard(() => tracker.resolveConflict(choice, mine, JSON.stringify(supplied))),
    ),
  })
  return wrap(initial)
}

const core: Core = {
  synchronous: true,
  createDocumentTracker: (path, file) => documentTrackerState(path, file),
  workspaceIdentity: parts => module.guard(() => glue.workspaceIdentity(parts.map(part => new Uint8Array(part)))).toString(),

  classifyFile: path => JSON.parse(module.guard(() => glue.classifyFile(path))),
  createWorkspaceIndexState: workspaceIndexState,
  historyEntries: (documentPath, files) => JSON.parse(module.guard(() => glue.history_entries(documentPath, JSON.stringify(files)))),
  historyEntryPath: (documentPath, entryId, files) => JSON.parse(module.guard(() => glue.history_entry_path(documentPath, entryId, JSON.stringify(files)))),
  compareSources: (before, after, filename) => JSON.parse(module.guard(() => glue.compare_sources(before, after, filename))),
  recordEntry: (documentPath, source, options, files) => JSON.parse(module.guard(() => glue.recordEntry(documentPath, source, JSON.stringify(options), JSON.stringify(files)))),
  renameDocumentHistory: (from, to, files) => JSON.parse(module.guard(() => glue.renameDocumentHistory(from, to, JSON.stringify(files)))),
  pruneEntries: (documentPath, now, files) => JSON.parse(module.guard(() => glue.pruneEntries(documentPath, JSON.stringify({ now }), JSON.stringify(files)))),
  restoreEntry: (documentPath, entryId, expected, now, files) => JSON.parse(module.guard(() => glue.restoreEntry(documentPath, entryId, JSON.stringify({ expected, now }), JSON.stringify(files)))),
  restoreField: (documentPath, entryId, field, expected, now, files) => JSON.parse(module.guard(() => glue.restoreField(documentPath, entryId, JSON.stringify({ field, expected, now }), JSON.stringify(files)))),
  restoreTextChanges: (documentPath, entryId, selected, expected, now, files) => JSON.parse(module.guard(() => glue.restoreTextChanges(documentPath, entryId, JSON.stringify({ selected, expected, now }), JSON.stringify(files)))),
  createFromTemplate: (templateId, target, files) => JSON.parse(module.guard(() => glue.createFromTemplate(templateId, target, JSON.stringify(files)))),
  duplicateDocument: (sourcePath, target, files) => JSON.parse(module.guard(() => glue.duplicateDocument(sourcePath, target, JSON.stringify(files)))),
  saveAsTemplate: (documentPath, templateId, files) => JSON.parse(module.guard(() => glue.saveAsTemplate(documentPath, templateId, JSON.stringify(files)))),
  moveDocument: (from, to, options, entries, files) => JSON.parse(module.guard(() => glue.moveDocument(from, to, JSON.stringify(options), JSON.stringify(entries), JSON.stringify(files)))),
  renameEntity: (kind, oldName, newName, updateReferences, entries, files) => JSON.parse(module.guard(() => glue.renameEntity(kind, oldName, newName, updateReferences, JSON.stringify(entries), JSON.stringify(files)))),
  removeTemplateField: source => module.guard(() => glue.remove_template_field(source)),

  parseDocument: (source, file) => JSON.parse(module.guard(() => glue.parse_document(source, file))),
  frontmatterRegion: source => JSON.parse(module.guard(() => glue.frontmatter_region(source))),
  frontmatterFieldLine: (source, field) => module.guard(() => glue.frontmatter_field_line(source, field)) ?? null,
  setFieldValue: (source, path, edit) => {
    if (loneSurrogate.test(source)) return { source, changed: false, error: 'Source contains an unpaired surrogate' }
    let value: string | undefined
    if ('value' in edit) {
      value = JSON.stringify(edit.value)
      if (value === undefined) return { source, changed: false, error: 'Expected a JSON value' }
    }
    try {
      return JSON.parse(module.guard(() => glue.set_frontmatter_field(source, JSON.stringify(path), value)))
    } catch (error) {
      if (typeof error === 'string') return { source, changed: false, error }
      throw error
    }
  },
  replaceFrontmatterText: (source, text) => {
    if (loneSurrogate.test(source) || loneSurrogate.test(text)) {
      return { source, changed: false, error: 'Source contains an unpaired surrogate' }
    }
    return JSON.parse(module.guard(() => glue.replace_frontmatter(source, text)))
  },
  getFieldValue: (data, path) => JSON.parse(module.guard(() => glue.get_frontmatter_field(JSON.stringify(data), JSON.stringify(path)))),
  formatScalar: value => module.guard(() => glue.format_frontmatter_scalar(JSON.stringify(value))),
  documentSettingsFromData: data => JSON.parse(module.guard(() => glue.document_settings(JSON.stringify(data)))),
  resolveSettings: input => JSON.parse(module.guard(() => glue.resolve_settings(JSON.stringify(input)))),
  recordSettings: (source, file, active) => loneSurrogate.test(source)
    ? { source, recorded: false }
    : JSON.parse(module.guard(() => glue.record_settings(source, file, JSON.stringify(active)))),
  setTemplateField: (source, id) => {
    if (loneSurrogate.test(source) || loneSurrogate.test(id)) throw new Error('Source contains an unpaired surrogate')
    try {
      return module.guard(() => glue.set_template_field(source, id))
    } catch (error) {
      if (typeof error === 'string') throw new Error(error)
      throw error
    }
  },

  computeFormulas: data => {
    const parsed = JSON.parse(module.guard(() => glue.compute_formulas(JSON.stringify(data))))
    return parsed
  },

  markdownToHtml: body => module.guard(() => glue.markdown_to_html(body)).toString(),

  markdownToTypst: body => {
    const parsed = JSON.parse(module.guard(() => glue.markdown_to_typst(body)))
    return {
      typst: parsed.typst,
      diagnostics: parsed.diagnostics,
      lineMap: parsed.lineMap ?? {},
    }
  },

  parseLayoutFields: source => {
    const parsed = JSON.parse(module.guard(() => glue.parse_layout_fields(source)))
    return parsed
  },
  builtinLayoutIds: () => JSON.parse(module.guard(() => glue.builtin_layout_ids())),
  builtinLayoutSource: id => module.guard(() => glue.builtin_layout_source(id)) ?? null,

  validateAgainstLayout: (declaration, data, profile) => {
    const parsed = JSON.parse(module.guard(() => glue.validate_layout_fields(
      JSON.stringify(declaration),
      JSON.stringify(data),
      JSON.stringify(profile),
    )))
    return parsed
  },

  validateProfile: profile => JSON.parse(module.guard(() => glue.validate_profile(JSON.stringify(profile)))),

  isCalendarDate: (value): value is string => {
    if (typeof value !== 'string') return false
    return module.guard(() => glue.is_calendar_date(value))
  },

  isBlankDate: value => {
    if (value == null) return true
    if (typeof value !== 'string') return false
    return module.guard(() => glue.is_blank_date(value))
  },

  withDocumentDates: (data, today) => {
    const parsed = JSON.parse(module.guard(() => glue.with_document_dates(JSON.stringify(data), today)))
    return parsed
  },

  paperFormats: () => JSON.parse(module.guard(() => glue.paper_formats())),
  defaultPaperFormat: () => module.guard(() => glue.default_paper_format()) as PaperFormat,

  isPaperFormat: (value): value is PaperFormat => {
    if (typeof value !== 'string') return false
    return module.guard(() => glue.is_paper_format(value))
  },

  typstPaper: format => module.guard(() => glue.typst_paper(format)).toString() as 'a4' | 'us-letter',

  defaultTheme: () => JSON.parse(module.guard(() => glue.default_theme())),
  typstString: value => module.guard(() => glue.typst_string(value)),
  builtinThemeIds: () => JSON.parse(module.guard(() => glue.builtin_theme_ids())),

  parseTheme: source => {
    const parsed = JSON.parse(module.guard(() => glue.parse_theme(JSON.stringify(source))))
    return parsed
  },

  isBuiltinTheme: (value): value is BuiltinThemeId => {
    if (typeof value !== 'string') return false
    return module.guard(() => glue.is_builtin_theme(value))
  },

  builtinTheme: (id: string): Theme | null => {
    const result = module.guard(() => glue.builtin_theme(id))
    return result == null ? null : (JSON.parse(result) as Theme)
  },

  agentToolSchemas: () => JSON.parse(module.guard(() => glue.agentToolSchemas())),
  agentCommand: (name, input, options, entries, files) => JSON.parse(module.guard(() =>
    glue.agentCommand(
      name,
      JSON.stringify(input ?? null),
      JSON.stringify(options),
      JSON.stringify(entries),
      JSON.stringify(files),
    ))),
  agentAnalyze: (options, entries, files) => JSON.parse(module.guard(() =>
    glue.agentAnalyze(JSON.stringify(options), JSON.stringify(entries), JSON.stringify(files)))),
  agentDocumentPath: input => JSON.parse(module.guard(() =>
    glue.agentDocumentPath(JSON.stringify(input ?? null)))),
  agentsMdPath: () => module.guard(() => glue.agentsMdPath()),
  agentsMdMarker: () => module.guard(() => glue.agentsMdMarker()),
  agentsFormatGuide: () => module.guard(() => glue.agentsFormatGuide()),
  agentsMdContent: guide => module.guard(() => glue.agentsMdContent(guide)),
  agentFenceFor: (content, language) => module.guard(() => glue.agentFenceFor(content, language)),
  buildCopyForAiText: input => module.guard(() => glue.buildCopyForAiText(JSON.stringify(input))),
  extractMarkdownFromAiAnswer: answer => module.guard(() => glue.extractMarkdownFromAiAnswer(answer)),
  writeAgentsMd: (content, files) => JSON.parse(module.guard(() =>
    glue.writeAgentsMd(content, JSON.stringify(files)))),
  collectCopyForAiText: (files, documentPath, source, supplied) => JSON.parse(module.guard(() =>
    glue.collectCopyForAiText(JSON.stringify(files), documentPath, source, JSON.stringify(supplied)))),
}


/** Loads the WASM module once and returns the synchronous backend. */
export async function loadCoreProvider(): Promise<Core> {
  await module.load()
  return core
}
