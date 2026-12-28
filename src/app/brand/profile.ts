/**
 * Profile form model and JSON helpers, pure and browser-free.
 *
 * A profile is a free-form JSON object: any keys and nested values are
 * allowed. The known suggestions only provide labels and sensible starting
 * values when a field is added.
 */
import { validateProfile, type Awaitable, type ProfileValidationProblem } from '../../core-wasm'
import { isRecord, parseJson, serializeJson, type JsonProblem } from './json'

export type ProfileData = Record<string, unknown>

export type ProfileSuggestionKind = 'text' | 'textarea' | 'signatories'

export interface ProfileSuggestion {
  key: string
  label: string
  kind: ProfileSuggestionKind
}

export const PROFILE_SUGGESTIONS: readonly ProfileSuggestion[] = [
  { key: 'name', label: 'Name', kind: 'text' },
  { key: 'address', label: 'Address', kind: 'textarea' },
  { key: 'email', label: 'Email', kind: 'text' },
  { key: 'phone', label: 'Phone', kind: 'text' },
  { key: 'website', label: 'Website', kind: 'text' },
  { key: 'registration', label: 'Registration', kind: 'text' },
  { key: 'vat_id', label: 'VAT ID', kind: 'text' },
  { key: 'iban', label: 'IBAN', kind: 'text' },
  { key: 'bic', label: 'BIC', kind: 'text' },
  { key: 'account_holder', label: 'Account holder', kind: 'text' },
  { key: 'bank', label: 'Bank details', kind: 'text' },
  { key: 'signatories', label: 'Signatories', kind: 'signatories' },
]

export function suggestionFor(key: string): ProfileSuggestion | undefined {
  return PROFILE_SUGGESTIONS.find(suggestion => suggestion.key === key)
}

export function humanizeProfileKey(key: string): string {
  const words = key.replace(/[_-]+/g, ' ').trim()
  if (!words) return key
  return words[0].toUpperCase() + words.slice(1)
}

export function profileFieldLabel(key: string): string {
  return suggestionFor(key)?.label ?? humanizeProfileKey(key)
}

export type AddedProfileType = 'string' | 'textarea' | 'number' | 'boolean' | 'list' | 'object'

/** Starting value for a new top-level profile field. */
export function defaultProfileValue(key: string, type?: AddedProfileType): unknown {
  const resolved = type ?? (suggestionFor(key)?.kind === 'signatories' ? 'list' : suggestionFor(key)?.kind === 'textarea' ? 'textarea' : 'string')
  switch (resolved) {
    case 'textarea':
    case 'string':
      return ''
    case 'number':
      return 0
    case 'boolean':
      return false
    case 'list':
      return []
    case 'object':
      return {}
  }
}

export type ProfileInspection =
  | { ok: true; data: ProfileData }
  | { ok: false; problem: JsonProblem }

/** Parses profile JSON text; a profile must be a JSON object. */
export function inspectProfileText(text: string): ProfileInspection {
  const parsed = parseJson(text)
  if (!parsed.ok) return { ok: false, problem: parsed.problem }
  if (!isRecord(parsed.value)) {
    return { ok: false, problem: { message: 'Profile JSON must be an object.', line: 1 } }
  }
  return { ok: true, data: parsed.value }
}

export function isValidProfileText(text: string): boolean {
  return inspectProfileText(text).ok
}

/** Format-checks the structured sender fields (IBAN, BIC, VAT ID) in the core. */
export function validateProfileData(data: ProfileData): Awaitable<ProfileValidationProblem[]> {
  return validateProfile(data)
}

/** Groups profile validation problems by field name for inline field errors. */
export function profileProblemsByPath(
  diagnostics: readonly ProfileValidationProblem[],
): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const diagnostic of diagnostics) {
    const list = map.get(diagnostic.path) ?? []
    list.push(diagnostic.message)
    map.set(diagnostic.path, list)
  }
  return map
}

export function serializeProfile(data: ProfileData): string {
  return serializeJson(data)
}

