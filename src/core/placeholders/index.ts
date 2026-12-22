/**
 * Fill Liquid placeholders in a document body (docs/spec/markdown-and-variables.md).
 *
 * Pure module: no DOM, no browser APIs, no filesystem access.
 *
 * The document body is rendered with a sandboxed LiquidJS engine:
 * - includes, renders and layouts are rejected and the file-system adapter
 *   never reads anything;
 * - filters are strict and only the configured Wisch and Liquid filters exist;
 * - `ownPropertyOnly` is on and the input data is copied into plain JSON-like
 *   values, so inherited properties and functions never execute;
 * - parse size, render time, memory, loop iterations and output size are
 *   bounded.
 *
 * Values written by output tags (`{{ ... }}` and `{% echo ... %}`) are escaped
 * so the following Markdown parse treats them as plain text. Liquid logic
 * (conditions, loops) evaluates the raw data. A blank or unknown placeholder
 * is reported as a diagnostic at its 1-based body line and renders as
 * `⟨path⟩` in both preview and export modes; the diagnostics gate blocks export.
 */
import {
  Context,
  ForTag,
  Liquid,
  LiquidError,
  Parser,
  Tag,
  Tokenizer,
  TypeGuards,
  Value,
  evalToken,
  toValue,
  toValueSync,
  type Emitter,
  type FS,
  type LiquidOptions,
  type TagToken,
  type Template,
  type TopLevelToken,
} from 'liquidjs'
import type { Diagnostic } from '../diagnostics'
import { escapeMarkdown } from './escape'
import {
  createDateFilter,
  createMoneyFilter,
  createNumberFilter,
} from './filters'

export { escapeMarkdown } from './escape'

export interface PlaceholderContext {
  /** Frontmatter fields after formula computation. */
  data: Record<string, unknown>
  /** Selected profile fields, exposed as `profile.*`, or null. */
  profile: Record<string, unknown> | null
  /** BCP 47 locale used by `money`, `date` and `number`. */
  locale: string
  /** Default ISO 4217 currency used by `money`. */
  currency?: string
}

export interface PlaceholderOptions {
  mode: 'export' | 'preview'
}

export interface FillPlaceholdersResult {
  markdown: string
  diagnostics: Diagnostic[]
}

type OutputToken = ReturnType<Tokenizer['readOutputToken']>

const MAX_TEMPLATE_LENGTH = 1_000_000
const MAX_OUTPUT_LENGTH = 1_000_000
const MAX_LOOP_ITERATIONS = 10_000
const RENDER_TIME_LIMIT_MS = 1_500
const MEMORY_LIMIT = 4_000_000

interface Hooks {
  addDiagnostic: (diagnostic: Diagnostic) => void
  countIteration: () => void
}

interface PathLookup {
  found: boolean
  value: unknown
}

const OMIT = Symbol('omit')

function isPlainObject(value: object): value is Record<string, unknown> {
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * Copy data into plain JSON-like values, reading only own data properties so
 * getters, prototypes and functions cannot run during Liquid evaluation.
 */
function sanitizeValue(value: unknown, depth = 0): unknown | typeof OMIT {
  if (value === null) return null
  if (value === undefined) return undefined
  if (depth > 64) return null

  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value
    case 'number':
      return Number.isFinite(value) ? value : null
    case 'bigint':
      return value.toString()
    case 'function':
    case 'symbol':
      return OMIT
    case 'object':
      break
    default:
      return OMIT
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString()
  }

  if (Array.isArray(value)) {
    const out: unknown[] = []
    for (let index = 0; index < value.length; index++) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
      if (!descriptor || !('value' in descriptor)) {
        out.push(null)
        continue
      }
      const sanitized = sanitizeValue(descriptor.value, depth + 1)
      out.push(sanitized === OMIT ? null : sanitized)
    }
    return out
  }

  if (!isPlainObject(value)) return OMIT

  const out: Record<string, unknown> = {}
  for (const key of Object.getOwnPropertyNames(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) {
      continue
    }
    const sanitized = sanitizeValue(descriptor.value, depth + 1)
    if (sanitized !== OMIT) out[key] = sanitized
  }
  return out
}

function sanitizeRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }
  const sanitized = sanitizeValue(value)
  if (sanitized === OMIT || sanitized === null || typeof sanitized !== 'object') {
    return {}
  }
  return sanitized as Record<string, unknown>
}

function buildData(context: PlaceholderContext): Record<string, unknown> {
  const data = sanitizeRecord(context.data)
  data.profile =
    context.profile === null ? null : sanitizeRecord(context.profile)
  return data
}

function stringifyValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(stringifyValue).join('')
  return String(value)
}

function lookupPath(
  root: unknown,
  path: readonly (string | number)[],
): PathLookup {
  let current: unknown = root
  for (const segment of path) {
    const key = String(segment)
    if (current === null || current === undefined) {
      return { found: false, value: undefined }
    }
    if (Array.isArray(current)) {
      if (key === 'size') {
        current = current.length
        continue
      }
      if (/^\d+$/.test(key)) {
        if (!Object.prototype.hasOwnProperty.call(current, key)) {
          return { found: false, value: undefined }
        }
        current = current[Number(key)]
        continue
      }
      if (key === 'first' && current.length > 0) {
        current = current[0]
        continue
      }
      if (key === 'last' && current.length > 0) {
        current = current[current.length - 1]
        continue
      }
      return { found: false, value: undefined }
    }
    if (typeof current === 'string') {
      if (key === 'size') {
        current = [...current].length
        continue
      }
      return { found: false, value: undefined }
    }
    if (typeof current === 'object') {
      if (!Object.prototype.hasOwnProperty.call(current, key)) {
        return { found: false, value: undefined }
      }
      current = (current as Record<string, unknown>)[key]
      continue
    }
    return { found: false, value: undefined }
  }
  return { found: true, value: current }
}

function lookupInContext(
  ctx: Context,
  path: readonly (string | number)[],
): PathLookup {
  return lookupPath(ctx.getAll(), path)
}

function isBlankValue(value: unknown): boolean {
  return value === null || value === undefined || value === ''
}

function markerFor(path: string): string {
  return `⟨${path}⟩`
}

interface ParsedOutput {
  value: Value
  path?: readonly (string | number)[]
  /** Liquid keywords like `empty` can also be frontmatter field names. */
  literalField?: 'empty' | 'blank' | 'nil' | 'null'
  markerName: string
  line: number
}

function parseOutputToken(token: OutputToken, liquid: Liquid): ParsedOutput {
  const tokenizer = new Tokenizer(
    token.input,
    liquid.options.operators,
    token.file,
    token.contentRange,
    liquid.options.groupedExpressions,
  )
  const filtered = tokenizer.readFilteredValue()
  const value = new Value(filtered, liquid)
  const postfix = filtered.initial.postfix
  const initial = postfix.length === 1 ? postfix[0] : undefined

  if (
    initial !== undefined &&
    TypeGuards.isPropertyAccessToken(initial) &&
    initial.literalPath?.length
  ) {
    const path = initial.literalPath
    return {
      value,
      path,
      markerName: path.join('.'),
      line: token.getPosition()[0] ?? 1,
    }
  }

  if (
    initial !== undefined &&
    TypeGuards.isLiteralToken(initial) &&
    (initial.literal === 'empty' ||
      initial.literal === 'blank' ||
      initial.literal === 'nil' ||
      initial.literal === 'null')
  ) {
    return {
      value,
      literalField: initial.literal,
      markerName: initial.literal,
      line: token.getPosition()[0] ?? 1,
    }
  }

  return {
    value,
    markerName: token.content.replace(/\s+/g, ' ').trim(),
    line: token.getPosition()[0] ?? 1,
  }
}

function errorMessage(error: unknown): string {
  if (LiquidError.is(error)) {
    if (error.originalError instanceof Error && error.originalError.message) {
      return error.originalError.message
    }
    return error.message.replace(/, line:\d+, col:\d+\s*$/, '')
  }
  if (error instanceof Error) return error.message
  return String(error)
}

function errorLine(error: unknown, fallback: number): number {
  if (LiquidError.is(error)) {
    const token = error.token
    if (token && typeof token.getPosition === 'function') {
      return token.getPosition()[0] ?? fallback
    }
  }
  return fallback
}

