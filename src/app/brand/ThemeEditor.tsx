import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react'
import type { StorageProvider } from '../../core/storage'
import type { WorkspaceFile } from '../../core/workspace'
import { CodeEditor } from '../editor/CodeEditor'
import type { Problem } from '../preview-source'
import { BrandLoading, BrandMissing, BrandSection, DiagnosticsPanel, FieldError } from './BrandBits'
import { themeFontUploadPath, themeLogoUploadPath } from './paths'
import {
  fontFamilySuggestions,
  inspectThemeText,
  isHexColor,
  serializeThemeJson,
  themeFormToJson,
  themeJsonToForm,
  themeProblemsByPath,
  themeTextProblems,
  type ThemeForm,
} from './theme-form'
import type { BrandFileState } from './useBrandFile'

const SIZE_FIELDS = [
  ['body', 'Body size'],
  ['small', 'Small size'],
  ['h1', 'Heading 1'],
  ['h2', 'Heading 2'],
  ['h3', 'Heading 3'],
] as const

const COLOR_FIELDS = [
  ['text', 'Text color'],
  ['accent', 'Accent color'],
  ['muted', 'Muted color'],
] as const

const MARGIN_FIELDS = [
  ['top', 'Top margin'],
  ['right', 'Right margin'],
  ['bottom', 'Bottom margin'],
  ['left', 'Left margin'],
] as const

export interface ThemeEditorProps {
  themeId: string
  path: string
  state: BrandFileState
  update: (next: string) => void
  provider: StorageProvider
  files: readonly WorkspaceFile[]
}

