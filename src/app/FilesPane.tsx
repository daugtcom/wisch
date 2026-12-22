import { Menu } from '@base-ui/react/menu'
import { Link, useNavigate } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import type { WorkspaceFile } from '../core/workspace'
import { CheckIcon, ChevronDown, ChevronRight, FileIcon, PlusIcon } from './icons'
import { readRecents, remember } from './recents'
import { BROWSER_WORKSPACE, canOpenFolders, pickFolder } from './workspaces'

interface Folder {
  name: string
  path: string
  folders: Folder[]
  files: WorkspaceFile[]
}

function buildTree(files: readonly WorkspaceFile[]): Folder {
  const root: Folder = { name: '', path: '', folders: [], files: [] }
  for (const file of files) {
    if (file.kind === 'ignored') continue
    const parts = file.path.split('/')
    let folder = root
    for (const part of parts.slice(0, -1)) {
      const path = folder.path ? `${folder.path}/${part}` : part
      let next = folder.folders.find(child => child.name === part)
      if (!next) folder.folders.push(next = { name: part, path, folders: [], files: [] })
      folder = next
    }
    folder.files.push(file)
  }
  return root
}

export function FilesPane({ workspace, workspaceName, files, current, onNewDocument, onOpen }: {
  workspace: string
  workspaceName: string
  files: readonly WorkspaceFile[]
  current?: string
  onNewDocument: () => void
  /** Called after a document link is followed, so a phone drawer can close. */
  onOpen?: () => void
}) {
  const tree = useMemo(() => buildTree(files), [files])
  const empty = !files.some(file => file.kind !== 'ignored')
  return (
    <nav className="files" aria-label="Files">
      <div className="files-head">
        <WorkspaceMenu workspace={workspace} name={workspaceName} />
        <button className="icon-button" type="button" onClick={onNewDocument} aria-label="New document" title="New document">
          <PlusIcon />
        </button>
      </div>
      {empty ? (
        <p className="files-empty">No files yet. Start a new document with the + button.</p>
      ) : (
        <FolderList folder={tree} workspace={workspace} current={current} onOpen={onOpen} />
      )}
    </nav>
  )
}

function FolderList({ folder, workspace, current, onOpen }: {
  folder: Folder
  workspace: string
  current?: string
  onOpen?: () => void
}) {
  return (
    <ul className="tree">
      {folder.folders.map(child => (
        <FolderRow key={child.path} folder={child} workspace={workspace} current={current} onOpen={onOpen} />
      ))}
      {folder.files.map(file => (
        <li key={file.path}>
          {file.kind === 'document' ? (
            <Link
              className="tree-row"
              to="/edit"
              search={{ ws: workspace, doc: file.path }}
              aria-current={file.path === current ? 'page' : undefined}
              onClick={onOpen}
            >
              <FileIcon />
              <span className="tree-name">{basename(file.path)}</span>
            </Link>
          ) : (
            <span className="tree-row" data-inert="" title={kindLabel(file)}>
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
  return (
    <li>
      <button className="tree-row" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown /> : <ChevronRight />}
        <span className="tree-name">{folder.name}</span>
      </button>
      {open && <FolderList folder={folder} workspace={workspace} current={current} onOpen={onOpen} />}
    </li>
  )
}

function basename(path: string) {
  return path.slice(path.lastIndexOf('/') + 1)
}

function kindLabel(file: WorkspaceFile) {
  switch (file.kind) {
    case 'workspace-settings': return 'Workspace defaults'
    case 'profile': return 'Profile'
    case 'theme': return 'Theme'
    case 'layout': return 'Layout'
    case 'template': return 'Template'
    default: return 'File'
  }
}

/** Switches between this browser's workspace and folders opened before. */
function WorkspaceMenu({ workspace, name }: { workspace: string; name: string }) {
  const navigate = useNavigate()
  const folders = readRecents().filter(item => item.kind === 'folder')
  if (workspace !== BROWSER_WORKSPACE && !folders.some(item => item.workspace === workspace)) {
    folders.unshift({ kind: 'folder', workspace, workspaceName: name, openedAt: Date.now() })
  }

  async function openFolder() {
    const picked = await pickFolder()
    if (!picked) return
    remember({ kind: 'folder', workspace: picked.id, workspaceName: picked.name, openedAt: Date.now() })
    await navigate({ to: '/edit', search: { ws: picked.id } })
  }

  return (
    <Menu.Root>
      <Menu.Trigger className="workspace-trigger">
        <span className="workspace-name">{name}</span>
        <ChevronDown />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="positioner" sideOffset={6} align="start">
          <Menu.Popup className="menu">
            <Menu.RadioGroup
              value={workspace}
              onValueChange={value => navigate({ to: '/edit', search: { ws: String(value) } })}
            >
              <Menu.GroupLabel className="menu-label">Workspaces</Menu.GroupLabel>
              <Menu.RadioItem className="menu-item" value={BROWSER_WORKSPACE}>
                <Menu.RadioItemIndicator className="menu-check" keepMounted><CheckIcon /></Menu.RadioItemIndicator>
                This browser
              </Menu.RadioItem>
              {folders.map(folder => (
                <Menu.RadioItem key={folder.workspace} className="menu-item" value={folder.workspace}>
                  <Menu.RadioItemIndicator className="menu-check" keepMounted><CheckIcon /></Menu.RadioItemIndicator>
                  {folder.workspaceName}
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
            {canOpenFolders() && (
              <Menu.Item className="menu-item" data-inset="" onClick={() => void openFolder()}>Open folder…</Menu.Item>
            )}
            <Menu.Separator className="menu-separator" />
            <Menu.Item className="menu-item" data-inset="" onClick={() => navigate({ to: '/start' })}>Start screen</Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
