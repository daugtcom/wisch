import { Dialog } from '@base-ui/react/dialog'
import { Menu } from '@base-ui/react/menu'
import { Link, useNavigate } from '@tanstack/react-router'
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { AGENTS_MD_PATH, agentsMdContent, writeAgentsMd } from '../core-wasm/agents'
import { renameDocumentHistory } from '../core-wasm/history'
import { moveDocument } from '../core-wasm/move'
import type { StorageProvider } from '../storage'
import type { WorkspaceFile } from '../core-wasm/workspace'
import { isFolderWorkspaceSupported, pickFolderWorkspace } from '../storage'
import {
  CheckIcon,
  ChevronDown,
  ChevronRight,
  DocumentIcon,
  FileIcon,
  FolderIcon,
  LayoutIcon,
  PlusIcon,
  ProfileIcon,
  SettingsIcon,
  TemplateIcon,
  ThemeIcon,
} from './icons'
import { addStarterTemplates, createFromTemplate, describe, readTemplate } from './documents'
import { templatesOf } from './TemplateMenu'
import { forgetDocument } from './recents'
import { useRecentFolders } from './useRecentFolders'
import { DocumentActions, DocumentContextMenu, DocumentMenu } from './DocumentActions'
import { FolderActions, FolderContextMenu, FolderMenu, useFolderActions } from './FolderActions'
import { useT } from './preferences'
import { WorkspaceStorage } from './workspace-storage'
import { BROWSER_WORKSPACE } from './workspaces'
import { LOCAL_UI } from '../storage/local-ui'

const RESERVED_FOLDERS = new Set(['profiles', 'themes', 'layouts', 'templates'])
const SHOW_SYSTEM_KEY = 'wisch:show-system-files'

function readShowSystem() {
  try { return window.localStorage.getItem(SHOW_SYSTEM_KEY) === 'true' } catch { return false }
}

function isSystemFile(file: WorkspaceFile) {
  return file.kind === 'profile' || file.kind === 'theme' || file.kind === 'layout' || file.kind === 'workspace-settings' || file.path === AGENTS_MD_PATH
}
interface FileDrag {
  dragging?: string
  target: string | null
  setTarget: (target: string | null) => void
  setDragging: (path?: string) => void
  canDrop: (folder: string) => boolean
  drop: (folder: string) => void
}

const FileDragContext = createContext<FileDrag>({ target: null, setTarget: () => {}, setDragging: () => {}, canDrop: () => false, drop: () => {} })

interface Folder {
  name: string
  path: string
  folders: Folder[]
  files: WorkspaceFile[]
}

function buildTree(files: readonly WorkspaceFile[], directories: readonly string[]): Folder {
  const root: Folder = { name: '', path: '', folders: [], files: [] }
  function folderAt(path: string): Folder {
    let folder = root
    let current = ''
    for (const part of path.split('/')) {
      if (!part) continue
      current = current ? `${current}/${part}` : part
      let next = folder.folders.find(child => child.name === part)
      if (!next) folder.folders.push(next = { name: part, path: current, folders: [], files: [] })
      folder = next
    }
    return folder
  }
  for (const directory of directories) folderAt(directory)
  for (const file of files) {
    if (file.kind === 'ignored') continue
    const parts = file.path.split('/')
    folderAt(parts.slice(0, -1).join('/')).files.push(file)
  }
  return root
}

interface FilesPaneProps {
  workspace: string
  workspaceName: string
  provider: StorageProvider
  files: readonly WorkspaceFile[]
  directories?: readonly string[]
  refresh?: () => Promise<void>
  current?: string
  onNewDocument: () => void
  /** Called after a document link is followed, so a phone drawer can close. */
  onOpen?: () => void
}

export function FilesPane(props: FilesPaneProps) {
  const { provider, workspace, current, files, directories = [], refresh = async () => {} } = props
  return (
    <FolderActions provider={provider} workspace={workspace} current={current} files={files} directories={directories} refresh={refresh}>
      <FilesPaneContent {...props} />
    </FolderActions>
  )
}

