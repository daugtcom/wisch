/**
 * Moving documents and renaming profiles, themes, layouts and templates.
 * wisch-core validates names, plans every move and reference update and
 * orders the writes; this file reads the files it asks for through the
 * provider and runs the planned writes in order.
 */
import type { Diagnostic } from '../diagnostics'
import type { StorageEntry, StorageError, StorageProvider, VersionTag } from '../storage/provider'
import type {
  Awaitable,
  Core,
  CoreAction,
  HistoryWriteFiles,
  WriteStep,
} from './index'
import { execute, planBytes } from './write'

export type EntityKind = 'profile' | 'theme' | 'layout' | 'template'

export interface MoveError {
  code: string
  path?: string
  message?: string
}

export type MoveResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: MoveError }

export interface RenameOptions {
  /** Update frontmatter fields and `wisch.json` values that point at the old name. */
  updateReferences?: boolean
}

export interface RenameValue {
  /** Workspace paths that were created, rewritten or removed. */
  changed: string[]
  diagnostics: Diagnostic[]
}

export interface MoveDocumentOptions {
  /** Refuse a move if the document has changed since the user confirmed it. */
  expectedVersionTag?: VersionTag
  /** Move media used only by this document to the document's new folder layout. */
  moveOwnMedia?: boolean
  /** Rewrite Markdown links in other documents that point to the moved document. */
  updateReferences?: boolean
}

export interface MoveDocumentValue {
  /** Workspace paths that were created, rewritten or removed. */
  changed: string[]
  diagnostics: Diagnostic[]
  /** Single-use media left in place because `moveOwnMedia` was false. */
  movableMedia?: string[]
}

/** The options passed to wisch-core: the version tag as a string or null. */
export interface MoveOptionsJson {
  expectedVersionTag: string | null
  moveOwnMedia: boolean
  updateReferences: boolean
}

export type RenameOutcome = MoveResult<RenameValue>
export type MoveDocumentOutcome = MoveResult<MoveDocumentValue>

function fromStorageError(error: StorageError): MoveError {
  const result: MoveError = { code: error.code }
  if ('path' in error) result.path = error.path
  return result
}

/** Maps a provider failure while running planned actions to a move error. */
function actionFailure(action: CoreAction, error: StorageError): MoveError {
  // Create-only writes report an existing target as target-exists, as the core does.
  if (action.kind === 'write' && action.expect.kind === 'absent' && error.code === 'conflict') {
    return { code: 'target-exists', path: action.path }
  }
  return fromStorageError(error)
}

async function runMove<T>(
  provider: StorageProvider,
  step: (core: Core, entries: StorageEntry[], files: HistoryWriteFiles) => Awaitable<WriteStep<MoveResult<T>>>,
): Promise<MoveResult<T>> {
  try {
    const listed = await provider.list()
    if (!listed.ok) return { ok: false, error: fromStorageError(listed.error) }
    const entries = listed.value
    const planned = await planBytes(provider, (core, files) => step(core, entries, files))
    if (!planned.ok) return { ok: false, error: fromStorageError(planned.error) }
    if (!('ok' in planned.result)) {
      return { ok: false, error: { code: 'internal', message: planned.result.corrupt } }
    }
    // A plan that already failed must not write or delete anything, even if
    // the operation recorded actions before it failed.
    if (!planned.result.ok) return planned.result
    const executed = await execute(provider, planned.actions, actionFailure)
    if (!executed.ok) return { ok: false, error: executed.error }
    return planned.result
  } catch (error) {
    return {
      ok: false,
      error: { code: 'internal', message: error instanceof Error ? error.message : String(error) },
    }
  }
}

/**
 * Renames one workspace entity and, unless disabled, updates every reference
 * to it in document frontmatter and `wisch.json`.
 *
 * Only the matching field values change; all other bytes stay identical.
 */
export function renameEntity(
  provider: StorageProvider,
  kind: EntityKind,
  oldName: string,
  newName: string,
  options: RenameOptions = {},
): Promise<MoveResult<RenameValue>> {
  const updateReferences = options.updateReferences ?? true
  return runMove(provider, (core, entries, files) =>
    core.renameEntity(kind, oldName, newName, updateReferences, entries, files))
}

/**
 * Moves one document, keeping its history, rewriting its relative media paths
 * and (unless disabled) updating links to it in other documents.
 *
 * Media referenced only by this document can move with it (`moveOwnMedia`) or
 * be reported in `movableMedia`. Never throws.
 */
export function moveDocument(
  provider: StorageProvider,
  fromPath: string,
  toPath: string,
  options: MoveDocumentOptions = {},
): Promise<MoveResult<MoveDocumentValue>> {
  const json: MoveOptionsJson = {
    expectedVersionTag: options.expectedVersionTag ?? null,
    moveOwnMedia: options.moveOwnMedia ?? true,
    updateReferences: options.updateReferences ?? true,
  }
  return runMove(provider, (core, entries, files) =>
    core.moveDocument(fromPath, toPath, json, entries, files))
}
