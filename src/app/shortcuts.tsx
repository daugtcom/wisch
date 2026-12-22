import { Dialog } from '@base-ui/react/dialog'
import { useNavigate } from '@tanstack/react-router'
import { useHotkey, useHotkeyRegistrations, useHotkeys, useFormatForDisplay } from '@tanstack/react-hotkeys'
import { useSyncExternalStore } from 'react'
import { BROWSER_WORKSPACE } from './workspaces'
import { useT } from './preferences'
import './styles/shortcuts.css'

let open = false
const listeners = new Set<() => void>()

export function openShortcuts() {
  open = true
  for (const listener of listeners) listener()
}

export function closeShortcuts() {
  open = false
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useShortcutsOpen() {
  return useSyncExternalStore(subscribe, () => open, () => false)
}

/** Opens the preferences side sheet from anywhere, including keyboard shortcuts. */
export function requestPreferences() {
  window.dispatchEvent(new CustomEvent('wisch:open-preferences'))
}

function currentWorkspace() {
  return new URLSearchParams(window.location.search).get('ws') || BROWSER_WORKSPACE
}

/** Registers app-wide shortcuts and hosts the keyboard shortcut reference dialog. */
export function ShortcutHost() {
  const t = useT()
  const navigate = useNavigate()
  const showing = useShortcutsOpen()

  useHotkeys([
    {
      hotkey: 'Mod+,',
      callback: () => { void navigate({ to: '/settings', search: { ws: currentWorkspace() } }) },
      options: { meta: { group: t('General', 'Allgemein'), name: t('Open settings', 'Einstellungen öffnen') }, preventDefault: true, stopPropagation: true },
    },
    {
      hotkey: 'Mod+Alt+,',
      callback: requestPreferences,
      options: { meta: { group: t('General', 'Allgemein'), name: t('Open preferences', 'Präferenzen öffnen') }, preventDefault: true, stopPropagation: true },
    },
    {
      hotkey: '?',
      callback: openShortcuts,
      options: { meta: { group: t('General', 'Allgemein'), name: t('Show keyboard shortcuts', 'Tastenkürzel anzeigen') }, preventDefault: true },
    },
    {
      hotkey: 'Mod+/',
      callback: openShortcuts,
      options: { meta: { group: t('General', 'Allgemein'), name: t('Show keyboard shortcuts', 'Tastenkürzel anzeigen') }, preventDefault: true, stopPropagation: true },
    },
  ])

  return (
    <Dialog.Root open={showing} onOpenChange={next => { if (!next) closeShortcuts() }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="dialog dialog-shortcuts" aria-labelledby="shortcuts-title">
          <Dialog.Title className="dialog-title" id="shortcuts-title">{t('Keyboard shortcuts', 'Tastenkürzel')}</Dialog.Title>
          <Dialog.Description className="dialog-text">
            {t('Shortcuts available on this screen. On macOS use ⌘ where other systems use Ctrl.', 'Kürzel, die auf diesem Bildschirm verfügbar sind. Unter macOS entspricht ⌘ der Strg-Taste.')}
          </Dialog.Description>
          <ShortcutList />
          <div className="dialog-actions">
            <Dialog.Close className="button" type="button">{t('Close', 'Schließen')}</Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function ShortcutList() {
  const t = useT()
  const format = useFormatForDisplay()
  const registrations = useHotkeyRegistrations()
  const items = registrations
    .filter(registration => registration.options.enabled !== false && registration.options.meta?.name)
    .map(registration => ({
      id: registration.id,
      group: registration.options.meta?.group ?? t('General', 'Allgemein'),
      name: registration.options.meta?.name ?? '',
      keys: format(registration.hotkey as never),
    }))
    .filter(item => item.keys)

  if (items.length === 0) return <p className="dialog-hint">{t('No shortcuts on this screen.', 'Auf diesem Bildschirm gibt es keine Kürzel.')}</p>
  const groups = [...new Set(items.map(item => item.group))]
  return (
    <div className="shortcut-groups">
      {groups.map(group => (
        <section key={group} className="shortcut-group">
          <h3>{group}</h3>
          <ul>
            {items.filter(item => item.group === group).map(item => (
              <li key={item.id}>
                <span>{item.name}</span>
                <kbd>{item.keys}</kbd>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

/** Utility for pages that need to register one shortcut with a localized name. */
export function useNamedHotkey(hotkey: string | null | undefined, name: string, group: string, callback: () => void, options?: { enabled?: boolean; preventDefault?: boolean }) {
  useHotkey(hotkey as never, callback, {
    enabled: options?.enabled ?? true,
    preventDefault: options?.preventDefault ?? true,
    stopPropagation: true,
    meta: { name, group },
  } as never)
}
