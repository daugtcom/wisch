import { Tabs } from '@base-ui/react/tabs'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { builtinLayoutIds, builtinLayoutSource, builtinTheme as builtinThemeDefinition, builtinThemeIds, chain, isBuiltinTheme, type BuiltinLayoutId, type BuiltinThemeId } from '../../core-wasm'
import type { StorageProvider } from '../../storage'
import { writeText } from '../../storage'
import type { WorkspaceFile, WorkspaceIndex } from '../../core-wasm/workspace'
import { DocumentActions, DocumentContextMenu, DocumentMenu } from '../DocumentActions'
import {
  addStarterTemplates,
  copyStarterTemplate,
  createFromTemplate,
  isStarterTemplateId,
  STARTER_TEMPLATES,
  type StarterTemplate,
} from '../documents'
import { copyBuiltinLayout, type BrandKind } from '../settings-actions'
import { DefaultsIcon, LayoutIcon, ProfileIcon, TemplateIcon, ThemeIcon } from '../icons'
import { PickerSelect } from '../PickerSelect'
import { useT } from '../preferences'
import { WischMark } from '../WischMark'
import { PreviewPane } from '../PreviewPane'
import { PaneGroup, PaneHandle, Panel } from '../resizable'
import { StatusBar } from '../StatusBar'
import { templatesOf } from '../TemplateMenu'
import { useMediaQuery } from '../useMediaQuery'
import { BROWSER_WORKSPACE } from '../workspaces'
import { LOCAL_UI } from '../../storage/local-ui'
import { useWorkspace } from '../useWorkspace'
import { WorkspaceStorage } from '../workspace-storage'
import { BrandItemActions, BrandItemContextMenu, BrandItemMenu } from './BrandItemActions'
import { LayoutEditor, typstLanguage } from './LayoutEditor'
import { BuiltinPanel, layoutDescription, layoutLabel, TemplatePanel } from './LibraryPanels'
import { NewBrandFile } from './NewBrandFile'
import { NewTemplate } from './NewTemplate'
import { layoutPath, profilePath, themePath } from './paths'
import { inspectProfileText, isValidProfileText } from './profile'
import { ProfileEditor } from './ProfileEditor'
import { layoutSampleSource, sampleLetterSource, workspaceDefault } from './sample'
import { duplicateBuiltinTheme, isValidThemeText } from './theme-form'
import { ThemeEditor } from './ThemeEditor'
import { useBrandFile } from './useBrandFile'
import { useBrandPreview } from './useBrandPreview'
import { useWorkspaceDefaults, WorkspaceDefaultsPanel } from './WorkspaceDefaults'
import { useNamedHotkey } from '../shortcuts'
import { useCoreQuery } from '../core-hooks'

export type SettingsTab = 'defaults' | 'profiles' | 'themes' | 'layouts' | 'templates'

export function isSettingsTab(value: unknown): value is SettingsTab {
  return value === 'defaults' || value === 'profiles' || value === 'themes' || value === 'layouts' || value === 'templates'
}

export interface SettingsSearch {
  ws: string
  tab?: SettingsTab
  /** A workspace item: profile, theme or layout id, or a template id under `templates/`. */
  id?: string
  /** A built-in theme or layout, or a starter template, shown read-only. */
  builtin?: string
}

export function validateSettingsSearch(search: Record<string, unknown>): SettingsSearch {
  return {
    ws: typeof search.ws === 'string' && search.ws ? search.ws : BROWSER_WORKSPACE,
    ...(isSettingsTab(search.tab) ? { tab: search.tab } : {}),
    ...(typeof search.id === 'string' && search.id ? { id: search.id } : {}),
    ...(typeof search.builtin === 'string' && search.builtin ? { builtin: search.builtin } : {}),
  }
}

function isBuiltinLayout(id: string | undefined): id is BuiltinLayoutId {
  return id !== undefined && (builtinLayoutIds() as readonly string[]).includes(id)
}

const alwaysValid = () => true
const BUILTIN_PREFIX = 'builtin:'

function idsOf(files: readonly WorkspaceFile[], kind: 'profile' | 'theme' | 'layout' | 'template'): string[] {
  const ids: string[] = []
  for (const file of files) {
    if (file.kind === kind && !ids.includes(file.id)) ids.push(file.id)
  }
  return ids.sort((a, b) => a.localeCompare(b))
}

function errorText(code: string, t: ReturnType<typeof useT>): string {
  switch (code) {
    case 'permission-lost': return t('Wisch lost access to this workspace.', 'Wisch hat keinen Zugriff mehr auf diesen Arbeitsbereich.')
    case 'invalid-path': return t('That name is not valid.', 'Dieser Name ist ungültig.')
    case 'conflict': return t('The file changed outside Wisch.', 'Die Datei wurde außerhalb von Wisch geändert.')
    default: return t('The workspace returned an error.', 'Im Arbeitsbereich ist ein Fehler aufgetreten.')
  }
}

function messageOf(failure: unknown) {
  return failure instanceof Error ? failure.message : String(failure)
}

/**
 * The Settings screen: workspace defaults, then the library of profiles,
 * themes, layouts and templates. Themes, layouts and templates each list what
 * ships with Wisch (read-only, copy to change) above what this workspace has.
 */
