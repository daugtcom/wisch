import { describe, expect, it } from 'vitest'
import { extractMarkdownFromAiAnswer } from './paste-from-ai'

describe('extractMarkdownFromAiAnswer', () => {
  it('extracts the document from a ```markdown fence with surrounding prose', () => {
    const answer = `Here is the updated document:

\`\`\`markdown
---
title: Offer
---
# Offer

Dear Ms Berger,
\`\`\`

Let me know if you want changes.`
    expect(extractMarkdownFromAiAnswer(answer)).toBe('---\ntitle: Offer\n---\n# Offer\n\nDear Ms Berger,\n')
  })

  it('accepts an ```md fence and fence info trailing spaces', () => {
    expect(extractMarkdownFromAiAnswer('```md  \r\n# Hi\r\n\r\nBody\r\n```')).toBe('# Hi\n\nBody\n')
  })

  it('returns plain answers unchanged apart from outer whitespace and trailing newline', () => {
    expect(extractMarkdownFromAiAnswer('\n# Hi\n\nBody\n\n')).toBe('# Hi\n\nBody\n')
  })

  it('returns an empty string for blank input', () => {
    expect(extractMarkdownFromAiAnswer('   \n')).toBe('')
    expect(extractMarkdownFromAiAnswer('```markdown\n\n```')).toBe('')
  })
})
