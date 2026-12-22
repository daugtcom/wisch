import { readText, writeText, type StorageProvider } from '../core/storage'
import exampleLetter from './starters/example-letter.md?raw'
import letter from './starters/letter.md?raw'
import nda from './starters/nda.md?raw'
import { fileNameFor } from './preview-source'

export const EXAMPLE_PATH = 'Example letter.md'

/**
 * Starter templates that ship with Wisch. They are never used directly: they
 * are copied into the workspace's `templates/` folder, where they are ordinary
 * files the user can edit, rename or delete like any template they saved.
 */
export const STARTER_TEMPLATES = [
  { id: 'letter', label: 'Letter', source: letter },
  { id: 'nda', label: 'Mutual NDA', source: nda },
] as const

export type StarterTemplate = typeof STARTER_TEMPLATES[number]

export function isStarterTemplateId(id: string): id is StarterTemplate['id'] {
  return STARTER_TEMPLATES.some(starter => starter.id === id)
}

/** Copies one starter to `templates/<id>.md`, or `<id> 2.md` and so on if taken. Returns its path. */
export function copyStarterTemplate(provider: StorageProvider, starter: StarterTemplate) {
  return createDocument(provider, starter.source, `templates/${starter.id}.md`)
}

/** Writes every starter that `templates/` does not have yet; never replaces a file. Returns the added paths. */
export async function addStarterTemplates(provider: StorageProvider) {
  const added: string[] = []
  for (const starter of STARTER_TEMPLATES) {
    const path = `templates/${starter.id}.md`
    const result = await writeText(provider, path, starter.source, null)
    if (result.ok) added.push(path)
    else if (result.error.code !== 'conflict') throw new Error(describe(result.error.code))
  }
  return added
}

/**
 * Writes `source` as a new document named after its label, adding " 2", " 3"
 * and so on rather than ever replacing an existing file. Returns its path.
 */
export async function createDocument(provider: StorageProvider, source: string, name = fileNameFor(source)) {
  const stem = name.replace(/\.md$/i, '')
  for (let n = 1; n < 1000; n++) {
    const path = n === 1 ? `${stem}.md` : `${stem} ${n}.md`
    const result = await writeText(provider, path, source, null)
    if (result.ok) return path
    if (result.error.code !== 'conflict') throw new Error(describe(result.error.code))
  }
  throw new Error('Could not find a free file name.')
}

/** Opens the example letter, writing it first if this workspace does not have it yet. */
export async function ensureExample(provider: StorageProvider) {
  const result = await writeText(provider, EXAMPLE_PATH, exampleLetter, null)
  if (!result.ok && result.error.code !== 'conflict') throw new Error(describe(result.error.code))
  return EXAMPLE_PATH
}

/** Copies a template into a new document with `template: <id>` added, per the templates spec. */
export async function createFromTemplate(provider: StorageProvider, template: { id: string; source: string }) {
  return createDocument(provider, withTemplateField(template.source, template.id))
}

export async function readTemplate(provider: StorageProvider, path: string) {
  const result = await readText(provider, path)
  if (!result.ok) throw new Error(describe(result.error.code))
  return result.value.text
}

export function withTemplateField(source: string, id: string) {
  const line = `template: ${JSON.stringify(id)}`
  const match = /^---\r?\n/.exec(source)
  if (!match) return `---\n${line}\n---\n${source}`
  const end = source.search(/\n---\s*(\r?\n|$)/)
  const head = end === -1 ? '' : source.slice(0, end)
  // A template copied from a document made from another template names only the newest.
  if (/^template:.*$/m.test(head)) return head.replace(/^template:.*$/m, line) + source.slice(end)
  return `${match[0]}${line}\n${source.slice(match[0].length)}`
}

export function describe(code: string) {
  switch (code) {
    case 'permission-lost': return 'Wisch lost access to this folder. Open it again to continue.'
    case 'not-found': return 'The file no longer exists.'
    case 'conflict': return 'The file changed outside Wisch.'
    default: return 'The file name is not valid.'
  }
}
