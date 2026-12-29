/**
 * Theme form model ↔ theme JSON helpers, pure and browser-free.
 *
 * The form keeps every editable value as text so invalid input can be shown
 * and diagnosed by `parseTheme` instead of being swallowed by a number or
 * color input. Converting the form to JSON never validates silently: the
 * caller runs `parseTheme` on the result and refuses to save while it reports
 * diagnostics.
 */
import {
  builtinTheme,
  builtinThemeIds,
  chain,
  isBuiltinTheme,
  parseTheme,
  type Awaitable,
  type BuiltinThemeId,
  type Theme,
  type ThemeDiagnostic,
} from '../../core-wasm'
import { BUILTIN_FONTS } from '../../render/font-urls'
import { isRecord, lineOfJsonProperty, parseJson, serializeJson, type JsonProblem } from './json'
import { themePath } from './paths'

export interface ThemeForm {
  name: string
  logo: string
  colors: { text: string; accent: string; muted: string }
  fonts: { body: string; heading: string; files: string[] }
  sizes: { body: string; small: string; h1: string; h2: string; h3: string }
  spacing: { paragraph: string; margin: { top: string; right: string; bottom: string; left: string } }
}

function pickString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback
}

function pickNumberLike(value: unknown, fallback: number): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'string') return value
  return String(fallback)
}

/** Builds the editable form from theme JSON, keeping raw invalid values where they are readable. */
export function themeJsonToForm(json: unknown): ThemeForm {
  const defaults = builtinTheme('classic')!
  const record = isRecord(json) ? json : {}
  const colors = isRecord(record.colors) ? record.colors : {}
  const fonts = isRecord(record.fonts) ? record.fonts : {}
  const sizes = isRecord(record.sizes) ? record.sizes : {}
  const spacing = isRecord(record.spacing) ? record.spacing : {}
  const margin = isRecord(spacing.margin) ? spacing.margin : {}
  return {
    name: pickString(record.name, ''),
    logo: pickString(record.logo, ''),
    colors: {
      text: pickString(colors.text, defaults.colors.text),
      accent: pickString(colors.accent, defaults.colors.accent),
      muted: pickString(colors.muted, defaults.colors.muted),
    },
    fonts: {
      body: pickString(fonts.body, defaults.fonts.body),
      heading: pickString(fonts.heading, defaults.fonts.heading),
      files: Array.isArray(fonts.files)
        ? fonts.files.filter((entry): entry is string => typeof entry === 'string')
        : [],
    },
    sizes: {
      body: pickNumberLike(sizes.body, defaults.sizes.body),
      small: pickNumberLike(sizes.small, defaults.sizes.small),
      h1: pickNumberLike(sizes.h1, defaults.sizes.h1),
      h2: pickNumberLike(sizes.h2, defaults.sizes.h2),
      h3: pickNumberLike(sizes.h3, defaults.sizes.h3),
    },
    spacing: {
      paragraph: pickNumberLike(spacing.paragraph, defaults.spacing.paragraph),
      margin: {
        top: pickNumberLike(margin.top, defaults.spacing.margin.top),
        right: pickNumberLike(margin.right, defaults.spacing.margin.right),
        bottom: pickNumberLike(margin.bottom, defaults.spacing.margin.bottom),
        left: pickNumberLike(margin.left, defaults.spacing.margin.left),
      },
    },
  }
}

export function themeToForm(theme: Theme): ThemeForm {
  return themeJsonToForm(theme)
}

function numberLike(raw: string): unknown {
  const trimmed = raw.trim()
  if (trimmed === '') return ''
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : raw
}

/** Builds the theme JSON object from the form, preserving invalid text for diagnostics. */
export function themeFormToJson(form: ThemeForm): Record<string, unknown> {
  const json: Record<string, unknown> = { name: form.name }
  if (form.logo.trim() !== '') json.logo = form.logo
  json.colors = {
    text: form.colors.text,
    accent: form.colors.accent,
    muted: form.colors.muted,
  }
  json.fonts = {
    body: form.fonts.body,
    heading: form.fonts.heading,
    ...(form.fonts.files.length > 0 ? { files: [...form.fonts.files] } : {}),
  }
  json.sizes = {
    body: numberLike(form.sizes.body),
    small: numberLike(form.sizes.small),
    h1: numberLike(form.sizes.h1),
    h2: numberLike(form.sizes.h2),
    h3: numberLike(form.sizes.h3),
  }
  json.spacing = {
    paragraph: numberLike(form.spacing.paragraph),
    margin: {
      top: numberLike(form.spacing.margin.top),
      right: numberLike(form.spacing.margin.right),
      bottom: numberLike(form.spacing.margin.bottom),
      left: numberLike(form.spacing.margin.left),
    },
  }
  return json
}