function recordPlaceholderDiagnostic(
  hooks: Hooks,
  code: 'blank-placeholder' | 'unknown-placeholder',
  path: string,
  line: number,
): void {
  const message =
    code === 'blank-placeholder'
      ? `Placeholder "${path}" is blank.`
      : `Unknown placeholder "${path}".`
  hooks.addDiagnostic({
    severity: 'error',
    code,
    message,
    source: 'placeholder',
    location: { line },
  })
}

function recordTemplateError(
  hooks: Hooks,
  error: unknown,
  fallbackLine: number,
): void {
  hooks.addDiagnostic({
    severity: 'error',
    code: 'liquid-error',
    message: errorMessage(error),
    source: 'placeholder',
    location: { line: errorLine(error, fallbackLine) },
  })
}

function bufferEndsAtLineStart(buffer: unknown): boolean {
  if (typeof buffer !== 'string' || buffer.length === 0) return true
  let index = buffer.length - 1
  while (index >= 0) {
    const ch = buffer[index]
    if (ch === ' ' || ch === '\t') {
      index--
      continue
    }
    return ch === '\n'
  }
  return true
}

function evaluateOutput(
  parsed: ParsedOutput,
  ctx: Context,
  emitter: Emitter,
  hooks: Hooks,
): void {
  const root = ctx.getAll()
  let activePath: readonly (string | number)[] | undefined = parsed.path
  let literalFieldValue: { found: boolean; value: unknown } | undefined

  if (
    parsed.literalField !== undefined &&
    Object.prototype.hasOwnProperty.call(root, parsed.literalField)
  ) {
    activePath = [parsed.literalField]
    literalFieldValue = lookupInContext(ctx, activePath)
  }

  let lookup: PathLookup | undefined
  if (activePath !== undefined) {
    lookup = literalFieldValue ?? lookupInContext(ctx, activePath)
    if (!lookup.found) {
      recordPlaceholderDiagnostic(
        hooks,
        'unknown-placeholder',
        parsed.markerName,
        parsed.line,
      )
      emitter.write(markerFor(parsed.markerName))
      return
    }
    if (isBlankValue(lookup.value)) {
      recordPlaceholderDiagnostic(
        hooks,
        'blank-placeholder',
        parsed.markerName,
        parsed.line,
      )
      emitter.write(markerFor(parsed.markerName))
      return
    }
  }

  let initialValue: unknown
  try {
    if (parsed.literalField !== undefined && lookup !== undefined) {
      initialValue = toValue(lookup.value)
    } else {
      initialValue = toValue(
        toValueSync(parsed.value.initial.evaluate(ctx, true)),
      )
    }

    let filtered: unknown = initialValue
    for (const filter of parsed.value.filters) {
      filtered = toValueSync(filter.render(filtered, ctx) as never)
      filtered = toValue(filtered)
    }

    let result = toValue(filtered)

    // Non-path expressions that resolve to nothing print nothing, matching
    // Liquid. Path placeholders were handled above.
    if (parsed.path === undefined && (result === null || result === undefined)) {
      if (initialValue === undefined) {
        recordPlaceholderDiagnostic(
          hooks,
          'unknown-placeholder',
          parsed.markerName,
          parsed.line,
        )
        emitter.write(markerFor(parsed.markerName))
        return
      }
      result = null
    }

    emitter.write(
      escapeMarkdown(
        stringifyValue(result),
        bufferEndsAtLineStart(emitter.buffer),
      ),
    )
  } catch (error) {
    recordTemplateError(hooks, error, parsed.line)
    emitter.write(markerFor(parsed.markerName))
  }
}

/** Custom `{{ ... }}` template that escapes values and reports placeholders. */
class PlaceholderOutput implements Template {
  readonly token: OutputToken
  private readonly parsed: ParsedOutput
  private readonly hooks: Hooks

  constructor(token: OutputToken, liquid: Liquid, hooks: Hooks) {
    this.token = token
    this.hooks = hooks
    this.parsed = parseOutputToken(token, liquid)
  }

  render(ctx: Context, emitter: Emitter): void {
    evaluateOutput(this.parsed, ctx, emitter, this.hooks)
  }
}

