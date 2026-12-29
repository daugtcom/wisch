import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import type { StorageProvider } from '../../storage'
import type { WorkspaceFile } from '../../core-wasm/workspace'
import { json } from '@codemirror/lang-json'
import { CodeEditor } from '../editor/CodeEditor'
import { PickerSelect } from '../PickerSelect'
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
  themeProblemsFor,
  type ThemeForm,
  type ThemeInspection,
} from './theme-form'
import { useCoreQuery } from '../core-hooks'
import type { BrandFileState } from './useBrandFile'
import { useT } from '../preferences'

const SIZE_FIELDS = ['body', 'small', 'h1', 'h2', 'h3'] as const
const COLOR_FIELDS = ['text', 'accent', 'muted'] as const
const MARGIN_FIELDS = ['top', 'right', 'bottom', 'left'] as const
type T = ReturnType<typeof useT>
const sizeLabel = (key: typeof SIZE_FIELDS[number], t: T) => ({
  body: t('Body size', 'Textgröße'), small: t('Small size', 'Kleine Größe'), h1: t('Heading 1', 'Überschrift 1'), h2: t('Heading 2', 'Überschrift 2'), h3: t('Heading 3', 'Überschrift 3'),
}[key])
const colorLabel = (key: typeof COLOR_FIELDS[number], t: T) => ({
  text: t('Text color', 'Textfarbe'), accent: t('Accent color', 'Akzentfarbe'), muted: t('Muted color', 'Gedämpfte Farbe'),
}[key])
const marginLabel = (key: typeof MARGIN_FIELDS[number], t: T) => ({
  top: t('Top margin', 'Oberer Rand'), right: t('Right margin', 'Rechter Rand'), bottom: t('Bottom margin', 'Unterer Rand'), left: t('Left margin', 'Linker Rand'),
}[key])

export interface ThemeEditorProps {
  action?: ReactNode
  themeId: string
  path: string
  state: BrandFileState
  update: (next: string) => void
  provider: StorageProvider
  files: readonly WorkspaceFile[]
}

