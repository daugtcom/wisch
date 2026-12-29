import { useId, useMemo, useState, type ReactNode } from 'react'
import { currentCore, localDateString, type EditResult, type FieldPath, type LayoutField } from '../core-wasm'
import type { WorkspaceFile } from '../core-wasm/workspace'
import { useCoreQuery } from './core-hooks'
import { YamlEditor } from './editor/YamlEditor'
import {
  deriveFormFields,
  newListItem,
  pickerOptions,
  problemsByField,
  type FieldProblem,
  type FieldSpec,
} from './fields-model'
import { PlusIcon } from './icons'
import { allDocumentLanguages, addDocumentLanguage, useCustomDocumentLanguages } from './document-languages'
import { PickerSelect } from './PickerSelect'
import { useT } from './preferences'

const NO_PROFILE = '__none__'

export interface FieldsProps {
  source: string
  filename: string
  declared: Record<string, LayoutField>
  layoutErrors?: readonly string[]
  files: readonly WorkspaceFile[]
  onChange: (nextSource: string) => void
}

/**
 * The Fields pane: profile, theme and layout pickers, a form built from the
 * layout declaration plus extra frontmatter fields, and an "Edit as YAML"
 * mode that edits the same document source through a raw frontmatter editor.
 */
export function Fields({
  source,
  filename,
  declared,
  layoutErrors,
  files,
  onChange,
}: FieldsProps) {
  const t = useT()
  const core = currentCore()
  const [yamlMode, setYamlMode] = useState(false)
  const [failedEdit, setFailedEdit] = useState<string>()
  const [addingLanguage, setAddingLanguage] = useState(false)
  const [languageDraft, setLanguageDraft] = useState('')
  const [languageError, setLanguageError] = useState<string>()
  const customLanguages = useCustomDocumentLanguages()
  const documentLanguages = useMemo(() => allDocumentLanguages(customLanguages), [customLanguages])
  const languageId = useId()
  const languageInputId = useId()
  const parsed = useCoreQuery([source, filename], () => core.parseDocument(source, filename), { keepPrevious: true })
  const data = parsed?.data ?? {}
  const parseError = parsed?.diagnostics.find(diagnostic => diagnostic.severity === 'error')
  const malformed = parsed?.diagnostics.some(({ code }) =>
    code === 'malformed-yaml' || code === 'missing-closing-frontmatter' || code === 'frontmatter-not-mapping',
  ) ?? false
  const model = useMemo(
    () => (malformed ? [] : deriveFormFields(declared, data)),
    [malformed, declared, data],
  )
  const problems = useCoreQuery<Map<string, FieldProblem[]>>(
    [malformed, declared, data],
    () => (malformed ? new Map<string, FieldProblem[]>() : problemsByField(declared, data)),
    { keepPrevious: true },
  ) ?? new Map<string, FieldProblem[]>()
  const options = useMemo(() => pickerOptions(files), [files])
  const region = useCoreQuery([source], () => core.frontmatterRegion(source), { keepPrevious: true })
  const frontmatter = region?.text ?? ''

  const applyEdit = (result: EditResult) => {
    setFailedEdit(result.error ? source : undefined)
    if (result.changed) onChange(result.source)
  }

  const updateField = async (path: FieldPath, value: unknown) =>
    applyEdit(await core.setFieldValue(source, path, value === undefined ? { remove: true } : { value }))

  const updateYaml = async (text: string) => {
    // CodeMirror emits LF regardless of the incoming line separator.
    const yaml = (frontmatter || source).includes('\r\n') ? text.replaceAll('\n', '\r\n') : text
    applyEdit(await core.replaceFrontmatterText(source, yaml))
  }

  const applySetting = (key: 'profile' | 'theme' | 'layout' | 'locale', raw: string) => {
    const value = raw === '' ? undefined : raw === NO_PROFILE ? null : raw
    updateField([key], value)
  }

  const profileValue =
    data.profile === undefined ? '' : data.profile === null ? NO_PROFILE : String(data.profile)
  const themeValue = typeof data.theme === 'string' ? data.theme : ''
  const layoutValue = typeof data.layout === 'string' ? data.layout : ''
  const localeValue = typeof data.locale === 'string' ? data.locale : ''
  const missingLanguage = localeValue !== '' && !documentLanguages.some(entry => entry.tag.toLowerCase() === localeValue.toLowerCase())

  function addLanguage() {
    const tag = addDocumentLanguage(languageDraft)
    if (!tag) {
      setLanguageError(t('Enter a language tag like sl-SI or pt-BR.', 'Gib einen Sprachcode wie sl-SI oder pt-BR ein.'))
      return
    }
    applySetting('locale', tag)
    setAddingLanguage(false)
    setLanguageDraft('')
    setLanguageError(undefined)
  }

  const declaredFields = model.filter(field => field.declared)
  const extraFields = model.filter(field => !field.declared)

  if (!parsed) return (
    <section className="fields" aria-labelledby="fields-title">
      <div className="fields-head">
        <h2 className="pane-title" id="fields-title">{t('Fields', 'Felder')}</h2>
      </div>
    </section>
  )

  return (
    <section className="fields" aria-labelledby="fields-title">
      <div className="fields-head">
        <h2 className="pane-title" id="fields-title">{t('Fields', 'Felder')}</h2>
        <button
          className="button fields-toggle"
          type="button"
          aria-pressed={yamlMode}
          onClick={() => {
            setFailedEdit(undefined)
            setYamlMode(mode => !mode)
          }}
        >
          {yamlMode ? t('Edit as form', 'Als Formular bearbeiten') : t('Edit as YAML', 'Als YAML bearbeiten')}
        </button>
      </div>
      <div role="status">
        {failedEdit === source && (
          <p className="fields-notice">
            {t('This edit could not be applied safely. Edit the frontmatter in the source editor.', 'Diese Änderung konnte nicht sicher angewendet werden. Bearbeite das Frontmatter im Quelltexteditor.')}
          </p>
        )}
      </div>

      {!malformed && (
        <div className="pickers" role="group" aria-label={t('Document settings', 'Dokumenteinstellungen')}>
          <Picker
            label={t('Profile', 'Profil')}
            field="profile"
            value={profileValue}
            options={options.profiles}
            includeNone
            onChange={value => applySetting('profile', value)}
          />
          <Picker
            label={t('Theme', 'Design')}
            field="theme"
            value={themeValue}
            options={options.themes}
            onChange={value => applySetting('theme', value)}
          />
          <Picker
            label={t('Layout', 'Layout')}
            field="layout"
            value={layoutValue}
            options={options.layouts}
            onChange={value => applySetting('layout', value)}
          />
          <div className="picker">
            <label className="picker-label" htmlFor={languageId}>{t('Document language', 'Dokumentsprache')}</label>
            <PickerSelect
              id={languageId}
              data-field="locale"
              value={localeValue}
              onChange={value => {
                if (value === '__custom_language__') {
                  setAddingLanguage(true)
                  setLanguageError(undefined)
                } else {
                  setAddingLanguage(false)
                  applySetting('locale', value)
                }
              }}
              items={[
                { value: '', label: t('Default', 'Standard'), optionLabel: t('Follow workspace or browser', 'Wie Arbeitsbereich oder Browser') },
                ...documentLanguages.map(language => ({ value: language.tag, label: language.label })),
                ...(missingLanguage ? [{ value: localeValue, label: t(`${localeValue} (missing)`, `${localeValue} (fehlt)`) }] : []),
                { value: '__custom_language__', label: t('Add language…', 'Sprache hinzufügen…') },
              ]}
            />
          </div>
          {addingLanguage && (
            <form
              className="locale-add"
              onSubmit={event => {
                event.preventDefault()
                addLanguage()
              }}
            >
              <label className="picker-label" htmlFor={languageInputId}>{t('Add a document language', 'Dokumentsprache hinzufügen')}</label>
              <div className="locale-add-row">
                <input
                  id={languageInputId}
                  className="field-input"
                  placeholder="sl-SI"
                  autoComplete="off"
                  spellCheck={false}
                  value={languageDraft}
                  aria-invalid={languageError ? true : undefined}
                  onChange={event => {
                    setLanguageDraft(event.target.value)
                    setLanguageError(undefined)
                  }}
                />
                <button className="button" data-size="small" type="submit" disabled={!languageDraft.trim()}>
                  {t('Add', 'Hinzufügen')}
                </button>
                <button
                  className="button"
                  data-size="small"
                  type="button"
                  onClick={() => {
                    setAddingLanguage(false)
                    setLanguageDraft('')
                    setLanguageError(undefined)
                  }}
                >
                  {t('Cancel', 'Abbrechen')}
                </button>
              </div>
              <p className="field-help">{t('Use a BCP 47 language tag, for example sl-SI, pt-BR or zh-Hans.', 'Verwende einen BCP-47-Sprachcode, zum Beispiel sl-SI, pt-BR oder zh-Hans.')}</p>
              {languageError && <p className="field-error" role="alert">{languageError}</p>}
            </form>
          )}
        </div>
      )}

      {yamlMode ? (
        <div className="fields-yaml">
          <YamlEditor
            value={frontmatter}
            onChange={updateYaml}
          />
          <p className="fields-yaml-hint">
            {t('The YAML block between the', 'Der YAML-Block zwischen den')} <code>---</code> {t('lines. Edits write to the same file as the editor below.', 'Zeilen. Änderungen landen in derselben Datei wie im Editor unten.')}
          </p>
        </div>
      ) : (
        <>
          {parseError && (
            <div className="fields-notice" role="alert">
              {t('Frontmatter has a problem:', 'Problem im Frontmatter:')} {parseError.message}{' '}
              {malformed && t('Fix it in the editor or switch to “Edit as YAML”.', 'Behebe es im Editor oder wechsle zu „Als YAML bearbeiten“.')}
            </div>
          )}
          {layoutErrors && layoutErrors.length > 0 && (
            <div className="fields-notice">{layoutErrors[0]}</div>
          )}
          {!malformed && model.length === 0 && (
            <p className="fields-empty">
              {t('No fields yet. Fields come from the layout and the YAML block between', 'Noch keine Felder. Felder kommen aus dem Layout und dem YAML-Block zwischen')} <code>---</code>{' '}{t('lines at the top of the document.', 'Zeilen am Anfang des Dokuments.')}
            </p>
          )}
          {!malformed && model.length > 0 && (
            <form className="fields-form" noValidate onSubmit={event => event.preventDefault()}>
              {declaredFields.length > 0 && (
                <div className="fields-grid">
                  {declaredFields.map(field => (
                    <FieldControl
                      key={field.name}
                      spec={field}
                      path={[field.name]}
                      value={data[field.name]}
                      problems={problems}
                      onChange={updateField}
                    />
                  ))}
                </div>
              )}
              {extraFields.length > 0 && (
                <div className="fields-extra">
                  {declaredFields.length > 0 && (
                    <h3 className="fields-section-title">{t('More fields', 'Weitere Felder')}</h3>
                  )}
                  <div className="fields-grid">
                    {extraFields.map(field => (
                      <FieldControl
                        key={field.name}
                        spec={field}
                        path={[field.name]}
                        value={data[field.name]}
                        problems={problems}
                        onChange={updateField}
                      />
                    ))}
                  </div>
                </div>
              )}
            </form>
          )}
        </>
      )}
    </section>
  )
}