/** Custom `{% echo ... %}` tag using the same escaping and diagnostics. */
function createEchoTag(hooks: Hooks) {
  return class EchoTag extends Tag {
    private readonly parsed?: ParsedOutput

    constructor(token: TagToken, _remainTokens: TopLevelToken[], liquid: Liquid) {
      super(token, _remainTokens, liquid)
      this.tokenizer.skipBlank()
      if (!this.tokenizer.end()) {
        const filtered = this.tokenizer.readFilteredValue()
        const value = new Value(filtered, liquid)
        const postfix = filtered.initial.postfix
        const initial = postfix.length === 1 ? postfix[0] : undefined
        if (
          initial !== undefined &&
          TypeGuards.isPropertyAccessToken(initial) &&
          initial.literalPath?.length
        ) {
          this.parsed = {
            value,
            path: initial.literalPath,
            markerName: initial.literalPath.join('.'),
            line: token.getPosition()[0] ?? 1,
          }
        } else {
          this.parsed = {
            value,
            markerName: token.content.replace(/\s+/g, ' ').trim(),
            line: token.getPosition()[0] ?? 1,
          }
        }
      }
    }

    render(ctx: Context, emitter: Emitter): void {
      if (!this.parsed) return
      evaluateOutput(this.parsed, ctx, emitter, hooks)
    }
  }
}

/** Tags that would touch templates/files outside the document are rejected. */
function createForbiddenTag() {
  return class ForbiddenTag extends Tag {
    constructor(token: TagToken, remainTokens: TopLevelToken[], liquid: Liquid) {
      super(token, remainTokens, liquid)
      throw new Error(`Tag "${token.name}" is not allowed in Wisch templates.`)
    }

    render(): void {}
  }
}

interface ForloopLike {
  i: number
  name: string
  length: number
  parentloop: ForloopLike | null
  next: () => void
  index0: () => number
  index: () => number
  first: () => boolean
  last: () => boolean
  rindex: () => number
  rindex0: () => number
  valueOf: () => string
}

function createForloop(
  length: number,
  collectionName: string,
  variable: string,
  parentloop: ForloopLike | null,
): ForloopLike {
  const loop: ForloopLike = {
    i: 0,
    name: `${variable}-${collectionName}`,
    length,
    parentloop,
    next() {
      this.i++
    },
    index0() {
      return this.i
    },
    index() {
      return this.i + 1
    },
    first() {
      return this.i === 0
    },
    last() {
      return this.i === this.length - 1
    },
    rindex() {
      return this.length - this.i
    },
    rindex0() {
      return this.length - this.i - 1
    },
    valueOf() {
      return JSON.stringify({
        name: this.name,
        length: this.length,
        index: this.index(),
        index0: this.index0(),
        rindex: this.rindex(),
        rindex0: this.rindex0(),
        first: this.first(),
        last: this.last(),
      })
    },
  }
  return loop
}

function toIterable(value: unknown): unknown[] {
  const raw = toValue(value)
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string' && raw.length > 0) return [raw]
  if (raw && typeof raw === 'object') {
    if (Symbol.iterator in raw) return Array.from(raw as Iterable<unknown>)
    return Object.keys(raw).map((key) => [key, (raw as Record<string, unknown>)[key]])
  }
  return []
}