export function newProfileName(id: string): string {
  const words = id.split(/[-_]+/).filter(Boolean)
  if (words.length === 0) return id
  return words.map(word => word[0].toUpperCase() + word.slice(1)).join(' ')
}

export function newProfileContent(id: string): string {
  return serializeProfile({ name: newProfileName(id) })
}

/** Adds a known suggestion if it is not present yet, returning a new object. */
export function addProfileSuggestion(data: ProfileData, key: string): ProfileData {
  if (Object.prototype.hasOwnProperty.call(data, key)) return data
  return { ...data, [key]: defaultProfileValue(key) }
}

export function addProfileField(data: ProfileData, key: string, type?: AddedProfileType): ProfileData {
  const name = key.trim()
  if (!name || Object.prototype.hasOwnProperty.call(data, name)) return data
  return { ...data, [name]: defaultProfileValue(name, type) }
}

/** Returns a new profile with the value at a key/index path replaced. */
export function setProfileValue(
  data: ProfileData,
  path: readonly (string | number)[],
  value: unknown,
): ProfileData {
  if (path.length === 0) return data
  return setAt(data, path, value) as ProfileData
}

function setAt(container: unknown, path: readonly (string | number)[], value: unknown): unknown {
  const [head, ...rest] = path
  if (rest.length === 0) {
    if (Array.isArray(container) && typeof head === 'number') {
      const copy = [...container]
      copy[head] = value
      return copy
    }
    const copy: Record<string, unknown> = isRecord(container) ? { ...container } : {}
    copy[String(head)] = value
    return copy
  }
  const child = Array.isArray(container) && typeof head === 'number'
    ? container[head]
    : isRecord(container)
      ? container[String(head)]
      : undefined
  const next = setAt(child, rest, value)
  return setAt(container, [head], next)
}

/** Returns a new profile with the value at a key/index path removed. */
export function removeProfileValue(
  data: ProfileData,
  path: readonly (string | number)[],
): ProfileData {
  if (path.length === 0) return data
  return removeAt(data, path) as ProfileData
}

function removeAt(container: unknown, path: readonly (string | number)[]): unknown {
  const [head, ...rest] = path
  if (rest.length === 0) {
    if (Array.isArray(container) && typeof head === 'number') {
      return container.filter((_, index) => index !== head)
    }
    if (isRecord(container)) {
      const copy = { ...container }
      delete copy[String(head)]
      return copy
    }
    return container
  }
  const child = Array.isArray(container) && typeof head === 'number'
    ? container[head]
    : isRecord(container)
      ? container[String(head)]
      : undefined
  const next = removeAt(child, rest)
  return setAt(container, [head], next)
}

/** A blank object with the same keys as `item`, used when adding an array item. */
function blankLike(item: unknown): unknown {
  if (typeof item === 'string') return ''
  if (typeof item === 'number') return 0
  if (typeof item === 'boolean') return false
  if (Array.isArray(item)) return []
  if (isRecord(item)) {
    return Object.fromEntries(Object.entries(item).map(([key, value]) => [key, blankLike(value)]))
  }
  return ''
}

/** The blank item appended when the user adds an entry to an array field. */
export function newProfileArrayItem(key: string, items: readonly unknown[]): unknown {
  if (key === 'signatories' && items.length === 0) return { name: '', role: '' }
  if (items.length > 0) return blankLike(items[0])
  return ''
}

/** Appends an item to an array field at `path` (creating the array if needed). */
export function appendProfileItem(
  data: ProfileData,
  path: readonly (string | number)[],
  key: string,
): ProfileData {
  const current = readAt(data, path)
  const items = Array.isArray(current) ? current : []
  const item = newProfileArrayItem(key, items)
  return setProfileValue(data, path, [...items, item])
}

function readAt(container: unknown, path: readonly (string | number)[]): unknown {
  let current = container
  for (const segment of path) {
    if (Array.isArray(current) && typeof segment === 'number') current = current[segment]
    else if (isRecord(current)) current = current[String(segment)]
    else return undefined
  }
  return current
}