export function SettingsArea({ ws, tab, id, builtin }: { ws: string; tab?: SettingsTab; id?: string; builtin?: string }) {
  const t = useT()
  const workspace = useWorkspace(ws)
  if (workspace.status === 'ready' || workspace.status === 'private') {
    return (
      <WorkspaceStorage value={workspace.storageScope}>
        <ReadySettings
          workspace={ws}
          workspaceName={ws === BROWSER_WORKSPACE && !LOCAL_UI ? t('This browser', 'Dieser Browser') : workspace.name}
          provider={workspace.provider}
          files={workspace.files}
          index={workspace.index}
          tab={tab}
          id={id}
          builtin={builtin}
        />
      </WorkspaceStorage>
    )
  }
  if (workspace.status === 'loading') {
    return (
      <SettingsFrame>
        <div className="loading-screen" role="status" aria-live="polite">
          <span className="loading-mark" aria-hidden="true"><WischMark /></span>
          <p className="loading-text">{t('Opening workspace…', 'Arbeitsbereich wird geöffnet…')}</p>
        </div>
      </SettingsFrame>
    )
  }
  return (
    <SettingsFrame>
      <div className="notice">
        {workspace.status === 'needs-permission' && (
          <>
            <h1 className="notice-title">{t(`Allow access to “${workspace.name}”`, `Zugriff auf „${workspace.name}“ erlauben`)}</h1>
            <p className="notice-text">{t('The browser asks again after a restart before Wisch may read and save files in this folder.', 'Nach einem Neustart fragt der Browser erneut, ob Wisch Dateien in diesem Ordner lesen und speichern darf.')}</p>
            <button className="button" data-variant="primary" type="button" onClick={workspace.grant}>{t('Allow access', 'Zugriff erlauben')}</button>
          </>
        )}
        {workspace.status === 'missing' && (
          <>
            <h1 className="notice-title">{t('This workspace is not available', 'Dieser Arbeitsbereich ist nicht verfügbar')}</h1>
            <p className="notice-text">{t('Wisch no longer knows this folder. Open it again from the start screen.', 'Wisch kennt diesen Ordner nicht mehr. Öffne ihn erneut über die Startseite.')}</p>
            <Link className="button" to="/start">{t('Start screen', 'Startseite')}</Link>
          </>
        )}
        {workspace.status === 'error' && (
          <>
            <h1 className="notice-title">{t('The workspace could not be opened', 'Der Arbeitsbereich konnte nicht geöffnet werden')}</h1>
            <p className="notice-text">{workspace.message}</p>
            <Link className="button" to="/start">{t('Start screen', 'Startseite')}</Link>
          </>
        )}
      </div>
    </SettingsFrame>
  )
}

