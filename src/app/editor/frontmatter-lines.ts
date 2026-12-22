import { isMap, isScalar, isSeq, type Document } from 'yaml'
import { splitLines } from '../../core/frontmatter/parse'

type YamlNode = {
  range?: [number, number, number]
  items?: unknown[]
  value?: unknown
}

/** The text between the opening and closing `---` lines, or an empty string. */
export function frontmatterTextOf(source: string): string {
  const lines = splitLines(source)
  if (lines.length === 0 || lines[0].text.trim() !== '---') return ''
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].text.trim() === '---') {
      return source.slice(lines[1]?.startOffset ?? lines[i].startOffset, lines[i].startOffset)
    }
  }
  return ''
}

function lineInFrontmatter(text: string, offset: number): number {
  let line = 1
  const end = Math.min(offset, text.length)
  for (let i = 0; i < end; i++) {
    if (text[i] === '\n') line++
  }
  return line
}

function nodeOffset(node: unknown): number | undefined {
  if (node && typeof node === 'object' && 'range' in node) {
    const range = (node as YamlNode).range
    if (range && typeof range[0] === 'number') return range[0]
  }
  return undefined
}

function childValue(node: unknown, segment: string): { value: unknown; keyNode?: unknown } | undefined {
  if (isMap(node as never)) {
    const map = node as { items: { key: unknown; value: unknown }[] }
    const pair = map.items.find(entry => isScalar(entry.key as never) && String((entry.key as { value: unknown }).value) === segment)
    if (!pair) return undefined
    return { value: pair.value, keyNode: pair.key }
  }
  if (isSeq(node as never)) {
    const index = Number(segment)
    const items = (node as { items: unknown[] }).items
    if (!Number.isInteger(index) || index < 0 || index >= items.length) return undefined
    return { value: items[index] }
  }
  return undefined
}

/**
 * 1-based line in the full source of the YAML key for a dotted field path,
 * such as `total` or `items.0.unit_price`. The opening `---` is line 1.
 */
export function frontmatterFieldLine(
  yamlDocument: Document | null,
  frontmatterText: string,
  fieldPath: string,
): number | undefined {
  if (!yamlDocument) return undefined
  let current: unknown = yamlDocument.contents
  let offset: number | undefined

  for (const segment of fieldPath.split('.')) {
    const child = childValue(current, segment)
    if (!child) break
    const childOffset = nodeOffset(child.keyNode) ?? nodeOffset(child.value)
    if (childOffset !== undefined) offset = childOffset
    current = child.value
  }

  if (offset === undefined) return undefined
  return lineInFrontmatter(frontmatterText, offset) + 1
}
