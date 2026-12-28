import { currentCore, type ActiveSettings } from '../core-wasm'
import { readText, type StorageProvider } from '../storage'
import { classifyFile, type WorkspaceIndex } from '../core-wasm/workspace'

/**
 * Records the active settings on the first valid save: adds only the missing
 * profile, theme, layout and locale. Invalid frontmatter is never rewritten
 * and stays unrecorded so a later valid save can try again.
 */
export async function applyFirstSaveSettings(
  source: string,
  path: string,
  active: ActiveSettings,
): Promise<{ source: string; recorded: boolean }> {
  // Only documents freeze inherited defaults. Templates inherit them anew on each use.
  if ((await classifyFile(path)).kind === 'template') return { source, recorded: true }
  return await currentCore().recordSettings(source, path, active)
}

/**
 * Load the chosen profile's suggested theme for the core resolver.
 */
export async function settingsForFirstSave(
  provider: StorageProvider,
  index: Pick<WorkspaceIndex, 'resolve' | 'settings'> | undefined,
  path: string,
  source: string,
  browserLocale: string,
): Promise<ActiveSettings> {
  const core = currentCore()
  const document = await core.documentSettingsFromData((await core.parseDocument(source, path)).data)
  const input = { document, workspace: index?.settings ?? null, browserLocale }
  const { settings: initial } = await core.resolveSettings(input)
  if (!index || initial.profile === null || document.theme !== undefined) return initial
  const entry = await index.resolve('profile', initial.profile)
  if ('severity' in entry) return initial
  const result = await readText(provider, entry.path)
  if (!result.ok) return initial
  try {
    const profile = JSON.parse(result.value.text) as { theme?: unknown } | null
    return typeof profile?.theme === 'string'
      ? (await core.resolveSettings({ ...input, suggested: profile.theme })).settings
      : initial
  } catch (error) {
    if (error instanceof SyntaxError) return initial
    throw error
  }
}
