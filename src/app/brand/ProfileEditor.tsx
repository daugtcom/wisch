import { useId, useMemo, useState, type FormEvent } from 'react'
import { CodeEditor } from '../editor/CodeEditor'
import { PlusIcon } from '../icons'
import type { Problem } from '../preview-source'
import { BrandLoading, BrandMissing, DiagnosticsPanel } from './BrandBits'
import {
  addProfileField,
  addProfileSuggestion,
  appendProfileItem,
  defaultProfileValue,
  inspectProfileText,
  profileFieldLabel,
  PROFILE_SUGGESTIONS,
  removeProfileValue,
  serializeProfile,
  setProfileValue,
  type AddedProfileType,
  type ProfileData,
} from './profile'
import type { BrandFileState } from './useBrandFile'

export interface ProfileEditorProps {
  profileId: string
  path: string
  state: BrandFileState
  update: (next: string) => void
}

/** Form and JSON editor for one workspace profile, with a free-form field model. */
export function ProfileEditor({ profileId, path, state, update }: ProfileEditorProps) {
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

  const replaceData = (next: ProfileData) => update(serializeProfile(next))

  return (
    <section className="brand-editor-pane" aria-label="Profile editor">
      <header className="brand-editor-head">
        <div className="brand-editor-title">
          <h2 className="pane-title">{profileId}</h2>
          <p className="brand-path">{path}</p>
        </div>
        <button
          className="button fields-toggle"
          type="button"
          aria-pressed={jsonMode}
          disabled={!ready}
          onClick={() => setJsonMode(mode => !mode)}
        >
          {jsonMode ? 'Edit as form' : 'Edit as JSON'}
        </button>
      </header>
      {!ready || !inspected ? (
        <div className="brand-editor-body">
          {state.status === 'missing' && state.path === path
            ? <BrandMissing title="This profile no longer exists" path={path} />
            : <BrandLoading label="Opening profile…" />}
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
              ariaLabel="Profile JSON"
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
              <p className="brand-hint">Fix the JSON to edit this profile with the form, or switch back to “Edit as JSON”.</p>
            </>
          ) : (
            <div className="brand-form">
              <ProfileForm data={inspected.data} onChange={replaceData} />
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function ProfileForm({ data, onChange }: { data: ProfileData; onChange: (data: ProfileData) => void }) {
  const entries = Object.entries(data)
  const missing = PROFILE_SUGGESTIONS.filter(suggestion => !Object.prototype.hasOwnProperty.call(data, suggestion.key))
  return (
    <>
      {missing.length > 0 && (
        <div className="brand-suggestions" aria-label="Suggested profile fields">
          <span className="brand-suggestions-label">Suggested</span>
          <div className="brand-chips">
            {missing.map(suggestion => (
              <button
                key={suggestion.key}
                className="brand-chip"
                type="button"
                aria-label={`Add ${suggestion.label.toLowerCase()}`}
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
          No fields yet. Add a suggested field or any key of your own; profiles are free-form JSON.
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

function ProfileEntry({ name, label, value, data, path, onChange }: {
  name: string
  label: string
  value: unknown
  data: ProfileData
  path: readonly (string | number)[]
  onChange: (data: ProfileData) => void
}) {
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
          <button className="text-button profile-remove" type="button" aria-label={`Remove ${name}`} onClick={remove}>Remove</button>
        </div>
        <div className="profile-group profile-nested" role="group" aria-labelledby={labelId}>
          {Object.entries(record).length === 0 ? (
            <p className="field-help">Empty group. Add a field to fill it.</p>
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
    const singular = name === 'signatories' ? 'signatory' : 'item'
    return (
      <div className="profile-entry" data-kind="array" role="group" aria-labelledby={labelId}>
        <div className="profile-entry-head">
          <span className="field-label" id={labelId}>{label}</span>
          <code className="profile-key">{name}</code>
          <button className="text-button profile-remove" type="button" aria-label={`Remove ${name}`} onClick={remove}>Remove</button>
        </div>
        <div className="profile-list">
          {items.length === 0 && <p className="field-help">No entries yet.</p>}
          {items.map((item, index) => (
            <div className="profile-item" key={index}>
              <div className="profile-item-head">
                <span className="profile-item-title">
                  {name === 'signatories' ? 'Signatory' : 'Item'} {index + 1}
                </span>
                <button
                  className="text-button profile-remove"
                  type="button"
                  aria-label={`Remove ${singular} ${index + 1}`}
                  onClick={() => onChange(removeProfileValue(data, [...path, index]))}
                >
                  Remove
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
          <span>{name === 'signatories' ? 'Add signatory' : `Add ${singular}`}</span>
        </button>
      </div>
    )
  }

  return (
    <div className="profile-entry" data-kind={kind}>
      <div className="profile-entry-head">
        <label className="field-label" htmlFor={id}>{label}</label>
        <code className="profile-key">{name}</code>
        <button className="text-button profile-remove" type="button" aria-label={`Remove ${name}`} onClick={remove}>Remove</button>
      </div>
      <ScalarControl
        id={id}
        label={label}
        value={value}
        textarea={name === 'address' || (typeof value === 'string' && value.includes('\n'))}
        onChange={next => onChange(setProfileValue(data, path, next))}
      />
    </div>
  )
}

function ScalarControl({ id, label, value, textarea = false, hideLabel = false, onChange }: {
  id: string
  label: string
  value: unknown
  textarea?: boolean
  hideLabel?: boolean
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
        aria-label={hideLabel ? label : undefined}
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
      value={text}
      onChange={event => onChange(event.target.value)}
    />
  )
}

function AddProfileField({ scope, onAdd }: {
  scope: string
  onAdd: (key: string, type: AddedProfileType) => void
}) {
  const [key, setKey] = useState('')
  const [type, setType] = useState<AddedProfileType>('string')
  const listId = useId()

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
        aria-label={`New field name (${scope})`}
        list={listId}
        placeholder="Add a field…"
        value={key}
        onChange={event => changeKey(event.target.value)}
      />
      <datalist id={listId}>
        {PROFILE_SUGGESTIONS.map(suggestion => (
          <option key={suggestion.key} value={suggestion.key}>{suggestion.label}</option>
        ))}
      </datalist>
      <select
        className="picker-select profile-type"
        aria-label={`New field type (${scope})`}
        value={type}
        onChange={event => setType(event.target.value as AddedProfileType)}
      >
        <option value="string">Text</option>
        <option value="textarea">Multi-line text</option>
        <option value="number">Number</option>
        <option value="boolean">Yes / no</option>
        <option value="list">List</option>
        <option value="object">Group</option>
      </select>
      <button className="button" type="submit" disabled={!key.trim()}>
        <PlusIcon />
        <span>Add field</span>
      </button>
    </form>
  )
}
