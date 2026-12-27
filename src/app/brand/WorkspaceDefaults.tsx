import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { readText, type StorageProvider, type VersionTag } from '../../core/storage'
import type { WorkspaceFile } from '../../core-wasm/workspace'
import { allDocumentLanguages, useCustomDocumentLanguages } from '../document-languages'
import { pickerOptions } from '../fields-model'
import { PickerSelect } from '../PickerSelect'
import { useT } from '../preferences'
import { BrandLoading, BrandSection } from './BrandBits'

export interface DefaultValues {
  profile: string
  theme: string
  layout: string
  locale: string
  paper: 'a4' | 'letter'
}

const KEYS = ['profile', 'theme', 'layout', 'locale'] as const
const EMPTY: DefaultValues = { profile: '', theme: '', layout: '', locale: '', paper: 'a4' }

function valuesFrom(data: Record<string, unknown>): DefaultValues {
  return {
    profile: typeof data.profile === 'string' ? data.profile : '',
    theme: typeof data.theme === 'string' ? data.theme : '',
    layout: typeof data.layout === 'string' ? data.layout : '',
    locale: typeof data.locale === 'string' ? data.locale : '',
    paper: data.paper === 'letter' ? 'letter' : 'a4',
  }
}

function sameValues(a: DefaultValues, b: DefaultValues) {
  return KEYS.every(key => a[key] === b[key]) && a.paper === b.paper
}

export interface WorkspaceDefaultsState {
  /** Values shown in the form, including unsaved changes. */
  values: DefaultValues
  status: 'loading' | 'ready' | 'unreadable'
  dirty: boolean
  busy: boolean
  saved: boolean
  error?: string
  update: (key: keyof DefaultValues, value: string) => void
  save: () => Promise<void>
}

/**
 * The workspace defaults in `wisch.json`. Saving keeps keys Wisch does not edit
 * and refuses to overwrite a file that changed outside Wisch since it was read.
 */
export function useWorkspaceDefaults(provider: StorageProvider, refresh: () => Promise<void>): WorkspaceDefaultsState {
  const t = useT()
  const [values, setValues] = useState<DefaultValues>(EMPTY)
  const [stored, setStored] = useState<DefaultValues>(EMPTY)
  const [tag, setTag] = useState<VersionTag | null | undefined>(undefined)
  const [status, setStatus] = useState<WorkspaceDefaultsState['status']>('loading')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string>()

  useEffect(() => {
    let cancelled = false
    void readText(provider, 'wisch.json').then(result => {
      if (cancelled) return
      if (!result.ok) {
        if (result.error.code === 'not-found') {
          setTag(null)
          setStatus('ready')
          return
        }
        setError(result.error.code === 'permission-lost'
          ? t('Wisch lost access to this workspace.', 'Wisch hat keinen Zugriff mehr auf diesen Arbeitsbereich.')
          : t('The workspace settings could not be read.', 'Die Einstellungen des Arbeitsbereichs konnten nicht gelesen werden.'))
        setStatus('unreadable')
        return
      }
      try {
        const parsed: unknown = JSON.parse(result.value.text)
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object')
        const next = valuesFrom(parsed as Record<string, unknown>)
        setValues(next)
        setStored(next)
        setTag(result.value.versionTag)
        setStatus('ready')
      } catch {
        setError(t('wisch.json is not valid JSON. Fix the file before changing workspace defaults here.', 'wisch.json ist kein gültiges JSON. Korrigiere die Datei, bevor du hier Standardwerte änderst.'))
        setStatus('unreadable')
      }
    })
    return () => { cancelled = true }
  }, [provider, t])

  const update = useCallback((key: keyof DefaultValues, value: string) => {
    setValues(current => ({ ...current, [key]: value }))
    setError(undefined)
    setSaved(false)
  }, [])

  const save = useCallback(async () => {
    if (busy || status !== 'ready' || tag === undefined) return
    setBusy(true)
    setError(undefined)
    try {
      let existing: Record<string, unknown> = {}
      if (tag !== null) {
        const raw = await readText(provider, 'wisch.json')
        if (!raw.ok) throw new Error(t('The workspace settings could not be read.', 'Die Einstellungen des Arbeitsbereichs konnten nicht gelesen werden.'))
        const parsed: unknown = JSON.parse(raw.value.text)
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) existing = parsed as Record<string, unknown>
      }
      const next = { ...existing }
      for (const key of KEYS) {
        if (values[key] === '') delete next[key]
        else next[key] = values[key]
      }
      if (values.paper === 'letter') next.paper = 'letter'
      else if ('paper' in next) next.paper = 'a4'
      const bytes = new TextEncoder().encode(`${JSON.stringify(next, null, 2)}\n`)
      const written = await provider.write('wisch.json', bytes, tag)
      if (!written.ok) {
        if (written.error.code === 'conflict') {
          setTag(written.error.actualVersionTag)
          throw new Error(t('wisch.json changed outside Wisch. Review the values and save again.', 'wisch.json wurde außerhalb von Wisch geändert. Prüfe die Werte und speichere erneut.'))
        }
        throw new Error(written.error.code === 'permission-lost'
          ? t('Wisch lost access to this workspace.', 'Wisch hat keinen Zugriff mehr auf diesen Arbeitsbereich.')
          : t('The workspace settings could not be saved.', 'Die Einstellungen des Arbeitsbereichs konnten nicht gespeichert werden.'))
      }
      setTag(written.value)
      setStored(values)
      setSaved(true)
      await refresh()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }, [busy, status, tag, provider, values, refresh, t])

  return { values, status, dirty: !sameValues(values, stored), busy, saved, error, update, save }
}

