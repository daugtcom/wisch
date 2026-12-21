import { stringify } from 'yaml'
import { recordSettings } from '../frontmatter/record'
import { recordEntry } from '../history'
import { BUILTIN_LAYOUTS, parseLayoutFields, type BuiltinLayoutId } from '../layouts'
import { normalizePath, readText, writeText, type VersionTag } from '../storage/provider'
import { classifyFile, createWorkspaceIndex, type WorkspaceIndex } from '../workspace'
import {
  analyzeDocument,
  findLiveEntry,
  listClassifiedFiles,
  loadWorkspaceSettings,
  missingVersionTag,
  normalizeDocumentPath,
  normalizeWritableFilePath,
  storageError,
} from './analyze'
import { addTemplateField, replaceExactText, setFrontmatterField } from './edits'
import type {
  AgentCommands,
  AgentCommandsOptions,
  AgentError,
  AgentResult,
  CreateDocumentInput,
  DocumentPathInput,
  GetLayoutFieldsInput,
  LayoutFieldsResult,
  ListWorkspaceInput,
  PrepareExportResult,
  ReadFileInput,
  ReadFileResult,
  RenderPreviewResult,
  ReplaceTextInput,
  ReplaceTextResult,
  SaveVersionInput,
  SaveVersionResult,
  SetFieldInput,
  ValidateResult,
  WorkspaceListing,
  WriteDocumentInput,
  WriteFileInput,
  WriteResult,
} from './types'

type ExistingDocument =
  | { exists: true; source: string; versionTag: VersionTag }
  | { exists: false }

function failure<T>(error: AgentError): AgentResult<T> {
  return { ok: false, error }
}

function stale<T>(currentVersionTag: VersionTag | null): AgentResult<T> {
  return { ok: false, error: { code: 'stale', currentVersionTag } }
}

