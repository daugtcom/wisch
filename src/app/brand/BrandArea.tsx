import { Dialog } from '@base-ui/react/dialog'
import { Tabs } from '@base-ui/react/tabs'
import { Link, useNavigate } from '@tanstack/react-router'
import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import type { StorageProvider } from '../../core/storage'
import { writeText } from '../../core/storage'
import { BUILTIN_THEME_DEFINITIONS, isBuiltinTheme, type BuiltinThemeId } from '../../core/theme'
import type { WorkspaceFile, WorkspaceIndex } from '../../core/workspace'
import { PlusIcon } from '../icons'
import { PreviewPane } from '../PreviewPane'
import { StatusBar } from '../StatusBar'
import { useMediaQuery } from '../useMediaQuery'
import { useWorkspace } from '../useWorkspace'
import { LayoutEditor } from './LayoutEditor'
import { isValidId, layoutPath, profilePath, sanitizeId, themePath } from './paths'
import { inspectProfileText, isValidProfileText, newProfileContent } from './profile'
import { ProfileEditor } from './ProfileEditor'
import { sampleLetterSource, workspaceDefault } from './sample'
import { duplicateBuiltinTheme, isValidThemeText } from './theme-form'
import { ThemeEditor } from './ThemeEditor'
import { useBrandFile } from './useBrandFile'
import { useBrandPreview } from './useBrandPreview'

export type BrandTab = 'profiles' | 'themes' | 'layouts'

export function isBrandTab(value: unknown): value is BrandTab {
  return value === 'profiles' || value === 'themes' || value === 'layouts'
}

const alwaysValid = () => true

function idsOf(files: readonly WorkspaceFile[], kind: 'profile' | 'theme' | 'layout'): string[] {
  const ids: string[] = []
  for (const file of files) {
    if (file.kind === kind && !ids.includes(file.id)) ids.push(file.id)
  }
  return ids.sort((a, b) => a.localeCompare(b))
}

function errorText(code: string): string {
  switch (code) {
    case 'permission-lost': return 'Wisch lost access to this workspace.'
    case 'invalid-path': return 'That name is not valid.'
    case 'conflict': return 'The file changed outside Wisch.'
    default: return 'The workspace returned an error.'
  }
}

/** The Brand screen: profiles, themes and layouts with a live sample letter. */
export function BrandArea({ ws, tab, id }: { ws: string; tab?: BrandTab; id?: string }) {
  const workspace = useWorkspace(ws)
  if (workspace.status === 'ready') {
    return (
      <ReadyBrand
        key={ws}
        workspace={ws}
        workspaceName={workspace.name}
        provider={workspace.provider}
        files={workspace.files}
        index={workspace.index}
        tab={tab}
        id={id}
      />
    )
  }
  return (
    <BrandFrame>
      <div className="notice">
        {workspace.status === 'loading' && <p className="notice-text">Opening workspace…</p>}
        {workspace.status === 'needs-permission' && (
          <>
            <h1 className="notice-title">Allow access to “{workspace.name}”</h1>
            <p className="notice-text">The browser asks again after a restart before Wisch may read and save files in this folder.</p>
            <button className="button" data-variant="primary" type="button" onClick={workspace.grant}>Allow access</button>
          </>
        )}
        {workspace.status === 'missing' && (
          <>
            <h1 className="notice-title">This workspace is not available</h1>
            <p className="notice-text">Wisch no longer knows this folder. Open it again from the start screen.</p>
            <Link className="button" to="/start">Start screen</Link>
          </>
        )}
        {workspace.status === 'error' && (
          <>
            <h1 className="notice-title">The workspace could not be opened</h1>
            <p className="notice-text">{workspace.message}</p>
            <Link className="button" to="/start">Start screen</Link>
          </>
        )}
      </div>
    </BrandFrame>
  )
}

