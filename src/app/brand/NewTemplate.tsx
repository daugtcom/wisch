import { Dialog } from '@base-ui/react/dialog'
import { useState, type FormEvent } from 'react'
import { writeText, type StorageProvider } from '../../core/storage'
import { PlusIcon } from '../icons'
import { useT } from '../preferences'
import { sanitizeId } from './paths'

export function NewTemplate({ provider, onCreated }: {
  provider: StorageProvider
  onCreated: (id: string) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const id = sanitizeId(name)
  const path = id ? `templates/${id}.md` : null

  async function create(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    if (!path) return setError(t('Enter a template name using letters or numbers.', 'Gib einen Vorlagennamen mit Buchstaben oder Zahlen ein.'))
    setSaving(true)
    setError(undefined)
    try {
      const title = name.trim()
      const content = `---\ntitle: ${JSON.stringify(title)}\n---\n\n# ${title}\n\nWrite your reusable wording here.\n`
      const result = await writeText(provider, path, content, null)
      if (!result.ok) {
        setError(result.error.code === 'conflict'
          ? t(`${path} already exists. Choose a different name.`, `${path} existiert bereits. Wähle einen anderen Namen.`)
          : t('Could not save this template. Check workspace write access.', 'Die Vorlage konnte nicht gespeichert werden. Prüfe den Schreibzugriff auf den Arbeitsbereich.'))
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
      }
      setOpen(next)
    }}>
      <Dialog.Trigger className="button files-new" data-variant="quiet" data-size="small" aria-label={t('New template', 'Neue Vorlage')} title={t('New template', 'Neue Vorlage')}>
        <PlusIcon /><span>{t('New', 'Neu')}</span>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="dialog dialog-narrow">
          <Dialog.Title className="dialog-title">{t('New template', 'Neue Vorlage')}</Dialog.Title>
          <Dialog.Description className="dialog-text">
            {t('Name your template. It is saved as a Markdown file in templates/ and can be edited, duplicated or deleted like any other template.', 'Benenne deine Vorlage. Sie wird als Markdown-Datei in templates/ gespeichert und kann wie jede andere Vorlage bearbeitet, dupliziert oder gelöscht werden.')}
          </Dialog.Description>
          <form className="brand-dialog-form" onSubmit={event => void create(event)}>
            <div className="field">
              <label className="field-label" htmlFor="template-name">{t('Template name', 'Vorlagenname')}</label>
              <input id="template-name" className="field-input" placeholder={t('Offer letter', 'Angebotsschreiben')} autoComplete="off" value={name}
                aria-describedby="template-path" required onChange={event => { setName(event.target.value); setError(undefined) }} />
              <p className="field-help" id="template-path">{path ?? t('Saved in templates/ in this workspace', 'Gespeichert in templates/ in diesem Arbeitsbereich')}</p>
            </div>
            {error && <p className="field-error" role="alert">{error}</p>}
            <div className="dialog-actions">
              <Dialog.Close className="button" type="button" disabled={saving}>{t('Cancel', 'Abbrechen')}</Dialog.Close>
              <button type="submit" className="button" data-variant="primary" disabled={saving}>{t('Create template', 'Vorlage erstellen')}</button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