/** Form and JSON editor for one workspace theme, with logo and font uploads. */
export function ThemeEditor({ themeId, path, state, update, provider, files, action }: ThemeEditorProps) {
  const t = useT()
  const [jsonMode, setJsonMode] = useState(false)
  const [uploadError, setUploadError] = useState<string>()
  const baseId = useId()
  const stateRef = useRef(state)
  useEffect(() => {
    stateRef.current = state
  }, [state])

  const ready = state.status === 'ready' && state.path === path
  const inspected = useCoreQuery<ThemeInspection | undefined>(
    [ready, state.text],
    () => (ready ? inspectThemeText(state.text) : undefined),
    { keepPrevious: true },
  )
  const jsonOk = inspected?.ok === true
  const diagnostics = inspected?.ok ? inspected.diagnostics : []
  const problemsByPath = useMemo(() => themeProblemsByPath(diagnostics), [diagnostics])
  const problems = useMemo<Problem[]>(
    () => (ready && inspected ? themeProblemsFor(state.text, inspected) : []),
    [ready, state.text, inspected],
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
      setUploadError(t('Fix the theme JSON before uploading files.', 'Korrigiere das Theme-JSON, bevor du Dateien hochlädst.'))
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
      setUploadError(t('The file could not be read.', 'Die Datei konnte nicht gelesen werden.'))
      return
    }
    const written = await provider.write(target.path, bytes)
    if (!written.ok) {
      setUploadError(t('The file could not be saved to the workspace.', 'Die Datei konnte nicht im Arbeitsbereich gespeichert werden.'))
      return
    }
    const latest = await inspectThemeText(stateRef.current.text)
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
    <section className="brand-editor-pane" aria-label={t('Theme editor', 'Design-Editor')}>
      <header className="brand-editor-head">
        <div className="brand-editor-title">
          <h2 className="pane-title">{themeId}</h2>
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
            ? <BrandMissing title={t('This theme no longer exists', 'Dieses Design existiert nicht mehr')} path={path} />
            : <BrandLoading label={t('Opening theme…', 'Design wird geöffnet…')} />}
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
              ariaLabel={t('Theme JSON', 'Design-JSON')}
              language={json()}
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
              <p className="brand-hint">{t('Fix the JSON to edit this theme with the form, or switch back to “Edit as JSON”.', 'Korrigiere das JSON, um dieses Design im Formular zu bearbeiten, oder wechsle zurück zu „Als JSON bearbeiten“.')}</p>
            </>
          ) : form && (
            <div className="brand-form">
              <DiagnosticsPanel problems={panelProblems} />

              <BrandSection legend={t('Name', 'Name')}>
                <div className="field" data-invalid={invalid('name') ? '' : undefined}>
                  <label className="field-label" htmlFor={`${baseId}-name`}>{t('Name', 'Name')}</label>
                  <input
                    id={`${baseId}-name`}
                    className="field-input"
                    type="text"
                    autoComplete="off"
                    value={form.name}
                    aria-invalid={invalid('name') || undefined}
                    onChange={event => applyForm(draft => { draft.name = event.target.value })}
                  />
                  <FieldError messages={errorsFor('name')} />
                </div>
              </BrandSection>

              <BrandSection legend={t('Logo', 'Logo')}>
                <div className="brand-upload-row">
                  {form.logo ? (
                    <>
                      <code className="brand-file-name">{form.logo}</code>
                      <button
                        className="text-button"
                        type="button"
                        onClick={() => applyForm(draft => { draft.logo = '' })}
                      >
                        {t('Remove logo', 'Logo entfernen')}
                      </button>
                    </>
                  ) : (
                    <span className="field-help">{t('No logo yet. SVG, PNG or JPEG, stored in the theme folder.', 'Noch kein Logo. SVG, PNG oder JPEG, im Design-Ordner gespeichert.')}</span>
                  )}
                  <label className="button brand-upload">
                    {t('Upload logo', 'Logo hochladen')}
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

              <BrandSection legend={t('Colors', 'Farben')}>
                <div className="fields-grid">
                  {COLOR_FIELDS.map(key => {
                    const label = colorLabel(key, t)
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
                            aria-label={t(`Pick ${label.toLowerCase()}`, `${label} wählen`)}
                            value={isHexColor(value) ? value : '#000000'}
                            onChange={event => applyForm(draft => { draft.colors[key] = event.target.value })}
                          />
                          <input
                            id={`${baseId}-${key}`}
                            className="field-input field-input-code"
                            type="text"
                            autoComplete="off"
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

              <BrandSection legend={t('Fonts', 'Schriften')}>
                <p className="field-help">{t('Base families: Literata, Manrope and Inter. Upload .ttf or .otf files to use your own fonts.', 'Grundschriften: Literata, Manrope und Inter. Lade .ttf- oder .otf-Dateien hoch, um eigene Schriften zu verwenden.')}</p>
                <div className="fields-grid">
                  {(['body', 'heading'] as const).map(key => {
                    const label = key === 'body' ? t('Body font', 'Textschrift') : t('Heading font', 'Überschriftenschrift')
                    const fieldPath = `fonts.${key}`
                    return (
                      <div className="field" data-invalid={invalid(fieldPath) ? '' : undefined} key={key}>
                        <label className="field-label" htmlFor={`${baseId}-font-${key}`}>{label}</label>
                        <PickerSelect
                          id={`${baseId}-font-${key}`}
                          data-field={fieldPath}
                          aria-label={label}
                          value={form.fonts[key]}
                          items={[...new Set([...families, ...(form.fonts[key] ? [form.fonts[key]] : [])])].map(family => ({ value: family, label: family }))}
                          onChange={value => applyForm(draft => { draft.fonts[key] = value })}
                        />
                        <FieldError messages={errorsFor(fieldPath)} />
                      </div>
                    )
                  })}
                </div>
                <div className="brand-subsection">
                  <span className="field-label">{t('Font files', 'Schriftdateien')}</span>
                  {form.fonts.files.length === 0 ? (
                    <p className="field-help">{t('No font files in this theme. Typst uses .ttf and .otf files.', 'Keine Schriftdateien in diesem Design. Typst verwendet .ttf- und .otf-Dateien.')}</p>
                  ) : (
                    <ul className="brand-file-list">
                      {form.fonts.files.map(file => (
                        <li key={file}>
                          <code className="brand-file-name">{file}</code>
                          <button
                            className="text-button"
                            type="button"
                            aria-label={t(`Remove ${file}`, `${file} entfernen`)}
                            onClick={() => applyForm(draft => {
                              draft.fonts.files = draft.fonts.files.filter(entry => entry !== file)
                            })}
                          >
                            {t('Remove', 'Entfernen')}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="brand-upload-row">
                    <label className="button brand-upload">
                      {t('Upload font file', 'Schriftdatei hochladen')}
                      <input
                        className="visually-hidden"
                        type="file"
                        accept=".ttf,.otf,font/ttf,font/otf"
                        onChange={event => onFile('font', event)}
                      />
                    </label>
                    <span className="field-help">{t(`Writes to themes/${themeId}/fonts/`, `Wird in themes/${themeId}/fonts/ gespeichert`)}</span>
                  </div>
                  <FieldError messages={fontFileErrors} />
                </div>
              </BrandSection>

              <BrandSection legend={t('Sizes (pt)', 'Größen (pt)')}>
                <div className="fields-grid">
                  {SIZE_FIELDS.map(key => {
                    const label = sizeLabel(key, t)
                    const fieldPath = `sizes.${key}`
                    const fieldInvalid = invalid(fieldPath)
                    return (
                      <div className="field" data-invalid={fieldInvalid ? '' : undefined} key={key}>
                        <label className="field-label" htmlFor={`${baseId}-size-${key}`}>{label}</label>
                        <input
                          id={`${baseId}-size-${key}`}
                          className="field-input"
                          type="text"
                          autoComplete="off"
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

              <BrandSection legend={t('Spacing (mm)', 'Abstände (mm)')}>
                <div className="fields-grid">
                  <div className="field" data-invalid={invalid('spacing.paragraph') ? '' : undefined}>
                    <label className="field-label" htmlFor={`${baseId}-spacing-paragraph`}>{t('Paragraph spacing', 'Absatzabstand')}</label>
                    <input
                      id={`${baseId}-spacing-paragraph`}
                      className="field-input"
                      type="text"
                      autoComplete="off"
                      inputMode="decimal"
                      value={form.spacing.paragraph}
                      aria-invalid={invalid('spacing.paragraph') || undefined}
                      onChange={event => applyForm(draft => { draft.spacing.paragraph = event.target.value })}
                    />
                    <FieldError messages={errorsFor('spacing.paragraph')} />
                  </div>
                  {MARGIN_FIELDS.map(key => {
                    const label = marginLabel(key, t)
                    const fieldPath = `spacing.margin.${key}`
                    const fieldInvalid = invalid(fieldPath)
                    return (
                      <div className="field" data-invalid={fieldInvalid ? '' : undefined} key={key}>
                        <label className="field-label" htmlFor={`${baseId}-margin-${key}`}>{label}</label>
                        <input
                          id={`${baseId}-margin-${key}`}
                          className="field-input"
                          type="text"
                          autoComplete="off"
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
