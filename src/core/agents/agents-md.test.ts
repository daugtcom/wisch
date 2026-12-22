import { describe, expect, it } from 'vitest'
import { MemoryWorkspace } from '../storage/memory'
import { readText } from '../storage/provider'
import { AGENTS_MD_MARKER, agentsMdContent, formatGuide, writeAgentsMd } from './index'

describe('agentsMdContent', () => {
  it('starts with the Wisch marker and contains the static format guide', () => {
    const content = agentsMdContent()
    expect(content.startsWith(AGENTS_MD_MARKER)).toBe(true)
    expect(content).toContain(formatGuide.trimEnd())
  })

  it('does not embed a workspace file inventory that would go stale', () => {
    const content = agentsMdContent()
    expect(content).not.toContain('## This workspace')
    expect(content).not.toContain('- Profiles:')
    expect(content).not.toContain('- Templates:')
    expect(content).not.toContain('- Layouts:')
    expect(content).not.toContain('- Themes:')
  })

  it('tells agents to inspect the workspace folders directly', () => {
    expect(formatGuide).toContain('## Read the current workspace first')
    for (const location of ['wisch.json', 'profiles/*.json', 'templates/**/*.md', 'themes/*/theme.json', 'layouts/*.typ']) {
      expect(formatGuide).toContain(location)
    }
  })
})

describe('writeAgentsMd', () => {
  const content = agentsMdContent('Format guide\n')

  it('writes AGENTS.md at the workspace root when absent', async () => {
    const workspace = new MemoryWorkspace()
    const provider = workspace.open()
    expect(await writeAgentsMd(provider, content)).toEqual({ status: 'written' })
    const read = await readText(provider, 'AGENTS.md')
    expect(read.ok && read.value.text).toBe(content)
  })

  it('is a no-op when AGENTS.md already has the same content', async () => {
    const workspace = new MemoryWorkspace({ 'AGENTS.md': content })
    const provider = workspace.open()
    const before = await readText(provider, 'AGENTS.md')
    expect(await writeAgentsMd(provider, content)).toEqual({ status: 'unchanged' })
    const after = await readText(provider, 'AGENTS.md')
    expect(before.ok && after.ok && before.value.versionTag === after.value.versionTag).toBe(true)
  })

  it('refreshes a Wisch-managed AGENTS.md when the format guide changes', async () => {
    const old = agentsMdContent('Old guide\n')
    const workspace = new MemoryWorkspace({ 'AGENTS.md': old })
    const provider = workspace.open()
    expect(await writeAgentsMd(provider, content)).toEqual({ status: 'updated' })
    const read = await readText(provider, 'AGENTS.md')
    expect(read.ok && read.value.text).toBe(content)
  })

  it('migrates a legacy unmarked Wisch-generated AGENTS.md', async () => {
    const legacy = '# Wisch format guide\n\nOld guide\n\n## This workspace\n\nNames of the workspace files currently present:\n\n- Profiles: daugt\n- Templates: none\n- Layouts: none\n- Themes: none\n'
    const workspace = new MemoryWorkspace({ 'AGENTS.md': legacy })
    const provider = workspace.open()
    expect(await writeAgentsMd(provider, content)).toEqual({ status: 'updated' })
    const read = await readText(provider, 'AGENTS.md')
    expect(read.ok && read.value.text).toBe(content)
  })

  it('never overwrites a user-authored AGENTS.md with different content', async () => {
    const workspace = new MemoryWorkspace({ 'AGENTS.md': 'My own agent instructions.\n' })
    const provider = workspace.open()
    expect(await writeAgentsMd(provider, content)).toEqual({ status: 'exists-different' })
    const read = await readText(provider, 'AGENTS.md')
    expect(read.ok && read.value.text).toBe('My own agent instructions.\n')
  })
})
