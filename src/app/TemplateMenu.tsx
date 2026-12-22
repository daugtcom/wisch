import { Menu } from '@base-ui/react/menu'
import type { WorkspaceFile } from '../core/workspace'
import { BUNDLED_TEMPLATES } from './documents'
import { ChevronDown } from './icons'

export type TemplateChoice =
  | { kind: 'bundled'; id: string; source: string }
  | { kind: 'workspace'; id: string; path: string }

/** "New from template": the workspace's own templates first, then the ones Wisch ships. */
export function TemplateMenu({ files, onChoose, disabled }: {
  files: readonly WorkspaceFile[]
  onChoose: (choice: TemplateChoice) => void
  disabled?: boolean
}) {
  const own = files.filter((file): file is Extract<WorkspaceFile, { kind: 'template' }> => file.kind === 'template')
  return (
    <Menu.Root>
      <Menu.Trigger className="button" disabled={disabled}>
        New from template <ChevronDown />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="positioner" sideOffset={6} align="start">
          <Menu.Popup className="menu">
            {own.length > 0 && (
              <Menu.Group>
                <Menu.GroupLabel className="menu-label">In this workspace</Menu.GroupLabel>
                {own.map(file => (
                  <Menu.Item
                    key={file.path}
                    className="menu-item"
                    onClick={() => onChoose({ kind: 'workspace', id: file.id, path: file.path })}
                  >
                    {file.id}
                  </Menu.Item>
                ))}
              </Menu.Group>
            )}
            <Menu.Group>
              <Menu.GroupLabel className="menu-label">Built in</Menu.GroupLabel>
              {BUNDLED_TEMPLATES.map(template => (
                <Menu.Item
                  key={template.id}
                  className="menu-item"
                  onClick={() => onChoose({ kind: 'bundled', id: template.id, source: template.source })}
                >
                  {template.label}
                </Menu.Item>
              ))}
            </Menu.Group>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
