import { beforeAll, describe, expect, it } from 'vitest'
import { MemoryWorkspace } from '../storage/memory'
import { readText } from '../storage/provider'
import { parseLayoutFields } from './index'
import { createWorkspaceIndex } from './workspace'
import {
  AGENTS_MD_MARKER,
  AGENTS_MD_PATH,
  agentsMdContent,
  buildCopyForAiText,
  collectCopyForAiText,
  extractMarkdownFromAiAnswer,
  formatGuide,
  writeAgentsMd,
} from './agents'

describe('agentsMdContent', () => {
  it('uses the path and marker the core writes', async () => {
    expect(AGENTS_MD_PATH).toBe('AGENTS.md')
    expect((await agentsMdContent('X\n')).startsWith(AGENTS_MD_MARKER)).toBe(true)
  })

  it('starts with the Wisch marker and contains the static format guide', async () => {
    const content = await agentsMdContent()
    expect(content.startsWith(AGENTS_MD_MARKER)).toBe(true)
    expect(content).toContain(formatGuide().trimEnd())
  })

  it('does not embed a workspace file inventory that would go stale', async () => {
    const content = await agentsMdContent()
    expect(content).not.toContain('## This workspace')
    expect(content).not.toContain('- Profiles:')
    expect(content).not.toContain('- Templates:')
    expect(content).not.toContain('- Layouts:')
    expect(content).not.toContain('- Themes:')
  })

  it('tells agents to inspect the workspace folders directly', async () => {
    expect(formatGuide()).toContain('## Read the current workspace first')
    for (const location of ['wisch.json', 'profiles/*.json', 'templates/**/*.md', 'themes/*/theme.json', 'layouts/*.typ']) {
      expect(formatGuide()).toContain(location)
    }
  })
})