/** Defaults for new and unstyled documents in this workspace, edited inline on the Settings page. */
export function WorkspaceDefaultsPanel({ defaults, files, workspaceName }: {
  defaults: WorkspaceDefaultsState
  files: readonly WorkspaceFile[]
  workspaceName: string
}) {
  const t = useT()
  const customLanguages = useCustomDocumentLanguages()
  const languages = useMemo(() => allDocumentLanguages(customLanguages), [customLanguages])
  const options = useMemo(() => pickerOptions(files), [files])
  const { values, status, dirty, busy, saved, error, update, save } = defaults

  const profileItems = [
    { value: '', label: t('No default', 'Kein Standard'), optionLabel: t('No default profile', 'Kein Standardprofil') },
    ...options.profiles.map(profile => ({ value: profile, label: profile })),
  ]
  const themeItems = [
    { value: '', label: t('Default', 'Standard'), optionLabel: t('Classic (built in)', 'Classic (mitgeliefert)') },
    ...options.themes.map(theme => ({ value: theme, label: theme })),
  ]
  const layoutItems = [
    { value: '', label: t('Default', 'Standard'), optionLabel: t('Plain (built in)', 'Plain (mitgeliefert)') },
    ...options.layouts.map(layout => ({ value: layout, label: layout })),
  ]
  const paperItems = [
    { value: 'a4', label: 'A4', optionLabel: 'A4 (210 × 297 mm)' },
    { value: 'letter', label: 'US Letter', optionLabel: t('US Letter (8.5 × 11 in)', 'US Letter (8,5 × 11 Zoll)') },
  ]
  const localeMissing = values.locale !== '' && !languages.some(language => language.tag.toLowerCase() === values.locale.toLowerCase())
  const localeItems = [
    { value: '', label: t('Browser', 'Browser'), optionLabel: t('Follow the browser language', 'Browser-Sprache verwenden') },
    ...languages.map(language => ({ value: language.tag, label: language.label })),
    ...(localeMissing ? [{ value: values.locale, label: `${values.locale} (${t('custom', 'eigene')})` }] : []),
  ]

  let body: ReactNode
  if (status === 'loading') {
    body = <BrandLoading label={t('Opening settings…', 'Einstellungen werden geöffnet…')} />
  } else {
    const disabled = status !== 'ready'
    body = (
      <form className="brand-form settings-defaults" onSubmit={event => { event.preventDefault(); void save() }}>
        <p className="brand-hint">
          {t('New documents start with these. A document can still pick its own in Fields. Stored in wisch.json.', 'Neue Dokumente beginnen damit. Ein Dokument kann in den Feldern trotzdem eigene Werte wählen. Gespeichert in wisch.json.')}
        </p>
        <BrandSection legend={t('Style', 'Gestaltung')}>
          <DefaultField id="workspace-profile" label={t('Default profile', 'Standardprofil')} help={t('Letterhead and sender details when a document names no profile.', 'Briefkopf und Absenderdaten, wenn ein Dokument kein Profil nennt.')}>
            <PickerSelect id="workspace-profile" aria-label={t('Default profile', 'Standardprofil')} value={values.profile} items={profileItems} disabled={disabled} onChange={value => update('profile', value)} />
          </DefaultField>
          <DefaultField id="workspace-theme" label={t('Default theme', 'Standarddesign')} help={t('Colours, type and logo when a document names no theme.', 'Farben, Schrift und Logo, wenn ein Dokument kein Design nennt.')}>
            <PickerSelect id="workspace-theme" aria-label={t('Default theme', 'Standarddesign')} value={values.theme} items={themeItems} disabled={disabled} onChange={value => update('theme', value)} />
          </DefaultField>
          <DefaultField id="workspace-layout" label={t('Default layout', 'Standardlayout')} help={t('Page structure for new and unstyled documents.', 'Seitenaufbau für neue und noch nicht gestaltete Dokumente.')}>
            <PickerSelect id="workspace-layout" aria-label={t('Default layout', 'Standardlayout')} value={values.layout} items={layoutItems} disabled={disabled} onChange={value => update('layout', value)} />
          </DefaultField>
        </BrandSection>
        <BrandSection legend={t('Paper', 'Papier')}>
          <DefaultField id="workspace-paper" label={t('Paper format', 'Papierformat')} help={t('Page size for every document in this workspace, in preview and PDF export. Built-in and workspace layouts use it automatically.', 'Seitengröße für alle Dokumente in diesem Arbeitsbereich, in Vorschau und PDF-Export. Mitgelieferte und eigene Layouts verwenden sie automatisch.')}>
            <PickerSelect id="workspace-paper" aria-label={t('Paper format', 'Papierformat')} value={values.paper} items={paperItems} disabled={disabled} onChange={value => update('paper', value)} />
          </DefaultField>
        </BrandSection>
        <BrandSection legend={t('Language', 'Sprache')}>
          <DefaultField id="workspace-locale" label={t('Default document language', 'Standard-Dokumentsprache')} help={t('Used for dates, numbers and currency in documents. Separate from the interface language.', 'Wird für Datum, Zahlen und Währung in Dokumenten verwendet. Unabhängig von der Oberflächensprache.')}>
            <PickerSelect id="workspace-locale" aria-label={t('Default document language', 'Standard-Dokumentsprache')} value={values.locale} items={localeItems} disabled={disabled} onChange={value => update('locale', value)} />
          </DefaultField>
        </BrandSection>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="settings-defaults-actions">
          <button className="button" data-variant="primary" type="submit" disabled={disabled || busy || !dirty}>
            {busy ? t('Saving…', 'Wird gespeichert…') : t('Save defaults', 'Standardwerte speichern')}
          </button>
          <span className="settings-defaults-status" role="status">
            {dirty ? t('Unsaved changes', 'Nicht gespeicherte Änderungen') : saved ? t('Defaults saved', 'Standardwerte gespeichert') : ''}
          </span>
        </div>
      </form>
    )
  }

  return (
    <section className="brand-editor-pane" aria-label={t('Workspace defaults', 'Standardwerte des Arbeitsbereichs')}>
      <header className="brand-editor-head">
        <div className="brand-editor-title">
          <h2 className="pane-title">{t('Workspace defaults', 'Standardwerte des Arbeitsbereichs')}</h2>
          <p className="brand-path">{workspaceName}, wisch.json</p>
        </div>
      </header>
      <div className="brand-editor-body">{body}</div>
    </section>
  )
}

function DefaultField({ id, label, help, children }: { id: string; label: string; help: string; children: ReactNode }) {
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>{label}</label>
      {children}
      <span className="field-help">{help}</span>
    </div>
  )
}
