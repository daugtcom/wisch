import { Menu } from '@base-ui/react/menu'
import { useNavigate } from '@tanstack/react-router'
import type { WorkspaceFile } from '../core-wasm/workspace'
import { ChevronDown } from './icons'
import { useT } from './preferences'

export interface TemplateChoice { id: string; path: string }

type TemplateFile = Extract<WorkspaceFile, { kind: 'template' }>

export function templatesOf(files: readonly WorkspaceFile[]): TemplateFile[] {
  return files
    .filter((file): file is TemplateFile => file.kind === 'template')
    .sort((a, b) => a.id.localeCompare(b.id))
}

/**
 * "New from template": the workspace's own `templates/`, and nothing else.
 * Starter templates are added to `templates/` first, so every entry here is a
 * file the user can edit, rename or delete.
 */
export function TemplateMenu({ workspace, files, onChoose, onAddStarters, disabled }: {
  workspace: string
  files: readonly WorkspaceFile[]
  onChoose: (choice: TemplateChoice) => void
  onAddStarters: () => void
  disabled?: boolean
}) {
  const t = useT()
  const navigate = useNavigate()
  const own = templatesOf(files)
  return (
    <Menu.Root>
      <Menu.Trigger className="button" disabled={disabled}>
        {t('New from template', 'Neu aus Vorlage')} <ChevronDown />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="positioner" sideOffset={6} align="start">
          <Menu.Popup className="menu template-menu">
            {own.length > 0 ? (
              own.map(file => (
                <Menu.Item key={file.path} className="menu-item" onClick={() => onChoose({ id: file.id, path: file.path })}>
                  {file.id}
                </Menu.Item>
              ))
            ) : (
              <>
                <p className="menu-note">{t('No templates in this workspace yet.', 'Noch keine Vorlagen in diesem Arbeitsbereich.')}</p>
                <Menu.Item className="menu-item" onClick={onAddStarters}>
                  {t('Add starter templates', 'Startvorlagen hinzufügen')}
                </Menu.Item>
              </>
            )}
            <Menu.Separator className="menu-separator" />
            <Menu.Item
              className="menu-item"
              onClick={() => void navigate({ to: '/settings', search: { ws: workspace, tab: 'templates' } })}
            >
              {t('Manage templates…', 'Vorlagen verwalten…')}
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
