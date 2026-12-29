/**
 * The form model behind the Fields pane. Pure: turns a layout declaration and
 * frontmatter data into field specs, grouped problems and picker options.
 */
import { chain, localDateString, withDocumentDates } from '../core-wasm'
import { computeFormulas } from '../core-wasm'
import type { Awaitable } from '../core-wasm'
import type { Diagnostic } from '../diagnostics'
import type { LayoutField, LayoutFieldType } from '../core-wasm'
import { validateAgainstLayout } from '../core-wasm'
import { builtinLayoutIds, builtinThemeIds } from '../core-wasm'
import type { WorkspaceFile } from '../core-wasm/workspace'

export interface FieldSpec {
  name: string
  type: LayoutFieldType
  required: boolean
  label: string
  help?: string
  hasDefault: boolean
  defaultValue?: unknown
  /** Item fields for `list`. */
  of?: FieldSpec[]
  /** Nested fields for `object`. */
  fields?: FieldSpec[]
  /** True when the layout declared this field; false for extra frontmatter. */
  declared: boolean
}

/** Top-level frontmatter keys that the pickers own instead of the generic form. */
export const PICKER_KEYS = ['profile', 'theme', 'layout', 'locale'] as const

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function humanizeFieldName(name: string): string {
  const words = name.replace(/[_-]+/g, ' ').trim()
  if (!words) return name
  return words[0].toUpperCase() + words.slice(1)
}

function inferType(value: unknown): LayoutFieldType {
  if (typeof value === 'boolean') return 'boolean'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'string') {
    if (ISO_DATE.test(value)) return 'date'
    if (value.includes('\n')) return 'text'
    return 'string'
  }
  if (Array.isArray(value)) return 'list'
  if (isPlainObject(value)) return 'object'
  return 'string'
}

function firstItemValue(items: readonly Record<string, unknown>[], name: string): unknown {
  let found: unknown
  for (const item of items) {
    if (!Object.prototype.hasOwnProperty.call(item, name)) continue
    const value = item[name]
    if (value === undefined || value === null) continue
    found = value
    break
  }
  if (found !== undefined) return found
  for (const item of items) {
    if (Object.prototype.hasOwnProperty.call(item, name)) return item[name]
  }
  return undefined
}

function inferExtra(name: string, value: unknown): FieldSpec {
  const type = inferType(value)
  const spec: FieldSpec = {
    name,
    type,
    required: false,
    label: humanizeFieldName(name),
    hasDefault: false,
    declared: false,
  }
  if (type === 'object' && isPlainObject(value)) {
    spec.fields = Object.entries(value).map(([key, child]) => inferExtra(key, child))
  }
  if (type === 'list') {
    const items = Array.isArray(value)
      ? value.filter((item): item is Record<string, unknown> => isPlainObject(item))
      : []
    const names: string[] = []
    for (const item of items) {
      for (const key of Object.keys(item)) {
        if (!names.includes(key)) names.push(key)
      }
    }
    spec.of = names.map(key => inferExtra(key, firstItemValue(items, key)))
  }
  return spec
}

function fromLayoutField(name: string, field: LayoutField, value: unknown): FieldSpec {
  const spec: FieldSpec = {
    name,
    type: field.type,
    required: field.required,
    label: field.label ?? humanizeFieldName(name),
    hasDefault: field.default !== undefined,
    declared: true,
  }
  if (field.help !== undefined) spec.help = field.help
  if (field.default !== undefined) spec.defaultValue = field.default

  if (field.type === 'object') {
    const object = isPlainObject(value) ? value : {}
    const declared = field.fields ?? {}
    const children = Object.entries(declared).map(([childName, childField]) =>
      fromLayoutField(childName, childField, object[childName]),
    )
    for (const [key, child] of Object.entries(object)) {
      if (!Object.prototype.hasOwnProperty.call(declared, key)) {
        children.push(inferExtra(key, child))
      }
    }
    spec.fields = children
  }

  if (field.type === 'list') {
    const items = Array.isArray(value)
      ? value.filter((item): item is Record<string, unknown> => isPlainObject(item))
      : []
    const declared = field.of ?? {}
    const of = Object.entries(declared).map(([childName, childField]) =>
      fromLayoutField(childName, childField, firstItemValue(items, childName)),
    )
    const extraNames: string[] = []
    for (const item of items) {
      for (const key of Object.keys(item)) {
        if (!Object.prototype.hasOwnProperty.call(declared, key) && !extraNames.includes(key)) {
          extraNames.push(key)
        }
      }
    }
    for (const key of extraNames) of.push(inferExtra(key, firstItemValue(items, key)))
    spec.of = of
  }

  return spec
}

