/**
 * Templates: documents from templates, duplicates and "Save as template".
 * wisch-core decides and plans the copy; this file reads the files it asks
 * for and runs the planned write through the provider.
 */
import type { StorageError, StorageProvider, StorageResult, VersionTag } from '../storage/provider'
import { currentCore, type Awaitable, type Core, type CoreAction, type HistoryWriteFiles, type VersionRef, type WriteStep } from './index'
import type { TemplateOutcome } from './history'
import { clean, execute, plan, tagFromRef } from './write'

export type {
  TemplateOutcome,
  VersionRef,
} from './history'

type TemplateResult =
  | { ok: true; value: { tag: VersionRef } }
  | { ok: false; error: StorageError }

function targetFailure(_action: CoreAction, error: StorageError): StorageError {
  if (error.code === 'conflict') return { code: 'target-exists', path: error.path }
  return error
}

async function runTemplate(
  provider: StorageProvider,
  step: (core: Core, files: HistoryWriteFiles) => Awaitable<WriteStep<TemplateOutcome>>,
): Promise<StorageResult<VersionTag>> {
  const planned = await plan<TemplateOutcome>(provider, step, { readErrorAsMissing: true })
  if (!planned.ok) return planned
  const result = clean<TemplateResult>(planned.result)
  if (!result.ok) return result
  const executed = await execute(provider, planned.actions, targetFailure)
  if (!executed.ok) return executed
  return { ok: true, value: tagFromRef(result.value.tag, executed.tags) }
}

/** Copies `templates/<templateId>.md` to `targetPath` with `template:` added. */
export function createFromTemplate(
  provider: StorageProvider,
  templateId: string,
  targetPath: string,
): Promise<StorageResult<VersionTag>> {
  return runTemplate(provider, (core, files) =>
    core.createFromTemplate(templateId, targetPath, files))
}

/** Copies `sourcePath` to `targetPath` byte for byte, keeping its `template:` field. */
export function duplicateDocument(
  provider: StorageProvider,
  sourcePath: string,
  targetPath: string,
): Promise<StorageResult<VersionTag>> {
  return runTemplate(provider, (core, files) =>
    core.duplicateDocument(sourcePath, targetPath, files))
}

/** Copies `documentPath` to `templates/<templateId>.md` without its `template:` field. */
export function saveAsTemplate(
  provider: StorageProvider,
  documentPath: string,
  templateId: string,
): Promise<StorageResult<VersionTag>> {
  return runTemplate(provider, (core, files) =>
    core.saveAsTemplate(documentPath, templateId, files))
}

/** Sets the top-level `template` field in a document source. */
export async function setTemplateField(source: string, templateId: string): Promise<string> {
  return await currentCore().setTemplateField(source, templateId)
}

/** Removes the top-level `template` field from a document source. */
export async function removeTemplateField(source: string): Promise<string> {
  return await currentCore().removeTemplateField(source)
}
