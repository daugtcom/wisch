import { Dialog } from '@base-ui/react/dialog'
import { useEffect, useState } from 'react'
import { createAgentCommands, type AgentResult, type ValidateResult } from '../core-wasm/agent-commands'
import { extractMarkdownFromAiAnswer } from '../core-wasm/agents'
import type { Diagnostic } from '../diagnostics'
import { normalizePath, type StorageProvider } from '../storage'
import { createAgentEngine } from './agent/render'
import { useT } from './preferences'
import { useCoreQuery } from './core-hooks'
import type { ReplaceResult } from './useDocument'

type ValidationState =
  | { status: 'idle' }
  | { status: 'validating' }
  | { status: 'done'; result: ValidateResult }
  | { status: 'error'; message: string }

/** Runs the agents' validation against the pasted source without writing it. */
async function validateCandidate(
  provider: StorageProvider,
  path: string,
  content: string,
): Promise<AgentResult<ValidateResult>> {
  const normalized = normalizePath(path)
  const target = normalized.ok ? normalized.value : path
  const candidate = new TextEncoder().encode(content)
  const overlay: StorageProvider = {
    list: () => provider.list(),
    read: async candidatePath => {
      const normalizedCandidate = normalizePath(candidatePath)
      const key = normalizedCandidate.ok ? normalizedCandidate.value : candidatePath
      if (key === target) return { ok: true, value: { bytes: candidate.slice(), versionTag: 'candidate' } }
      return provider.read(candidatePath)
    },
    write: (candidatePath, bytes, expected) => provider.write(candidatePath, bytes, expected),
    delete: (candidatePath, expected) => provider.delete(candidatePath, expected),
    watch: listener => provider.watch(listener),
  }
  const locale = typeof navigator === 'undefined' ? 'en' : navigator.language
  const commands = createAgentCommands({ provider: overlay, analyze: createAgentEngine(overlay, locale).analyze })
  try {
    return await commands.validate({ path: target })
  } finally {
    commands.dispose()
  }
}

function locationLabel(location: Diagnostic['location'], t: ReturnType<typeof useT>): string {
  if (!location) return ''
  if ('line' in location) return t(`Line ${location.line}: `, `Zeile ${location.line}: `)
  if ('field' in location) return `${location.field}: `
  return ''
}

