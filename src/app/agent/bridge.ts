/**
 * WebMCP bridge for the open editor tab: exposes the 12 agent commands as
 * browser tools bound to this tab's workspace, keeps a live activity list and
 * remembers the most recent agent edit for "Undo agent edit".
 */
import {
  agentCommandSchemas,
  createAgentCommands,
  type AgentCommandName,
  type AgentCommands,
  type AgentCommandsOptions,
  type AgentResult,
  type AgentToolSchema,
  type JsonSchema,
  type PrepareExportResult,
  type RenderCallback,
  type RenderPreviewResult,
} from '../../core-wasm/agent-commands'
import { localDateString } from '../../core-wasm'
import { recordEntry } from '../../core-wasm/history'
import {
  normalizePath,
  readText,
  writeText,
  type StorageProvider,
} from '../../storage'
import { classifyFile, type WorkspaceIndex } from '../../core-wasm/workspace'

const MAX_ACTIVITY = 20

/** Tools that replace an existing file's contents and can therefore be undone. */
const EDIT_TOOLS = new Set<AgentCommandName>(['set_field', 'replace_text', 'write_document', 'write_file'])

export const FORMAT_GUIDE_POINTER =
  'Follow the Wisch format guide (docs/spec/document-format.md): Markdown with a flat YAML ' +
  'frontmatter mapping, MiniJinja placeholders such as {{ field }}, formulas starting with =, and ' +
  'no raw HTML or raw Typst. Read a file for its versionTag before editing and pass it as baseVersionTag.'

export function toolDescription(schema: AgentToolSchema): string {
  return `${schema.description} ${FORMAT_GUIDE_POINTER}`
}

export interface WebMcpTool {
  name: string
  description: string
  inputSchema: JsonSchema
  execute: (input: unknown, client?: { signal?: AbortSignal }) => Promise<unknown> | unknown
}

export interface WebMcpModelContext {
  registerTool(tool: WebMcpTool, options?: { signal?: AbortSignal }): unknown
  unregisterTool?: (name: string) => void
  waitForToolsUntil?: (promise: Promise<unknown>) => void
}

export interface ModelContextScope {
  document?: { modelContext?: unknown }
  navigator?: { modelContext?: unknown }
}

function isModelContext(value: unknown): value is WebMcpModelContext {
  return typeof value === 'object' && value !== null &&
    typeof (value as { registerTool?: unknown }).registerTool === 'function'
}

/**
 * Finds the browser's WebMCP context. Chrome exposes `document.modelContext`
 * (the API verified in the WebMCP research); older builds and test doubles may
 * provide `navigator.modelContext`.
 */
export function findModelContext(
  scope: ModelContextScope = globalThis as unknown as ModelContextScope,
): WebMcpModelContext | undefined {
  for (const candidate of [scope.document?.modelContext, scope.navigator?.modelContext]) {
    if (isModelContext(candidate)) return candidate
  }
  return undefined
}

export type AgentActivityTool = AgentCommandName | 'undo'

export interface AgentActivityEntry {
  id: number
  tool: AgentActivityTool
  status: 'running' | 'ok' | 'error'
  at: number
  path?: string
  message?: string
}

export interface AgentEditEvent {
  path: string
  before: string
  after: string
  tool: AgentActivityTool
}

export interface LastAgentEdit {
  path: string
  before: string
  after: string
  tool: AgentCommandName
}

export interface PreparedExport {
  path: string
  /** The document text the PDF was made from; it is stale for any other. */
  source: string
  /** The local day it was made on. Placeholders and blank dates print the day, so it is stale after. */
  day: string
  pdf: Uint8Array
  pageCount: number
  warnings: string[]
}

export interface BridgeState {
  supported: boolean
  connected: boolean
  activity: readonly AgentActivityEntry[]
  lastEdit: LastAgentEdit | null
  preparedExport: PreparedExport | null
}

export type UndoResult = { ok: true } | { ok: false; message: string }

