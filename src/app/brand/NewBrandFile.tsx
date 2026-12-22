import { Dialog } from '@base-ui/react/dialog'
import { useState, type FormEvent } from 'react'
import { BUILTIN_LAYOUT_IDS, BUILTIN_LAYOUTS, type BuiltinLayoutId } from '../../core/layouts'
import { writeText, type StorageProvider } from '../../core/storage'
import { DEFAULT_THEME, isBuiltinTheme } from '../../core/theme'
import { PlusIcon } from '../icons'
import { PickerSelect } from '../PickerSelect'
import { layoutPath, profilePath, sanitizeId, themePath } from './paths'
import { newProfileContent } from './profile'
import { serializeThemeJson } from './theme-form'
import { useT } from '../preferences'

const starters = BUILTIN_LAYOUT_IDS.map(value => ({
  value,
  label: value[0].toUpperCase() + value.slice(1),
}))
function germanKind(kind: 'layout' | 'theme' | 'profile', article = false) {
  if (kind === 'theme') return article ? 'das Design' : 'Design'
  if (kind === 'layout') return article ? 'das Layout' : 'Layout'
  return article ? 'das Profil' : 'Profil'
}
const kindNames = {
  theme: ['theme', 'Design'],
  layout: ['layout', 'Layout'],
  profile: ['profile', 'Profil'],
} as const

export function NewBrandFile({ kind, provider, onCreated }: {
  kind: 'layout' | 'theme' | 'profile'
  provider: StorageProvider
  onCreated: (id: string) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [starter, setStarter] = useState<BuiltinLayoutId>('letter')
  const [name, setName] = useState('')
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const id = sanitizeId(name)
  const path = { theme: themePath, layout: layoutPath, profile: profilePath }[kind](id)

  async function create(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    if (!path) return setError(t(`Enter a ${kindNames[kind][0]} name using letters or numbers.`, `Gib einen Namen für ${germanKind(kind, true)} ein (nur Buchstaben und Zahlen).`))
    if ((kind === 'theme' && isBuiltinTheme(id)) || (kind === 'layout' && Object.hasOwn(BUILTIN_LAYOUTS, id))) {
      return setError(t(`That name belongs to a built-in ${kindNames[kind][0]}. Choose a different name.`, `Dieser Name gehört zu einem mitgelieferten ${germanKind(kind)}. Wähle einen anderen Namen.`))
    }
    setSaving(true)
    try {
      const content = kind === 'theme'
        ? serializeThemeJson({ ...DEFAULT_THEME, name: name.trim() })
        : kind === 'profile' ? newProfileContent(id) : BUILTIN_LAYOUTS[starter].source
      const result = await writeText(provider, path, content, null)
      if (!result.ok) {
        setError(result.error.code === 'conflict'
          ? t(`${path} already exists. Choose a different name.`, `${path} existiert bereits. Wähle einen anderen Namen.`)
          : t(`Could not save this ${kindNames[kind][0]}. Check workspace write access.`, `${germanKind(kind, true).replace(/^d/, 'D')} konnte nicht gespeichert werden. Prüfe den Schreibzugriff auf den Arbeitsbereich.`))
        return
      }
      setOpen(false)
      onCreated(id)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={next => {
      if (saving) return
      if (next) {
        setName('')
        setError(undefined)
        setStarter('letter')
      }
      setOpen(next)
    }}>
      <Dialog.Trigger className="button files-new" data-variant="quiet" data-size="small"
        aria-label={t(`New ${kindNames[kind][0]}`, `Neu: ${kindNames[kind][1]}`)} title={t(`New ${kindNames[kind][0]}`, `Neu: ${kindNames[kind][1]}`)}>
        <PlusIcon /><span>{t('New', 'Neu')}</span>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="dialog dialog-narrow">
          <Dialog.Title className="dialog-title">{t(`New ${kindNames[kind][0]}`, `Neu: ${kindNames[kind][1]}`)}</Dialog.Title>
          <Dialog.Description className="dialog-text">
            {kind === 'theme' && t('Name your theme, then choose colours, fonts, margins and a logo in the editor.', 'Benenne dein Design und wähle dann im Editor Farben, Schriften, Seitenränder und ein Logo.')}
            {kind === 'layout' && t('Start with a built-in layout. Edit the Typst code and preview your changes side by side.', 'Starte mit einem mitgelieferten Layout. Bearbeite den Typst-Code und sieh dir Änderungen direkt daneben an.')}
            {kind === 'profile' && t('Choose a profile ID, then add your name, address and contact details in the editor.', 'Wähle eine Profil-ID und ergänze dann im Editor Name, Adresse und Kontaktdaten.')}
          </Dialog.Description>
          <form className="brand-dialog-form" onSubmit={event => void create(event)}>
            <div className="field">
              <label className="field-label" htmlFor={`${kind}-name`}>{ { theme: t('Theme name', 'Designname'), layout: t('Layout name', 'Layoutname'), profile: t('Profile id', 'Profil-ID') }[kind] }</label>
              <input id={`${kind}-name`} className="field-input" placeholder={kind === 'layout' ? t('Studio letter', 'Studio-Brief') : 'Studio'} value={name}
                aria-describedby={`${kind}-path`} required onChange={event => {
                  setName(event.target.value)
                  setError(undefined)
                }} />
              <p className="field-help" id={`${kind}-path`}>{path ?? t(`Saved in ${kind}s/ in this workspace`, `Gespeichert in ${kind === 'theme' ? 'themes' : kind === 'profile' ? 'profiles' : 'layouts'}/ in diesem Arbeitsbereich`)}</p>
            </div>
            {kind === 'layout' && <div className="picker">
              <label className="picker-label" htmlFor="layout-starter">{t('Start from', 'Vorlage')}</label>
              <PickerSelect<BuiltinLayoutId> id="layout-starter" items={starters} value={starter} onChange={setStarter} />
            </div>}
            {error && <p className="field-error" role="alert">{error}</p>}
            <div className="dialog-actions">
              <Dialog.Close className="button" type="button" disabled={saving}>{t('Cancel', 'Abbrechen')}</Dialog.Close>
              <button type="submit" className="button" data-variant="primary" disabled={saving}>{t(`Create ${kindNames[kind][0]}`, `${kindNames[kind][1]} erstellen`)}</button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
