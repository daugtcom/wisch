/**
 * "Set up for agents": writes the format guide plus a short workspace section
 * to `AGENTS.md` in a folder workspace. Create-only: an existing file is never
 * overwritten, only reported.
 */
import { readText, writeText, type StorageProvider } from '../storage/provider'
import type { WorkspaceFile } from '../workspace'
import { formatGuide } from './format-guide'

export const AGENTS_MD_PATH = 'AGENTS.md'

export type WriteAgentsMdResult =
  | { status: 'written' }
  | { status: 'unchanged' }
  | { status: 'exists-different' }
  | { status: 'failed'; message: string }

function namesOf(files: readonly WorkspaceFile[], kind: 'profile' | 'template' | 'layout' | 'theme'): string {
  const names = new Set<string>()
  for (const file of files) {
    if (file.kind === kind) names.add(file.id)
  }
  const sorted: string[] = []
  for (const name of names) {
    let index = sorted.findIndex(existing => existing.localeCompare(name) > 0)
    if (index === -1) index = sorted.length
    sorted.splice(index, 0, name)
  }
  return sorted.join(', ') || 'none'
}

/** The `AGENTS.md` contents for a workspace. Pure. */
export function agentsMdContent(
  files: readonly WorkspaceFile[],
  guide: string = formatGuide,
): string {
  const workspace = [
    '## This workspace',
    '',
    'Names of the workspace files currently present:',
    '',
    `- Profiles: ${namesOf(files, 'profile')}`,
    `- Templates: ${namesOf(files, 'template')}`,
    `- Layouts: ${namesOf(files, 'layout')}`,
    `- Themes: ${namesOf(files, 'theme')}`,
  ].join('\n')
  return `${guide.trimEnd()}\n\n${workspace}\n`
}

/**
 * Writes `AGENTS.md` only when it does not exist yet. Existing identical
 * content is a no-op; existing different content is left untouched.
 */
export async function writeAgentsMd(
  provider: StorageProvider,
  content: string,
): Promise<WriteAgentsMdResult> {
  const existing = await readText(provider, AGENTS_MD_PATH)
  if (existing.ok) {
    return existing.value.text === content ? { status: 'unchanged' } : { status: 'exists-different' }
  }
  if (existing.error.code !== 'not-found') {
    return { status: 'failed', message: 'Wisch could not read AGENTS.md in this folder.' }
  }

  const written = await writeText(provider, AGENTS_MD_PATH, content, null)
  if (written.ok) return { status: 'written' }

  if (written.error.code === 'conflict') {
    // Someone created it between our read and write: compare, never overwrite.
    const after = await readText(provider, AGENTS_MD_PATH)
    if (after.ok) {
      return after.value.text === content ? { status: 'unchanged' } : { status: 'exists-different' }
    }
  }
  return { status: 'failed', message: 'Wisch could not write AGENTS.md to this folder.' }
}