/** Form and JSON editor for one workspace theme, with logo and font uploads. */
export function ThemeEditor({ themeId, path, state, update, provider, files }: ThemeEditorProps) {
  const [jsonMode, setJsonMode] = useState(false)
  const [uploadError, setUploadError] = useState<string>()
  const baseId = useId()
  const stateRef = useRef(state)
  useEffect(() => {
    stateRef.current = state
  }, [state])

  const ready = state.status === 'ready' && state.path === path
  const inspected = useMemo(
    () => (ready ? inspectThemeText(state.text) : undefined),
    [ready, state.text],
  )
  const jsonOk = inspected?.ok === true
  const diagnostics = inspected?.ok ? inspected.diagnostics : []
  const problemsByPath = useMemo(() => themeProblemsByPath(diagnostics), [diagnostics])
  const problems = useMemo<Problem[]>(
    () => (ready ? themeTextProblems(state.text) : []),
    [ready, state.text],
  )
  const form = useMemo(
    () => (inspected?.ok ? themeJsonToForm(inspected.json) : undefined),
    [inspected],
  )
  const families = useMemo(() => {
    const uploaded = files
      .filter(file => file.kind === 'asset' && file.path.startsWith(`themes/${themeId}/`) && /\.(ttf|otf)$/i.test(file.path))
      .map(file => file.path)
    return fontFamilySuggestions([...(form?.fonts.files ?? []), ...uploaded])
  }, [files, form, themeId])

  function applyForm(mutate: (draft: ThemeForm) => void) {
    if (!form) return
    const draft = structuredClone(form)
    mutate(draft)
    update(serializeThemeJson(themeFormToJson(draft)))
  }

  async function upload(kind: 'font' | 'logo', file: File) {
    setUploadError(undefined)
    if (!jsonOk) {
      setUploadError('Fix the theme JSON before uploading files.')
      return
    }
    const target = kind === 'font' ? themeFontUploadPath(themeId, file.name) : themeLogoUploadPath(themeId, file.name)
    if (!target.ok) {
      setUploadError(target.message)
      return
    }
    let bytes: Uint8Array
    try {
      bytes = new Uint8Array(await file.arrayBuffer())
    } catch {
      setUploadError('The file could not be read.')
      return
    }
    const written = await provider.write(target.path, bytes)
    if (!written.ok) {
      setUploadError('The file could not be saved to the workspace.')
      return
    }
    const latest = inspectThemeText(stateRef.current.text)
    if (!latest.ok) return
    const draft = themeJsonToForm(latest.json)
    if (kind === 'font') {
      if (!draft.fonts.files.includes(target.relative)) draft.fonts.files.push(target.relative)
    } else {
      draft.logo = target.relative
    }
    update(serializeThemeJson(themeFormToJson(draft)))
  }

  function onFile(kind: 'font' | 'logo', event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (file) void upload(kind, file)
  }

  const errorsFor = (fieldPath: string) => problemsByPath.get(fieldPath)
  const invalid = (fieldPath: string) => (problemsByPath.get(fieldPath)?.length ?? 0) > 0
  const fontFileErrors = [
    ...(problemsByPath.get('fonts.files') ?? []),
    ...(form?.fonts.files.flatMap((_, index) => problemsByPath.get(`fonts.files[${index}]`) ?? []) ?? []),
  ]

  const panelProblems = inspected
    ? inspected.ok
      ? diagnostics.map(diagnostic => ({ label: diagnostic.path, message: diagnostic.message }))
      : [{ label: 'JSON', message: inspected.problem.message }]
    : []

  return (
    <section className="brand-editor-pane" aria-label="Theme editor">
      <header className="brand-editor-head">
        <div className="brand-editor-title">
          <h2 className="pane-title">{themeId}</h2>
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
            ? <BrandMissing title="This theme no longer exists" path={path} />
            : <BrandLoading label="Opening theme…" />}
        </div>
      ) : jsonMode ? (
        <>
          {panelProblems.length > 0 && (
            <div className="brand-diagnostics-wrap">
              <DiagnosticsPanel problems={panelProblems} />
            </div>
          )}
          <div className="brand-json">
            <CodeEditor
              ariaLabel="Theme JSON"
              value={state.text}
              problems={problems}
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
              <DiagnosticsPanel problems={panelProblems} />
              <p className="brand-hint">Fix the JSON to edit this theme with the form, or switch back to “Edit as JSON”.</p>
            </>
          ) : form && (
            <div className="brand-form">
              <DiagnosticsPanel problems={panelProblems} />

              <BrandSection legend="Name">
                <div className="field" data-invalid={invalid('name') ? '' : undefined}>
                  <label className="field-label" htmlFor={`${baseId}-name`}>Name</label>
                  <input
                    id={`${baseId}-name`}
                    className="field-input"
                    type="text"
                    value={form.name}
                    aria-invalid={invalid('name') || undefined}
                    onChange={event => applyForm(draft => { draft.name = event.target.value })}
                  />
                  <FieldError messages={errorsFor('name')} />
                </div>
              </BrandSection>

              <BrandSection legend="Logo">
                <div className="brand-upload-row">
                  {form.logo ? (
                    <>
                      <code className="brand-file-name">{form.logo}</code>
                      <button
                        className="text-button"
                        type="button"
                        onClick={() => applyForm(draft => { draft.logo = '' })}
                      >
                        Remove logo
                      </button>
                    </>
                  ) : (
                    <span className="field-help">No logo yet. SVG, PNG or JPEG, stored in the theme folder.</span>
                  )}
                  <label className="button brand-upload">
                    Upload logo
                    <input
                      className="visually-hidden"
                      type="file"
                      accept=".svg,.png,.jpg,.jpeg,image/svg+xml,image/png,image/jpeg"
                      onChange={event => onFile('logo', event)}
                    />
                  </label>
                </div>
                <FieldError messages={errorsFor('logo')} />
              </BrandSection>

              <BrandSection legend="Colors">
                <div className="fields-grid">
                  {COLOR_FIELDS.map(([key, label]) => {
                    const value = form.colors[key]
                    const fieldPath = `colors.${key}`
                    const fieldInvalid = invalid(fieldPath)
                    return (
                      <div className="field" data-invalid={fieldInvalid ? '' : undefined} key={key}>
                        <label className="field-label" htmlFor={`${baseId}-${key}`}>{label}</label>
                        <div className="color-input">
                          <input
                            className="color-swatch"
                            type="color"
                            aria-label={`Pick ${label.toLowerCase()}`}
                            value={isHexColor(value) ? value : '#000000'}
                            onChange={event => applyForm(draft => { draft.colors[key] = event.target.value })}
                          />
                          <input
                            id={`${baseId}-${key}`}
                            className="field-input field-input-code"
                            type="text"
                            value={value}
                            spellCheck={false}
                            aria-invalid={fieldInvalid || undefined}
                            onChange={event => applyForm(draft => { draft.colors[key] = event.target.value })}
                          />
                        </div>
                        <FieldError messages={errorsFor(fieldPath)} />
                      </div>
                    )
                  })}
                </div>
              </BrandSection>

              <BrandSection legend="Fonts">
                <div className="fields-grid">
                  {(['body', 'heading'] as const).map(key => {
                    const label = key === 'body' ? 'Body font' : 'Heading font'
                    const fieldPath = `fonts.${key}`
                    return (
                      <div className="field" data-invalid={invalid(fieldPath) ? '' : undefined} key={key}>
                        <label className="field-label" htmlFor={`${baseId}-font-${key}`}>{label}</label>
                        <input
                          id={`${baseId}-font-${key}`}
                          className="field-input"
                          type="text"
                          list={`${baseId}-families`}
                          value={form.fonts[key]}
                          aria-invalid={invalid(fieldPath) || undefined}
                          onChange={event => applyForm(draft => { draft.fonts[key] = event.target.value })}
                        />
                        <FieldError messages={errorsFor(fieldPath)} />
                      </div>
                    )
                  })}
                </div>
                <datalist id={`${baseId}-families`}>
                  {families.map(family => <option key={family} value={family}>{family}</option>)}
                </datalist>
                <div className="brand-subsection">
                  <span className="field-label">Font files</span>
                  {form.fonts.files.length === 0 ? (
                    <p className="field-help">No font files in this theme. Typst uses .ttf and .otf files.</p>
                  ) : (
                    <ul className="brand-file-list">
                      {form.fonts.files.map(file => (
                        <li key={file}>
                          <code className="brand-file-name">{file}</code>
                          <button
                            className="text-button"
                            type="button"
                            aria-label={`Remove ${file}`}
                            onClick={() => applyForm(draft => {
                              draft.fonts.files = draft.fonts.files.filter(entry => entry !== file)
                            })}
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="brand-upload-row">
                    <label className="button brand-upload">
                      Upload font file
                      <input
                        className="visually-hidden"
                        type="file"
                        accept=".ttf,.otf,font/ttf,font/otf"
                        onChange={event => onFile('font', event)}
                      />
                    </label>
                    <span className="field-help">Writes to themes/{themeId}/fonts/</span>
                  </div>
                  <FieldError messages={fontFileErrors} />
                </div>
              </BrandSection>

              <BrandSection legend="Sizes (pt)">
                <div className="fields-grid">
                  {SIZE_FIELDS.map(([key, label]) => {
                    const fieldPath = `sizes.${key}`
                    const fieldInvalid = invalid(fieldPath)
                    return (
                      <div className="field" data-invalid={fieldInvalid ? '' : undefined} key={key}>
                        <label className="field-label" htmlFor={`${baseId}-size-${key}`}>{label}</label>
                        <input
                          id={`${baseId}-size-${key}`}
                          className="field-input"
                          type="text"
                          inputMode="decimal"
                          value={form.sizes[key]}
                          aria-invalid={fieldInvalid || undefined}
                          onChange={event => applyForm(draft => { draft.sizes[key] = event.target.value })}
                        />
                        <FieldError messages={errorsFor(fieldPath)} />
                      </div>
                    )
                  })}
                </div>
              </BrandSection>

              <BrandSection legend="Spacing (mm)">
                <div className="fields-grid">
                  <div className="field" data-invalid={invalid('spacing.paragraph') ? '' : undefined}>
                    <label className="field-label" htmlFor={`${baseId}-spacing-paragraph`}>Paragraph spacing</label>
                    <input
                      id={`${baseId}-spacing-paragraph`}
                      className="field-input"
                      type="text"
                      inputMode="decimal"
                      value={form.spacing.paragraph}
                      aria-invalid={invalid('spacing.paragraph') || undefined}
                      onChange={event => applyForm(draft => { draft.spacing.paragraph = event.target.value })}
                    />
                    <FieldError messages={errorsFor('spacing.paragraph')} />
                  </div>
                  {MARGIN_FIELDS.map(([key, label]) => {
                    const fieldPath = `spacing.margin.${key}`
                    const fieldInvalid = invalid(fieldPath)
                    return (
                      <div className="field" data-invalid={fieldInvalid ? '' : undefined} key={key}>
                        <label className="field-label" htmlFor={`${baseId}-margin-${key}`}>{label}</label>
                        <input
                          id={`${baseId}-margin-${key}`}
                          className="field-input"
                          type="text"
                          inputMode="decimal"
                          value={form.spacing.margin[key]}
                          aria-invalid={fieldInvalid || undefined}
                          onChange={event => applyForm(draft => { draft.spacing.margin[key] = event.target.value })}
                        />
                        <FieldError messages={errorsFor(fieldPath)} />
                      </div>
                    )
                  })}
                </div>
              </BrandSection>

              {uploadError && <p className="brand-inline-error" role="alert">{uploadError}</p>}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