/** `for` tag with a hard iteration cap shared across the whole render. */
function createBoundedForTag(hooks: Hooks) {
  return class BoundedForTag extends ForTag {
    *render(ctx: Context, emitter: Emitter): Generator<unknown, void | string, Template[]> {
      const renderer = this.liquid.renderer
      let collection = toIterable(yield evalToken(this.collection, ctx))

      const continueKey =
        'continue-' + this.variable + '-' + this.collection.getText()
      ctx.push({ continue: ctx.getRegister(continueKey, 0) })
      const hash = yield* this.hash.render(ctx)
      ctx.pop()

      const modifiers = ['offset', 'limit', 'reversed']
      collection = modifiers.reduce((current, modifier) => {
        if (hash[modifier] === undefined) return current
        if (modifier === 'offset') {
          return current.slice(Math.max(Number(hash['offset']) || 0, 0))
        }
        if (modifier === 'limit') {
          const count = Number(hash['limit'])
          const offset = Math.min(Number(hash['offset']) || 0, 0)
          return current.slice(0, Math.max(count + offset, 0))
        }
        return [...current].reverse()
      }, collection)

      ctx.setRegister(
        continueKey,
        (Number(hash['offset']) || 0) + collection.length,
      )

      if (collection.length === 0) {
        yield renderer.renderTemplates(this.elseTemplates, ctx, emitter)
        return
      }

      const forloops = ctx.getRegister<ForloopLike[]>('forloops', [])
      const parent = forloops[forloops.length - 1] ?? null
      const forloop = createForloop(
        collection.length,
        this.collection.getText(),
        this.variable,
        parent,
      )
      const scope: Record<string, unknown> = Object.create(null)
      scope.forloop = forloop
      ctx.push(scope)
      forloops.push(forloop)
      try {
        for (const item of collection) {
          hooks.countIteration()
          scope[this.variable] = item
          ctx.continueCalled = ctx.breakCalled = false
          yield renderer.renderTemplates(this.templates, ctx, emitter)
          if (ctx.breakCalled) break
          forloop.next()
        }
      } finally {
        ctx.continueCalled = ctx.breakCalled = false
        forloops.pop()
        ctx.pop()
      }
    }
  }
}

class LimitedEmitter implements Emitter {
  buffer = ''

  write(value: unknown): void {
    const text = stringifyValue(value)
    if (this.buffer.length + text.length > MAX_OUTPUT_LENGTH) {
      throw new Error('Output size limit exceeded.')
    }
    this.buffer += text
  }
}

/** Parser that creates PlaceholderOutput for `{{ ... }}` tokens everywhere. */
class WischParser extends Parser {
  private readonly engine: Liquid
  private readonly hooks: Hooks

  constructor(engine: Liquid, hooks: Hooks) {
    super(engine)
    this.engine = engine
    this.hooks = hooks
  }

  override parseToken(
    token: TopLevelToken,
    remainTokens: TopLevelToken[],
  ): ReturnType<Parser['parseToken']> {
    if (TypeGuards.isOutputToken(token)) {
      return new PlaceholderOutput(
        token,
        this.engine,
        this.hooks,
      ) as unknown as ReturnType<Parser['parseToken']>
    }
    return super.parseToken(token, remainTokens)
  }
}

const blockedFs: FS = {
  exists: async () => false,
  existsSync: () => false,
  readFile: async (filepath: string) => {
    throw new Error(`File access is disabled: "${filepath}".`)
  },
  readFileSync: (filepath: string) => {
    throw new Error(`File access is disabled: "${filepath}".`)
  },
  resolve: (_dir: string, file: string) => file,
  contains: async () => false,
  containsSync: () => false,
  sep: '/',
  dirname: (filepath: string) =>
    filepath.split('/').slice(0, -1).join('/'),
}

const LINE_TRIMMED_TAGS = new Set([
  'assign',
  'block',
  'break',
  'capture',
  'case',
  'comment',
  'continue',
  'else',
  'elsif',
  'endblock',
  'endcapture',
  'endcase',
  'endcomment',
  'endfor',
  'endif',
  'endtablerow',
  'endunless',
  'for',
  'if',
  'liquid',
  'tablerow',
  'unless',
  'when',
])

/**
 * Trim the newline after a line that contains only a Liquid block tag
 * (`{% for ... %}`, `{% endfor %}`, `{% if ... %}` and friends). Without this,
 * the newline around the tag ends up inside loops and separates table rows
 * with blank lines, breaking the pricing-table example in the spec.
 *
 * Line numbers stay identical because only a `-` trim marker is inserted on
 * the same line; raw blocks are left untouched.
 */