export function PasteFromAiDialog({ open, onOpenChange, provider, path, onReplace }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  provider: StorageProvider
  path: string
  onReplace: (next: string) => Promise<ReplaceResult>
}) {
  const t = useT()
  const [answer, setAnswer] = useState('')
  const [validation, setValidation] = useState<ValidationState>({ status: 'idle' })
  const [replacing, setReplacing] = useState(false)
  const [replaceError, setReplaceError] = useState<string>()
  const extracted = useCoreQuery([answer], () => extractMarkdownFromAiAnswer(answer), { keepPrevious: true }) ?? ''

  useEffect(() => {
    if (!open) return
    setAnswer('')
    setValidation({ status: 'idle' })
    setReplacing(false)
    setReplaceError(undefined)
  }, [open])

  async function validate() {
    if (!extracted) return
    setValidation({ status: 'validating' })
    setReplaceError(undefined)
    try {
      const result = await validateCandidate(provider, path, extracted)
      if (result.ok) setValidation({ status: 'done', result: result.value })
      else setValidation({ status: 'error', message: result.error.message ?? result.error.code })
    } catch (error) {
      setValidation({ status: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }

  async function replace() {
    if (!extracted || validation.status !== 'done') return
    setReplacing(true)
    setReplaceError(undefined)
    try {
      const result = await onReplace(extracted)
      if (!result.ok) setReplaceError(result.message)
      else onOpenChange(false)
    } finally {
      setReplacing(false)
    }
  }

  const canReplace = extracted.length > 0 && validation.status === 'done' && !replacing

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="dialog" aria-labelledby="paste-from-ai-title">
          <Dialog.Title className="dialog-title" id="paste-from-ai-title">{t('Paste from AI', 'Von KI einfügen')}</Dialog.Title>
          <Dialog.Description className="dialog-text">
            {t('Paste the assistant’s answer. If the document is wrapped in a', 'Füge die Antwort des Assistenten ein. Wenn das Dokument in einen')} <code>```markdown</code> {t('block, Wisch uses what is inside. Validate first to see problems before replacing this document.', 'Block eingebettet ist, verwendet Wisch den Inhalt daraus. Prüfe zuerst, um Probleme vor dem Ersetzen dieses Dokuments zu sehen.')}
          </Dialog.Description>

          <textarea
            className="dialog-textarea"
            aria-label={t('Assistant answer', 'Antwort des Assistenten')}
            spellCheck={false}
            rows={12}
            value={answer}
            onChange={event => {
              setAnswer(event.target.value)
              setValidation({ status: 'idle' })
              setReplaceError(undefined)
            }}
            placeholder={'```markdown\n# Your document\n...\n```'}
          />

          <p className="dialog-hint">
            {extracted
              ? t(`Found a document: ${extracted.split('\n').length} lines, ${extracted.length} characters.`, `Dokument gefunden: ${extracted.split('\n').length} Zeilen, ${extracted.length} Zeichen.`)
              : t('Paste an answer containing a Markdown document.', 'Füge eine Antwort mit einem Markdown-Dokument ein.')}
          </p>

          {validation.status === 'error' && (
            <p className="dialog-error" role="alert">{validation.message}</p>
          )}
          {validation.status === 'done' && (
            <ValidationReport result={validation.result} t={t} />
          )}
          {replaceError && <p className="dialog-error" role="alert">{replaceError}</p>}

          <div className="dialog-actions">
            <Dialog.Close className="button">{t('Cancel', 'Abbrechen')}</Dialog.Close>
            <button
              className="button"
              type="button"
              disabled={!extracted || validation.status === 'validating' || replacing}
              onClick={() => void validate()}
            >
              {validation.status === 'validating' ? t('Validating…', 'Wird geprüft…') : t('Validate', 'Prüfen')}
            </button>
            <button
              className="button"
              data-variant="primary"
              type="button"
              disabled={!canReplace}
              onClick={() => void replace()}
            >
              {replacing ? t('Replacing…', 'Wird ersetzt…') : t('Replace document', 'Dokument ersetzen')}
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function ValidationReport({ result, t }: { result: ValidateResult; t: ReturnType<typeof useT> }) {
  if (result.diagnostics.length === 0) {
    return <p className="dialog-good" role="status">{t('No problems found. Ready to replace the document.', 'Keine Probleme gefunden. Das Dokument kann ersetzt werden.')}</p>
  }
  return (
    <div className="dialog-report" role="status">
      <p className="dialog-report-title">
        {result.diagnostics.length === 1 ? t('1 problem', '1 Problem') : t(`${result.diagnostics.length} problems`, `${result.diagnostics.length} Probleme`)}
        {result.canExport ? t(' (PDF export still works)', ' (PDF-Export funktioniert weiterhin)') : t(' (PDF export is blocked)', ' (PDF-Export ist blockiert)')}
      </p>
      <ul className="diagnostics" aria-label={t('Diagnostics', 'Diagnosen')}>
        {result.diagnostics.map((diagnostic, index) => (
          <li key={`${diagnostic.code}-${index}`} className="diagnostic" data-severity={diagnostic.severity}>
            <span className="diagnostic-severity">{diagnostic.severity}</span>
            <span>
              {locationLabel(diagnostic.location, t)}
              {diagnostic.message}
              {diagnostic.suggestion ? t(` Did you mean “${diagnostic.suggestion}”?`, ` Meinten Sie „${diagnostic.suggestion}“?`) : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
