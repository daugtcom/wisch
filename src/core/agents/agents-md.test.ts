import { describe, expect, it } from 'vitest'
import { createWorkspaceIndex } from '../workspace'
import { MemoryWorkspace } from '../storage/memory'
import { readText } from '../storage/provider'
import { agentsMdContent, formatGuide, writeAgentsMd } from './index'

describe('agentsMdContent', () => {
  it('starts with the format guide and lists the workspace names', async () => {
    const workspace = new MemoryWorkspace({
      'profiles/daugt.json': '{}',
      'templates/nda.md': '# NDA\n',
      'templates/letter.md': '# Letter\n',
      'layouts/response.typ': '',
      'themes/ocean/theme.json': '{}',
      'docs/offer.md': '# Offer\n',
    })
    const provider = workspace.open()
    const index = await createWorkspaceIndex(provider)
    try {
      const content = agentsMdContent(index.files)
      expect(content.startsWith(formatGuide.trimEnd())).toBe(true)
      expect(content).toContain('## This workspace')
      expect(content).toContain('- Profiles: daugt')
      expect(content).toContain('- Templates: letter, nda')
      expect(content).toContain('- Layouts: response')
      expect(content).toContain('- Themes: ocean')
    } finally {
      index.dispose()
    }
  })

  it('says none when there are no named workspace files', () => {
    const content = agentsMdContent([{ kind: 'document', path: 'notes.md' }])
    expect(content).toContain('- Profiles: none')
    expect(content).toContain('- Templates: none')
    expect(content).toContain('- Layouts: none')
    expect(content).toContain('- Themes: none')
  })
})

describe('writeAgentsMd', () => {
  const content = agentsMdContent([], 'Format guide\n')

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

  it('never overwrites an existing AGENTS.md with different content', async () => {
    const workspace = new MemoryWorkspace({ 'AGENTS.md': 'My own agent instructions.\n' })
    const provider = workspace.open()
    expect(await writeAgentsMd(provider, content)).toEqual({ status: 'exists-different' })
    const read = await readText(provider, 'AGENTS.md')
    expect(read.ok && read.value.text).toBe('My own agent instructions.\n')
  })
})