export function serializeThemeJson(json: unknown): string {
  return serializeJson(json)
}

export type ThemeInspection =
  | { ok: true; json: Record<string, unknown>; diagnostics: ThemeDiagnostic[] }
  | { ok: false; problem: JsonProblem }

/** Parses theme JSON text and runs `parseTheme` on it. */
export function inspectThemeText(text: string): Awaitable<ThemeInspection> {
  const parsed = parseJson(text)
  if (!parsed.ok) return { ok: false, problem: parsed.problem }
  const value = parsed.value
  if (!isRecord(value)) {
    return { ok: false, problem: { message: 'Theme JSON must be an object.', line: 1 } }
  }
  return chain(parseTheme(value), ({ diagnostics }) => ({ ok: true, json: value, diagnostics }))
}

export function isValidThemeText(text: string): Awaitable<boolean> {
  return chain(inspectThemeText(text), inspected => inspected.ok && inspected.diagnostics.length === 0)
}

/** Editor diagnostics for an inspection, with source lines for CodeMirror. */
export function themeProblemsFor(
  text: string,
  inspected: ThemeInspection,
): Array<{ severity: 'error'; message: string; line: number }> {
  if (!inspected.ok) {
    return [{ severity: 'error', message: inspected.problem.message, line: inspected.problem.line }]
  }
  return inspected.diagnostics.map(diagnostic => ({
    severity: 'error' as const,
    message: `${diagnostic.path ? `${diagnostic.path}: ` : ''}${diagnostic.message}`,
    line: diagnostic.path ? lineOfJsonProperty(text, diagnostic.path) : 1,
  }))
}

/** Editor diagnostics for a theme's JSON text, with source lines for CodeMirror. */
export function themeTextProblems(text: string): Awaitable<Array<{ severity: 'error'; message: string; line: number }>> {
  return chain(inspectThemeText(text), inspected => themeProblemsFor(text, inspected))
}

/** Groups parseTheme diagnostics by field path for inline field errors. */
export function themeProblemsByPath(diagnostics: readonly ThemeDiagnostic[]): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const diagnostic of diagnostics) {
    const key = diagnostic.path
    const list = map.get(key) ?? []
    list.push(diagnostic.message)
    map.set(key, list)
  }
  return map
}

export function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value)
}

/** Family names offered as font suggestions: built-ins plus families from provided font files. */
export function fontFamilySuggestions(fontFiles: readonly string[]): string[] {
  const names: string[] = []
  const add = (name: string | undefined) => {
    if (name && !names.includes(name)) names.push(name)
  }
  for (const family of BUILTIN_FONTS) add(family)
  for (const id of builtinThemeIds()) {
    const theme = builtinTheme(id)!
    add(theme.fonts.body)
    add(theme.fonts.heading)
  }
  for (const file of fontFiles) add(fontFamilyFromFile(file))
  return names
}

const STYLE_WORDS = /^(regular|bold|italic|oblique|medium|semibold|semi|light|thin|black|extrabold|extralight|book|roman|variable|condensed|display|text|mono)$/i

/** Guesses a Typst family name from a font file name: `fonts/Barlow-Regular.ttf` → `Barlow`. */
export function fontFamilyFromFile(path: string): string | undefined {
  const base = path.split('/').pop()?.replace(/\.(ttf|otf)$/i, '')
  if (!base) return undefined
  const parts = base.split(/[-_ ]+/).filter(Boolean)
  const kept = parts.filter(part => !STYLE_WORDS.test(part))
  const name = (kept.length > 0 ? kept : parts).join(' ').trim()
  return name || undefined
}

export interface DuplicatedTheme {
  id: string
  path: string
  content: string
  theme: Theme
}

/**
 * Builds the workspace copy of a built-in theme. The id is `<builtin>-custom`,
 * with a numeric suffix when that is taken, and never a built-in id so the
 * copy cannot be shadowed by built-in resolution.
 */
export function duplicateBuiltinTheme(
  builtinId: BuiltinThemeId,
  takenIds: readonly string[],
): DuplicatedTheme {
  const taken = new Set(takenIds)
  const base = `${builtinId}-custom`
  let id = base
  let suffix = 2
  while (taken.has(id) || isBuiltinTheme(id)) {
    id = `${base}-${suffix}`
    suffix++
  }
  const source = builtinTheme(builtinId)!
  const theme: Theme = { ...structuredClone(source), name: `${source.name} custom` }
  const path = themePath(id)
  if (!path) throw new Error(`Invalid theme id: ${id}`)
  return { id, path, content: serializeThemeJson(theme), theme }
}