export interface WebMcpBridgeOptions {
  provider: StorageProvider
  index?: WorkspaceIndex
  render?: RenderCallback
  analyze?: AgentCommandsOptions['analyze']
  browserLocale?: string
  now?: () => Date
  /** Injectable context for tests; omit to feature-detect the browser API. */
  modelContext?: WebMcpModelContext | null
  /** Injectable detection scope for tests. */
  scope?: ModelContextScope
  /** Saves pending editor changes before a tool reads or writes the workspace. */
  beforeToolCall?: () => Promise<void> | void
}

export interface WebMcpBridge {
  /** Resolves once every tool has been registered or registration failed. */
  readonly ready: Promise<void>
  getSnapshot(): BridgeState
  subscribe(listener: () => void): () => void
  subscribeEdits(listener: (edit: AgentEditEvent) => void): () => void
  undoLastEdit(): Promise<UndoResult>
  /** Drops a prepared PDF from an earlier day; true if it did. */
  expirePreparedExport(): boolean
  dispose(): void
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return typeof value === 'object' && value !== null && typeof (value as { then?: unknown }).then === 'function'
}

function abortError(): Error {
  const error = new Error('Aborted')
  error.name = 'AbortError'
  return error
}

function inputPath(input: unknown): { raw: string; normalized?: string } | null {
  if (typeof input !== 'object' || input === null || !('path' in input)) return null
  const raw = (input as { path?: unknown }).path
  if (typeof raw !== 'string') return null
  const normalized = normalizePath(raw)
  return normalized.ok ? { raw, normalized: normalized.value } : { raw }
}

function resultPath(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || !('path' in value)) return undefined
  const path = (value as { path?: unknown }).path
  if (typeof path !== 'string') return undefined
  const normalized = normalizePath(path)
  return normalized.ok ? normalized.value : path
}

/** Encodes page image bytes as a data URL for the agent's JSON-safe preview result. */
export function bytesToDataUrl(bytes: Uint8Array, mime = 'image/jpeg'): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + chunk)))
  }
  return `data:${mime};base64,${btoa(binary)}`
}

