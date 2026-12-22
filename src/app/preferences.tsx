import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Link } from '@tanstack/react-router'
import { useWorkspace } from './useWorkspace'
import { translationsEs, translationsFr, translationsIt, type ExtraLanguage } from './translations-extra'
import { BROWSER_WORKSPACE } from './workspaces'
import { PickerSelect } from './PickerSelect'
import './styles/preferences.css'

export type Language = 'en' | 'de' | ExtraLanguage
const LANGUAGES: readonly { value: Language; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'de', label: 'Deutsch' },
  { value: 'fr', label: 'Français' },
  { value: 'es', label: 'Español' },
  { value: 'it', label: 'Italiano' },
]
export type Appearance = 'system' | 'light' | 'dark'
export interface Preferences { language: Language; appearance: Appearance; darkPdf: boolean }

const KEY = 'wisch:preferences'
const listeners = new Set<() => void>()
let current: Preferences = read()

function read(): Preferences {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Preferences>
    return {
      language: LANGUAGES.some(entry => entry.value === value.language) ? value.language as Language : 'en',
      appearance: value.appearance === 'light' || value.appearance === 'dark' ? value.appearance : 'system',
      darkPdf: value.darkPdf === true,
    }
  } catch {
    return { language: 'en', appearance: 'system', darkPdf: false }
  }
}

export function updatePreferences(patch: Partial<Preferences>) {
  current = { ...current, ...patch }
  try { localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* Private mode: preferences apply to this tab only. */ }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const external = () => {
    current = read()
    listener()
  }
  window.addEventListener('storage', external)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', external)
  }
}

export function usePreferences() {
  return useSyncExternalStore(subscribe, () => current, () => current)
}

function subscribeMedia(callback: () => void) {
  const media = matchMedia('(prefers-color-scheme: dark)')
  media.addEventListener('change', callback)
  return () => media.removeEventListener('change', callback)
}

/** Resolves the stored appearance to the theme in effect right now. */
export function useResolvedAppearance(): 'light' | 'dark' {
  const { appearance } = usePreferences()
  const system = useSyncExternalStore(subscribeMedia, () => matchMedia('(prefers-color-scheme: dark)').matches, () => false)
  return appearance === 'system' ? (system ? 'dark' : 'light') : appearance
}

export function useDarkMode() {
  return useResolvedAppearance() === 'dark'
}

/** Applies theme and document language; call once at the app root. */
export function useApplyPreferences() {
  const preferences = usePreferences()
  const theme = useResolvedAppearance()
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.lang = preferences.language
    document.documentElement.style.colorScheme = theme
  }, [preferences.language, theme])
  return preferences
}

/** Text helper with English as base, German inline, and extra languages looked up by English text. */
export function useT() {
  const language = useSyncExternalStore(subscribe, () => current.language, () => 'en' as Language)
  return useCallback((english: string, german: string) => {
    if (language === 'de') return german
    if (language === 'fr') return translationsFr[english] ?? english
    if (language === 'es') return translationsEs[english] ?? english
    if (language === 'it') return translationsIt[english] ?? english
    return english
  }, [language])
}