describe('writeAgentsMd', () => {
  let content: string
  beforeAll(async () => { content = await agentsMdContent('Format guide\n') })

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
    const old = await agentsMdContent('Old guide\n')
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

const SOURCE = `---
profile: daugt
layout: tender-response
title: Offer
---
# Offer

Dear {{ recipient.name }},
`

const DECLARATION = {
  fields: {
    recipient: {
      type: 'object' as const,
      required: true,
      fields: { name: { type: 'string' as const, required: true } },
    },
  },
  profile: { name: { type: 'string' as const, required: true } },
}

describe('buildCopyForAiText', () => {
  it('puts the guide, document, declaration and profile on one plain-text payload', async () => {
    const text = await buildCopyForAiText({
      documentPath: 'bids/offer.md',
      source: SOURCE,
      layout: { id: 'tender-response', declaration: DECLARATION },
      profile: { id: 'daugt', data: { name: 'Daugt GmbH', city: 'Wien' } },
    })
    expect(text).toContain(formatGuide().trimEnd())
    expect(text).toContain('`bids/offer.md`')
    expect(text).toContain(SOURCE.trimEnd())
    expect(text).toContain('## Layout field declaration: `tender-response`')
    expect(text).toContain('recipient:')
    expect(text).toContain('required: true')
    expect(text).toContain('## Selected profile: `daugt`')
    expect(text).toContain('"name": "Daugt GmbH"')
    expect(text).toContain('## Reply format')
    expect(text).toContain('```markdown')
  })

  it('omits empty layout declarations and missing profiles', async () => {
    const text = await buildCopyForAiText({
      documentPath: 'notes.md',
      source: '# Notes\n',
      layout: { id: 'plain', declaration: { fields: {}, profile: {} } },
      profile: null,
    })
    expect(text).toContain('# Notes')
    expect(text).not.toContain('## Layout field declaration')
    expect(text).not.toContain('## Selected profile')
  })

  it('uses a longer fence when the document contains a code fence', async () => {
    const source = '# Doc\n\n```js\nconst x = 1\n```\n'
    const text = await buildCopyForAiText({ documentPath: 'doc.md', source })
    expect(text).toContain(`\`\`\`\`markdown\n${source}\`\`\`\``)
  })
})

describe('collectCopyForAiText', () => {
  it('reads the selected layout declaration and profile from the workspace', async () => {
    const workspace = new MemoryWorkspace({
      'wisch.json': JSON.stringify({ profile: 'daugt', layout: 'tender-response' }),
      'profiles/daugt.json': JSON.stringify({ name: 'Daugt GmbH', address: 'Wien' }),
      'layouts/tender-response.typ': `// ---
// fields:
//   recipient.name: { type: string, required: true }
// profile:
//   name: { type: string, required: true }
// ---
#set page(margin: 20mm)
`,
    })
    const provider = workspace.open()
    const index = await createWorkspaceIndex(provider)
    try {
      const text = await collectCopyForAiText(provider, index.files, 'offer.md', '# Offer\n')
      expect(text).toContain('## Layout field declaration: `tender-response`')
      expect(text).toContain('recipient.name')
      expect(text).toContain('## Selected profile: `daugt`')
      expect(text).toContain('Daugt GmbH')
    } finally {
      index.dispose()
    }
  })

  it('honours document frontmatter over workspace defaults', async () => {
    const workspace = new MemoryWorkspace({
      'wisch.json': JSON.stringify({ profile: 'daugt', layout: 'custom' }),
      'profiles/daugt.json': JSON.stringify({ name: 'Workspace profile' }),
      'profiles/other.json': JSON.stringify({ name: 'Document profile' }),
      'layouts/custom.typ': '// ---\n// fields:\n//   title: { type: string }\n// ---\n',
    })
    const provider = workspace.open()
    const index = await createWorkspaceIndex(provider)
    try {
      const text = await collectCopyForAiText(
        provider,
        index.files,
        'offer.md',
        '---\nprofile: other\n---\n# Offer\n',
      )
      expect(text).toContain('Document profile')
      expect(text).not.toContain('Workspace profile')
      expect(text).toContain('Layout field declaration: `custom`')
    } finally {
      index.dispose()
    }
  })
})

describe('extractMarkdownFromAiAnswer', () => {
  it('extracts the document from a ```markdown fence with surrounding prose', async () => {
    const answer = `Here is the updated document:

\`\`\`markdown
---
title: Offer
---
# Offer

Dear Ms Berger,
\`\`\`

Let me know if you want changes.`
    expect(await extractMarkdownFromAiAnswer(answer)).toBe('---\ntitle: Offer\n---\n# Offer\n\nDear Ms Berger,\n')
  })

  it('accepts an ```md fence and fence info trailing spaces', async () => {
    expect(await extractMarkdownFromAiAnswer('```md  \r\n# Hi\r\n\r\nBody\r\n```')).toBe('# Hi\n\nBody\n')
  })

  it('returns plain answers unchanged apart from outer whitespace and trailing newline', async () => {
    expect(await extractMarkdownFromAiAnswer('\n# Hi\n\nBody\n\n')).toBe('# Hi\n\nBody\n')
  })

  it('returns an empty string for blank input', async () => {
    expect(await extractMarkdownFromAiAnswer('   \n')).toBe('')
    expect(await extractMarkdownFromAiAnswer('```markdown\n\n```')).toBe('')
  })
})

describe('format guide', () => {
  it('covers every reserved frontmatter field', async () => {
    for (const field of ['profile', 'theme', 'layout', 'locale', 'title', 'date', 'template']) {
      expect(formatGuide()).toContain(field)
    }
  })

  it('covers directives, filters, formulas, references and layouts', async () => {
    for (const text of [
      '::pagebreak',
      ':::signatures',
      '::signature{',
      'money',
      '{{ currentDate | date }}',
      'date',
      'number',
      '\\=',
      '{#',
      'plain',
      'letter',
      'proposal',
      'agreement',
      'invoice',
    ]) {
      expect(formatGuide()).toContain(text)
    }
  })

  it('shows a valid layout declaration for document, list item and profile fields', async () => {
    const example = formatGuide().match(/```typst\n([\s\S]*?)\n```/)?.[1] ?? ''
    expect(example).toContain('// fields:')
    expect(example).toContain('of:')
    expect(example).toContain('// profile:')
    const { declaration, diagnostics } = await parseLayoutFields(example)
    expect(diagnostics).toEqual([])
    expect(declaration).toMatchObject({
      fields: { items: { type: 'list', of: { quantity: { type: 'number' } } } },
      profile: { name: { required: true } },
    })
  })

  it('is under 2,500 words', async () => {
    const words = formatGuide().trim().split(/\s+/).length
    expect(words).toBeLessThan(2500)
  })
})