export function createWebMcpBridge(options: WebMcpBridgeOptions): WebMcpBridge {
  const { provider, index } = options
  const now = options.now ?? (() => new Date())
  const modelContext = options.modelContext !== undefined
    ? options.modelContext
    : findModelContext(options.scope)

  const commands: AgentCommands = createAgentCommands({
    provider,
    ...(options.render ? { render: options.render } : {}),
    ...(options.analyze ? { analyze: options.analyze } : {}),
    ...(options.browserLocale ? { browserLocale: options.browserLocale } : {}),
    now,
  })

  let state: BridgeState = {
    supported: modelContext !== undefined && modelContext !== null,
    connected: false,
    activity: [],
    lastEdit: null,
    preparedExport: null,
  }
  let disposed = false
  let activitySeq = 0
  let abortController: AbortController | undefined
  const listeners = new Set<() => void>()
  const editListeners = new Set<(edit: AgentEditEvent) => void>()

  function publish(patch: Partial<BridgeState>) {
    if (disposed) return
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }

  function startActivity(tool: AgentActivityTool, path?: string): AgentActivityEntry {
    const entry: AgentActivityEntry = {
      id: ++activitySeq,
      tool,
      status: 'running',
      at: Date.now(),
      ...(path ? { path } : {}),
    }
    publish({ activity: [entry, ...state.activity].slice(0, MAX_ACTIVITY) })
    return entry
  }

  function activityListWith(entry: AgentActivityEntry): readonly AgentActivityEntry[] {
    return state.activity.map(item => item.id === entry.id ? entry : item)
  }

  // A prepared PDF also depends on profiles, themes, layouts and images. The
  // document itself is compared by its text, so unsaved edits count too.
  let workspaceRevision = 0
  const stopWatching = index?.onChange((_, changedPath) => {
    void Promise.resolve(classifyFile(changedPath)).then(file => {
      if (disposed || file.kind === 'ignored') return
      if (changedPath === state.preparedExport?.path) return
      workspaceRevision++
      if (state.preparedExport) publish({ preparedExport: null })
    }, () => undefined)
  })

  function expirePreparedExport(): boolean {
    const prepared = state.preparedExport
    if (!prepared || prepared.day === localDateString(now())) return false
    publish({ preparedExport: null })
    return true
  }

  // Timers run late after sleep, so the download button checks the day again.
  let midnightTimer: ReturnType<typeof setTimeout> | undefined
  function expireAtMidnight() {
    clearTimeout(midnightTimer)
    const at = now()
    const midnight = new Date(at)
    midnight.setHours(24, 0, 0, 0)
    midnightTimer = setTimeout(() => {
      if (!expirePreparedExport() && state.preparedExport) expireAtMidnight()
    }, midnight.getTime() - at.getTime())
  }

  async function runTool(
    name: AgentCommandName,
    input: unknown,
    client?: { signal?: AbortSignal },
  ): Promise<AgentResult<unknown>> {
    if (client?.signal?.aborted) throw abortError()
    const pathInfo = inputPath(input)
    const activity = startActivity(name, pathInfo?.normalized ?? pathInfo?.raw)
    let result: AgentResult<unknown>
    let serialized: AgentResult<unknown>
    let editEvent: AgentEditEvent | null = null
    const statePatch: Partial<BridgeState> = {}

    try {
      await options.beforeToolCall?.()
      const revision = workspaceRevision
      const day = localDateString(now())
      let before: { path: string; text: string } | null = null
      if ((EDIT_TOOLS.has(name) || name === 'prepare_export') && pathInfo?.normalized) {
        const read = await readText(provider, pathInfo.normalized)
        if (read.ok) before = { path: pathInfo.normalized, text: read.value.text }
      }
      if (client?.signal?.aborted) throw abortError()

      const command = commands[name] as (commandInput: unknown) => Promise<AgentResult<unknown>>
      result = await command(input)
      serialized = result

      if (result.ok && name === 'render_preview') {
        const value = result.value as RenderPreviewResult
        serialized = {
          ok: true,
          value: {
            pageCount: value.pageCount,
            warnings: value.warnings,
            pages: value.pages.map(page =>
              typeof page === 'string' ? page : bytesToDataUrl(page)),
          },
        }
      }

      if (result.ok && name === 'prepare_export') {
        const value = result.value as PrepareExportResult
        const path = pathInfo?.normalized ?? pathInfo?.raw ?? ''
        const current = before !== null && revision === workspaceRevision && day === localDateString(now())
        statePatch.preparedExport = current
          ? {
              path,
              source: before!.text,
              day,
              pdf: new Uint8Array(value.pdf),
              pageCount: value.pageCount,
              warnings: value.warnings,
            }
          : null
        // Keep the PDF bytes in Wisch; the agent gets a small JSON-safe receipt.
        serialized = {
          ok: true,
          value: {
            path,
            pageCount: value.pageCount,
            warnings: value.warnings,
            downloadReady: current,
          },
        }
      }

      if (result.ok && EDIT_TOOLS.has(name) && before) {
        const afterPath = resultPath(result.value) ?? before.path
        const after = await readText(provider, afterPath)
        if (after.ok && after.value.text !== before.text) {
          statePatch.lastEdit = {
            path: afterPath,
            before: before.text,
            after: after.value.text,
            tool: name,
          }
          statePatch.preparedExport = null
          editEvent = {
            path: afterPath,
            before: before.text,
            after: after.value.text,
            tool: name,
          }
        }
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        const aborted: AgentActivityEntry = { ...activity, status: 'error', message: 'aborted' }
        publish({ activity: activityListWith(aborted) })
        throw error
      }
      result = {
        ok: false,
        error: {
          code: 'internal',
          message: error instanceof Error ? error.message : String(error),
        },
      }
      serialized = result
    }

    const finished: AgentActivityEntry = result.ok
      ? { ...activity, status: 'ok' }
      : { ...activity, status: 'error', message: result.error.code }
    publish({ ...statePatch, activity: activityListWith(finished) })
    if (statePatch.preparedExport && !disposed) expireAtMidnight()
    if (editEvent) {
      for (const listener of editListeners) listener(editEvent)
    }
    return serialized
  }

  async function undoLastEdit(): Promise<UndoResult> {
    const edit = state.lastEdit
    if (!edit) return { ok: false, message: 'There is no agent edit to undo.' }
    const activity = startActivity('undo', edit.path)
    const fail = (message: string): UndoResult => {
      publish({ activity: activityListWith({ ...activity, status: 'error', message }) })
      return { ok: false, message }
    }

    try {
      await options.beforeToolCall?.()
      const current = await readText(provider, edit.path)
      if (!current.ok) {
        return fail(current.error.code === 'permission-lost'
          ? 'Wisch lost access to this folder.'
          : 'The file could not be read.')
      }

      if ((await classifyFile(edit.path)).kind === 'document') {
        const recorded = await recordEntry(provider, edit.path, current.value.text, {
          kind: 'agent-edit',
          now: now(),
        })
        if (!recorded.ok) {
          return fail(recorded.error.code === 'permission-lost'
            ? 'Wisch lost access to this folder.'
            : 'The history entry could not be saved.')
        }
      }

      const written = await writeText(provider, edit.path, edit.before, current.value.versionTag)
      if (!written.ok) {
        return fail(written.error.code === 'conflict'
          ? 'The file changed outside Wisch.'
          : 'The file could not be saved.')
      }

      publish({
        lastEdit: null,
        preparedExport: null,
        activity: activityListWith({ ...activity, status: 'ok' }),
      })
      const event: AgentEditEvent = {
        path: edit.path,
        before: current.value.text,
        after: edit.before,
        tool: 'undo',
      }
      for (const listener of editListeners) listener(event)
      return { ok: true }
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error))
    }
  }

  async function registerTools(context: WebMcpModelContext): Promise<void> {
    const controller = new AbortController()
    abortController = controller
    const handles: Array<{ unregister?: () => void }> = []
    const names: string[] = []
    let registered = 0
    const schemas = await agentCommandSchemas()

    try {
      for (const schema of schemas) {
        if (disposed || controller.signal.aborted) break
        const tool: WebMcpTool = {
          name: schema.name,
          description: toolDescription(schema),
          inputSchema: schema.inputSchema,
          execute: (input, client) => runTool(schema.name, input, client),
        }
        const registration = context.registerTool(tool, { signal: controller.signal })
        const awaited: unknown = isPromiseLike(registration) ? await registration : registration
        if (typeof awaited === 'object' && awaited !== null && typeof (awaited as { unregister?: unknown }).unregister === 'function') {
          handles.push(awaited as { unregister?: () => void })
        }
        names.push(schema.name)
        registered++
      }
    } catch (error) {
      console.warn('Wisch could not register its agent tools.', error)
      for (const handle of handles) {
        try { handle.unregister?.() } catch { /* ignore cleanup failures */ }
      }
      if (context.unregisterTool) {
        for (const name of names) {
          try { context.unregisterTool(name) } catch { /* ignore cleanup failures */ }
        }
      }
      try { controller.abort() } catch { /* ignore cleanup failures */ }
      registered = 0
    }

    if (!disposed) {
      publish({ connected: registered === schemas.length })
    }
  }

  let ready: Promise<void>
  if (!modelContext) {
    ready = Promise.resolve()
  } else {
    ready = registerTools(modelContext)
    try {
      modelContext.waitForToolsUntil?.(ready)
    } catch {
      // Optional browser hint; registration still works without it.
    }
  }

  return {
    ready,
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    subscribeEdits(listener) {
      editListeners.add(listener)
      return () => { editListeners.delete(listener) }
    },
    undoLastEdit,
    expirePreparedExport,
    dispose() {
      if (disposed) return
      disposed = true
      abortController?.abort()
      stopWatching?.()
      clearTimeout(midnightTimer)
      commands.dispose()
      listeners.clear()
      editListeners.clear()
    },
  }
}
