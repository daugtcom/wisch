import { useId, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { json } from '@codemirror/lang-json'
import { CodeEditor } from '../editor/CodeEditor'
import { PlusIcon } from '../icons'
import { PickerSelect } from '../PickerSelect'
import type { Problem } from '../preview-source'
import { BrandLoading, BrandMissing, DiagnosticsPanel, FieldError } from './BrandBits'
import {
  addProfileField,
  addProfileSuggestion,
  appendProfileItem,
  defaultProfileValue,
  inspectProfileText,
  profileFieldLabel,
  profileProblemsByPath,
  PROFILE_SUGGESTIONS,
  removeProfileValue,
  serializeProfile,
  setProfileValue,
  validateProfileData,
  type AddedProfileType,
  type ProfileData,
} from './profile'
import { useCoreQuery } from '../core-hooks'
import type { ProfileValidationProblem } from '../../core-wasm'
import type { BrandFileState } from './useBrandFile'
import { useT } from '../preferences'

export interface ProfileEditorProps {
  action?: ReactNode
  profileId: string
  path: string
  state: BrandFileState
  update: (next: string) => void
}

/** Form and JSON editor for one workspace profile, with a free-form field model. */
export function ProfileEditor({ profileId, path, state, update, action }: ProfileEditorProps) {
  const t = useT()
  const [jsonMode, setJsonMode] = useState(false)
  const ready = state.status === 'ready' && state.path === path
  const inspected = useMemo(
    () => (ready ? inspectProfileText(state.text) : undefined),
    [ready, state.text],
  )
  const jsonProblems = useMemo<Problem[]>(() => {
    if (!inspected || inspected.ok) return []
    return [{ severity: 'error', message: inspected.problem.message, line: inspected.problem.line, code: 'invalid-json' }]
  }, [inspected])
  const data = inspected?.ok ? inspected.data : undefined
  const diagnostics = useCoreQuery<ProfileValidationProblem[]>(
    [data],
    () => (data ? validateProfileData(data) : []),
    { keepPrevious: true },
  ) ?? []
  const problemsByPath = useMemo(() => profileProblemsByPath(diagnostics), [diagnostics])

  const replaceData = (next: ProfileData) => update(serializeProfile(next))

  return (
    <section className="brand-editor-pane" aria-label={t('Profile editor', 'Profil-Editor')}>
      <header className="brand-editor-head">
        <div className="brand-editor-title">
          <h2 className="pane-title">{profileId}</h2>
          <p className="brand-path">{path}</p>
        </div>
        {action}
        <button
          className="button fields-toggle"
          type="button"
          aria-pressed={jsonMode}
          disabled={!ready}
          onClick={() => setJsonMode(mode => !mode)}
        >
          {jsonMode ? t('Edit as form', 'Als Formular bearbeiten') : t('Edit as JSON', 'Als JSON bearbeiten')}
        </button>
      </header>
      {!ready || !inspected ? (
        <div className="brand-editor-body">
          {state.status === 'missing' && state.path === path
            ? <BrandMissing title={t('This profile no longer exists', 'Dieses Profil existiert nicht mehr')} path={path} />
            : <BrandLoading label={t('Opening profile…', 'Profil wird geöffnet…')} />}
        </div>
      ) : jsonMode ? (
        <>
          {!inspected.ok && (
            <div className="brand-diagnostics-wrap">
              <DiagnosticsPanel problems={[{ label: 'JSON', message: inspected.problem.message }]} />
            </div>
          )}
          <div className="brand-json">
            <CodeEditor
              ariaLabel={t('Profile JSON', 'Profil-JSON')}
              language={json()}
              value={state.text}
              problems={jsonProblems}
              placeholders={[]}
              analysisText={state.text}
              onChange={update}
            />
          </div>
        </>
      ) : (
        <div className="brand-editor-body">
          {!inspected.ok ? (
            <>
              <DiagnosticsPanel problems={[{ label: 'JSON', message: inspected.problem.message }]} />
              <p className="brand-hint">{t('Fix the JSON to edit this profile with the form, or switch back to “Edit as JSON”.', 'Korrigiere das JSON, um dieses Profil im Formular zu bearbeiten, oder wechsle zurück zu „Als JSON bearbeiten“.')}</p>
            </>
          ) : (
            <div className="brand-form">
              <ProfileForm data={inspected.data} problemsByPath={problemsByPath} onChange={replaceData} />
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function ProfileForm({ data, problemsByPath, onChange }: {
  data: ProfileData
  problemsByPath: ReadonlyMap<string, string[]>
  onChange: (data: ProfileData) => void
}) {
  const t = useT()
  const entries = Object.entries(data)
  const missing = PROFILE_SUGGESTIONS.filter(suggestion => !Object.prototype.hasOwnProperty.call(data, suggestion.key))
  return (
    <>
      {missing.length > 0 && (
        <div className="brand-suggestions" aria-label={t('Suggested profile fields', 'Vorgeschlagene Profilfelder')}>
          <span className="brand-suggestions-label">{t('Suggested', 'Vorschläge')}</span>
          <div className="brand-chips">
            {missing.map(suggestion => (
              <button
                key={suggestion.key}
                className="brand-chip"
                type="button"
                aria-label={t(`Add ${suggestion.label.toLowerCase()}`, `Feld hinzufügen`)}
                onClick={() => onChange(addProfileSuggestion(data, suggestion.key))}
              >
                <PlusIcon />
                <span>{suggestion.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {entries.length === 0 && (
        <p className="fields-empty">
          {t('No fields yet. Add a suggested field or any key of your own; profiles are free-form JSON.', 'Noch keine Felder. Füge ein vorgeschlagenes Feld oder einen eigenen Schlüssel hinzu; Profile sind freies JSON.')}
        </p>
      )}
      <div className="profile-fields">
        {entries.map(([key, value]) => (
          <ProfileEntry
            key={key}
            name={key}
            label={profileFieldLabel(key)}
            value={value}
            data={data}
            path={[key]}
            problemsByPath={problemsByPath}
            onChange={onChange}
          />
        ))}
      </div>
      <AddProfileField
        scope="profile"
        onAdd={(key, type) => onChange(addProfileField(data, key, type))}
      />
    </>
  )
}

function kindOf(value: unknown): 'string' | 'number' | 'boolean' | 'object' | 'array' {
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'object' && value !== null) return 'object'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'boolean') return 'boolean'
  return 'string'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function ProfileEntry({ name, label, value, data, path, problemsByPath, onChange }: {
  name: string
  label: string
  value: unknown
  data: ProfileData
  path: readonly (string | number)[]
  problemsByPath?: ReadonlyMap<string, string[]>
  onChange: (data: ProfileData) => void
}) {
  const t = useT()
  const id = useId()
  const labelId = `${id}-label`
  const kind = kindOf(value)
  const remove = () => onChange(removeProfileValue(data, path))

  if (kind === 'object') {
    const record = value as ProfileData
    return (
      <div className="profile-entry" data-kind="object">
        <div className="profile-entry-head">
          <span className="field-label" id={labelId}>{label}</span>
          <code className="profile-key">{name}</code>
          <button className="text-button profile-remove" type="button" aria-label={t(`Remove ${name}`, `${name} entfernen`)} onClick={remove}>{t('Remove', 'Entfernen')}</button>
        </div>
        <div className="profile-group profile-nested" role="group" aria-labelledby={labelId}>
          {Object.entries(record).length === 0 ? (
            <p className="field-help">{t('Empty group. Add a field to fill it.', 'Leere Gruppe. Füge ein Feld hinzu, um sie zu füllen.')}</p>
          ) : (
            <div className="profile-fields">
              {Object.entries(record).map(([key, child]) => (
                <ProfileEntry
                  key={key}
                  name={key}
                  label={profileFieldLabel(key)}
                  value={child}
                  data={data}
                  path={[...path, key]}
                  problemsByPath={problemsByPath}
                  onChange={onChange}
                />
              ))}
            </div>
          )}
          <AddProfileField
            scope={label.toLowerCase()}
            onAdd={(key, type) => {
              if (key in record) return
              onChange(setProfileValue(data, [...path, key.trim()], defaultProfileValue(key, type)))
            }}
          />
        </div>
      </div>
    )
  }

  if (kind === 'array') {
    const items = value as unknown[]
    const singular = name === 'signatories' ? t('signatory', 'Eintrag') : t('item', 'Eintrag')
    return (
      <div className="profile-entry" data-kind="array" role="group" aria-labelledby={labelId}>
        <div className="profile-entry-head">
          <span className="field-label" id={labelId}>{label}</span>
          <code className="profile-key">{name}</code>
          <button className="text-button profile-remove" type="button" aria-label={t(`Remove ${name}`, `${name} entfernen`)} onClick={remove}>{t('Remove', 'Entfernen')}</button>
        </div>
        <div className="profile-list">
          {items.length === 0 && <p className="field-help">{t('No entries yet.', 'Noch keine Einträge.')}</p>}
          {items.map((item, index) => (
            <div className="profile-item" key={index}>
              <div className="profile-item-head">
                <span className="profile-item-title">
                  {name === 'signatories' ? t('Signatory', 'Unterzeichner') : t('Item', 'Eintrag')} {index + 1}
                </span>
                <button
                  className="text-button profile-remove"
                  type="button"
                  aria-label={t(`Remove ${singular} ${index + 1}`, `${singular} ${index + 1} entfernen`)}
                  onClick={() => onChange(removeProfileValue(data, [...path, index]))}
                >
                  {t('Remove', 'Entfernen')}
                </button>
              </div>
              {isRecord(item) ? (
                <div className="profile-fields">
                  {Object.entries(item).map(([key, child]) => (
                    <ProfileEntry
                      key={key}
                      name={key}
                      label={profileFieldLabel(key)}
                      value={child}
                      data={data}
                      path={[...path, index, key]}
                      onChange={onChange}
                    />
                  ))}
                </div>
              ) : (
                <ScalarControl
                  id={id}
                  label={`${label} ${index + 1}`}
                  hideLabel
                  value={item}
                  onChange={next => onChange(setProfileValue(data, [...path, index], next))}
                />
              )}
            </div>
          ))}
        </div>
        <button
          className="button field-add"
          type="button"
          onClick={() => onChange(appendProfileItem(data, path, name))}
        >
          <PlusIcon />
          <span>{name === 'signatories' ? t('Add signatory', 'Unterzeichner hinzufügen') : t(`Add ${singular}`, `${singular} hinzufügen`)}</span>
        </button>
      </div>
    )
  }

  return (
    <div className="profile-entry" data-kind={kind}>
      <div className="profile-entry-head">
        <label className="field-label" htmlFor={id}>{label}</label>
        <code className="profile-key">{name}</code>
        <button className="text-button profile-remove" type="button" aria-label={t(`Remove ${name}`, `${name} entfernen`)} onClick={remove}>{t('Remove', 'Entfernen')}</button>
      </div>
      <ScalarControl
        id={id}
        label={label}
        value={value}
        textarea={name === 'address' || (typeof value === 'string' && value.includes('\n'))}
        placeholder={name === 'account_holder' && path.length === 1 && typeof data.name === 'string' && data.name.trim() !== '' ? data.name : undefined}
        onChange={next => onChange(setProfileValue(data, path, next))}
      />
      {name === 'account_holder' && path.length === 1 && (
        <p className="field-help">{t('Defaults to the profile name when left empty.', 'Standardmäßig der Profilname, wenn leer.')}</p>
      )}
      <FieldError messages={problemsByPath?.get(path.join('.'))} />
    </div>
  )
}

function ScalarControl({ id, label, value, textarea = false, hideLabel = false, placeholder, onChange }: {
  id: string
  label: string
  value: unknown
  textarea?: boolean
  hideLabel?: boolean
  placeholder?: string
  onChange: (value: unknown) => void
}) {
  if (typeof value === 'boolean') {
    return (
      <input
        id={id}
        className="field-checkbox"
        type="checkbox"
        aria-label={hideLabel ? label : undefined}
        checked={value}
        onChange={event => onChange(event.target.checked)}
      />
    )
  }
  if (typeof value === 'number') {
    return (
      <input
        id={id}
        className="field-input"
        type="number"
        autoComplete="off"
        step="any"
        aria-label={hideLabel ? label : undefined}
        value={Number.isFinite(value) ? String(value) : ''}
        onChange={event => {
          const raw = event.target.value
          if (raw === '') onChange(null)
          else {
            const parsed = Number(raw)
            if (Number.isFinite(parsed)) onChange(parsed)
          }
        }}
      />
    )
  }
  const text = typeof value === 'string' ? value : ''
  if (textarea) {
    return (
      <textarea
        id={id}
        className="field-input field-textarea"
        rows={2}
        autoComplete="off"
        aria-label={hideLabel ? label : undefined}
        placeholder={placeholder}
        value={text}
        onChange={event => onChange(event.target.value)}
      />
    )
  }
  return (
    <input
      id={id}
      className="field-input"
      type="text"
      aria-label={hideLabel ? label : undefined}
      placeholder={placeholder}
      value={text}
      onChange={event => onChange(event.target.value)}
    />
  )
}

function AddProfileField({ scope, onAdd }: {
  scope: string
  onAdd: (key: string, type: AddedProfileType) => void
}) {
  const t = useT()
  const [key, setKey] = useState('')
  const [type, setType] = useState<AddedProfileType>('string')
  function submit(event: FormEvent) {
    event.preventDefault()
    const name = key.trim()
    if (!name) return
    onAdd(name, type)
    setKey('')
    setType('string')
  }

  function changeKey(next: string) {
    setKey(next)
    const suggestion = PROFILE_SUGGESTIONS.find(item => item.key === next.trim().toLowerCase())
    if (suggestion) {
      setType(suggestion.kind === 'textarea' ? 'textarea' : suggestion.kind === 'signatories' ? 'list' : 'string')
    }
  }

  return (
    <form className="profile-add" onSubmit={submit}>
      <input
        className="field-input"
        aria-label={t(`New field name (${scope})`, `Name des neuen Felds (${scope})`)}
        autoComplete="off"
        spellCheck={false}
        placeholder={t('Add a field…', 'Feld hinzufügen…')}
        value={key}
        onChange={event => changeKey(event.target.value)}
      />
      <PickerSelect<AddedProfileType>
        className="profile-type"
        aria-label={t(`New field type (${scope})`, `Typ des neuen Felds (${scope})`)}
        value={type}
        onChange={setType}
        items={[
          { value: 'string', label: t('Text', 'Text') },
          { value: 'textarea', label: t('Multi-line text', 'Mehrzeiliger Text') },
          { value: 'number', label: t('Number', 'Zahl') },
          { value: 'boolean', label: t('Yes / no', 'Ja / Nein') },
          { value: 'list', label: t('List', 'Liste') },
          { value: 'object', label: t('Group', 'Gruppe') },
        ]}
      />
      <button className="button" type="submit" disabled={!key.trim()}>
        <PlusIcon />
        <span>{t('Add field', 'Feld hinzufügen')}</span>
      </button>
    </form>
  )
}