/**
 * Builds the ordered field specs for a document: the layout's declared fields
 * first (in declaration order), then any extra frontmatter fields not owned by
 * the pickers.
 */
export function deriveFormFields(
  declared: Record<string, LayoutField>,
  data: Record<string, unknown>,
): FieldSpec[] {
  const specs: FieldSpec[] = []
  for (const [name, field] of Object.entries(declared)) {
    specs.push(fromLayoutField(name, field, data[name]))
  }
  for (const [key, value] of Object.entries(data)) {
    if (Object.prototype.hasOwnProperty.call(declared, key)) continue
    if ((PICKER_KEYS as readonly string[]).includes(key)) continue
    const extra = inferExtra(key, value)
    if (key === 'date') extra.type = 'date'
    specs.push(extra)
  }
  return specs
}

/** A blank value for a new list item field, using the declaration's default when present. */
export function blankValue(spec: FieldSpec): unknown {
  if (spec.hasDefault) return spec.defaultValue
  switch (spec.type) {
    case 'string':
    case 'text':
      return ''
    case 'number':
    case 'date':
      return null
    case 'boolean':
      return false
    case 'object': {
      const object: Record<string, unknown> = {}
      for (const field of spec.fields ?? []) object[field.name] = blankValue(field)
      return object
    }
    case 'list':
      return []
  }
}

/** A new item object for a list field, initialized from its item fields. */
export function newListItem(spec: FieldSpec): Record<string, unknown> {
  const item: Record<string, unknown> = {}
  for (const field of spec.of ?? []) item[field.name] = blankValue(field)
  return item
}

export interface FieldProblem {
  code: string
  message: string
}

/**
 * Layout validation problems grouped by field path, using data after formula
 * computation (so computed fields such as `total` satisfy their declaration).
 */
export function problemsByField(
  declared: Record<string, LayoutField>,
  data: Record<string, unknown>,
): Awaitable<Map<string, FieldProblem[]>> {
  return chain(withDocumentDates(data, localDateString()), dated =>
    chain(computeFormulas(dated), computed =>
      chain(validateAgainstLayout({ fields: declared, profile: {} }, computed.data, null), diagnostics => {
        const problems = new Map<string, FieldProblem[]>()
        for (const diagnostic of diagnostics as Diagnostic[]) {
          const location = diagnostic.location
          if (!location || !('field' in location)) continue
          const list = problems.get(location.field) ?? []
          list.push({ code: diagnostic.code, message: diagnostic.message })
          problems.set(location.field, list)
        }
        return problems
      })))
}

export interface PickerOptions {
  profiles: string[]
  themes: string[]
  layouts: string[]
}

/** Picker choices from the workspace, with the built-in themes and layouts included. */
export function pickerOptions(files: readonly WorkspaceFile[]): PickerOptions {
  const profiles: string[] = []
  const themes: string[] = builtinThemeIds()
  const layouts: string[] = builtinLayoutIds()
  for (const file of files) {
    if (file.kind === 'profile' && !profiles.includes(file.id)) profiles.push(file.id)
    if (file.kind === 'theme' && !themes.includes(file.id)) themes.push(file.id)
    if (file.kind === 'layout' && !layouts.includes(file.id)) layouts.push(file.id)
  }
  return { profiles, themes, layouts }
}