function trimStandaloneBlockTags(source: string): string {
  const lines = source.split('\n')
  let inRaw = false
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    const carriageReturn = line.endsWith('\r') ? '\r' : ''
    const text = carriageReturn ? line.slice(0, -1) : line

    if (/\{%-?\s*raw\s*-?%\}/.test(text)) {
      inRaw = true
      continue
    }
    if (/\{%-?\s*endraw\s*-?%\}/.test(text)) {
      inRaw = false
      continue
    }
    if (inRaw) continue

    const match = /^([ \t]*)\{%((?:[^%]|%(?!\}))*)%\}([ \t]*)$/.exec(text)
    if (!match) continue
    const content = match[2]
    const trimmed = content.trim()
    if (trimmed.endsWith('-')) continue
    const name = trimmed
      .replace(/^-/, '')
      .trim()
      .split(/\s+/, 1)[0]
    if (!name || !LINE_TRIMMED_TAGS.has(name)) continue

    const suffix = match[3]
    const body = content.replace(/\s*$/, '') + ' '
    lines[index] = `{%${body}-%}${suffix}${carriageReturn}`
  }
  return lines.join('\n')
}

export function fillPlaceholders(
  body: string,
  context: PlaceholderContext,
  options: PlaceholderOptions,
): FillPlaceholdersResult {
  void options

  const diagnostics: Diagnostic[] = []
  const seen = new Set<string>()
  const addDiagnostic = (diagnostic: Diagnostic): void => {
    const location = diagnostic.location
    const line =
      location && 'line' in location ? String(location.line) : ''
    const key = `${diagnostic.code}\u0000${diagnostic.message}\u0000${line}`
    if (seen.has(key)) return
    seen.add(key)
    diagnostics.push(diagnostic)
  }

  let loopIterations = 0
  const data = buildData(context)
  const optionsCurrency =
    context.currency ??
    (typeof data.currency === 'string' ? data.currency : undefined)

  const hooks: Hooks = {
    addDiagnostic,
    countIteration: () => {
      loopIterations++
      if (loopIterations > MAX_LOOP_ITERATIONS) {
        throw new Error(
          `Loop iteration limit exceeded (${MAX_LOOP_ITERATIONS}).`,
        )
      }
    },
  }

  if (body.length > MAX_TEMPLATE_LENGTH) {
    addDiagnostic({
      severity: 'error',
      code: 'liquid-error',
      message: `Template is too large (maximum ${MAX_TEMPLATE_LENGTH} characters).`,
      source: 'placeholder',
      location: { line: 1 },
    })
    return { markdown: body, diagnostics }
  }

  const liquidOptions: LiquidOptions = {
    strictFilters: true,
    strictVariables: false,
    ownPropertyOnly: true,
    dynamicPartials: false,
    relativeReference: false,
    jekyllInclude: false,
    fs: blockedFs,
    locale: context.locale,
    parseLimit: MAX_TEMPLATE_LENGTH,
    renderLimit: RENDER_TIME_LIMIT_MS,
    memoryLimit: MEMORY_LIMIT,
    outputEscape: (value: unknown) => escapeMarkdown(stringifyValue(value)),
    // Our standalone-tag trimming relies on right-trim removing one newline,
    // not all following blank lines.
    greedy: false,
  }

  const engine = new Liquid(liquidOptions)

  const templateSource = trimStandaloneBlockTags(body)

  engine.registerFilter('money', createMoneyFilter(context.locale, optionsCurrency))
  engine.registerFilter('number', createNumberFilter(context.locale))
  engine.registerFilter('date', createDateFilter(context.locale))

  const forbidden = createForbiddenTag()
  engine.registerTag('include', forbidden)
  engine.registerTag('render', forbidden)
  engine.registerTag('layout', forbidden)

  engine.registerTag('echo', createEchoTag(hooks))
  engine.registerTag('for', createBoundedForTag(hooks))

  let templates: Template[]
  try {
    const parser = new WischParser(engine, hooks)
    templates = parser.parse(templateSource)
  } catch (error) {
    recordTemplateError(hooks, error, 1)
    return { markdown: body, diagnostics }
  }

  const emitter = new LimitedEmitter()
  try {
    const ctx = new Context(
      data,
      engine.options,
      { sync: true },
      { liquid: engine },
    )
    toValueSync(engine.renderer.renderTemplates(templates, ctx, emitter))
  } catch (error) {
    recordTemplateError(hooks, error, 1)
    return { markdown: body, diagnostics }
  }

  return { markdown: emitter.buffer, diagnostics }
}