function Picker({
  label,
  field,
  value,
  options,
  includeNone = false,
  onChange,
}: {
  label: string
  field: 'profile' | 'theme' | 'layout'
  value: string
  options: readonly string[]
  includeNone?: boolean
  onChange: (value: string) => void
}) {
  const t = useT()
  const id = useId()
  const missing = value !== '' && value !== NO_PROFILE && !options.includes(value)
  return (
    <div className="picker">
      <label className="picker-label" htmlFor={id}>{label}</label>
      <PickerSelect
        id={id}
        data-field={field}
        value={value}
        onChange={onChange}
        items={[
          { value: '', label: t('Default', 'Standard'), optionLabel: t('Workspace default', 'Standard des Arbeitsbereichs') },
          ...(includeNone ? [{ value: NO_PROFILE, label: 'No letterhead' }] : []),
          ...options.map(option => ({ value: option, label: option })),
          ...(missing ? [{ value, label: t(`${value} (missing)`, `${value} (fehlt)`) }] : []),
        ]}
      />
    </div>
  )
}

interface FieldControlProps {
  spec: FieldSpec
  path: FieldPath
  value: unknown
  problems: ReadonlyMap<string, FieldProblem[]>
  onChange: (path: FieldPath, value: unknown) => void
}

function FieldControl({ spec, path, value, problems, onChange }: FieldControlProps) {
  if (spec.type === 'object') {
    return (
      <ObjectField spec={spec} path={path} problems={problems}>
        {spec.fields?.map(child => (
          <FieldControl
            key={child.name}
            spec={child}
            path={[...path, child.name]}
            value={isRecord(value) ? value[child.name] : undefined}
            problems={problems}
            onChange={onChange}
          />
        ))}
      </ObjectField>
    )
  }
  if (spec.type === 'list') {
    return <ListField spec={spec} path={path} value={value} problems={problems} onChange={onChange} />
  }
  return (
    <ScalarField spec={spec} path={path} value={value} problems={problems} onChange={onChange} />
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fieldId(path: FieldPath) {
  return path.map(String).join('.')
}

function Hints({
  spec,
  helpId,
  problemId,
  errors,
}: {
  spec: FieldSpec
  helpId: string
  problemId: string
  errors: readonly FieldProblem[]
}) {
  if (!spec.help && errors.length === 0) return null
  return (
    <>
      {spec.help && <p className="field-help" id={helpId}>{spec.help}</p>}
      {errors.length > 0 && (
        <div className="field-errors" id={problemId}>
          {errors.map((problem, index) => (
            <p className="field-error" key={`${problem.code}-${index}`}>
              {problem.message}
            </p>
          ))}
        </div>
      )}
    </>
  )
}

function describedBy(helpId: string, problemId: string, spec: FieldSpec, errors: readonly FieldProblem[]) {
  const ids: string[] = []
  if (spec.help) ids.push(helpId)
  if (errors.length > 0) ids.push(problemId)
  return ids.length > 0 ? ids.join(' ') : undefined
}

function ScalarField({ spec, path, value, problems, onChange }: {
  spec: FieldSpec
  path: FieldPath
  value: unknown
  problems: ReadonlyMap<string, FieldProblem[]>
  onChange: (path: FieldPath, value: unknown) => void
}) {
  const id = useId()
  const helpId = `${id}-help`
  const problemId = `${id}-problem`
  const errors = problems.get(fieldId(path)) ?? []
  const invalid = errors.length > 0
  const described = describedBy(helpId, problemId, spec, errors)
  const shown = value === undefined && spec.hasDefault ? spec.defaultValue : value
  const field = fieldId(path)

  if (spec.type === 'boolean') {
    return (
      <div className="field field-check" data-kind="boolean" data-invalid={invalid ? '' : undefined}>
        <div className="field-check-row">
          <input
            id={id}
            className="field-checkbox"
            type="checkbox"
            data-field={field}
            checked={shown === true}
            aria-describedby={described}
            aria-invalid={invalid || undefined}
            aria-required={spec.required || undefined}
            onChange={event => onChange(path, event.target.checked)}
          />
          <label className="field-label" htmlFor={id} data-required={spec.required ? '' : undefined}>
            {spec.label}
          </label>
        </div>
        <Hints spec={spec} helpId={helpId} problemId={problemId} errors={errors} />
      </div>
    )
  }

  const valueText =
    typeof shown === 'string'
      ? shown
      : shown === null || shown === undefined
        ? ''
        : typeof shown === 'object'
          ? JSON.stringify(shown)
          : String(shown)

  let control: ReactNode
  if (spec.type === 'text') {
    control = (
      <textarea
        id={id}
        className="field-input field-textarea"
        data-field={field}
        rows={3}
        autoComplete="off"
        value={valueText}
        aria-describedby={described}
        aria-invalid={invalid || undefined}
        aria-required={spec.required || undefined}
        onChange={event => onChange(path, event.target.value)}
      />
    )
  } else if (spec.type === 'number') {
    control = (
      <input
        id={id}
        className="field-input"
        data-field={field}
        type="number"
        autoComplete="off"
        step="any"
        value={typeof shown === 'number' && Number.isFinite(shown) ? String(shown) : ''}
        aria-describedby={described}
        aria-invalid={invalid || undefined}
        aria-required={spec.required || undefined}
        onChange={event => {
          const raw = event.target.value
          if (raw === '') return onChange(path, null)
          const parsed = Number(raw)
          if (Number.isFinite(parsed)) onChange(path, parsed)
        }}
      />
    )
  } else if (spec.type === 'date') {
    const blank = value == null || (typeof value === 'string' && value.trim() === '')
    const date = field === 'date' && blank ? localDateString() : shown
    control = (
      <input
        id={id}
        className="field-input"
        data-field={field}
        type="date"
        autoComplete="off"
        value={typeof date === 'string' ? date : ''}
        aria-describedby={described}
        aria-invalid={invalid || undefined}
        aria-required={spec.required || undefined}
        onChange={event => onChange(path, event.target.value)}
      />
    )
  } else {
    control = (
      <input
        id={id}
        className="field-input"
        data-field={field}
        type="text"
        autoComplete="off"
        value={valueText}
        aria-describedby={described}
        aria-invalid={invalid || undefined}
        aria-required={spec.required || undefined}
        onChange={event => onChange(path, event.target.value)}
      />
    )
  }

  return (
    <div
      className="field"
      data-kind={spec.type}
      data-span={spec.type === 'text' ? 'full' : undefined}
      data-invalid={invalid ? '' : undefined}
    >
      <label className="field-label" htmlFor={id} data-required={spec.required ? '' : undefined}>
        {spec.label}
      </label>
      {control}
      <Hints spec={spec} helpId={helpId} problemId={problemId} errors={errors} />
    </div>
  )
}

function ObjectField({ spec, path, problems, children }: {
  spec: FieldSpec
  path: FieldPath
  problems: ReadonlyMap<string, FieldProblem[]>
  children: ReactNode
}) {
  const t = useT()
  const id = useId()
  const helpId = `${id}-help`
  const problemId = `${id}-problem`
  const errors = problems.get(fieldId(path)) ?? []
  const invalid = errors.length > 0
  return (
    <fieldset
      className="field-group field-object"
      data-kind="object"
      data-field={fieldId(path)}
      data-invalid={invalid ? '' : undefined}
    >
      <legend className="field-legend" data-required={spec.required ? '' : undefined}>
        {spec.label}
      </legend>
      <Hints spec={spec} helpId={helpId} problemId={problemId} errors={errors} />
      {(!spec.fields || spec.fields.length === 0) ? (
        <p className="field-help">{t('No fields yet.', 'Noch keine Felder.')}</p>
      ) : (
        <div className="fields-grid">{children}</div>
      )}
    </fieldset>
  )
}

function ListField({ spec, path, value, problems, onChange }: {
  spec: FieldSpec
  path: FieldPath
  value: unknown
  problems: ReadonlyMap<string, FieldProblem[]>
  onChange: (path: FieldPath, value: unknown) => void
}) {
  const t = useT()
  const id = useId()
  const helpId = `${id}-help`
  const problemId = `${id}-problem`
  const errors = problems.get(fieldId(path)) ?? []
  const invalid = errors.length > 0
  const items = Array.isArray(value) ? value : []
  const of = spec.of ?? []

  return (
    <fieldset
      className="field-group field-list"
      data-kind="list"
      data-field={fieldId(path)}
      data-invalid={invalid ? '' : undefined}
    >
      <legend className="field-legend" data-required={spec.required ? '' : undefined}>
        {spec.label}
      </legend>
      <Hints spec={spec} helpId={helpId} problemId={problemId} errors={errors} />
      {items.length === 0 && <p className="field-help">{t('No items yet.', 'Noch keine Einträge.')}</p>}
      {items.length > 0 && (
        <div className="list-items">
          {items.map((item, index) => (
            <div className="list-item" key={index}>
              <div className="list-item-head">
                <h4 className="list-item-title">{t('Item', 'Eintrag')} {index + 1}</h4>
                <button
                  className="text-button"
                  type="button"
                  aria-label={t(`Remove item ${index + 1}`, `Eintrag ${index + 1} entfernen`)}
                  onClick={() => onChange([...path, index], undefined)}
                >
                  {t('Remove', 'Entfernen')}
                </button>
              </div>
              {of.length === 0 ? (
                <p className="field-help">{t('This item has no fields.', 'Dieser Eintrag hat keine Felder.')}</p>
              ) : (
                <div className="fields-grid">
                  {of.map(child => (
                    <FieldControl
                      key={child.name}
                      spec={child}
                      path={[...path, index, child.name]}
                      value={isRecord(item) ? item[child.name] : undefined}
                      problems={problems}
                      onChange={onChange}
                    />
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <button
        className="button field-add"
        type="button"
        onClick={() => onChange([...path, items.length], newListItem(spec))}
      >
        <PlusIcon /> {t('Add item', 'Eintrag hinzufügen')}
      </button>
    </fieldset>
  )
}
