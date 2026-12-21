/**
 * Minimal frontmatter editing.
 *
 * Pure module: no DOM, no browser APIs.
 *
 * `setFieldValue` changes only the bytes of the touched field: the value of an
 * existing scalar is replaced in place, a missing key or list item is inserted
 * as new lines, and comments, key order and every unrelated line stay as
 * written. A source with malformed YAML is returned unchanged.
 */
import { isMap, isScalar, isSeq, parseDocument } from 'yaml'
import { splitLines } from './parse'

export type FieldPath = readonly (string | number)[]

export interface EditResult {
  source: string
  changed: boolean
}

/* -------------------------------------------------------------------------- */
/* Frontmatter region                                                         */
/* -------------------------------------------------------------------------- */

export interface FrontmatterRegion {
  status: 'none' | 'unclosed' | 'open'
  /** Start offset of the frontmatter text (after the opening line). */
  start: number
  /** End offset of the frontmatter text (start of the closing line). */
  end: number
  text: string
}

export function frontmatterRegion(source: string): FrontmatterRegion {
  const lines = splitLines(source)
  if (lines.length === 0 || lines[0].text.trim() !== '---') {
    return { status: 'none', start: 0, end: 0, text: '' }
  }
  let closing = -1
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].text.trim() === '---') {
      closing = i
      break
    }
  }
  if (closing === -1) return { status: 'unclosed', start: 0, end: 0, text: '' }
  const start = lines[1]?.startOffset ?? lines[closing].startOffset
  const end = lines[closing].startOffset
  return { status: 'open', start, end, text: source.slice(start, end) }
}

/** Replaces the frontmatter text between the `---` lines, keeping the body as written. */
export function replaceFrontmatterText(source: string, frontmatterText: string): EditResult {
  const region = frontmatterRegion(source)
  if (region.status === 'unclosed') return { source, changed: false }
  const newline = source.includes('\r\n') ? '\r\n' : '\n'

  if (region.status === 'open') {
    let next = frontmatterText
    if (next.trim() === '') next = ''
    else if (!next.endsWith('\n')) next += newline
    if (next === region.text) return { source, changed: false }
    const updated = source.slice(0, region.start) + next + source.slice(region.end)
    return { source: updated, changed: true }
  }

  if (frontmatterText.trim() === '') return { source, changed: false }
  let text = frontmatterText
  if (!text.endsWith('\n')) text += newline
  const updated = `---${newline}${text}---${newline}${source}`
  return { source: updated, changed: true }
}

/* -------------------------------------------------------------------------- */
/* Reading values                                                             */
/* -------------------------------------------------------------------------- */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** Reads a value by dotted path. `recipient.name` and `items.0.quantity` both work. */
export function getFieldValue(data: unknown, path: FieldPath): unknown {
  let current = data
  for (const segment of path) {
    if (typeof segment === 'number') {
      if (!Array.isArray(current) || segment < 0 || segment >= current.length) return undefined
      current = current[segment]
    } else {
      if (!isPlainObject(current) || !Object.prototype.hasOwnProperty.call(current, segment)) {
        return undefined
      }
      current = current[segment]
    }
  }
  return current
}

/* -------------------------------------------------------------------------- */
/* Formatting values                                                          */
/* -------------------------------------------------------------------------- */