function BrandFrame({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="workbench">
      <header className="topbar">
        <Link className="wordmark" to="/start" title="Start screen">Wisch<span className="wordmark-dot" aria-hidden="true">.</span></Link>
        <h1 className="doc-title">Brand</h1>
        <div className="topbar-actions">{actions}</div>
      </header>
      {children}
    </div>
  )
}

function ReadyBrand({ workspace, workspaceName, provider, files, index, tab, id }: {
  workspace: string
  workspaceName: string
  provider: StorageProvider
  files: readonly WorkspaceFile[]
  index: WorkspaceIndex
  tab?: BrandTab
  id?: string
}) {
  const navigate = useNavigate()
  const phone = useMediaQuery('(max-width: 760px)')
  const [duplicating, setDuplicating] = useState<BuiltinThemeId>()
  const [duplicateError, setDuplicateError] = useState<string>()
  const [newOpen, setNewOpen] = useState(false)
  const [newId, setNewId] = useState('')
  const [newError, setNewError] = useState<string>()
  const [creating, setCreating] = useState(false)
  const [phoneTab, setPhoneTab] = useState('edit')

  const profiles = useMemo(() => idsOf(files, 'profile'), [files])
  const themes = useMemo(() => idsOf(files, 'theme'), [files])
  const layouts = useMemo(() => idsOf(files, 'layout'), [files])

  const effectiveTab: BrandTab = tab ?? (profiles.length > 0 ? 'profiles' : themes.length > 0 ? 'themes' : layouts.length > 0 ? 'layouts' : 'profiles')
  const directId = id !== undefined && isValidId(id) ? id : undefined
  const selectedProfile = effectiveTab === 'profiles' ? (directId ?? profiles[0]) : undefined
  const selectedTheme = effectiveTab === 'themes'
    ? (directId !== undefined && !isBuiltinTheme(directId) ? directId : themes[0])
    : undefined
  const selectedLayout = effectiveTab === 'layouts' ? (directId ?? layouts[0]) : undefined
  const selectedId = selectedProfile ?? selectedTheme ?? selectedLayout
  const path = selectedProfile
    ? profilePath(selectedProfile)
    : selectedTheme
      ? themePath(selectedTheme)
      : selectedLayout
        ? layoutPath(selectedLayout)
        : null
  const canSave = effectiveTab === 'profiles'
    ? isValidProfileText
    : effectiveTab === 'themes'
      ? isValidThemeText
      : alwaysValid
  const { state, update } = useBrandFile(provider, path ?? '__none__/none', canSave)
  const fileReady = state.status === 'ready' && state.path === path

  const settings = index.settings
  const sample = useMemo(() => {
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
        theme: selectedTheme ?? workspaceDefault(settings?.theme, 'classic'),
        layout: workspaceDefault(settings?.layout, 'letter'),
      })
    }
    return sampleLetterSource({
      profile: settings?.profile ?? profiles[0] ?? null,
      theme: workspaceDefault(settings?.theme, 'classic'),
      layout: selectedLayout ?? 'letter',
    })
  }, [effectiveTab, selectedProfile, selectedTheme, selectedLayout, settings?.profile, settings?.theme, settings?.layout, profiles])

  const overrides = useMemo(() => {
    const drafts: Record<string, string> = {}
    if (!fileReady || !path) return drafts
    if (effectiveTab === 'profiles' && selectedProfile && inspectProfileText(state.text).ok) {
      drafts[path] = state.text
    } else if (effectiveTab === 'themes' && selectedTheme && isValidThemeText(state.text)) {
      drafts[path] = state.text
    } else if (effectiveTab === 'layouts' && selectedLayout) {
      drafts[path] = state.text
    }
    return drafts
  }, [effectiveTab, fileReady, path, selectedProfile, selectedTheme, selectedLayout, state.text])

  const preview = useBrandPreview(provider, index, sample, overrides)
  const save = fileReady ? state.save : undefined

  function go(nextTab: BrandTab, nextId?: string) {
    void navigate({
      to: '/brand',
      search: { ws: workspace, tab: nextTab, ...(nextId ? { id: nextId } : {}) },
    })
  }

  async function duplicateTheme(builtinId: BuiltinThemeId) {
    setDuplicateError(undefined)
    setDuplicating(builtinId)
    try {
      let taken = [...themes]
      for (let attempt = 0; attempt < 5; attempt++) {
        const target = duplicateBuiltinTheme(builtinId, taken)
        const result = await writeText(provider, target.path, target.content, null)
        if (result.ok) {
          await navigate({ to: '/brand', search: { ws: workspace, tab: 'themes', id: target.id } })
          return
        }
        if (result.error.code !== 'conflict') {
          setDuplicateError(`The theme could not be saved: ${errorText(result.error.code)}`)
          return
        }
        taken = [...taken, target.id]
      }
      setDuplicateError('Could not find a free theme id.')
    } finally {
      setDuplicating(undefined)
    }
  }

  function changeDialog(open: boolean) {
    setNewOpen(open)
    if (!open) {
      setNewId('')
      setNewError(undefined)
    }
  }

  async function createProfile(event: FormEvent) {
    event.preventDefault()
    if (creating) return
    const profileId = sanitizeId(newId)
    if (!isValidId(profileId)) {
      setNewError('Use letters, numbers, hyphens or underscores.')
      return
    }
    const newPath = profilePath(profileId)
    if (!newPath) {
      setNewError('That id cannot be used as a profile name.')
      return
    }
    setCreating(true)
    const result = await writeText(provider, newPath, newProfileContent(profileId), null)
    setCreating(false)
    if (!result.ok) {
      setNewError(result.error.code === 'conflict'
        ? `profiles/${profileId}.json already exists.`
        : `The profile could not be created: ${errorText(result.error.code)}`)
      return
    }
    setNewOpen(false)
    setNewId('')
    setNewError(undefined)
    await navigate({ to: '/brand', search: { ws: workspace, tab: 'profiles', id: profileId } })
  }

  const builtins = (
    <BuiltinThemes duplicating={duplicating} onDuplicate={builtinId => void duplicateTheme(builtinId)} />
  )

  const nav = (
    <nav className="files brand-nav" aria-label="Brand">
      <section className="brand-group" aria-labelledby="brand-profiles-heading">
        <div className="brand-group-head">
          <h2 className="brand-group-title" id="brand-profiles-heading">Profiles</h2>
          <button
            className="button"
            data-variant="quiet"
            data-size="small"
            type="button"
            aria-label="New profile"
            title="New profile"
            onClick={() => setNewOpen(true)}
          >
            <PlusIcon /><span>New</span>
          </button>
        </div>
        {profiles.length === 0 ? (
          <p className="brand-nav-empty">No profiles yet.</p>
        ) : (
          <ul className="brand-list">
            {profiles.map(profile => (
              <li key={profile}>
                <Link
                  className="tree-row"
                  to="/brand"
                  search={{ ws: workspace, tab: 'profiles', id: profile }}
                  aria-current={selectedProfile === profile ? 'page' : undefined}
                >
                  <span className="tree-name">{profile}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="brand-group" aria-labelledby="brand-themes-heading">
        <div className="brand-group-head">
          <h2 className="brand-group-title" id="brand-themes-heading">Themes</h2>
        </div>
        <div className="brand-subgroup">
          <h3 className="brand-subhead">Built-in</h3>
          {builtins}
        </div>
        <div className="brand-subgroup">
          <h3 className="brand-subhead">Workspace</h3>
          {themes.length === 0 ? (
            <p className="brand-nav-empty">None yet. Duplicate a built-in theme.</p>
          ) : (
            <ul className="brand-list">
              {themes.map(theme => (
                <li key={theme}>
                  <Link
                    className="tree-row"
                    to="/brand"
                    search={{ ws: workspace, tab: 'themes', id: theme }}
                    aria-current={selectedTheme === theme ? 'page' : undefined}
                  >
                    <span className="tree-name">{theme}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
        {duplicateError && <p className="brand-inline-error" role="alert">{duplicateError}</p>}
      </section>

      <section className="brand-group" aria-labelledby="brand-layouts-heading">
        <div className="brand-group-head">
          <h2 className="brand-group-title" id="brand-layouts-heading">Layouts</h2>
        </div>
        {layouts.length === 0 ? (
          <p className="brand-nav-empty">No layouts yet.</p>
        ) : (
          <ul className="brand-list">
            {layouts.map(layout => (
              <li key={layout}>
                <Link
                  className="tree-row"
                  to="/brand"
                  search={{ ws: workspace, tab: 'layouts', id: layout }}
                  aria-current={selectedLayout === layout ? 'page' : undefined}
                >
                  <span className="tree-name">{layout}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </nav>
  )

  let editor: ReactNode
  if (effectiveTab === 'profiles') {
    if (!selectedProfile || !path) {
      editor = (
        <EmptyEditor
          title="No profiles yet"
          text="A profile holds the facts about who sends the letter: name, address, contact details, signatories and anything else. It is stored as profiles/<id>.json in this workspace."
          action={
            <button className="button" data-variant="primary" type="button" onClick={() => setNewOpen(true)}>
              <PlusIcon /> Create profile
            </button>
          }
        />
      )
    } else {
      editor = <ProfileEditor key={path} profileId={selectedProfile} path={path} state={state} update={update} />
    }
  } else if (effectiveTab === 'themes') {
    if (!selectedTheme || !path) {
      editor = (
        <section className="brand-editor-pane" aria-label="Theme editor">
          <header className="brand-editor-head">
            <div className="brand-editor-title">
              <h2 className="pane-title">Themes</h2>
              <p className="brand-path">themes/&lt;id&gt;/theme.json</p>
            </div>
          </header>
          <div className="brand-editor-body">
            <div className="brand-empty">
              <h2 className="brand-empty-title">No workspace themes yet</h2>
              <p className="brand-empty-text">
                Built-in themes are read-only. Duplicate one to workspace to change its colours, fonts, sizes or logo for this workspace.
              </p>
              {phone
                ? builtins
                : <p className="brand-hint">Duplicate a built-in theme from the sidebar to start.</p>}
              {duplicateError && <p className="brand-inline-error" role="alert">{duplicateError}</p>}
            </div>
          </div>
        </section>
      )
    } else {
      editor = (
        <ThemeEditor
          key={path}
          themeId={selectedTheme}
          path={path}
          state={state}
          update={update}
          provider={provider}
          files={files}
        />
      )
    }
  } else if (!selectedLayout || !path) {
    editor = (
      <EmptyEditor
        title="No layouts yet"
        text="Layouts are Typst files in layouts/<id>.typ. Add one to the workspace to open it here with a live sample preview."
      />
    )
  } else {
    editor = <LayoutEditor key={path} layoutId={selectedLayout} path={path} state={state} update={update} />
  }

  const pages = <PreviewPane container={preview.container} state={preview.state} title="Sample letter" />
  const back = (
    <Link className="button" to="/edit" search={{ ws: workspace }}>
      <span className="label-wide">Back to </span>Editor
    </Link>
  )

  return (
    <BrandFrame actions={back}>
      {phone ? (
        <div className="brand-mobile">
          <div className="brand-mobile-bar">
            <div className="picker">
              <label className="picker-label" htmlFor="brand-section-select">Section</label>
              <select
                id="brand-section-select"
                className="picker-select"
                value={effectiveTab}
                onChange={event => go(event.target.value as BrandTab)}
              >
                <option value="profiles">Profiles</option>
                <option value="themes">Themes</option>
                <option value="layouts">Layouts</option>
              </select>
            </div>
            <div className="picker">
              <label className="picker-label" htmlFor="brand-item-select">
                {effectiveTab === 'profiles' ? 'Profile' : effectiveTab === 'themes' ? 'Theme' : 'Layout'}
              </label>
              <select
                id="brand-item-select"
                className="picker-select"
                value={selectedId ?? ''}
                disabled={!selectedId}
                onChange={event => go(effectiveTab, event.target.value || undefined)}
              >
                {!selectedId && <option value="">None yet</option>}
                {effectiveTab === 'profiles' && profiles.map(profile => <option key={profile} value={profile}>{profile}</option>)}
                {effectiveTab === 'themes' && themes.map(theme => <option key={theme} value={theme}>{theme}</option>)}
                {effectiveTab === 'layouts' && layouts.map(layout => <option key={layout} value={layout}>{layout}</option>)}
              </select>
            </div>
          </div>
          <Tabs.Root className="phone-tabs" value={phoneTab} onValueChange={value => setPhoneTab(String(value))}>
            <Tabs.List className="tabs" aria-label="Brand view">
              <Tabs.Tab className="tab" value="edit">Edit</Tabs.Tab>
              <Tabs.Tab className="tab" value="preview">Preview</Tabs.Tab>
              <Tabs.Indicator className="tab-indicator" />
            </Tabs.List>
            <Tabs.Panel className="tab-panel brand-panel" value="edit" keepMounted>{editor}</Tabs.Panel>
            <Tabs.Panel className="tab-panel pane-preview" value="preview" keepMounted>{pages}</Tabs.Panel>
          </Tabs.Root>
        </div>
      ) : (
        <div className="brand-layout">
          <aside className="pane pane-files">{nav}</aside>
          {editor}
          <div className="pane pane-preview brand-preview">{pages}</div>
        </div>
      )}
      <StatusBar save={save} />
      <Dialog.Root open={newOpen} onOpenChange={changeDialog}>
        <Dialog.Portal>
          <Dialog.Backdrop className="dialog-backdrop" />
          <Dialog.Popup className="dialog dialog-narrow" aria-labelledby="new-profile-title">
            <Dialog.Title className="dialog-title" id="new-profile-title">New profile</Dialog.Title>
            <Dialog.Description className="dialog-text">
              Choose an id for the new profile. It is saved as profiles/&lt;id&gt;.json in {workspaceName}.
            </Dialog.Description>
            <form className="brand-dialog-form" onSubmit={event => void createProfile(event)}>
              <div className="field">
                <label className="field-label" htmlFor="new-profile-id">Profile id</label>
                <input
                  id="new-profile-id"
                  className="field-input"
                  type="text"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  placeholder="acme"
                  value={newId}
                  aria-invalid={newError ? true : undefined}
                  aria-describedby={newError ? 'new-profile-error' : 'new-profile-hint'}
                  onChange={event => {
                    setNewId(event.target.value)
                    if (newError) setNewError(undefined)
                  }}
                />
                <p className="field-help" id="new-profile-hint">Lowercase letters, numbers, hyphens and underscores.</p>
                {newError && <p className="field-error" id="new-profile-error" role="alert">{newError}</p>}
              </div>
              <div className="dialog-actions">
                <Dialog.Close className="button" type="button">Cancel</Dialog.Close>
                <button className="button" data-variant="primary" type="submit" disabled={creating}>
                  {creating ? 'Creating…' : 'Create profile'}
                </button>
              </div>
            </form>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </BrandFrame>
  )
}

function BuiltinThemes({ duplicating, onDuplicate }: {
  duplicating?: BuiltinThemeId
  onDuplicate: (id: BuiltinThemeId) => void
}) {
  return (
    <ul className="brand-list brand-builtins">
      {(Object.keys(BUILTIN_THEME_DEFINITIONS) as BuiltinThemeId[]).map(themeId => {
        const theme = BUILTIN_THEME_DEFINITIONS[themeId]
        return (
          <li key={themeId} className="brand-builtin">
            <span className="brand-builtin-name">{theme.name}</span>
            <button
              className="text-button brand-duplicate"
              type="button"
              disabled={duplicating !== undefined}
              aria-label={`Duplicate ${theme.name} to workspace`}
              onClick={() => onDuplicate(themeId)}
            >
              {duplicating === themeId ? 'Duplicating…' : 'Duplicate to workspace'}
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
