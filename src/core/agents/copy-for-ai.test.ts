import { describe, expect, it } from 'vitest'
import { MemoryWorkspace } from '../storage/memory'
import { createWorkspaceIndex } from '../../core-wasm/workspace'
import {
  buildCopyForAiText,
  collectCopyForAiText,
  formatGuide,
} from './index'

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
  it('puts the guide, document, declaration and profile on one plain-text payload', () => {
    const text = buildCopyForAiText({
      documentPath: 'bids/offer.md',
      source: SOURCE,
      layout: { id: 'tender-response', declaration: DECLARATION },
      profile: { id: 'daugt', data: { name: 'Daugt GmbH', city: 'Wien' } },
    })
    expect(text).toContain(formatGuide.trimEnd())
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

  it('omits empty layout declarations and missing profiles', () => {
    const text = buildCopyForAiText({
      documentPath: 'notes.md',
      source: '# Notes\n',
      layout: { id: 'plain', declaration: { fields: {}, profile: {} } },
      profile: null,
    })
    expect(text).toContain('# Notes')
    expect(text).not.toContain('## Layout field declaration')
    expect(text).not.toContain('## Selected profile')
  })

  it('uses a longer fence when the document contains a code fence', () => {
    const source = '# Doc\n\n```js\nconst x = 1\n```\n'
    const text = buildCopyForAiText({ documentPath: 'doc.md', source })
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