const PLAIN_KEY = /^[A-Za-z_][A-Za-z0-9_-]*$/
const RESERVED_SCALARS = new Set(['true', 'false', 'null', '~', 'yes', 'no', 'on', 'off', 'y', 'n'])
const NUMBER_LIKE = /^[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/
const INDICATOR_START = /^[-?:,[\]{}#&*!|>'"%@`]/

function isPlainString(value: string): boolean {
  if (value === '') return false
  if (value !== value.trim()) return false
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) return false
  if (INDICATOR_START.test(value)) return false
  if (value.endsWith(':') || value.includes(': ') || value.includes(' #')) return false
  if (value.includes('\t')) return false
  if (value.startsWith('---') || value.startsWith('...')) return false
  if (RESERVED_SCALARS.has(value.toLowerCase())) return false
  if (NUMBER_LIKE.test(value) || /^0[xob]/i.test(value) || /^[-+]?\.(?:inf|nan)$/i.test(value)) return false
  return true
}

/** A one-line YAML scalar. Strings that need quoting use JSON string syntax, valid in YAML. */
export function formatScalar(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null'
  if (typeof value === 'string') {
    if (value === '') return '""'
    return isPlainString(value) ? value : JSON.stringify(value)
  }
  return JSON.stringify(value)
}

function formatKey(key: string): string {
  if (PLAIN_KEY.test(key) && !RESERVED_SCALARS.has(key.toLowerCase())) return key
  return JSON.stringify(key)
}

function newlineOf(text: string): string {
  return text.includes('\r\n') ? '\r\n' : '\n'
}

function formatMappingEntries(value: Record<string, unknown>, indent: number): string[] {
  const pad = ' '.repeat(indent)
  const lines: string[] = []
  for (const [key, child] of Object.entries(value)) {
    const name = formatKey(key)
    if (isPlainObject(child)) {
      if (Object.keys(child).length === 0) {
        lines.push(`${pad}${name}: {}`)
      } else {
        lines.push(`${pad}${name}:`)
        lines.push(...formatMappingEntries(child, indent + 2))
      }
    } else if (Array.isArray(child)) {
      if (child.length === 0) {
        lines.push(`${pad}${name}: []`)
      } else {
        lines.push(`${pad}${name}:`)
        lines.push(...formatSequenceItems(child, indent + 2))
      }
    } else {
      lines.push(`${pad}${name}: ${formatScalar(child)}`)
    }
  }
  return lines
}

function formatSequenceItems(items: unknown[], indent: number): string[] {
  const pad = ' '.repeat(indent)
  const lines: string[] = []
  for (const item of items) {
    if (isPlainObject(item)) {
      if (Object.keys(item).length === 0) {
        lines.push(`${pad}- {}`)
      } else {
        const child = formatMappingEntries(item, indent + 2)
        lines.push(`${pad}- ${child[0].slice(indent + 2)}`)
        lines.push(...child.slice(1))
      }
    } else if (Array.isArray(item)) {
      if (item.length === 0) {
        lines.push(`${pad}- []`)
      } else {
        lines.push(`${pad}-`)
        lines.push(...formatSequenceItems(item, indent + 2))
      }
    } else {
      lines.push(`${pad}- ${formatScalar(item)}`)
    }
  }
  return lines
}

function buildFromPath(segments: FieldPath, value: unknown): unknown {
  if (segments.length === 0) return value
  const [head, ...rest] = segments
  if (typeof head === 'number') {
    const items: unknown[] = []
    for (let i = 0; i < head; i++) items.push(null)
    items.push(buildFromPath(rest, value))
    return items
  }
  return { [String(head)]: buildFromPath(rest, value) }
}

function setPlain(target: unknown, segments: FieldPath, value: unknown): unknown {
  if (segments.length === 0) return value
  const [head, ...rest] = segments
  if (typeof head === 'number') {
    const items: unknown[] = Array.isArray(target) ? [...target] : []
    while (items.length < head) items.push(null)
    items[head] = setPlain(items[head], rest, value)
    return items
  }
  const key = String(head)
  const object: Record<string, unknown> = isPlainObject(target) ? { ...target } : {}
  object[key] = setPlain(object[key], rest, value)
  return object
}

/* -------------------------------------------------------------------------- */
/* Text offsets                                                              */
/* -------------------------------------------------------------------------- */

function lineStart(text: string, offset: number): number {
  const index = text.lastIndexOf('\n', offset - 1)
  return index + 1
}

function lineEnd(text: string, offset: number): number {
  // Index of the line break (or end of text), excluding the break itself.
  const index = text.indexOf('\n', offset)
  if (index === -1) return text.length
  return text[index - 1] === '\r' ? index - 1 : index
}

function lineEndIncludingNewline(text: string, offset: number): number {
  const index = text.indexOf('\n', offset)
  return index === -1 ? text.length : index + 1
}

function columnAt(text: string, offset: number): number {
  return offset - lineStart(text, offset)
}

/* -------------------------------------------------------------------------- */
/* YAML node helpers                                                          */
/* -------------------------------------------------------------------------- */

type YamlNode = {
  range?: [number, number, number]
  value?: unknown
  items?: unknown[]
  flow?: boolean
  toJSON?: () => unknown
}

interface YamlPair {
  key: YamlNode
  value: YamlNode
}

function findPair(map: YamlNode, name: string): YamlPair | undefined {
  const items = (map.items ?? []) as YamlPair[]
  return items.find(pair => isScalar(pair.key as never) && String(pair.key.value) === name)
}

function isEmptyNullScalar(text: string, node: YamlNode): boolean {
  if (!isScalar(node as never) || node.value !== null) return false
  const range = node.range
  if (!range) return true
  return range[0] === range[1] || text.slice(range[0], range[1]).trim() === ''
}

function entryEnd(text: string, keyNode: YamlNode, valueNode: YamlNode | undefined): number {
  const keyLineEnd = lineEndIncludingNewline(text, keyNode.range![0])
  if (valueNode && (isMap(valueNode as never) || isSeq(valueNode as never)) && !valueNode.flow) {
    return valueNode.range?.[2] ?? keyLineEnd
  }
  return Math.max(keyLineEnd, valueNode?.range?.[2] ?? 0)
}

function seqItemEnd(text: string, item: YamlNode | undefined): number {
  if (!item) return text.length
  if ((isMap(item as never) || isSeq(item as never)) && !item.flow) {
    return item.range?.[2] ?? text.length
  }
  if (isScalar(item as never) && item.range) {
    const slice = text.slice(item.range[0], item.range[1])
    if (slice.includes('\n')) return item.range[2]
  }
  const start = item.range?.[0] ?? 0
  return lineEndIncludingNewline(text, lineStart(text, start))
}

function mapChildIndent(text: string, map: YamlNode, owner: Owner | undefined): number {
  const first = (map.items?.[0] as YamlPair | undefined)?.key
  if (first?.range) return columnAt(text, first.range[0])
  if (owner?.kind === 'map') return columnAt(text, owner.pair.key.range![0]) + 2
  if (owner?.kind === 'seq') return owner.dashIndent + 2
  return 0
}

function seqDashIndent(text: string, seq: YamlNode, owner: Owner | undefined): number {
  const first = (seq.items?.[0] as YamlNode | undefined)
  if (first?.range) return Math.max(0, columnAt(text, first.range[0]) - 2)
  if (owner?.kind === 'map') return columnAt(text, owner.pair.key.range![0]) + 2
  if (owner?.kind === 'seq') return owner.dashIndent + 2
  return 0
}

type Owner =
  | { kind: 'map'; pair: YamlPair }
  | { kind: 'seq'; seq: YamlNode; index: number; dashIndent: number }

/* -------------------------------------------------------------------------- */
/* Text edits                                                                 */
/* -------------------------------------------------------------------------- */

function splice(text: string, start: number, end: number, replacement: string): string {
  return text.slice(0, start) + replacement + text.slice(end)
}

function appendLines(text: string, lines: string[], newline: string): string {
  if (lines.length === 0) return text
  let prefix = ''
  if (text.length > 0 && !text.endsWith('\n')) prefix = newline
  return text + prefix + lines.join(newline) + newline
}

function insertLinesAt(text: string, offset: number, lines: string[], newline: string): string {
  if (lines.length === 0) return text
  const before = text.slice(0, offset)
  let prefix = ''
  if (before.length > 0 && !before.endsWith('\n')) prefix = newline
  return before + prefix + lines.join(newline) + newline + text.slice(offset)
}

function setOnPair(text: string, pair: YamlPair, value: unknown): string {
  const keyNode = pair.key
  const existing = pair.value
  const keyIndent = columnAt(text, keyNode.range![0])
  const keyName = String(keyNode.value)
  const key = formatKey(keyName)
  const newline = newlineOf(text)

  if (value === undefined) {
    const start = lineStart(text, keyNode.range![0])
    const end = entryEnd(text, keyNode, existing)
    return splice(text, start, end, '')
  }

  if (isPlainObject(value) || Array.isArray(value)) {
    const start = lineStart(text, keyNode.range![0])
    const end = entryEnd(text, keyNode, existing)
    const lines = formatMappingEntries({ [keyName]: value }, keyIndent)
    return splice(text, start, end, lines.join(newline) + newline)
  }

  const formatted = formatScalar(value)
  if (isScalar(existing as never)) {
    if (isEmptyNullScalar(text, existing)) {
      const endOfLine = lineEnd(text, keyNode.range![1])
      let colon = text.indexOf(':', keyNode.range![1])
      if (colon === -1 || colon > endOfLine) colon = keyNode.range![1]
      return splice(text, colon + 1, colon + 1, ` ${formatted}`)
    }
    const range = existing.range
    if (range && !text.slice(range[0], range[1]).includes('\n')) {
      return splice(text, range[0], range[1], formatted)
    }
  }

  // A collection or multi-line scalar replaced by a scalar: rewrite only this entry's lines.
  const start = lineStart(text, keyNode.range![0])
  const end = entryEnd(text, keyNode, existing)
  const pad = ' '.repeat(keyIndent)
  return splice(text, start, end, `${pad}${key}: ${formatted}${newline}`)
}

function removeSequenceItem(
  text: string,
  seq: YamlNode,
  index: number,
  owner: Owner | undefined,
): string {
  const items = (seq.items ?? []) as YamlNode[]
  const newline = newlineOf(text)
  if (items.length === 1 && owner?.kind === 'map') {
    const { pair } = owner
    const keyIndent = columnAt(text, pair.key.range![0])
    const start = lineStart(text, pair.key.range![0])
    const end = entryEnd(text, pair.key, seq)
    const line = `${' '.repeat(keyIndent)}${formatKey(String(pair.key.value))}: []${newline}`
    return splice(text, start, end, line)
  }
  const item = items[index]
  if (!item?.range) return text
  const start = lineStart(text, item.range[0])
  const end = seqItemEnd(text, item)
  return splice(text, start, end, '')
}

function materializeOwner(
  text: string,
  owner: Owner | undefined,
  remaining: FieldPath,
  value: unknown,
): string | undefined {
  if (!owner) return undefined
  const newline = newlineOf(text)

  if (owner.kind === 'map') {
    const { pair } = owner
    const existing = pair.value
    let base: unknown
    if (existing && (isMap(existing as never) || isSeq(existing as never))) {
      base = existing.toJSON?.()
    } else if (existing && isScalar(existing as never)) {
      base = existing.value ?? undefined
    }
    const nextValue =
      base === undefined || base === null
        ? buildFromPath(remaining, value)
        : setPlain(base, remaining, value)
    const keyIndent = columnAt(text, pair.key.range![0])
    const start = lineStart(text, pair.key.range![0])
    const end = entryEnd(text, pair.key, existing)
    const lines = formatMappingEntries({ [String(pair.key.value)]: nextValue }, keyIndent)
    return splice(text, start, end, lines.join(newline) + newline)
  }

  const item = (owner.seq.items ?? [])[owner.index] as YamlNode | undefined
  if (!item?.range) return undefined
  let base: unknown
  if (isMap(item as never) || isSeq(item as never)) base = item.toJSON?.()
  else if (isScalar(item as never)) base = item.value ?? undefined
  const nextValue =
    base === undefined || base === null
      ? buildFromPath(remaining, value)
      : setPlain(base, remaining, value)
  const start = lineStart(text, item.range[0])
  const end = seqItemEnd(text, item)
  const lines = formatSequenceItems([nextValue], owner.dashIndent)
  return splice(text, start, end, lines.join(newline) + newline)
}

function editFrontmatterText(
  text: string,
  document: ReturnType<typeof parseDocument>,
  path: FieldPath,
  value: unknown,
): string {
  const newline = newlineOf(text)
  const root = document.contents as YamlNode | null

  if (root === null || root === undefined) {
    if (value === undefined) return text
    const built = buildFromPath(path, value)
    if (!isPlainObject(built)) return text
    const lines = formatMappingEntries(built, 0)
    if (text.trim() === '') return lines.join(newline) + newline
    // Comment-only frontmatter keeps its comments above the new field.
    return appendLines(text, lines, newline)
  }
  if (!isMap(root as never) || root.flow) return text

  let current: YamlNode = root
  let owner: Owner | undefined

  for (let i = 0; i < path.length; i++) {
    const segment = path[i]
    const last = i === path.length - 1

    if (isMap(current as never) && !current.flow) {
      const name = String(segment)
      const pair = findPair(current, name)
      if (!pair) {
        if (value === undefined) return text
        const tail = buildFromPath(path.slice(i + 1), value)
        if (i === 0) {
          const lines = formatMappingEntries({ [name]: tail }, 0)
          return appendLines(text, lines, newline)
        }
        const indent = mapChildIndent(text, current, owner)
        const lines = formatMappingEntries({ [name]: tail }, indent)
        const end = current.range?.[2] ?? text.length
        return insertLinesAt(text, end, lines, newline)
      }
      if (last) return setOnPair(text, pair, value)
      owner = { kind: 'map', pair }
      current = pair.value
      continue
    }

    if (isSeq(current as never) && !current.flow) {
      const index = typeof segment === 'number' ? segment : Number(segment)
      const items = (current.items ?? []) as YamlNode[]
      if (!Number.isInteger(index) || index < 0) return text
      if (index >= items.length) {
        if (value === undefined || index !== items.length) return text
        const dashIndent = seqDashIndent(text, current, owner)
        const itemValue = last ? value : buildFromPath(path.slice(i + 1), value)
        const lines = formatSequenceItems([itemValue], dashIndent)
        const end = current.range?.[2] ?? text.length
        return insertLinesAt(text, end, lines, newline)
      }
      const item = items[index]
      if (last) {
        if (value === undefined) return removeSequenceItem(text, current, index, owner)
        if (!item?.range) return text
        const start = lineStart(text, item.range[0])
        const end = seqItemEnd(text, item)
        const dashIndent = seqDashIndent(text, current, owner)
        const lines = formatSequenceItems([value], dashIndent)
        return splice(text, start, end, lines.join(newline) + newline)
      }
      if (!item?.range) return text
      const dashIndent = seqDashIndent(text, current, owner)
      owner = { kind: 'seq', seq: current, index, dashIndent }
      current = item
      continue
    }

    // A scalar or flow collection in the middle of the path: rewrite its owner block.
    if (value === undefined) return text
    return materializeOwner(text, owner, path.slice(i), value) ?? text
  }

  return text
}

/**
 * Sets the field at `path` to `value`, or removes it when `value` is
 * `undefined`. Only the touched field's bytes change. Malformed frontmatter
 * and unclosed frontmatter blocks are returned unchanged.
 */
export function setFieldValue(source: string, path: FieldPath, value: unknown): EditResult {
  if (path.length === 0) return { source, changed: false }
  const region = frontmatterRegion(source)
  if (region.status === 'unclosed') return { source, changed: false }
  const newline = source.includes('\r\n') ? '\r\n' : '\n'

  if (region.status === 'none') {
    if (value === undefined) return { source, changed: false }
    const built = buildFromPath(path, value)
    if (!isPlainObject(built)) return { source, changed: false }
    const yaml = formatMappingEntries(built, 0).join(newline) + newline
    return { source: `---${newline}${yaml}---${newline}${source}`, changed: true }
  }

  const document = parseDocument(region.text)
  if (document.errors.length > 0) return { source, changed: false }

  const nextText = editFrontmatterText(region.text, document, path, value)
  if (nextText === region.text) return { source, changed: false }
  return {
    source: source.slice(0, region.start) + nextText + source.slice(region.end),
    changed: true,
  }
}
