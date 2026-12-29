import { Link } from '@tanstack/react-router'
import type { Extension } from '@codemirror/state'
import type { ReactNode } from 'react'
import type { BuiltinLayoutId } from '../../core-wasm'
import { CodeEditor } from '../editor/CodeEditor'
import { useT } from '../preferences'
import { BrandLoading, BrandMissing } from './BrandBits'
import type { BrandFileState } from './useBrandFile'

type T = ReturnType<typeof useT>

const noProblems: never[] = []
const ignore = () => {}

export function layoutLabel(id: BuiltinLayoutId, t: T): string {
  switch (id) {
    case 'plain': return t('Plain', 'Schlicht')
    case 'letter': return t('Letter', 'Brief')
    case 'proposal': return t('Proposal', 'Angebot')
    case 'agreement': return t('Agreement', 'Vereinbarung')
    case 'invoice': return t('Invoice', 'Rechnung')
  }
}

export function layoutDescription(id: BuiltinLayoutId, t: T): string {
  switch (id) {
    case 'plain': return t('Just your text with the theme’s fonts and margins. For notes, overviews and anything without a fixed form.', 'Nur dein Text mit Schriften und Rändern des Designs. Für Notizen, Übersichten und alles ohne feste Form.')
    case 'letter': return t('Letterhead with logo and sender address, the recipient block, date, an optional subject and the body.', 'Briefkopf mit Logo und Absenderadresse, Empfängerblock, Datum, optionalem Betreff und dem Text.')
    case 'proposal': return t('Title over an accent rule, “Prepared for” and date, the body with pricing tables and a signature line.', 'Titel über einer Akzentlinie, „Erstellt für“ und Datum, der Text mit Preistabellen und eine Unterschriftszeile.')
    case 'agreement': return t('Centred title, both parties side by side, the term, numbered sections and two signature lines.', 'Zentrierter Titel, beide Parteien nebeneinander, die Laufzeit, nummerierte Abschnitte und zwei Unterschriftszeilen.')
    case 'invoice': return t('Sender with VAT ID, number, invoice and service dates, due date, billing address, items with VAT rates, VAT totals per rate or reverse charge, payment terms and bank details.', 'Absender mit USt-IdNr., Nummer, Rechnungs- und Leistungsdatum, Fälligkeitsdatum, Rechnungsadresse, Positionen mit Steuersätzen, Steuerbeträge je Satz oder Reverse Charge, Zahlungsbedingungen und Bankverbindung.')
  }
}

/**
 * A read-only built-in theme, layout or starter template: what it is, a way
 * to copy it into the workspace, and optionally its source.
 */
export function BuiltinPanel({ label, title, reference, description, note, copyLabel, copying, error, onCopy, source, language, sourceLabel }: {
  label: string
  title: string
  /** How documents refer to it, such as `layout: letter`. */
  reference: string
  description: string
  note: string
  copyLabel: string
  copying: boolean
  error?: string
  onCopy: () => void
  source?: string
  language?: Extension
  sourceLabel?: string
}) {
  const t = useT()
  return (
    <section className="brand-editor-pane" aria-label={label}>
      <header className="brand-editor-head">
        <div className="brand-editor-title">
          <h2 className="pane-title">{title}</h2>
          <p className="brand-path">{reference}</p>
        </div>
        <span className="library-badge">{t('Built-in', 'Mitgeliefert')}</span>
      </header>
      <div className="library-intro">
        <p className="library-text">{description}</p>
        <p className="library-note">{note}</p>
        <div className="library-actions">
          <button className="button" data-variant="primary" type="button" disabled={copying} onClick={onCopy}>
            {copying ? t('Copying…', 'Wird kopiert…') : copyLabel}
          </button>
        </div>
        {error && <p className="field-error" role="alert">{error}</p>}
      </div>
      {source !== undefined && (
        <div className="brand-json library-source">
          <CodeEditor
            ariaLabel={sourceLabel}
            language={language}
            value={source}
            disabled
            problems={noProblems}
            placeholders={noProblems}
            onChange={ignore}
          />
        </div>
      )}
    </section>
  )
}

/** A workspace template: its Markdown is edited in the editor like any document, so this panel links there. */
export function TemplatePanel({ workspace, templateId, path, state, busy, error, onUse, menu }: {
  workspace: string
  templateId: string
  path: string
  state: BrandFileState
  busy: boolean
  error?: string
  onUse: () => void
  menu?: ReactNode
}) {
  const t = useT()
  const ready = state.status === 'ready' && state.path === path
  return (
    <section className="brand-editor-pane" aria-label={t('Template', 'Vorlage')}>
      <header className="brand-editor-head">
        <div className="brand-editor-title">
          <h2 className="pane-title">{templateId}</h2>
          <p className="brand-path">{path}</p>
        </div>
        {menu}
      </header>
      {!ready ? (
        <div className="brand-editor-body">
          {state.status === 'missing' && state.path === path
            ? <BrandMissing title={t('This template no longer exists', 'Diese Vorlage existiert nicht mehr')} path={path} />
            : <BrandLoading label={t('Opening template…', 'Vorlage wird geöffnet…')} />}
        </div>
      ) : (
        <>
          <div className="library-intro">
            <p className="library-text">
              {t('A template is reusable wording. A new document gets a full copy, so later edits to the template never change documents made from it.', 'Eine Vorlage ist wiederverwendbarer Text. Ein neues Dokument erhält eine vollständige Kopie, spätere Änderungen an der Vorlage ändern daraus erstellte Dokumente also nie.')}
            </p>
            <div className="library-actions">
              <button className="button" data-variant="primary" type="button" disabled={busy} onClick={onUse}>
                {t('New document from template', 'Neues Dokument aus Vorlage')}
              </button>
              <Link className="button" to="/edit" search={{ ws: workspace, doc: path }}>
                {t('Edit template', 'Vorlage bearbeiten')}
              </Link>
            </div>
            {error && <p className="field-error" role="alert">{error}</p>}
          </div>
          <div className="brand-json library-source">
            <CodeEditor
              ariaLabel={t('Template source', 'Vorlagen-Quelltext')}
              value={state.text}
              disabled
              problems={noProblems}
              placeholders={noProblems}
              onChange={ignore}
            />
          </div>
        </>
      )}
    </section>
  )
}