/** Settings are stored per browser and apply immediately across screens. */
export function Preferences({ compact = false, workspace = BROWSER_WORKSPACE }: { compact?: boolean; workspace?: string }) {
  const t = useT()
  const { language, appearance, darkPdf } = usePreferences()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const listener = () => setOpen(true)
    window.addEventListener('wisch:open-preferences', listener)
    return () => window.removeEventListener('wisch:open-preferences', listener)
  }, [])
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger className={compact ? 'preferences-trigger' : 'button preferences-trigger'} data-compact={compact ? '' : undefined} aria-label={t('Preferences', 'Präferenzen')} title={t('Preferences', 'Präferenzen')}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
          <path d="M2.5 4.5h6m3 0h2M2.5 8h2m3 0h6M2.5 11.5h5m3 0h3" />
          <circle cx="10" cy="4.5" r="1.5" /><circle cx="6" cy="8" r="1.5" /><circle cx="9" cy="11.5" r="1.5" />
        </svg>
        <span className="preferences-trigger-label">{t('Preferences', 'Präferenzen')}</span>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="preferences-sheet" aria-labelledby="preferences-title">
          <header className="preferences-head">
            <div>
              <p className="preferences-kicker">{t('This browser', 'Dieser Browser')}</p>
              <Dialog.Title className="preferences-title" id="preferences-title">{t('Preferences', 'Präferenzen')}</Dialog.Title>
            </div>
            <Dialog.Close className="button" type="button">{t('Done', 'Fertig')}</Dialog.Close>
          </header>
          <div className="preferences-body">
            <section className="preferences-section">
              <h2>{t('Appearance', 'Darstellung')}</h2>
              <div className="preference-options" role="radiogroup" aria-label={t('Appearance', 'Darstellung')}>
                {([
                  ['system', t('System', 'System'), t('Follow your device', 'Wie das Gerät')],
                  ['light', t('Light', 'Hell'), t('Paper on a sunlit desk', 'Papier auf hellem Tisch')],
                  ['dark', t('Dark', 'Dunkel'), t('A quiet evening desk', 'Ruhiger Abendtisch')],
                ] as const).map(([value, label, note]) => (
                  <button key={value} type="button" role="radio" aria-checked={appearance === value}
                    className="preference-option" aria-label={label} onClick={() => updatePreferences({ appearance: value })}>
                    <span className={`preference-swatch preference-swatch-${value}`} aria-hidden="true" />
                    <span><strong>{label}</strong><small>{note}</small></span>
                  </button>
                ))}
              </div>
              <div className="preference-switch-row">
                <span>
                  <strong>{t('Dark PDF preview', 'Dunkle PDF-Vorschau')}</strong>
                  <small>{t('Invert paper in dark mode. The exported PDF stays unchanged.', 'Papier im dunklen Modus invertieren. Das exportierte PDF bleibt unverändert.')}</small>
                </span>
                <button
                  type="button"
                  role="switch"
                  className="preference-switch"
                  aria-checked={darkPdf}
                  aria-label={t('Dark PDF preview', 'Dunkle PDF-Vorschau')}
                  onClick={() => updatePreferences({ darkPdf: !darkPdf })}
                >
                  <span className="preference-switch-thumb" />
                </button>
              </div>
            </section>
            <section className="preferences-section preferences-language">
              <div>
                <h2>{t('Language', 'Sprache')}</h2>
                <p className="preferences-note">{t('Interface language. Document content is never translated.', 'Sprache der Oberfläche. Dokumentinhalte werden nicht übersetzt.')}</p>
              </div>
              <PickerSelect<Language> aria-label={t('Language', 'Sprache')} value={language}
                onChange={value => updatePreferences({ language: value })}
                items={[...LANGUAGES]} />
            </section>
            <section className="preferences-section preferences-brand">
              <div>
                <h2>{t('Workspace settings', 'Arbeitsbereich')}</h2>
                <p className="preferences-note">{t('Workspace defaults, profiles, themes and layouts.', 'Standardwerte, Profile, Designs und Layouts des Arbeitsbereichs.')}</p>
              </div>
              <Link className="button" data-size="small" to="/settings" search={{ ws: workspace }} onClick={() => setOpen(false)}>
                {t('Open settings', 'Einstellungen öffnen')}
              </Link>
            </section>
            {open && <StorageOverview />}
          </div>
          <footer className="preferences-foot">
            {t('Local-first. No account. Everything stays on this device.', 'Lokal zuerst. Kein Konto. Alles bleibt auf diesem Gerät.')}
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function bytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) return '0 KB'
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024)).toLocaleString()} KB`
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toLocaleString(undefined, { maximumFractionDigits: 1 })} MB`
  return `${(value / 1024 ** 3).toLocaleString(undefined, { maximumFractionDigits: 2 })} GB`
}

