/**
 * "Paste from AI": extracts the document source out of an assistant's answer.
 * Answers often wrap the document in a ```markdown fence with a sentence
 * before or after it; plain answers are used as they are.
 */

const MARKDOWN_FENCE = /```(?:markdown|md)[ \t]*\r?\n([\s\S]*?)\r?\n?[ \t]*```/i

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

function finish(text: string): string {
  const trimmed = text.replace(/^\n+|\s+$/g, '')
  return trimmed ? `${trimmed}\n` : ''
}

/**
 * Returns the Markdown document from an assistant answer, or an empty string
 * when there is no content. Pure.
 */
export function extractMarkdownFromAiAnswer(answer: string): string {
  const normalized = normalizeNewlines(answer)
  const match = MARKDOWN_FENCE.exec(normalized)
  if (match) return finish(match[1])
  return finish(normalized)
}
