import { parseDocument } from '../core/frontmatter'
import { recordSettings, type ActiveSettings } from '../core/frontmatter/record'
import { resolveSettings } from '../core/settings/resolve'
import { readText, type StorageProvider } from '../core/storage'
import { classifyFile, type WorkspaceIndex } from '../core/workspace'

/** The document's own settings fields, ignoring values of the wrong type. */
export function documentSettingsFromData(data: Record<string, unknown>): {
  profile?: string | null
  theme?: string
  layout?: string
  locale?: string
} {
  const settings: {
    profile?: string | null
    theme?: string
    layout?: string
    locale?: string
  } = {}
  if (typeof data.profile === 'string' || data.profile === null) settings.profile = data.profile
  if (typeof data.theme === 'string') settings.theme = data.theme
  if (typeof data.layout === 'string') settings.layout = data.layout
  if (typeof data.locale === 'string') settings.locale = data.locale
  return settings
}

/**
 * Records the active settings on the first valid save: adds only the missing
 * profile, theme, layout and locale. Invalid frontmatter is never rewritten
 * and stays unrecorded so a later valid save can try again.
 */
export function applyFirstSaveSettings(
  source: string,
  path: string,
  active: ActiveSettings,
): { source: string; recorded: boolean } {
  // Only documents freeze inherited defaults. Templates inherit them anew on each use.
  if (classifyFile(path).kind === 'template') return { source, recorded: true }
  const parsed = parseDocument(source, path)
  if (parsed.diagnostics.some(diagnostic => diagnostic.severity === 'error')) {
    return { source, recorded: false }
  }
  const result = recordSettings(source, path, active)
  return { source: result.source, recorded: true }
}

/**
 * Resolves the active profile, theme, layout and locale for `source` against
 * the workspace settings, mirroring the render pipeline's precedence.
 */
export async function resolveActiveSettings(
  provider: StorageProvider,
  index: Pick<WorkspaceIndex, 'resolve' | 'settings'> | undefined,
  path: string,
  source: string,
  browserLocale: string,
): Promise<ActiveSettings> {
  const parsed = parseDocument(source, path)
  const document = documentSettingsFromData(parsed.data)
  const workspace = index?.settings ?? null
  const profileId = document.profile !== undefined ? document.profile : workspace?.profile ?? null
  let suggestedTheme: string | undefined
  if (typeof profileId === 'string' && index) {
    const entry = index.resolve('profile', profileId)
    if (!('severity' in entry)) {
      const result = await readText(provider, entry.path)
      if (result.ok) {
        try {
          const data: unknown = JSON.parse(result.value.text)
          if (data && typeof data === 'object' && typeof (data as { theme?: unknown }).theme === 'string') {
            suggestedTheme = (data as { theme: string }).theme
          }
        } catch {
          // An invalid profile falls back to the workspace or built-in theme.
        }
      }
    }
  }
  const resolveIndex = index ?? {
    resolve: (kind: string) => ({
      severity: 'error' as const,
      code: `missing-${kind}`,
      message: `No ${kind} named in this workspace.`,
    }),
  }
  return resolveSettings({
    document,
    workspace,
    index: resolveIndex,
    readProfileSuggestedTheme: () => suggestedTheme,
    browserLocale,
  }).settings
}
