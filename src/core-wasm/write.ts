/**
 * Runs the writes wisch-core plans: the core asks for one file at a time and
 * returns the writes and deletes to perform; this file reads and writes
 * through the caller's storage provider. Nothing waits inside WASM, so a trap
 * cannot leave a promise pending.
 */
import { readText, type StorageError, type StorageProvider, type VersionTag } from '../storage/provider'
import { loadCore } from './index'
import type {
  Awaitable,
  Core,
  CoreAction,
  HistoryFile,
  HistoryWriteFiles,
  VersionRef,
  WriteStep,
} from './index'

export type Planned<T> =
  | { ok: true; actions: CoreAction[]; result: T | { corrupt: string } }
  | { ok: false; error: StorageError }

function encodeBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

function decodeBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/**
 * Reads the files the core asks for until it returns its planned actions.
 * `readErrorAsMissing` matches templates.rs, which turns every failed read of
 * its one source file into missing-template or not-found.
 */
export async function plan<T>(
  provider: StorageProvider,
  step: (core: Core, files: HistoryWriteFiles) => Awaitable<WriteStep<T>>,
  { readErrorAsMissing = false } = {},
): Promise<Planned<T>> {
  const core = await loadCore()
  const files: HistoryWriteFiles = {}
  for (;;) {
    const next = await step(core, files)
    if ('need' in next) {
      const read = await readText(provider, next.need)
      if (read.ok) {
        const file: HistoryFile = { text: read.value.text, tag: read.value.versionTag }
        files[next.need] = file
      } else if (read.error.code === 'not-found' || readErrorAsMissing) {
        files[next.need] = null
      } else {
        return { ok: false, error: read.error }
      }
      continue
    }
    return { ok: true, actions: next.actions, result: next.result }
  }
}

/**
 * Like `plan`, but reads raw bytes as base64 so moves copy binaries and keep
 * every byte, including byte order marks.
 */
export async function planBytes<T>(
  provider: StorageProvider,
  step: (core: Core, files: HistoryWriteFiles) => Awaitable<WriteStep<T>>,
): Promise<Planned<T>> {
  const core = await loadCore()
  const files: HistoryWriteFiles = {}
  for (;;) {
    const next = await step(core, files)
    if ('need' in next) {
      const read = await provider.read(next.need)
      if (read.ok) {
        const file: HistoryFile = { base64: encodeBase64(read.value.bytes), tag: read.value.versionTag }
        files[next.need] = file
      } else if (read.error.code === 'not-found') {
        files[next.need] = null
      } else {
        return { ok: false, error: read.error }
      }
      continue
    }
    return { ok: true, actions: next.actions, result: next.result }
  }
}

function expectedTag(ref: VersionRef, tags: readonly (VersionTag | undefined)[]): string | null | undefined {
  switch (ref.kind) {
    case 'any': return undefined
    case 'absent': return null
    case 'tag': return ref.tag
    case 'action': {
      const tag = tags[ref.index]
      if (tag === undefined) throw new Error('The Wisch core referred to a write that did not return a version.')
      return tag
    }
  }
}

/** The version tag an outcome refers to, after the actions ran. */
export function tagFromRef(ref: VersionRef, tags: readonly (VersionTag | undefined)[]): VersionTag {
  const tag = expectedTag(ref, tags)
  if (tag === undefined || tag === null) throw new Error('The Wisch core did not return a version tag.')
  return tag
}

export interface Executed {
  ok: true
  tags: (VersionTag | undefined)[]
}

/** Runs planned actions in order and stops at the first failure. */
export async function execute<E>(
  provider: StorageProvider,
  actions: readonly CoreAction[],
  mapFailure: (action: CoreAction, error: StorageError) => E,
): Promise<Executed | { ok: false; error: E }> {
  const tags: (VersionTag | undefined)[] = []
  const encoder = new TextEncoder()
  for (const action of actions) {
    if (action.kind === 'write') {
      const bytes = 'text' in action ? encoder.encode(action.text) : decodeBase64(action.base64)
      const result = await provider.write(action.path, bytes, expectedTag(action.expect, tags))
      if (!result.ok) return { ok: false, error: mapFailure(action, result.error) }
      tags.push(result.value)
      continue
    }
    const ref = expectedTag(action.expect, tags)
    const result = await provider.delete(action.path, typeof ref === 'string' ? ref : undefined)
    if (!result.ok && !(action.ignoreNotFound && result.error.code === 'not-found')) {
      return { ok: false, error: mapFailure(action, result.error) }
    }
    tags.push(undefined)
  }
  return { ok: true, tags }
}

/** Throws the message of a corrupt index or manifest, as the TypeScript core did. */
export function clean<T>(result: T | { corrupt: string }): T {
  if (typeof result === 'object' && result !== null && 'corrupt' in result) {
    throw new Error((result as { corrupt: string }).corrupt)
  }
  return result as T
}