function FilesPaneContent({ workspace, workspaceName, provider, files, directories = [], refresh = async () => {}, current, onNewDocument, onOpen }: FilesPaneProps) {
  const t = useT()
  const storageScope = useContext(WorkspaceStorage)
  const navigate = useNavigate()
  const folderActions = useFolderActions()
  const [dragPath, setDragPath] = useState<string>()
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [dragError, setDragError] = useState<string>()
  const [showSystemFiles, setShowSystemFiles] = useState(readShowSystem)
  const visibleFiles = useMemo(() => showSystemFiles ? files : files.filter(file => !isSystemFile(file)), [files, showSystemFiles])
  const visibleDirectories = useMemo(() => showSystemFiles ? directories : directories.filter(directory => !['profiles', 'themes', 'layouts'].includes(directory.split('/')[0])), [directories, showSystemFiles])

  useEffect(() => {
    try { window.localStorage.setItem(SHOW_SYSTEM_KEY, String(showSystemFiles)) } catch { /* per-tab setting */ }
  }, [showSystemFiles])
  const tree = useMemo(() => buildTree(visibleFiles, visibleDirectories), [visibleFiles, visibleDirectories])
  const empty = !visibleFiles.some(file => file.kind !== 'ignored') && visibleDirectories.length === 0
  const [agentsOpen, setAgentsOpen] = useState(false)
  const [agentsMessage, setAgentsMessage] = useState('')


  const draggingFile = dragPath ? files.find(file => file.path === dragPath) : undefined
  function canDrop(folder: string) {
    if (!draggingFile) return false
    const parent = draggingFile.path.slice(0, Math.max(0, draggingFile.path.lastIndexOf('/')))
    if (folder === parent) return false
    if (draggingFile.kind === 'template') return folder === 'templates' || folder.startsWith('templates/')
    return folder === '' || !RESERVED_FOLDERS.has(folder.split('/')[0])
  }

  async function dropOn(folder: string) {
    const file = draggingFile
    setDragPath(undefined)
    setDropTarget(null)
    if (!file || !canDrop(folder)) return
    const target = folder ? `${folder}/${basename(file.path)}` : basename(file.path)
    setDragError(undefined)
    try {
      if (file.kind === 'template') {
        const source = await provider.read(file.path)
        if (!source.ok) throw new Error(describe(source.error.code))
        const written = await provider.write(target, source.value.bytes, null)
        if (!written.ok) throw new Error(written.error.code === 'conflict' ? t('That name is already in use.', 'Dieser Name wird bereits verwendet.') : describe(written.error.code))
        const deleted = await provider.delete(file.path, source.value.versionTag)
        if (!deleted.ok) {
          await provider.delete(target, written.value)
          throw new Error(describe(deleted.error.code))
        }
        await renameDocumentHistory(provider, file.path, target)
        forgetDocument(storageScope, file.path)
      } else {
        const result = await moveDocument(provider, file.path, target, { moveOwnMedia: false, updateReferences: true })
        if (!result.ok) throw new Error(result.error.code === 'target-exists' ? t('That name is already in use.', 'Dieser Name wird bereits verwendet.') : describe(result.error.code))
        forgetDocument(storageScope, file.path)
      }
      await refresh()
      if (current === file.path) await navigate({ to: '/edit', search: { ws: workspace, doc: target } })
    } catch (failure) {
      setDragError(failure instanceof Error ? failure.message : String(failure))
    }
  }

  const templates = useMemo(() => templatesOf(files), [files])

  async function newFromTemplate(file: { id: string; path: string }) {
    setDragError(undefined)
    try {
      const source = await readTemplate(provider, file.path)
      const doc = await createFromTemplate(provider, { id: file.id, source })
      await refresh()
      onOpen?.()
      await navigate({ to: '/edit', search: { ws: workspace, doc } })
    } catch (failure) {
      setDragError(failure instanceof Error ? failure.message : String(failure))
    }
  }

  async function addStarters() {
    setDragError(undefined)
    try {
      await addStarterTemplates(provider)
      await refresh()
    } catch (failure) {
      setDragError(failure instanceof Error ? failure.message : String(failure))
    }
  }

  async function setUpForAgents() {
    const content = await agentsMdContent()
    const result = await writeAgentsMd(provider, content)
    switch (result.status) {
      case 'written':
        setAgentsMessage(t('Wrote AGENTS.md to this folder. Coding agents can now read the Wisch format guide and inspect the workspace folders directly.', 'AGENTS.md wurde in diesen Ordner geschrieben. Programmier-Agenten können jetzt die Wisch-Formatbeschreibung lesen und die Ordner des Arbeitsbereichs direkt prüfen.'))
        break
      case 'updated':
        setAgentsMessage(t('Updated AGENTS.md to the current Wisch format guide.', 'AGENTS.md wurde auf die aktuelle Wisch-Formatbeschreibung aktualisiert.'))
        break
      case 'unchanged':
        setAgentsMessage(t('AGENTS.md already exists with the same content. Nothing changed.', 'AGENTS.md existiert bereits mit demselben Inhalt. Nichts wurde geändert.'))
        break
      case 'exists-different':
        setAgentsMessage(t('AGENTS.md already exists with different content. Wisch did not overwrite it; edit or remove the existing file first.', 'AGENTS.md existiert bereits mit anderem Inhalt. Wisch hat die Datei nicht überschrieben; bearbeite oder entferne sie zuerst.'))
        break
      case 'failed':
        setAgentsMessage(result.message)
        break
    }
    setAgentsOpen(true)
  }

  return (
    <>
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <nav
        className="files"
        aria-label={t('Files', 'Dateien')}
        data-drop-target={dropTarget === '' ? '' : undefined}
        onDragOver={event => {
          if (!draggingFile || draggingFile.kind === 'template' || !canDrop('')) return
          const target = event.target as HTMLElement
          if (target.closest('.folder-item') || target.closest('.files-head')) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          setDropTarget('')
        }}
        onDragLeave={event => {
          if (event.currentTarget.contains(event.relatedTarget as Node)) return
          setDropTarget(currentTarget => currentTarget === '' ? null : currentTarget)
        }}
        onDrop={event => {
          if (!draggingFile || draggingFile.kind === 'template' || !canDrop('')) return
          const target = event.target as HTMLElement
          if (target.closest('.folder-item') || target.closest('.files-head')) return
          event.preventDefault()
          void dropOn('')
        }}
      >
        <div
          className="files-head"
          data-drop-target={dropTarget === '' ? '' : undefined}
          onDragOver={event => {
            if (!draggingFile || draggingFile.kind === 'template' || !canDrop('')) return
            event.preventDefault()
            event.stopPropagation()
            event.dataTransfer.dropEffect = 'move'
            setDropTarget('')
          }}
          onDragLeave={event => {
            if (event.currentTarget.contains(event.relatedTarget as Node)) return
            setDropTarget(currentTarget => currentTarget === '' ? null : currentTarget)
          }}
          onDrop={event => {
            if (!canDrop('')) return
            event.preventDefault()
            event.stopPropagation()
            void dropOn('')
          }}
        >
          <WorkspaceMenu
            workspace={workspace}
            name={workspaceName}
            showSystemFiles={showSystemFiles}
            onShowSystemFilesChange={setShowSystemFiles}
            onSetUpForAgents={() => void setUpForAgents()}
          />
          <Menu.Root>
            <Menu.Trigger className="button files-new" data-variant="quiet" data-size="small" type="button" aria-label={t('New', 'Neu')} title={t('New', 'Neu')}>
              <PlusIcon /><span>{t('New', 'Neu')}</span>
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner className="positioner" sideOffset={4} align="start">
                <Menu.Popup className="menu">
                  <Menu.Item className="menu-item" onClick={onNewDocument}>{t('Document', 'Dokument')}</Menu.Item>
                  <Menu.SubmenuRoot>
                    <Menu.SubmenuTrigger className="menu-item menu-submenu-trigger">
                      {t('From template', 'Aus Vorlage')}<ChevronRight />
                    </Menu.SubmenuTrigger>
                    <Menu.Portal>
                      <Menu.Positioner className="positioner" sideOffset={2} alignOffset={-4}>
                        <Menu.Popup className="menu template-menu">
                          {templates.length > 0 ? templates.map(file => (
                            <Menu.Item key={file.path} className="menu-item" onClick={() => void newFromTemplate(file)}>{file.id}</Menu.Item>
                          )) : (
                            <>
                              <p className="menu-note">{t('No templates in this workspace yet.', 'Noch keine Vorlagen in diesem Arbeitsbereich.')}</p>
                              <Menu.Item className="menu-item" onClick={() => void addStarters()}>{t('Add starter templates', 'Startvorlagen hinzufügen')}</Menu.Item>
                            </>
                          )}
                          <Menu.Separator className="menu-separator" />
                          <Menu.Item className="menu-item" onClick={() => void navigate({ to: '/settings', search: { ws: workspace, tab: 'templates' } })}>
                            {t('Manage templates…', 'Vorlagen verwalten…')}
                          </Menu.Item>
                        </Menu.Popup>
                      </Menu.Positioner>
                    </Menu.Portal>
                  </Menu.SubmenuRoot>
                  <Menu.Item className="menu-item" onClick={() => folderActions.create()}>{t('New folder…', 'Neuer Ordner…')}</Menu.Item>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        </div>
        {dragError && <p className="files-drag-error" role="alert">{dragError}</p>}
        {empty ? (
          <p className="files-empty">{t('No files yet. Start a new document with the + button.', 'Noch keine Dateien. Starte mit + ein neues Dokument.')}</p>
        ) : (
          <DocumentActions provider={provider} workspace={workspace} current={current} folders={directories} onOpen={onOpen}>
            <FileDragContext.Provider value={{
              dragging: dragPath,
              target: dropTarget,
              setTarget: setDropTarget,
              setDragging: setDragPath,
              canDrop,
              drop: folder => { void dropOn(folder) },
            }}>
              <FolderList folder={tree} workspace={workspace} current={current} onOpen={onOpen} />
            </FileDragContext.Provider>
          </DocumentActions>
        )}
        <div className="files-settings">
          <Link className="rail-link" to="/settings" search={{ ws: workspace }}>
            <SettingsIcon />
            <span>{t('Settings', 'Einstellungen')}</span>
          </Link>
        </div>
      </nav>
      <Dialog.Root open={agentsOpen} onOpenChange={setAgentsOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="dialog-backdrop" />
          <Dialog.Popup className="dialog dialog-narrow" aria-labelledby="set-up-for-agents-title">
            <Dialog.Title className="dialog-title" id="set-up-for-agents-title">{t('Set up for agents', 'Für Agenten einrichten')}</Dialog.Title>
            <Dialog.Description className="dialog-text">{agentsMessage}</Dialog.Description>
            <div className="dialog-actions">
              <Dialog.Close className="button" data-variant="primary">{t('Close', 'Schließen')}</Dialog.Close>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}

function FolderList({ folder, workspace, current, onOpen }: {
  folder: Folder
  workspace: string
  current?: string
  onOpen?: () => void
}) {
  const t = useT()
  const drag = useContext(FileDragContext)
  return (
    <ul className="tree">
      {folder.folders.map(child => (
        <FolderRow key={child.path} folder={child} workspace={workspace} current={current} onOpen={onOpen} />
      ))}
      {folder.files.map(file => (
        <li key={file.path}>
          {file.kind === 'document' || file.kind === 'template' ? (
            <DocumentContextMenu path={file.path} kind={file.kind}>
              <Link
                className="tree-row file-row"
                to="/edit"
                search={{ ws: workspace, doc: file.path }}
                aria-current={file.path === current ? 'page' : undefined}
                onClick={onOpen}
                draggable
                onDragStart={event => {
                  event.dataTransfer.setData('text/plain', file.path)
                  event.dataTransfer.effectAllowed = 'move'
                  drag.setTarget(null)
                  drag.setDragging(file.path)
                }}
                onDragEnd={() => { drag.setDragging(undefined); drag.setTarget(null) }}
              >
                {file.kind === 'template' ? <TemplateIcon /> : <DocumentIcon />}
                <span className="tree-name">{basename(file.path)}</span>
              </Link>
              <DocumentMenu path={file.path} kind={file.kind} />
            </DocumentContextMenu>
          ) : file.kind === 'profile' || file.kind === 'layout' || file.kind === 'theme' ? (
            <Link
              className="tree-row file-row"
              to="/settings"
              search={{ ws: workspace, tab: `${file.kind}s`, id: file.id }}
              onClick={onOpen}
            >
              {file.kind === 'profile' ? <ProfileIcon /> : file.kind === 'theme' ? <ThemeIcon /> : <LayoutIcon />}
              <span className="tree-name">{basename(file.path)}</span>
            </Link>
          ) : (
            <span className="tree-row file-row" data-inert="" title={kindLabel(file, t)}>
              <FileIcon />
              <span className="tree-name">{basename(file.path)}</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

function FolderRow({ folder, workspace, current, onOpen }: {
  folder: Folder
  workspace: string
  current?: string
  onOpen?: () => void
}) {
  const [open, setOpen] = useState(true)
  const manageable = useFolderActions().manageable(folder.path)
  const drag = useContext(FileDragContext)
  const canDropHere = drag.dragging !== undefined && drag.canDrop(folder.path)
  const toggle = (
    <button className="tree-row" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? <ChevronDown /> : <ChevronRight />}
      <FolderKindIcon path={folder.path} />
      <span className="tree-name">{folder.name}</span>
    </button>
  )
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <li
      className="folder-item"
      data-drop-target={drag.target === folder.path ? '' : undefined}
      onDragOver={event => {
        if (!canDropHere) return
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'move'
        drag.setTarget(folder.path)
      }}
      onDragLeave={event => {
        if (event.currentTarget.contains(event.relatedTarget as Node)) return
        if (drag.target === folder.path) drag.setTarget(null)
      }}
      onDrop={event => {
        if (!canDropHere) return
        event.preventDefault()
        event.stopPropagation()
        drag.drop(folder.path)
      }}
    >
      {manageable ? (
        <FolderContextMenu path={folder.path}>
          {toggle}
          <FolderMenu path={folder.path} />
        </FolderContextMenu>
      ) : toggle}
      {open && <FolderList folder={folder} workspace={workspace} current={current} onOpen={onOpen} />}
    </li>
  )
}

/** Top-level reserved folders show what they hold; every other folder is a folder. */
function FolderKindIcon({ path }: { path: string }) {
  switch (path) {
    case 'templates': return <TemplateIcon />
    case 'profiles': return <ProfileIcon />
    case 'themes': return <ThemeIcon />
    case 'layouts': return <LayoutIcon />
    default: return <FolderIcon />
  }
}

function basename(path: string) {
  return path.slice(path.lastIndexOf('/') + 1)
}

function kindLabel(file: WorkspaceFile, t: ReturnType<typeof useT>) {
  switch (file.kind) {
    case 'workspace-settings': return t('Workspace defaults', 'Standardwerte des Arbeitsbereichs')
    case 'profile': return t('Profile', 'Profil')
    case 'theme': return t('Theme', 'Design')
    case 'layout': return t('Layout', 'Layout')
    case 'template': return t('Template', 'Vorlage')
    default: return t('File', 'Datei')
  }
}

/** Switches between this browser's workspace and folders opened before. */
function WorkspaceMenu({ workspace, name, showSystemFiles, onShowSystemFilesChange, onSetUpForAgents }: {
  workspace: string
  name: string
  showSystemFiles: boolean
  onShowSystemFilesChange: (show: boolean) => void
  onSetUpForAgents: () => void
}) {
  const t = useT()
  const navigate = useNavigate()
  const folders = [...useRecentFolders()]
  if (workspace !== BROWSER_WORKSPACE && !folders.some(item => item.workspace === workspace)) {
    folders.unshift({ kind: 'folder', workspace, workspaceName: name, openedAt: 0 })
  }

  async function openFolder() {
    const picked = await pickFolderWorkspace()
    if (!picked) return
    await navigate({ to: '/edit', search: { ws: picked.id } })
  }

  return (
    <Menu.Root>
      <Menu.Trigger className="workspace-trigger">
        <span className="workspace-name">{workspace === BROWSER_WORKSPACE && !LOCAL_UI ? t('This browser', 'Dieser Browser') : name}</span>
        <ChevronDown />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="positioner" sideOffset={6} align="start">
          <Menu.Popup className="menu">
            <Menu.RadioGroup
              value={workspace}
              onValueChange={value => navigate({ to: '/edit', search: { ws: String(value) } })}
            >
              <Menu.GroupLabel className="menu-label">{t('Workspaces', 'Arbeitsbereiche')}</Menu.GroupLabel>
              <Menu.RadioItem className="menu-item" value={BROWSER_WORKSPACE}>
                <Menu.RadioItemIndicator className="menu-check" keepMounted><CheckIcon /></Menu.RadioItemIndicator>
                {LOCAL_UI ? name : t('This browser', 'Dieser Browser')}
              </Menu.RadioItem>
              {folders.map(folder => (
                <Menu.RadioItem key={folder.workspace} className="menu-item" value={folder.workspace}>
                  <Menu.RadioItemIndicator className="menu-check" keepMounted><CheckIcon /></Menu.RadioItemIndicator>
                  {folder.workspaceName}
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
            <Menu.Separator className="menu-separator" />
            <Menu.Item
              className="menu-item"
              data-inset=""
              onClick={() => navigate({ to: '/settings', search: { ws: workspace } })}
            >
              {t('Settings…', 'Einstellungen…')}
            </Menu.Item>
            {isFolderWorkspaceSupported() && (
              <Menu.Item className="menu-item" data-inset="" onClick={() => void openFolder()}>{t('Open local folder…', 'Lokalen Ordner öffnen…')}</Menu.Item>
            )}
            {(LOCAL_UI || workspace !== BROWSER_WORKSPACE) && (
              <Menu.Item className="menu-item" data-inset="" onClick={onSetUpForAgents}>{t('Set up for agents', 'Für Agenten einrichten')}</Menu.Item>
            )}
            <Menu.Separator className="menu-separator" />
            <Menu.CheckboxItem
              className="menu-item menu-check-item"
              checked={showSystemFiles}
              onCheckedChange={checked => onShowSystemFilesChange(checked)}
            >
              <Menu.CheckboxItemIndicator className="menu-check" keepMounted><CheckIcon /></Menu.CheckboxItemIndicator>
              {t('Show system files', 'Systemdateien anzeigen')}
            </Menu.CheckboxItem>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