function SettingsFrame({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  const t = useT()
  return (
    <div className="workbench">
      <header className="topbar">
        <Link className="wordmark" to="/start" title={t('Start screen', 'Startseite')}><WischMark /><span className="wordmark-text">Wisch</span></Link>
        <h1 className="doc-title">{t('Settings', 'Einstellungen')}</h1>
        <div className="topbar-actions">
          {actions}
        </div>
      </header>
      {children}
    </div>
  )
}

function ReadySettings({ workspace, workspaceName, provider, files, index, tab, id, builtin }: {
  workspace: string
  workspaceName: string
  provider: StorageProvider
  files: readonly WorkspaceFile[]
  index: WorkspaceIndex
  tab?: SettingsTab
  id?: string
  builtin?: string
}) {
  const t = useT()
  const navigate = useNavigate()
  const phone = useMediaQuery('(max-width: 760px)')
  const [copying, setCopying] = useState<string>()
  const [copyError, setCopyError] = useState<string>()
  const [templateBusy, setTemplateBusy] = useState(false)
  const [templateError, setTemplateError] = useState<string>()
  const [phoneTab, setPhoneTab] = useState('edit')

  const profiles = useMemo(() => idsOf(files, 'profile'), [files])
  const themes = useMemo(() => idsOf(files, 'theme'), [files])
  const layouts = useMemo(() => idsOf(files, 'layout'), [files])
  const templates = useMemo(() => idsOf(files, 'template'), [files])
  const templateFolders = useMemo(() => [...new Set(templatesOf(files)
    .map(file => file.path.slice(0, file.path.lastIndexOf('/')))
    .filter(folder => folder !== 'templates'))], [files])

  const effectiveTab: SettingsTab = tab ?? 'defaults'
  // A built-in is shown only on its own tab; anything else falls back to the workspace list.
  const builtinTheme = effectiveTab === 'themes' && builtin && isBuiltinTheme(builtin) ? builtin as BuiltinThemeId : undefined
  const builtinLayout = effectiveTab === 'layouts' && isBuiltinLayout(builtin) ? builtin : undefined
  const starter = effectiveTab === 'templates' && builtin && isStarterTemplateId(builtin)
    ? STARTER_TEMPLATES.find(item => item.id === builtin)
    : undefined
  const selectedProfile = effectiveTab === 'profiles' ? (id ?? profiles[0]) : undefined
  const selectedTheme = effectiveTab === 'themes' && !builtinTheme ? (id ?? themes[0]) : undefined
  const selectedLayout = effectiveTab === 'layouts' && !builtinLayout ? (id ?? layouts[0]) : undefined
  const selectedTemplate = effectiveTab === 'templates' && !starter ? (id ?? templates[0]) : undefined
  const selectedId = selectedProfile ?? selectedTheme ?? selectedLayout ?? selectedTemplate
  const selectedBuiltin = builtinTheme ?? builtinLayout ?? starter?.id
  // Use only an exact indexed match for imported names outside the new-file naming rules.
  const existing = files.find(file => 'id' in file && file.id === selectedId && `${file.kind}s` === effectiveTab)
  const path = existing?.path ?? (selectedProfile
    ? profilePath(selectedProfile)
    : selectedTheme
      ? themePath(selectedTheme)
      : selectedLayout
        ? layoutPath(selectedLayout)
        : selectedTemplate
          ? `templates/${selectedTemplate}.md`
          : null)
  const canSave = effectiveTab === 'profiles'
    ? isValidProfileText
    : effectiveTab === 'themes'
      ? isValidThemeText
      : alwaysValid
  const { state, update, flush } = useBrandFile(provider, path ?? '__none__/none', canSave)
  const fileReady = state.status === 'ready' && state.path === path

  const defaults = useWorkspaceDefaults(provider, () => index.refresh())
  const draft = defaults.values

  const settings = index.settings
  const sample = useCoreQuery<string>([
    effectiveTab, draft.profile, draft.theme, draft.layout, draft.locale,
    selectedProfile, selectedTheme, selectedLayout, selectedTemplate,
    builtinTheme, builtinLayout, starter, settings?.profile, settings?.theme, settings?.layout,
    profiles, fileReady, state.text,
  ], () => {
    if (effectiveTab === 'defaults') {
      // Spell the draft out, so the sample shows the defaults before they are saved.
      return sampleLetterSource({
        profile: draft.profile || null,
        theme: draft.theme || 'classic',
        layout: draft.layout || 'plain',
        locale: draft.locale || null,
      })
    }
    if (effectiveTab === 'profiles') {
      return sampleLetterSource({
        profile: selectedProfile ?? null,
        theme: workspaceDefault(settings?.theme, 'classic'),
        layout: workspaceDefault(settings?.layout, 'letter'),
      })
    }
    if (effectiveTab === 'themes') {
      return sampleLetterSource({
        profile: settings?.profile ?? null,
        theme: builtinTheme ?? selectedTheme ?? workspaceDefault(settings?.theme, 'classic'),
        layout: workspaceDefault(settings?.layout, 'letter'),
      })
    }
    if (effectiveTab === 'templates') {
      if (starter) return starter.source
      if (selectedTemplate && fileReady) return state.text
      return sampleLetterSource({
        profile: settings?.profile ?? null,
        theme: workspaceDefault(settings?.theme, 'classic'),
        layout: workspaceDefault(settings?.layout, 'letter'),
      })
    }
    return layoutSampleSource({
      profile: settings?.profile ?? profiles[0] ?? null,
      theme: workspaceDefault(settings?.theme, 'classic'),
      layout: builtinLayout ?? selectedLayout ?? 'plain',
    }, builtinLayout ? builtinLayoutSource(builtinLayout)! : fileReady ? state.text : '')
  }, { keepPrevious: true }) ?? ''

  const overrides = useCoreQuery<Record<string, string>>([
    effectiveTab, fileReady, path, selectedProfile, selectedTheme, selectedLayout, state.text,
  ], () => {
    const drafts: Record<string, string> = {}
    if (!fileReady || !path) return drafts
    if (effectiveTab === 'profiles' && selectedProfile && inspectProfileText(state.text).ok) {
      drafts[path] = state.text
    } else if (effectiveTab === 'themes' && selectedTheme) {
      return chain(isValidThemeText(state.text), valid => {
        if (valid) drafts[path] = state.text
        return drafts
      })
    } else if (effectiveTab === 'layouts' && selectedLayout) {
      drafts[path] = state.text
    }
    return drafts
  }, { keepPrevious: true }) ?? {}

  const preview = useBrandPreview(provider, index, sample, overrides)
  const save = fileReady && effectiveTab !== 'templates' ? state.save : undefined

  function go(nextTab: SettingsTab, nextId?: string) {
    void navigate({
      to: '/settings',
      search: { ws: workspace, tab: nextTab, ...(nextId ? { id: nextId } : {}) },
    })
  }

  function goBuiltin(nextTab: SettingsTab, builtinId: string) {
    void navigate({ to: '/settings', search: { ws: workspace, tab: nextTab, builtin: builtinId } })
  }

  useNamedHotkey('Mod+Alt+1', t('Open defaults', 'Standardwerte öffnen'), t('Settings', 'Einstellungen'), () => go('defaults'))
  useNamedHotkey('Mod+Alt+2', t('Open profiles', 'Profile öffnen'), t('Settings', 'Einstellungen'), () => go('profiles'))
  useNamedHotkey('Mod+Alt+3', t('Open themes', 'Designs öffnen'), t('Settings', 'Einstellungen'), () => go('themes'))
  useNamedHotkey('Mod+Alt+4', t('Open layouts', 'Layouts öffnen'), t('Settings', 'Einstellungen'), () => go('layouts'))
  useNamedHotkey('Mod+Alt+5', t('Open templates', 'Vorlagen öffnen'), t('Settings', 'Einstellungen'), () => go('templates'))
  useNamedHotkey('Mod+S', t('Save workspace defaults', 'Standardwerte speichern'), t('Settings', 'Einstellungen'), () => {
    if (effectiveTab === 'defaults') void defaults.save()
  }, { enabled: effectiveTab === 'defaults' && defaults.dirty && !defaults.busy && defaults.status === 'ready' })

  /** Runs one copy-into-the-workspace action at a time and reports its error in place. */
  async function copyInto(key: string, action: () => Promise<string | undefined>) {
    if (copying) return
    setCopyError(undefined)
    setCopying(key)
    try {
      const failure = await action()
      if (failure) setCopyError(failure)
    } catch (failure) {
      setCopyError(messageOf(failure))
    } finally {
      setCopying(undefined)
    }
  }

  const copyTheme = (builtinId: BuiltinThemeId) => copyInto(`theme:${builtinId}`, async () => {
    let taken = [...themes]
    for (let attempt = 0; attempt < 5; attempt++) {
      const target = duplicateBuiltinTheme(builtinId, taken)
      const result = await writeText(provider, target.path, target.content, null)
      if (result.ok) {
        await index.refresh().catch(() => undefined)
        go('themes', target.id)
        return
      }
      if (result.error.code !== 'conflict') {
        return `${t('The theme could not be saved:', 'Das Design konnte nicht gespeichert werden:')} ${errorText(result.error.code, t)}`
      }
      taken = [...taken, target.id]
    }
    return t('Could not find a free theme id.', 'Keine freie Design-ID gefunden.')
  })

  const copyLayout = (builtinId: BuiltinLayoutId) => copyInto(`layout:${builtinId}`, async () => {
    const result = await copyBuiltinLayout(provider, builtinId)
    if (!result.ok) {
      return `${t('The layout could not be saved:', 'Das Layout konnte nicht gespeichert werden:')} ${errorText(result.error, t)}`
    }
    await index.refresh().catch(() => undefined)
    go('layouts', result.id)
  })

  const copyStarter = (item: StarterTemplate) => copyInto(`template:${item.id}`, async () => {
    const copied = await copyStarterTemplate(provider, item)
    await index.refresh().catch(() => undefined)
    go('templates', copied.slice('templates/'.length, -'.md'.length))
  })

  const addStarters = () => copyInto('templates:all', async () => {
    const added = await addStarterTemplates(provider)
    await index.refresh().catch(() => undefined)
    if (added[0]) go('templates', added[0].slice('templates/'.length, -'.md'.length))
  })

  async function startFromTemplate() {
    if (!selectedTemplate || !fileReady) return
    setTemplateBusy(true)
    setTemplateError(undefined)
    try {
      const doc = await createFromTemplate(provider, { id: selectedTemplate, source: state.text })
      await navigate({ to: '/edit', search: { ws: workspace, doc } })
    } catch (failure) {
      setTemplateError(messageOf(failure))
      setTemplateBusy(false)
    }
  }

  async function afterTemplateChange(change: { path: string; destination?: string }) {
    await index.refresh().catch(() => undefined)
    if (change.destination?.startsWith('templates/')) go('templates', change.destination.slice('templates/'.length, -'.md'.length))
    else if (change.path === path) go('templates')
  }

  async function afterItemChange(change: { kind: BrandKind; from: string; to?: string; mode: 'rename' | 'duplicate' | 'delete' }) {
    await index.refresh().catch(() => undefined)
    const changedTab: SettingsTab = `${change.kind}s`
    if (change.to) go(changedTab, change.to)
    else if (effectiveTab === changedTab && selectedId === change.from) go(changedTab)
  }

  async function beforeItemChange(target: { kind: BrandKind; id: string }) {
    if (effectiveTab === `${target.kind}s` && selectedId === target.id) await flush()
  }

  const themeBuiltins = builtinThemeIds().map(themeId => ({
    id: themeId,
    name: builtinThemeDefinition(themeId)!.name,
  }))
  const layoutBuiltins = builtinLayoutIds().map(layoutId => ({ id: layoutId, name: layoutLabel(layoutId, t) }))
  const templateBuiltins = STARTER_TEMPLATES.map(item => ({ id: item.id, name: t(item.label, item.id === 'nda' ? 'Gegenseitige NDA' : item.id === 'invoice' ? 'Rechnung' : 'Brief') }))

  const builtinRows = {
    themes: (
      <BuiltinRows
        tab="themes"
        workspace={workspace}
        items={themeBuiltins}
        icon={<ThemeIcon />}
        current={builtinTheme}
        busy={copying !== undefined}
        copying={copying?.startsWith('theme:') ? copying.slice(6) : undefined}
        actionLabel={name => t(`Copy ${name} to workspace`, `${name} in den Arbeitsbereich kopieren`)}
        onCopy={themeId => void copyTheme(themeId as BuiltinThemeId)}
      />
    ),
    layouts: (
      <BuiltinRows
        tab="layouts"
        workspace={workspace}
        items={layoutBuiltins}
        icon={<LayoutIcon />}
        current={builtinLayout}
        busy={copying !== undefined}
        copying={copying?.startsWith('layout:') ? copying.slice(7) : undefined}
        actionLabel={name => t(`Copy ${name} layout to workspace`, `Layout ${name} in den Arbeitsbereich kopieren`)}
        onCopy={layoutId => void copyLayout(layoutId as BuiltinLayoutId)}
      />
    ),
    templates: (
      <BuiltinRows
        tab="templates"
        workspace={workspace}
        items={templateBuiltins}
        icon={<TemplateIcon />}
        current={starter?.id}
        busy={copying !== undefined}
        copying={copying?.startsWith('template:') ? copying.slice(9) : undefined}
        actionLabel={name => t(`Copy ${name} to templates`, `${name} in die Vorlagen kopieren`)}
        onCopy={starterId => void copyStarter(STARTER_TEMPLATES.find(item => item.id === starterId)!)}
      />
    ),
  }

  const newProfile = <NewBrandFile kind="profile" provider={provider} onCreated={value => go('profiles', value)} />
  const newLayout = <NewBrandFile kind="layout" provider={provider} onCreated={value => go('layouts', value)} />
  const newTheme = <NewBrandFile kind="theme" provider={provider} onCreated={value => go('themes', value)} />
  const newTemplate = <NewTemplate provider={provider} onCreated={value => go('templates', value)} />
  const copyErrorText = copyError && <p className="brand-inline-error" role="alert">{copyError}</p>

  function workspaceRows(kind: 'theme' | 'layout', ids: readonly string[], selected: string | undefined, icon: ReactNode) {
    return (
      <ul className="brand-list">
        {ids.map(item => (
          <li key={item}>
            <BrandItemContextMenu kind={kind} id={item}>
              <Link
                className="tree-row"
                to="/settings"
                search={{ ws: workspace, tab: `${kind}s`, id: item }}
                aria-current={selected === item ? 'page' : undefined}
              >
                {icon}
                <span className="tree-name">{item}</span>
              </Link>
              <BrandItemMenu kind={kind} id={item} />
            </BrandItemContextMenu>
          </li>
        ))}
      </ul>
    )
  }

  const nav = (
    <nav className="files brand-nav" aria-label={t('Settings', 'Einstellungen')}>
      <section className="brand-group" aria-labelledby="settings-workspace-heading">
        <div className="brand-group-head">
          <h2 className="brand-group-title" id="settings-workspace-heading">{t('Workspace', 'Arbeitsbereich')}</h2>
        </div>
        <ul className="brand-list">
          <li>
            <Link
              className="tree-row"
              to="/settings"
              search={{ ws: workspace, tab: 'defaults' }}
              aria-current={effectiveTab === 'defaults' ? 'page' : undefined}
            >
              <DefaultsIcon />
              <span className="tree-name">{t('Defaults', 'Standardwerte')}</span>
            </Link>
          </li>
        </ul>
      </section>

      <section className="brand-group" aria-labelledby="brand-profiles-heading">
        <div className="brand-group-head">
          <h2 className="brand-group-title" id="brand-profiles-heading">{t('Profiles', 'Profile')}</h2>
          {newProfile}
        </div>
        {profiles.length === 0 ? (
          <p className="brand-nav-empty">{t('No profiles yet.', 'Noch keine Profile.')}</p>
        ) : (
          <ul className="brand-list">
            {profiles.map(profile => (
              <li key={profile}>
                <BrandItemContextMenu kind="profile" id={profile}>
                  <Link
                    className="tree-row"
                    to="/settings"
                    search={{ ws: workspace, tab: 'profiles', id: profile }}
                    aria-current={selectedProfile === profile ? 'page' : undefined}
                  >
                    <ProfileIcon />
                    <span className="tree-name">{profile}</span>
                  </Link>
                  <BrandItemMenu kind="profile" id={profile} />
                </BrandItemContextMenu>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="brand-group" aria-labelledby="brand-themes-heading">
        <div className="brand-group-head">
          <h2 className="brand-group-title" id="brand-themes-heading">{t('Themes', 'Designs')}</h2>
          {newTheme}
        </div>
        <BuiltinGroup label={t('Built-in', 'Mitgeliefert')} current={builtinTheme !== undefined}>
          {builtinRows.themes}
        </BuiltinGroup>
        <div className="brand-subgroup">
          <h3 className="brand-subhead">{t('In this workspace', 'In diesem Arbeitsbereich')}</h3>
          {themes.length === 0
            ? <p className="brand-nav-empty">{t('No workspace themes yet.', 'Noch keine Designs im Arbeitsbereich.')}</p>
            : workspaceRows('theme', themes, selectedTheme, <ThemeIcon />)}
        </div>
        {effectiveTab === 'themes' && copyErrorText}
      </section>

      <section className="brand-group" aria-labelledby="brand-layouts-heading">
        <div className="brand-group-head">
          <h2 className="brand-group-title" id="brand-layouts-heading">Layouts</h2>
          {newLayout}
        </div>
        <BuiltinGroup label={t('Built-in', 'Mitgeliefert')} current={builtinLayout !== undefined}>
          {builtinRows.layouts}
        </BuiltinGroup>
        <div className="brand-subgroup">
          <h3 className="brand-subhead">{t('In this workspace', 'In diesem Arbeitsbereich')}</h3>
          {layouts.length === 0
            ? <p className="brand-nav-empty">{t('No workspace layouts yet.', 'Noch keine Layouts im Arbeitsbereich.')}</p>
            : workspaceRows('layout', layouts, selectedLayout, <LayoutIcon />)}
        </div>
        {effectiveTab === 'layouts' && copyErrorText}
      </section>

      <section className="brand-group" aria-labelledby="brand-templates-heading">
        <div className="brand-group-head">
          <h2 className="brand-group-title" id="brand-templates-heading">{t('Templates', 'Vorlagen')}</h2>
          {newTemplate}
        </div>
        <BuiltinGroup label={t('Starters', 'Startvorlagen')} current={starter !== undefined}>
          {builtinRows.templates}
        </BuiltinGroup>
        <div className="brand-subgroup">
          <h3 className="brand-subhead">{t('In this workspace', 'In diesem Arbeitsbereich')}</h3>
          {templates.length === 0 ? (
            <p className="brand-nav-empty">{t('No templates yet.', 'Noch keine Vorlagen.')}</p>
          ) : (
            <ul className="brand-list">
              {templatesOf(files).map(file => (
                <li key={file.path}>
                  <DocumentContextMenu path={file.path} kind="template">
                    <Link
                      className="tree-row"
                      to="/settings"
                      search={{ ws: workspace, tab: 'templates', id: file.id }}
                      aria-current={selectedTemplate === file.id ? 'page' : undefined}
                    >
                      <TemplateIcon />
                      <span className="tree-name">{file.id}</span>
                    </Link>
                    <DocumentMenu path={file.path} kind="template" />
                  </DocumentContextMenu>
                </li>
              ))}
            </ul>
          )}
        </div>
        {effectiveTab === 'templates' && copyErrorText}
      </section>
    </nav>
  )

  let editor: ReactNode
  if (effectiveTab === 'defaults') {
    editor = <WorkspaceDefaultsPanel defaults={defaults} files={files} workspaceName={workspaceName} />
  } else if (effectiveTab === 'profiles') {
    if (!selectedProfile || !path) {
      editor = (
        <EmptyEditor
          title={t('No profiles yet', 'Noch keine Profile')}
          text={t('A profile holds the facts about who sends the letter: name, address, contact details, signatories and anything else. It is stored as profiles/<id>.json in this workspace.', 'Ein Profil enthält Angaben zum Absender: Name, Adresse, Kontaktdaten, Unterzeichnende und weitere Informationen. Es wird in diesem Arbeitsbereich als profiles/<id>.json gespeichert.')}
          action={phone ? newProfile : undefined}
        />
      )
    } else {
      editor = <ProfileEditor key={path} profileId={selectedProfile} path={path} state={state} update={update} action={phone ? newProfile : undefined} />
    }
  } else if (effectiveTab === 'themes') {
    if (builtinTheme) {
      const name = builtinThemeDefinition(builtinTheme)!.name
      editor = (
        <BuiltinPanel
          label={t('Built-in theme', 'Mitgeliefertes Design')}
          title={name}
          reference={`theme: ${builtinTheme}`}
          description={t('A theme sets how documents look: colours, fonts, margins and a logo.', 'Ein Design legt fest, wie Dokumente aussehen: Farben, Schriften, Seitenränder und ein Logo.')}
          note={t('Built-in themes are part of Wisch and cannot be changed or deleted. Copy one to this workspace to make it your own.', 'Mitgelieferte Designs gehören zu Wisch und können nicht geändert oder gelöscht werden. Kopiere eines in den Arbeitsbereich, um es anzupassen.')}
          copyLabel={t('Copy to workspace', 'In den Arbeitsbereich kopieren')}
          copying={copying === `theme:${builtinTheme}`}
          error={copyError}
          onCopy={() => void copyTheme(builtinTheme)}
        />
      )
    } else if (!selectedTheme || !path) {
      editor = (
        <section className="brand-editor-pane" aria-label={t('Theme editor', 'Design-Editor')}>
          <header className="brand-editor-head">
            <div className="brand-editor-title">
              <h2 className="pane-title">{t('Themes', 'Designs')}</h2>
            </div>
          </header>
          <div className="brand-editor-body">
            <div className="brand-empty">
              <h2 className="brand-empty-title">{t('Make your own theme', 'Eigenes Design erstellen')}</h2>
              <p className="brand-empty-text">
                {t('A theme sets colours, fonts, margins and a logo. Create a new one, or copy a built-in theme and change it.', 'Ein Design legt Farben, Schriften, Seitenränder und ein Logo fest. Erstelle ein neues oder kopiere ein mitgeliefertes Design und passe es an.')}
              </p>
              {phone && newTheme}
              {phone && <BuiltinGroup label={t('Built-in', 'Mitgeliefert')} current={false}>{builtinRows.themes}</BuiltinGroup>}
              {phone && copyErrorText}
            </div>
          </div>
        </section>
      )
    } else {
      editor = (
        <ThemeEditor
          key={path}
          themeId={selectedTheme}
          action={phone ? newTheme : undefined}
          path={path}
          state={state}
          update={update}
          provider={provider}
          files={files}
        />
      )
    }
  } else if (effectiveTab === 'layouts') {
    if (builtinLayout) {
      editor = (
        <BuiltinPanel
          label={t('Built-in layout', 'Mitgeliefertes Layout')}
          title={layoutLabel(builtinLayout, t)}
          reference={`layout: ${builtinLayout}`}
          description={layoutDescription(builtinLayout, t)}
          note={t('Built-in layouts are part of Wisch and cannot be changed or deleted. Copy one to this workspace to edit its Typst code.', 'Mitgelieferte Layouts gehören zu Wisch und können nicht geändert oder gelöscht werden. Kopiere eines in den Arbeitsbereich, um seinen Typst-Code zu bearbeiten.')}
          copyLabel={t('Copy to workspace', 'In den Arbeitsbereich kopieren')}
          copying={copying === `layout:${builtinLayout}`}
          error={copyError}
          onCopy={() => void copyLayout(builtinLayout)}
          source={builtinLayoutSource(builtinLayout)!}
          language={typstLanguage}
          sourceLabel={t('Layout source', 'Layout-Quelltext')}
        />
      )
    } else if (!selectedLayout || !path) {
      editor = (
        <EmptyEditor
          title={t('Make your own layout', 'Eigenes Layout erstellen')}
          text={t('A layout sets the structure of the page: where the address, date, title, items table or signatures go. Wisch ships a plain page, a letter, a proposal, an agreement and an invoice. Pick one under Built-in to preview it, then copy it to edit the Typst code.', 'Ein Layout legt den Aufbau der Seite fest: wo Adresse, Datum, Titel, Positionstabelle oder Unterschriften stehen. Wisch bringt eine schlichte Seite, einen Brief, ein Angebot, eine Vereinbarung und eine Rechnung mit. Wähle eines unter Mitgeliefert für die Vorschau und kopiere es, um den Typst-Code zu bearbeiten.')}
          action={phone ? <>{newLayout}<BuiltinGroup label={t('Built-in', 'Mitgeliefert')} current={false}>{builtinRows.layouts}</BuiltinGroup></> : undefined}
        />
      )
    } else {
      editor = <LayoutEditor key={path} layoutId={selectedLayout} path={path} state={state} update={update} action={phone ? newLayout : undefined} />
    }
  } else if (starter) {
    editor = (
      <BuiltinPanel
        label={t('Starter template', 'Startvorlage')}
        title={templateBuiltins.find(item => item.id === starter.id)!.name}
        reference={`templates/${starter.id}.md`}
        description={starter.id === 'nda'
          ? t('A mutual non-disclosure agreement with blanks for the other party and the term. It uses the agreement layout.', 'Eine gegenseitige Geheimhaltungsvereinbarung mit Lücken für die andere Partei und die Laufzeit. Sie nutzt das Layout Vereinbarung.')
          : starter.id === 'invoice'
            ? t('An invoice with blanks for its number, dates, recipient and items. It uses the invoice layout, VAT calculation and sender details from the profile.', 'Eine Rechnung mit Lücken für Nummer, Daten, Empfänger und Positionen. Sie nutzt das Layout Rechnung, die Umsatzsteuerberechnung und die Absenderdaten aus dem Profil.')
            : t('A short business letter with blanks for the recipient and subject. It uses the letter layout.', 'Ein kurzer Geschäftsbrief mit Lücken für Empfänger und Betreff. Er nutzt das Layout Brief.')}
        note={t('Starters ship with Wisch. Copy one into templates/ to use it for new documents; the copy is yours to edit, rename or delete.', 'Startvorlagen gehören zu Wisch. Kopiere eine nach templates/, um daraus neue Dokumente zu erstellen; die Kopie kannst du bearbeiten, umbenennen oder löschen.')}
        copyLabel={t('Copy to templates', 'In die Vorlagen kopieren')}
        copying={copying === `template:${starter.id}`}
        error={copyError}
        onCopy={() => void copyStarter(starter)}
        source={starter.source}
        sourceLabel={t('Template source', 'Vorlagen-Quelltext')}
      />
    )
  } else if (!selectedTemplate || !path) {
    editor = (
      <EmptyEditor
        title={t('Templates', 'Vorlagen')}
        text={t('A template is reusable wording, such as a standard offer or contract, saved as a Markdown file in templates/. “New from template” lists exactly these files. Save any document as a template, or add the starters to begin with.', 'Eine Vorlage ist wiederverwendbarer Text, etwa ein Standardangebot oder Vertrag, gespeichert als Markdown-Datei in templates/. „Neu aus Vorlage“ zeigt genau diese Dateien. Speichere ein beliebiges Dokument als Vorlage oder füge zum Start die Startvorlagen hinzu.')}
        action={<>
          <div className="library-actions">
            <button className="button" data-variant="primary" type="button" disabled={copying !== undefined} onClick={() => void addStarters()}>
              {copying === 'templates:all' ? t('Adding…', 'Wird hinzugefügt…') : t('Add starter templates', 'Startvorlagen hinzufügen')}
            </button>
            {phone && newTemplate}
          </div>
          {copyError && <p className="field-error" role="alert">{copyError}</p>}
          {phone && <BuiltinGroup label={t('Starters', 'Startvorlagen')} current={false}>{builtinRows.templates}</BuiltinGroup>}
        </>}
      />
    )
  } else {
    editor = (
      <TemplatePanel
        key={path}
        workspace={workspace}
        templateId={selectedTemplate}
        path={path}
        state={state}
        busy={templateBusy}
        error={templateError}
        onUse={() => void startFromTemplate()}
      />
    )
  }

  const previewTitle = effectiveTab === 'layouts'
    ? t('Layout preview', 'Layoutvorschau')
    : effectiveTab === 'templates'
      ? t('Template preview', 'Vorlagenvorschau')
      : effectiveTab === 'defaults' ? t('New document', 'Neues Dokument') : t('Sample letter', 'Musterbrief')
  const pages = <PreviewPane container={preview.container} state={preview.state} title={previewTitle} />
  const back = (
    <Link className="button brand-back" to="/edit" search={{ ws: workspace }}>
      <span className="label-wide">{t('Back to ', 'Zurück zum ')}</span>Editor
    </Link>
  )

  const phoneBuiltins = effectiveTab === 'themes'
    ? themeBuiltins
    : effectiveTab === 'layouts'
      ? layoutBuiltins
      : effectiveTab === 'templates' ? templateBuiltins : []
  const phoneOwn = ({ profiles, themes, layouts, templates, defaults: [] as string[] })[effectiveTab]
  const phoneValue = selectedBuiltin ? `${BUILTIN_PREFIX}${selectedBuiltin}` : selectedId ?? ''
  const phoneItems = [
    ...phoneOwn.map(value => ({ value, label: value })),
    ...phoneBuiltins.map(item => ({ value: `${BUILTIN_PREFIX}${item.id}`, label: `${item.name} (${t('built-in', 'mitgeliefert')})` })),
  ]

  return (
    <BrandItemActions
      provider={provider}
      defaults={{ profile: settings?.profile, theme: settings?.theme, layout: settings?.layout }}
      beforeChange={beforeItemChange}
      onDone={afterItemChange}
    >
      <DocumentActions provider={provider} workspace={workspace} folders={templateFolders} onChanged={afterTemplateChange}>
        <SettingsFrame actions={back}>
          {phone ? (
            <div className="brand-mobile">
              <div className="brand-mobile-bar">
                <div className="picker">
                  <label className="picker-label" htmlFor="brand-section-select">{t('Section', 'Bereich')}</label>
                  <PickerSelect<SettingsTab>
                    id="brand-section-select"
                    value={effectiveTab}
                    onChange={value => go(value)}
                    items={[
                      { value: 'defaults', label: t('Workspace defaults', 'Standardwerte') },
                      { value: 'profiles', label: t('Profiles', 'Profile') },
                      { value: 'themes', label: t('Themes', 'Designs') },
                      { value: 'layouts', label: 'Layouts' },
                      { value: 'templates', label: t('Templates', 'Vorlagen') },
                    ]}
                  />
                </div>
                {effectiveTab !== 'defaults' && <div className="picker brand-item-picker">
                  <label className="picker-label" htmlFor="brand-item-select">
                    {({ profiles: t('Profile', 'Profil'), themes: t('Theme', 'Design'), layouts: 'Layout', templates: t('Template', 'Vorlage') })[effectiveTab]}
                  </label>
                  <div className="brand-item-picker-row">
                    <PickerSelect
                      id="brand-item-select"
                      value={phoneValue}
                      disabled={phoneItems.length === 0}
                      onChange={value => value.startsWith(BUILTIN_PREFIX)
                        ? goBuiltin(effectiveTab, value.slice(BUILTIN_PREFIX.length))
                        : go(effectiveTab, value)}
                      items={phoneItems.length > 0
                        ? (phoneValue ? phoneItems : [{ value: '', label: t('Choose…', 'Auswählen…') }, ...phoneItems])
                        : [{ value: '', label: t('None yet', 'Noch keine Einträge') }]}
                    />
                    {existing && selectedId && !selectedBuiltin && (effectiveTab === 'templates'
                      ? <DocumentMenu path={existing.path} kind="template" />
                      : <BrandItemMenu kind={effectiveTab.slice(0, -1) as BrandKind} id={selectedId} button />)}
                  </div>
                </div>}
              </div>
              <Tabs.Root className="phone-tabs" value={phoneTab} onValueChange={value => setPhoneTab(String(value))}>
                <Tabs.List className="tabs" aria-label={t('Settings view', 'Einstellungsansicht')}>
                  <Tabs.Tab className="tab" value="edit">{t('Edit', 'Bearbeiten')}</Tabs.Tab>
                  <Tabs.Tab className="tab" value="preview">{t('Preview', 'Vorschau')}</Tabs.Tab>
                  <Tabs.Indicator className="tab-indicator" />
                </Tabs.List>
                <Tabs.Panel className="tab-panel brand-panel" value="edit" keepMounted>{editor}</Tabs.Panel>
                <Tabs.Panel className="tab-panel pane-preview" value="preview" keepMounted>{pages}</Tabs.Panel>
              </Tabs.Root>
            </div>
          ) : (
            <PaneGroup id="settings" panels={['nav', 'editor', 'preview']} orientation="horizontal" className="brand-layout pane-layout">
              <Panel id="nav" className="pane pane-files" defaultSize="248px" minSize={170} maxSize={420}>
                {nav}
              </Panel>
              <PaneHandle label={t('Resize settings navigation', 'Einstellungs-Navigation skalieren')} />
              <Panel id="editor" className="brand-editor-panel" defaultSize="36%" minSize={300} style={{ overflow: 'hidden' }}>
                {editor}
              </Panel>
              <PaneHandle label={t('Resize preview pane', 'Vorschau-Bereich skalieren')} />
              <Panel id="preview" className="pane pane-preview brand-preview" defaultSize="46%" minSize={280} style={{ overflow: 'hidden' }}>
                {pages}
              </Panel>
            </PaneGroup>
          )}
          <StatusBar workspace={workspace} save={save} />
        </SettingsFrame>
      </DocumentActions>
    </BrandItemActions>
  )
}

/** Built-in items: the name opens a read-only preview, "Copy" puts an editable copy in the workspace. */
function BuiltinGroup({ label, current, children }: { label: string; current: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(current)
  useEffect(() => { if (current) setOpen(true) }, [current])
  return (
    <details
      className="brand-subgroup brand-collapsible"
      open={open}
      onToggle={event => setOpen(event.currentTarget.open)}
    >
      <summary className="brand-subhead">{label}</summary>
      {children}
    </details>
  )
}

function BuiltinRows({ tab, workspace, items, icon, current, busy, copying, actionLabel, onCopy }: {
  tab: SettingsTab
  workspace: string
  items: readonly { id: string; name: string }[]
  icon: ReactNode
  current?: string
  busy: boolean
  copying?: string
  actionLabel: (name: string) => string
  onCopy: (id: string) => void
}) {
  const t = useT()
  return (
    <ul className="brand-list brand-builtins">
      {items.map(item => {
        const action = actionLabel(item.name)
        return (
          <li key={item.id} className="brand-builtin">
            <Link
              className="tree-row"
              to="/settings"
              search={{ ws: workspace, tab, builtin: item.id }}
              aria-current={current === item.id ? 'page' : undefined}
            >
              {icon}
              <span className="tree-name">{item.name}</span>
            </Link>
            <button
              className="text-button brand-duplicate"
              type="button"
              disabled={busy}
              // The visible "Copy" stays part of the accessible name, which also says which item.
              aria-label={action}
              title={action}
              onClick={() => onCopy(item.id)}
            >
              {copying === item.id ? t('Copying…', 'Wird kopiert…') : t('Copy', 'Kopieren')}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function EmptyEditor({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <section className="brand-editor-pane" aria-label={title}>
      <div className="brand-editor-body">
        <div className="brand-empty">
          <h2 className="brand-empty-title">{title}</h2>
          <p className="brand-empty-text">{text}</p>
          {action}
        </div>
      </div>
    </section>
  )
}
