/**
 * "Copy for AI": everything an assistant needs to edit a document without
 * WebMCP — the format guide, the current source, the layout's field
 * declaration and the selected profile's facts.
 */
import { stringify as stringifyYaml } from 'yaml'
import { parseDocument } from '../frontmatter'
import { parseLayoutFields, type LayoutDeclaration } from '../../core-wasm'
import { readText, type StorageProvider } from '../storage/provider'
import type { WorkspaceFile } from '../workspace'
import { formatGuide } from './format-guide'

export interface CopyForAiLayout {
  id: string
  declaration: LayoutDeclaration
}

export interface CopyForAiProfile {
  id: string
  data: Record<string, unknown>
}

export interface CopyForAiInput {
  documentPath: string
  source: string
  layout?: CopyForAiLayout | null
  profile?: CopyForAiProfile | null
}

/** A code fence long enough that `content` cannot close it early. */
export function fenceFor(content: string, language: string): string {
  const runs = content.match(/`+/g) ?? []
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0)
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}${language}\n${content}${content.endsWith('\n') ? '' : '\n'}${fence}`
}

function hasDeclaration(declaration: LayoutDeclaration): boolean {
  return Object.keys(declaration.fields).length > 0 || Object.keys(declaration.profile).length > 0
}

/** Builds the plain-text clipboard payload for "Copy for AI". Pure. */
export function buildCopyForAiText(input: CopyForAiInput): string {
  const parts: string[] = [formatGuide.trimEnd()]

  parts.push(
    [
      `# Current document: \`${input.documentPath}\``,
      '',
      'This is the document to work on. Its frontmatter and body are between the fences.',
      '',
      fenceFor(input.source, 'markdown'),
    ].join('\n'),
  )

  if (input.layout && hasDeclaration(input.layout.declaration)) {
    const yaml = stringifyYaml(
      {
        fields: input.layout.declaration.fields,
        profile: input.layout.declaration.profile,
      },
      { lineWidth: 0 },
    ).trimEnd()
    parts.push(
      [
        `## Layout field declaration: \`${input.layout.id}\``,
        '',
        'The selected layout reads these document fields and profile fields:',
        '',
        fenceFor(yaml, 'yaml'),
      ].join('\n'),
    )
  }

  if (input.profile) {
    parts.push(
      [
        `## Selected profile: \`${input.profile.id}\``,
        '',
        'These are the profile facts available as `profile.*` placeholders:',
        '',
        fenceFor(JSON.stringify(input.profile.data, null, 2), 'json'),
      ].join('\n'),
    )
  }

  parts.push(
    [
      '## Reply format',
      '',
      'When you reply with a document, return the complete document source in one ```markdown fenced code block and nothing else. Keep the existing frontmatter fields unless a change needs them.',
    ].join('\n'),
  )

  return `${parts.join('\n\n')}\n`
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>
    }
  } catch {
    // Invalid profile files are reported by validation, not here.
  }
  return null
}

function parseWorkspaceSettings(text: string): { profile?: string | null; layout?: string } {
  const parsed = parseJsonObject(text)
  if (!parsed) return {}
  const settings: { profile?: string | null; layout?: string } = {}
  if (typeof parsed.profile === 'string' || parsed.profile === null) settings.profile = parsed.profile
  if (typeof parsed.layout === 'string') settings.layout = parsed.layout
  return settings
}

/**
 * Reads the workspace files needed for "Copy for AI" and builds the text.
 * Missing layouts or profiles are simply left out.
 */
export async function collectCopyForAiText(
  provider: StorageProvider,
  files: readonly WorkspaceFile[],
  documentPath: string,
  source: string,
): Promise<string> {
  const filename = documentPath.slice(documentPath.lastIndexOf('/') + 1)
  const document = parseDocument(source, filename)

  let workspaceSettings: { profile?: string | null; layout?: string } = {}
  if (files.some(file => file.kind === 'workspace-settings')) {
    const result = await readText(provider, 'wisch.json')
    if (result.ok) workspaceSettings = parseWorkspaceSettings(result.value.text)
  }

  const data = document.data as Record<string, unknown>
  const explicitLayout = typeof data.layout === 'string' ? data.layout : undefined
  const layoutId = explicitLayout ?? workspaceSettings.layout ?? 'plain'
  const explicitProfile = typeof data.profile === 'string' ? data.profile : undefined
  const profileId = data.profile === null
    ? null
    : explicitProfile ?? workspaceSettings.profile ?? null

  let layout: CopyForAiLayout | null = null
  const layoutFile = files.find(
    (file): file is Extract<WorkspaceFile, { kind: 'layout' }> =>
      file.kind === 'layout' && file.id === layoutId,
  )
  if (layoutFile) {
    const result = await readText(provider, layoutFile.path)
    if (result.ok) {
      layout = { id: layoutId, declaration: parseLayoutFields(result.value.text).declaration }
    }
  }

  let profile: CopyForAiProfile | null = null
  if (profileId !== null) {
    const profileFile = files.find(
      (file): file is Extract<WorkspaceFile, { kind: 'profile' }> =>
        file.kind === 'profile' && file.id === profileId,
    )
    if (profileFile) {
      const result = await readText(provider, profileFile.path)
      if (result.ok) {
        const parsed = parseJsonObject(result.value.text)
        if (parsed) profile = { id: profileId, data: parsed }
      }
    }
  }

  return buildCopyForAiText({ documentPath, source, layout, profile })
}
