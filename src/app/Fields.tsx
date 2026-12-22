import { useId, useMemo, useState, type ReactNode } from 'react'
import { parseDocument } from '../core/frontmatter'
import {
  replaceFrontmatterText,
  setFieldValue,
  type FieldPath,
} from '../core/frontmatter/edit'
import type { LayoutField } from '../core/layouts/fields'
import type { WorkspaceFile } from '../core/workspace'
import { frontmatterTextOf } from './editor/frontmatter-lines'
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
  const [yamlMode, setYamlMode] = useState(false)
  const parsed = useMemo(() => parseDocument(source, filename), [source, filename])
  const data = parsed.data as Record<string, unknown>
  const parseErrors = parsed.diagnostics.filter(diagnostic => diagnostic.severity === 'error')
  const malformed = parseErrors.length > 0
  const model = useMemo(
    () => (malformed ? [] : deriveFormFields(declared, data)),
    [malformed, declared, data],
  )
  const problems = useMemo(
    () => (malformed ? new Map<string, FieldProblem[]>() : problemsByField(declared, data)),
    [malformed, declared, data],
  )
  const options = useMemo(() => pickerOptions(files), [files])
  const frontmatter = frontmatterTextOf(source)

  const updateField = (path: FieldPath, value: unknown) => {
    const result = setFieldValue(source, path, value)
    if (result.changed) onChange(result.source)
  }

  const applySetting = (key: 'profile' | 'theme' | 'layout', raw: string) => {
    const value = raw === '' ? undefined : raw === NO_PROFILE ? null : raw
    updateField([key], value)
  }

  const profileValue =
    data.profile === undefined ? '' : data.profile === null ? NO_PROFILE : String(data.profile)
  const themeValue = typeof data.theme === 'string' ? data.theme : ''
  const layoutValue = typeof data.layout === 'string' ? data.layout : ''

  const declaredFields = model.filter(field => field.declared)
  const extraFields = model.filter(field => !field.declared)

  return (
    <section className="fields" aria-labelledby="fields-title">
      <div className="fields-head">
        <h2 className="pane-title" id="fields-title">Fields</h2>
        <button
          className="button fields-toggle"
          type="button"
          aria-pressed={yamlMode}
          onClick={() => setYamlMode(mode => !mode)}
        >
          {yamlMode ? 'Edit as form' : 'Edit as YAML'}
        </button>
      </div>

      {!malformed && (
        <div className="pickers" role="group" aria-label="Document settings">
          <Picker
            label="Profile"
            field="profile"
            value={profileValue}
            options={options.profiles}
            includeNone
            onChange={value => applySetting('profile', value)}
          />
          <Picker
            label="Theme"
            field="theme"
            value={themeValue}
            options={options.themes}
            onChange={value => applySetting('theme', value)}
          />
          <Picker
            label="Layout"
            field="layout"
            value={layoutValue}
            options={options.layouts}
            onChange={value => applySetting('layout', value)}
          />
        </div>
      )}

      {yamlMode ? (
        <div className="fields-yaml">
          <YamlEditor
            value={frontmatter}
            onChange={text => {
              const result = replaceFrontmatterText(source, text)
              if (result.changed) onChange(result.source)
            }}
          />
          <p className="fields-yaml-hint">
            The YAML block between the <code>---</code> lines. Edits write to the same file as the
            editor below.
          </p>
        </div>
      ) : (
        <>
          {malformed && (
            <div className="fields-notice" role="alert">
              Frontmatter has a problem: {parseErrors[0]?.message} Fix it in the editor or switch to
              “Edit as YAML”.
            </div>
          )}
          {layoutErrors && layoutErrors.length > 0 && (
            <div className="fields-notice">{layoutErrors[0]}</div>
          )}
          {!malformed && model.length === 0 && (
            <p className="fields-empty">
              No fields yet. Fields come from the layout and the YAML block between <code>---</code>{' '}
              lines at the top of the document.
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
                    <h3 className="fields-section-title">More fields</h3>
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
  const id = useId()
  const missing = value !== '' && value !== NO_PROFILE && !options.includes(value)
  return (
    <div className="picker">
      <label className="picker-label" htmlFor={id}>{label}</label>
      <select
        id={id}
        className="picker-select"
        data-field={field}
        value={value}
        onChange={event => onChange(event.target.value)}
      >
        <option value="">Workspace default</option>
        {includeNone && <option value={NO_PROFILE}>No letterhead</option>}
        {options.map(option => (
          <option key={option} value={option}>{option}</option>
        ))}
        {missing && <option value={value}>{value} (missing)</option>}
      </select>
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
    control = (
      <input
        id={id}
        className="field-input"
        data-field={field}
        type="date"
        value={typeof shown === 'string' ? shown : ''}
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
        <p className="field-help">No fields yet.</p>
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
      {items.length === 0 && <p className="field-help">No items yet.</p>}
      {items.length > 0 && (
        <div className="list-items">
          {items.map((item, index) => (
            <div className="list-item" key={index}>
              <div className="list-item-head">
                <h4 className="list-item-title">Item {index + 1}</h4>
                <button
                  className="text-button"
                  type="button"
                  aria-label={`Remove item ${index + 1}`}
                  onClick={() => onChange([...path, index], undefined)}
                >
                  Remove
                </button>
              </div>
              {of.length === 0 ? (
                <p className="field-help">This item has no fields.</p>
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
        <PlusIcon /> Add item
      </button>
    </fieldset>
  )
}
