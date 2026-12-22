import { useSyncExternalStore } from 'react'

export interface DocumentLanguage {
  /** A BCP 47 language tag such as `de-AT` or `sl-SI`. */
  tag: string
  label: string
}

/** Document languages offered out of the box. This list is independent of the UI languages. */
export const BUILTIN_DOCUMENT_LANGUAGES: readonly DocumentLanguage[] = [
  { tag: 'en-GB', label: 'English (UK)' },
  { tag: 'en-US', label: 'English (US)' },
  { tag: 'de-AT', label: 'Deutsch (Österreich)' },
  { tag: 'de-DE', label: 'Deutsch (Deutschland)' },
  { tag: 'fr-FR', label: 'Français' },
  { tag: 'es-ES', label: 'Español' },
  { tag: 'it-IT', label: 'Italiano' },
]

const KEY = 'wisch:document-languages'
const listeners = new Set<() => void>()
let cached: DocumentLanguage[] = read()

function read(): DocumentLanguage[] {
  if (typeof window === 'undefined') return []
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    const unique: DocumentLanguage[] = []
    for (const item of parsed) {
      if (typeof item !== 'object' || item === null) continue
      const { tag, label } = item as { tag?: unknown; label?: unknown }
      if (typeof tag !== 'string' || typeof label !== 'string') continue
      if (unique.some(entry => entry.tag.toLowerCase() === tag.toLowerCase())) continue
      unique.push({ tag, label })
    }
    return unique
  } catch {
    return []
  }
}

function write(next: DocumentLanguage[]) {
  cached = next
  try { window.localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* Private mode: custom languages last for this tab. */ }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const external = () => { cached = read(); listener() }
  window.addEventListener('storage', external)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', external)
  }
}

/** Validates a BCP 47 language tag and returns its canonical spelling. */
export function normalizeLanguageTag(raw: string): string | undefined {
  const tag = raw.trim()
  if (!tag || tag.length > 35 || /\s/.test(tag)) return undefined
  try {
    const canonical = Intl.getCanonicalLocales(tag)
    return canonical.length === 1 ? canonical[0] : undefined
  } catch {
    return undefined
  }
}

export function useCustomDocumentLanguages(): readonly DocumentLanguage[] {
  return useSyncExternalStore(subscribe, () => cached, () => cached)
}

/** Adds a custom document language. Returns its canonical tag, or undefined when invalid. */
export function addDocumentLanguage(rawTag: string, label?: string): string | undefined {
  const tag = normalizeLanguageTag(rawTag)
  if (!tag) return undefined
  if (BUILTIN_DOCUMENT_LANGUAGES.some(entry => entry.tag.toLowerCase() === tag.toLowerCase())) return tag
  const existing = cached.find(entry => entry.tag.toLowerCase() === tag.toLowerCase())
  if (existing) return tag
  const cleanLabel = label?.trim()
  write([...cached, { tag, label: cleanLabel || tag }])
  return tag
}

export function removeDocumentLanguage(tag: string) {
  write(cached.filter(entry => entry.tag.toLowerCase() !== tag.toLowerCase()))
}

/** Every built-in and user-added document language, without duplicates. */
export function allDocumentLanguages(custom: readonly DocumentLanguage[]): readonly DocumentLanguage[] {
  return [...BUILTIN_DOCUMENT_LANGUAGES, ...custom.filter(entry => !BUILTIN_DOCUMENT_LANGUAGES.some(builtin => builtin.tag.toLowerCase() === entry.tag.toLowerCase()))]
}