function StorageOverview() {
  const t = useT()
  const workspace = useWorkspace(BROWSER_WORKSPACE)
  const [estimate, setEstimate] = useState<{ usage: number; quota: number }>()
  const [persisted, setPersisted] = useState<boolean>()
  const [persistDenied, setPersistDenied] = useState(false)
  const [requesting, setRequesting] = useState(false)
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    let cancelled = false
    const storage = typeof navigator === 'undefined' ? undefined : navigator.storage
    void storage?.estimate?.().then(value => {
      if (!cancelled) setEstimate({ usage: value.usage ?? 0, quota: value.quota ?? 0 })
    })
    void storage?.persisted?.().then(value => { if (!cancelled) setPersisted(value) })
    return () => { cancelled = true }
  }, [refresh])

  const files = workspace.status === 'ready' || workspace.status === 'private' ? workspace.files : []
  const documents = files.filter(file => file.kind === 'document').length
  const other = files.filter(file => file.kind !== 'document' && file.kind !== 'ignored').length
  const privateWindow = workspace.status === 'private'

  async function askToPersist() {
    setRequesting(true)
    setPersistDenied(false)
    try {
      const granted = await navigator.storage?.persist?.()
      setPersisted(Boolean(granted))
      setPersistDenied(!granted)
      if (granted) setRefresh(value => value + 1)
    } catch {
      setPersistDenied(true)
    } finally {
      setRequesting(false)
    }
  }

  return (
    <section className="preferences-section preferences-storage">
      <div className="preferences-storage-head">
        <h2>{t('Storage', 'Speicher')}</h2>
        {estimate && <span className="preferences-badge">{t('Local', 'Lokal')}</span>}
      </div>
      <p className="preferences-note">
        {t('Documents, versions and the PDF engine cache live in this browser. Folder workspaces stay in the folder you chose.', 'Dokumente, Versionen und der Zwischenspeicher der PDF-Engine liegen in diesem Browser. Ordner-Arbeitsbereiche bleiben in dem Ordner, den du gewählt hast.')}
      </p>
      <div className="storage-ledger">
        <div>
          <span>{t('This browser', 'Dieser Browser')}</span>
          <strong>{privateWindow ? t('Not saved', 'Nicht gespeichert') : `${documents} ${documents === 1 ? t('document', 'Dokument') : t('documents', 'Dokumente')}`}</strong>
        </div>
        <div>
          <span>{t('Themes, layouts & templates', 'Designs, Layouts & Vorlagen')}</span>
          <strong>{other}</strong>
        </div>
        {estimate && (
          <div>
            <span>{t('Used of available space', 'Belegt von verfügbarem Platz')}</span>
            <strong>{bytes(estimate.usage)} <small>/ {bytes(estimate.quota)}</small></strong>
          </div>
        )}
      </div>
      {estimate && estimate.quota > 0 && (
        <div className="storage-meter" aria-hidden="true">
          <span style={{ width: `${Math.max(1, Math.min(100, estimate.usage / estimate.quota * 100))}%` }} />
        </div>
      )}
      {persisted !== undefined && 'persist' in navigator.storage && (
        <div className="preferences-storage-protect">
          <p className="preferences-storage-foot">
            <span>{persisted
              ? t('Protected from automatic browser cleanup.', 'Vor automatischem Aufräumen durch den Browser geschützt.')
              : t('Browsers may clear local data when space runs low. Protect files asks the browser to keep Wisch’s documents and history until you delete them.', 'Bei knappem Speicher dürfen Browser lokale Daten löschen. „Dateien schützen“ bittet den Browser, Dokumente und Verlauf von Wisch zu behalten, bis du sie löschst.')}</span>
            {!persisted && (
              <button type="button" className="button" data-size="small" disabled={requesting} onClick={() => void askToPersist()}>
                {requesting ? t('Asking…', 'Wird angefragt…') : t('Protect files', 'Dateien schützen')}
              </button>
            )}
          </p>
          {persistDenied && (
            <p className="preferences-storage-result" role="status">
              {t('The browser declined to protect storage. Files stay local but may be cleared if space runs low.', 'Der Browser wollte den Speicher nicht schützen. Die Dateien bleiben lokal, können aber bei knappem Speicher gelöscht werden.')}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
