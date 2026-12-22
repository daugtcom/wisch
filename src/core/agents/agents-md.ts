/**
 * "Set up for agents": writes the static format guide to `AGENTS.md` in a
 * folder workspace. The guide tells coding agents to inspect the workspace
 * folders themselves, so it never lists workspace files and never goes stale
 * when profiles, templates, layouts or themes change. A Wisch-managed file is
 * refreshed when the guide changes; user-authored files are never overwritten.
 */
import { readText, writeText, type StorageProvider } from '../storage/provider'
import { formatGuide } from './format-guide'

export const AGENTS_MD_PATH = 'AGENTS.md'
export const AGENTS_MD_MARKER = '<!-- Wisch agents guide. Managed by Wisch; run Set up for agents to refresh. -->'

export type WriteAgentsMdResult =
  | { status: 'written' }
  | { status: 'updated' }
  | { status: 'unchanged' }
  | { status: 'exists-different' }
  | { status: 'failed'; message: string }

/** The `AGENTS.md` contents: the format guide marked as Wisch-managed. Pure. */
export function agentsMdContent(guide: string = formatGuide): string {
  return `${AGENTS_MD_MARKER}\n\n${guide.trimEnd()}\n`
}

function isWischAgentsMd(text: string): boolean {
  if (text.startsWith(AGENTS_MD_MARKER)) return true
  // Files written by earlier Wisch builds carried the guide plus a generated inventory.
  return /^# Wisch format guide\n[\s\S]*\n\n## This workspace\n\nNames of the workspace files currently present:\n\n- Profiles: [^\n]*\n- Templates: [^\n]*\n- Layouts: [^\n]*\n- Themes: [^\n]*\n$/.test(text)
}

/**
 * Writes `AGENTS.md` when absent, updates it when Wisch wrote it, and leaves
 * user-authored files untouched. Existing identical content is a no-op.
 */
export async function writeAgentsMd(
  provider: StorageProvider,
  content: string,
): Promise<WriteAgentsMdResult> {
  const existing = await readText(provider, AGENTS_MD_PATH)
  if (existing.ok) {
    if (existing.value.text === content) return { status: 'unchanged' }
    if (!isWischAgentsMd(existing.value.text)) return { status: 'exists-different' }
    const updated = await writeText(provider, AGENTS_MD_PATH, content, existing.value.versionTag)
    if (updated.ok) return { status: 'updated' }
    if (updated.error.code === 'conflict') {
      const after = await readText(provider, AGENTS_MD_PATH)
      if (after.ok) {
        return after.value.text === content ? { status: 'unchanged' } : { status: 'exists-different' }
      }
    }
    return { status: 'failed', message: 'Wisch could not update AGENTS.md in this folder.' }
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
