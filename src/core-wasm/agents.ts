/**
 * AGENTS.md, Copy for AI and Paste from AI on top of the Rust `wisch-core`
 * implementations (`crates/wisch-core/src/agents/`). This file reads the
 * workspace files the core asks for and runs its planned writes.
 */
import { readText, type StorageProvider } from '../storage/provider'
import {
  currentCore,
  loadCore,
  type Awaitable,
  type HistoryWriteFiles,
  type LayoutDeclaration,
} from './index'
import type { WorkspaceFile } from './workspace'
import { clean, execute, plan } from './write'

export const AGENTS_MD_PATH = 'AGENTS.md'
export const AGENTS_MD_MARKER =
  '<!-- Wisch agents guide. Managed by Wisch; run Set up for agents to refresh. -->'

export type WriteAgentsMdResult =
  | { status: 'written' }
  | { status: 'updated' }
  | { status: 'unchanged' }
  | { status: 'exists-different' }
  | { status: 'failed'; message: string }

export interface CopyForAiLayout {
  id: string
  declaration: LayoutDeclaration
}

export interface CopyForAiProfile {
  id: string
  data: Record<string, unknown>
}

export interface CopyForAiInput {
  documentPath: string
  source: string
  layout?: CopyForAiLayout | null
  profile?: CopyForAiProfile | null
}

/** The Rust core's format guide. */
export function formatGuide(): string {
  return currentCore().agentsFormatGuide()
}

/** The `AGENTS.md` contents: the format guide marked as Wisch-managed. */
export function agentsMdContent(guide?: string): Awaitable<string> {
  return currentCore().agentsMdContent(guide)
}

/** A code fence long enough that `content` cannot close it early. */
export function fenceFor(content: string, language: string): Awaitable<string> {
  return currentCore().agentFenceFor(content, language)
}

/** Builds the plain-text clipboard payload for "Copy for AI". */
export function buildCopyForAiText(input: CopyForAiInput): Awaitable<string> {
  return currentCore().buildCopyForAiText(input)
}

/**
 * Reads the selected layout declaration and profile from the workspace and
 * builds the "Copy for AI" text. Missing files are left out.
 */
export async function collectCopyForAiText(
  provider: StorageProvider,
  files: readonly WorkspaceFile[],
  documentPath: string,
  source: string,
): Promise<string> {
  const core = await loadCore()
  const supplied: HistoryWriteFiles = {}
  for (;;) {
    const next = await core.collectCopyForAiText(files, documentPath, source, supplied)
    if ('need' in next) {
      const read = await readText(provider, next.need)
      supplied[next.need] = read.ok
        ? { text: read.value.text, tag: read.value.versionTag }
        : null
      continue
    }
    return next.result as string
  }
}

/**
 * Writes `AGENTS.md` when absent, updates it when Wisch wrote it, and leaves
 * user-authored files untouched. Existing identical content is a no-op.
 */
export async function writeAgentsMd(
  provider: StorageProvider,
  content: string,
): Promise<WriteAgentsMdResult> {
  const planned = await plan<WriteAgentsMdResult>(provider, (core, files) =>
    core.writeAgentsMd(content, files))
  if (!planned.ok) return { status: 'failed', message: 'Wisch could not read AGENTS.md in this folder.' }
  const result = clean<WriteAgentsMdResult>(planned.result)
  if (result.status !== 'written' && result.status !== 'updated') return result

  const executed = await execute(provider, planned.actions, (action, error) => ({ action, error }))
  if (executed.ok) return result

  const { action, error } = executed.error
  if (error.code === 'conflict') {
    // Someone wrote it between our read and write: compare, never overwrite.
    const after = await readText(provider, AGENTS_MD_PATH)
    if (after.ok) {
      return { status: after.value.text === content ? 'unchanged' : 'exists-different' }
    }
  }
  const created = action.kind === 'write' && action.expect.kind === 'absent'
  return {
    status: 'failed',
    message: created
      ? 'Wisch could not write AGENTS.md to this folder.'
      : 'Wisch could not update AGENTS.md in this folder.',
  }
}

/** The document source inside an assistant's answer. */
export function extractMarkdownFromAiAnswer(answer: string): Awaitable<string> {
  return currentCore().extractMarkdownFromAiAnswer(answer)
}