function invalidInput<T>(message: string): AgentResult<T> {
  return failure({ code: 'invalid-input', message })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Never throws: unexpected errors become an `internal` error result. */
async function guard<T>(task: () => Promise<AgentResult<T>>): Promise<AgentResult<T>> {
  try {
    return await task()
  } catch (error) {
    return failure({
      code: 'internal',
      message: error instanceof Error ? error.message : String(error),
    })
  }
}

export function createAgentCommands(options: AgentCommandsOptions): AgentCommands {
  const { provider, render } = options
  const browserLocale = options.browserLocale ?? 'en'
  const now = options.now ?? (() => new Date())

  let index: WorkspaceIndex | undefined = options.index
  let ownedIndex: WorkspaceIndex | undefined
  let indexPromise: Promise<WorkspaceIndex> | undefined

  async function getIndex(): Promise<WorkspaceIndex> {
    if (index) return index
    if (!indexPromise) {
      indexPromise = createWorkspaceIndex(provider).then(created => {
        ownedIndex = created
        return created
      })
    }
    return indexPromise
  }

  async function readExisting(path: string): Promise<AgentResult<ExistingDocument>> {
    const result = await readText(provider, path)
    if (result.ok) {
      return { ok: true, value: { exists: true, source: result.value.text, versionTag: result.value.versionTag } }
    }
    if (result.error.code === 'not-found') return { ok: true, value: { exists: false } }
    return failure(storageError(result.error))
  }

  /**
   * Writes a document after checking the base tag. Existing documents get a
   * "Before agent edit" history entry before their bytes are replaced;
   * newly created documents get a `created` entry after writing.
   */
  async function commitDocumentWrite(
    path: string,
    baseVersionTag: VersionTag | null,
    old: ExistingDocument,
    newSource: string,
  ): Promise<AgentResult<WriteResult>> {
    if (old.exists) {
      if (baseVersionTag !== old.versionTag) return stale(old.versionTag)
    } else if (baseVersionTag !== null) {
      return stale(null)
    }

    if (old.exists) {
      const recorded = await recordEntry(provider, path, old.source, {
        kind: 'agent-edit',
        now: now(),
      })
      if (!recorded.ok) return failure(storageError(recorded.error))
    }

    const written = await writeText(provider, path, newSource, baseVersionTag)
    if (!written.ok) return failure(storageError(written.error))

    if (!old.exists) {
      const recorded = await recordEntry(provider, path, newSource, {
        kind: 'created',
        now: now(),
      })
      if (!recorded.ok) return failure(storageError(recorded.error))
    }

    return { ok: true, value: { path, versionTag: written.value } }
  }

  /** Reads an existing document and validates that `baseVersionTag` matches it. */
  async function readForEdit(
    path: string,
    baseVersionTag: VersionTag | null,
  ): Promise<AgentResult<Extract<ExistingDocument, { exists: true }>>> {
    const existing = await readExisting(path)
    if (!existing.ok) return existing
    if (!existing.value.exists) {
      if (baseVersionTag !== null) return stale(null)
      return failure({ code: 'not-found', message: `Document '${path}' was not found.`, path })
    }
    if (baseVersionTag !== existing.value.versionTag) return stale(existing.value.versionTag)
    return { ok: true, value: existing.value }
  }

  const commands: AgentCommands = {
    list_workspace(_input?: ListWorkspaceInput): Promise<AgentResult<WorkspaceListing>> {
      return guard(async () => {
        const listed = await provider.list()
        if (!listed.ok) return failure(storageError(listed.error))
        const files: WorkspaceListing['files'] = []
        for (const entry of listed.value) {
          if (entry.kind !== 'file') continue
          const classified = classifyFile(entry.path)
          if (classified.kind === 'ignored') continue
          files.push({
            path: entry.path,
            kind: classified.kind,
            ...('id' in classified ? { id: classified.id } : {}),
            size: entry.size,
            versionTag: entry.versionTag,
          })
        }
        files.sort((a, b) => a.path.localeCompare(b.path))
        return { ok: true, value: { files } }
      })
    },

    read_file(input: ReadFileInput): Promise<AgentResult<ReadFileResult>> {
      return guard(async () => {
        if (!isRecord(input)) return invalidInput('Input must be an object.')
        if (typeof input.path !== 'string') return invalidInput('path must be a string.')
        const normalized = normalizePath(input.path)
        if (!normalized.ok) {
          return failure({ code: 'invalid-path', message: `Invalid path '${input.path}'.`, path: input.path })
        }
        const path = normalized.value
        const classified = classifyFile(path)
        if (classified.kind === 'ignored') {
          return failure({ code: 'path-not-allowed', message: `Path '${path}' is inside an ignored folder.`, path })
        }
        const read = await readText(provider, path)
        if (!read.ok) return failure(storageError(read.error))
        return {
          ok: true,
          value: { path, content: read.value.text, versionTag: read.value.versionTag, kind: classified.kind },
        }
      })
    },

    get_layout_fields(input: GetLayoutFieldsInput): Promise<AgentResult<LayoutFieldsResult>> {
      return guard(async () => {
        if (!isRecord(input)) return invalidInput('Input must be an object.')
        if (typeof input.layout !== 'string' || input.layout.trim() === '') {
          return invalidInput('layout must be a non-empty string.')
        }
        const layout = input.layout
        const classified = await listClassifiedFiles(provider)
        if (!classified.ok) return classified
        const entry = findLiveEntry(classified.value.files, 'layout', layout)
        if (!entry) {
          if (Object.hasOwn(BUILTIN_LAYOUTS, layout)) {
            const { declaration, source } = BUILTIN_LAYOUTS[layout as BuiltinLayoutId]
            return {
              ok: true,
              value: { layout, fields: declaration.fields, profile: declaration.profile, diagnostics: [], source },
            }
          }
          const workspaceIndex = await getIndex()
          const suggestion = workspaceIndex.resolve('layout', layout)
          return failure({
            code: 'not-found',
            message: `No layout named '${layout}' in this workspace.` +
              ('suggestion' in suggestion && suggestion.suggestion ? ` Did you mean '${suggestion.suggestion}'?` : ''),
            path: `layouts/${layout}.typ`,
          })
        }
        const read = await readText(provider, entry.path)
        if (!read.ok) return failure(storageError(read.error))
        const parsed = parseLayoutFields(read.value.text)
        return {
          ok: true,
          value: {
            layout,
            fields: parsed.declaration.fields,
            profile: parsed.declaration.profile,
            diagnostics: parsed.diagnostics,
            source: read.value.text,
          },
        }
      })
    },

    create_document(input: CreateDocumentInput): Promise<AgentResult<WriteResult>> {
      return guard(async () => {
        if (!isRecord(input)) return invalidInput('Input must be an object.')
        const pathResult = normalizeDocumentPath(input.path)
        if (!pathResult.ok) return pathResult
        const path = pathResult.value
        const base = missingVersionTag(input.baseVersionTag)
        if (!base.ok) return base
        if (input.template !== undefined && (typeof input.template !== 'string' || input.template.trim() === '')) {
          return invalidInput('template must be a non-empty string when given.')
        }
        if (input.title !== undefined && typeof input.title !== 'string') {
          return invalidInput('title must be a string when given.')
        }

        const existing = await readExisting(path)
        if (!existing.ok) return existing
        if (existing.value.exists) {
          if (base.value !== existing.value.versionTag) return stale(existing.value.versionTag)
        } else if (base.value !== null) {
          return stale(null)
        }

        const ws = await loadWorkspaceSettings(provider)
        if (!ws.ok) return ws
        const workspaceSettings = ws.value.settings
        const active = {
          profile: workspaceSettings?.profile !== undefined ? workspaceSettings.profile : null,
          theme: workspaceSettings?.theme ?? 'classic',
          layout: workspaceSettings?.layout ?? 'plain',
          locale: workspaceSettings?.locale ?? browserLocale,
        }

        let source: string
        if (input.template !== undefined) {
          const template = input.template
          const classified = await listClassifiedFiles(provider)
          if (!classified.ok) return classified
          const entry = findLiveEntry(classified.value.files, 'template', template)
          if (!entry) {
            return failure({
              code: 'not-found',
              message: `Template '${template}' was not found.`,
              path: `templates/${template}.md`,
            })
          }
          const templateRead = await readText(provider, entry.path)
          if (!templateRead.ok) return failure(storageError(templateRead.error))
          source = recordSettings(addTemplateField(templateRead.value.text, template), path, active).source
        } else {
          let blank = ''
          if (input.title !== undefined) {
            const yamlText = stringify({ title: input.title }, { lineWidth: 0 })
            blank = `---\n${yamlText.endsWith('\n') ? yamlText : `${yamlText}\n`}---\n`
          }
          source = recordSettings(blank, path, active).source
        }

        return commitDocumentWrite(path, base.value, existing.value, source)
      })
    },

    set_field(input: SetFieldInput): Promise<AgentResult<WriteResult>> {
      return guard(async () => {
        if (!isRecord(input)) return invalidInput('Input must be an object.')
        const pathResult = normalizeDocumentPath(input.path)
        if (!pathResult.ok) return pathResult
        const path = pathResult.value
        const base = missingVersionTag(input.baseVersionTag)
        if (!base.ok) return base
        if (typeof input.field !== 'string') return invalidInput('field must be a string.')
        if (!('value' in input)) return invalidInput('value is required.')

        const existing = await readForEdit(path, base.value)
        if (!existing.ok) return existing
        const edit = setFrontmatterField(existing.value.source, path, input.field, input.value)
        if (!edit.ok) return failure(edit.error)
        return commitDocumentWrite(path, base.value, existing.value, edit.source)
      })
    },

    replace_text(input: ReplaceTextInput): Promise<AgentResult<ReplaceTextResult>> {
      return guard(async () => {
        if (!isRecord(input)) return invalidInput('Input must be an object.')
        const pathResult = normalizeDocumentPath(input.path)
        if (!pathResult.ok) return pathResult
        const path = pathResult.value
        const base = missingVersionTag(input.baseVersionTag)
        if (!base.ok) return base
        if (typeof input.find !== 'string') return invalidInput('find must be a string.')
        if (typeof input.replace !== 'string') return invalidInput('replace must be a string.')
        if (input.occurrence !== undefined && typeof input.occurrence !== 'number') {
          return invalidInput('occurrence must be a positive integer.')
        }

        const existing = await readForEdit(path, base.value)
        if (!existing.ok) return existing
        const edit = replaceExactText(existing.value.source, input.find, input.replace, input.occurrence)
        if (!edit.ok) return failure(edit.error)
        const written = await commitDocumentWrite(path, base.value, existing.value, edit.source)
        if (!written.ok) return written
        return { ok: true, value: { ...written.value, replaced: edit.replaced } }
      })
    },

    write_document(input: WriteDocumentInput): Promise<AgentResult<WriteResult>> {
      return guard(async () => {
        if (!isRecord(input)) return invalidInput('Input must be an object.')
        const pathResult = normalizeDocumentPath(input.path)
        if (!pathResult.ok) return pathResult
        const path = pathResult.value
        const base = missingVersionTag(input.baseVersionTag)
        if (!base.ok) return base
        if (typeof input.content !== 'string') return invalidInput('content must be a string.')

        const existing = await readExisting(path)
        if (!existing.ok) return existing
        return commitDocumentWrite(path, base.value, existing.value, input.content)
      })
    },

    write_file(input: WriteFileInput): Promise<AgentResult<WriteResult>> {
      return guard(async () => {
        if (!isRecord(input)) return invalidInput('Input must be an object.')
        const pathResult = normalizeWritableFilePath(input.path)
        if (!pathResult.ok) return pathResult
        const path = pathResult.value
        const base = missingVersionTag(input.baseVersionTag)
        if (!base.ok) return base
        if (typeof input.content !== 'string') return invalidInput('content must be a string.')

        if (path === 'wisch.json') {
          let parsed: unknown
          try {
            parsed = JSON.parse(input.content)
          } catch (error) {
            return failure({
              code: 'invalid-source',
              message: `wisch.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
              path,
            })
          }
          if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            return failure({ code: 'invalid-source', message: 'wisch.json must contain a JSON object.', path })
          }
        }

        const written = await writeText(provider, path, input.content, base.value)
        if (!written.ok) return failure(storageError(written.error))
        return { ok: true, value: { path, versionTag: written.value } }
      })
    },

    validate(input: DocumentPathInput): Promise<AgentResult<ValidateResult>> {
      return guard(async () => {
        if (!isRecord(input)) return invalidInput('Input must be an object.')
        if (typeof input.path !== 'string') return invalidInput('path must be a string.')
        const workspaceIndex = await getIndex()
        const analysis = await analyzeDocument(provider, workspaceIndex, input.path, browserLocale)
        if (!analysis.ok) return analysis
        return {
          ok: true,
          value: {
            path: analysis.value.path,
            diagnostics: analysis.value.diagnostics,
            canExport: analysis.value.canExport,
            blocking: analysis.value.blocking,
          },
        }
      })
    },

    render_preview(input: DocumentPathInput): Promise<AgentResult<RenderPreviewResult>> {
      return guard(async () => {
        if (!isRecord(input)) return invalidInput('Input must be an object.')
        if (typeof input.path !== 'string') return invalidInput('path must be a string.')
        const workspaceIndex = await getIndex()
        const analysis = await analyzeDocument(provider, workspaceIndex, input.path, browserLocale)
        if (!analysis.ok) return analysis
        if (!render) {
          return failure({ code: 'not-supported', message: 'No renderer is configured.' })
        }
        let output
        try {
          output = await render(analysis.value)
        } catch (error) {
          return failure({
            code: 'render-failed',
            message: error instanceof Error ? error.message : String(error),
          })
        }
        return {
          ok: true,
          value: {
            pageCount: output.pageCount,
            pages: output.pages,
            warnings: output.warnings,
          },
        }
      })
    },

    save_version(input: SaveVersionInput): Promise<AgentResult<SaveVersionResult>> {
      return guard(async () => {
        if (!isRecord(input)) return invalidInput('Input must be an object.')
        const pathResult = normalizeDocumentPath(input.path)
        if (!pathResult.ok) return pathResult
        const path = pathResult.value
        const base = missingVersionTag(input.baseVersionTag)
        if (!base.ok) return base
        if (typeof input.name !== 'string' || input.name.trim() === '') {
          return invalidInput('name must be a non-empty string.')
        }

        const existing = await readExisting(path)
        if (!existing.ok) return existing
        if (!existing.value.exists) {
          if (base.value !== null) return stale(null)
          return failure({ code: 'not-found', message: `Document '${path}' was not found.`, path })
        }
        if (base.value !== existing.value.versionTag) return stale(existing.value.versionTag)

        const recorded = await recordEntry(provider, path, existing.value.source, {
          kind: 'named',
          name: input.name,
          now: now(),
        })
        if (!recorded.ok) return failure(storageError(recorded.error))
        if (recorded.value === null) {
          return failure({ code: 'internal', message: 'Named history entry was not recorded.' })
        }
        return { ok: true, value: { path, entry: recorded.value } }
      })
    },

    prepare_export(input: DocumentPathInput): Promise<AgentResult<PrepareExportResult>> {
      return guard(async () => {
        if (!isRecord(input)) return invalidInput('Input must be an object.')
        if (typeof input.path !== 'string') return invalidInput('path must be a string.')
        const workspaceIndex = await getIndex()
        const analysis = await analyzeDocument(provider, workspaceIndex, input.path, browserLocale)
        if (!analysis.ok) return analysis
        if (!analysis.value.canExport) {
          return failure({
            code: 'blocked',
            message: 'Document has blocking diagnostics and cannot be exported.',
            blocking: analysis.value.blocking,
            diagnostics: analysis.value.diagnostics,
          })
        }
        if (!render) {
          return failure({ code: 'not-supported', message: 'No renderer is configured.' })
        }
        let output
        try {
          output = await render(analysis.value)
        } catch (error) {
          return failure({
            code: 'render-failed',
            message: error instanceof Error ? error.message : String(error),
          })
        }
        const recorded = await recordEntry(provider, analysis.value.path, analysis.value.source, {
          kind: 'export',
          now: now(),
        })
        if (!recorded.ok) return failure(storageError(recorded.error))
        return {
          ok: true,
          value: {
            pdf: output.pdf,
            pageCount: output.pageCount,
            warnings: output.warnings,
          },
        }
      })
    },

    dispose(): void {
      ownedIndex?.dispose()
      ownedIndex = undefined
      indexPromise = undefined
      if (!options.index) index = undefined
    },
  }

  return commands
}
