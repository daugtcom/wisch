import type { ReactNode } from 'react'
import { useT } from '../preferences'

export interface BrandProblem {
  /** Field path such as `colors.accent`, or `JSON` for a syntax error. */
  label?: string
  message: string
}

/** Readable diagnostics above a Brand editor; errors are never hidden in a tooltip only. */
export function DiagnosticsPanel({ problems }: { problems: readonly BrandProblem[] }) {
  const t = useT()
  if (problems.length === 0) return null
  return (
    <div className="brand-diagnostics" role="alert">
      <p className="brand-diagnostics-title">
        {problems.length === 1 ? t('Not saved: 1 problem', 'Nicht gespeichert: 1 Problem') : t(`Not saved: ${problems.length} problems`, `Nicht gespeichert: ${problems.length} Probleme`)}
      </p>
      <ul className="brand-diagnostics-list">
        {problems.map((problem, index) => (
          <li key={`${problem.label ?? ''}-${index}`}>
            {problem.label && <code>{problem.label}</code>} {problem.message}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function FieldError({ messages }: { messages: readonly string[] | undefined }) {
  if (!messages || messages.length === 0) return null
  return (
    <div className="field-errors">
      {messages.map((message, index) => (
        <p className="field-error" key={`${message}-${index}`}>{message}</p>
      ))}
    </div>
  )
}

export function BrandSection({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="field-group brand-section">
      <legend className="field-legend">{legend}</legend>
      {children}
    </fieldset>
  )
}

export function BrandLoading({ label }: { label: string }) {
  return <p className="brand-loading">{label}</p>
}

export function BrandMissing({ title, path }: { title: string; path: string }) {
  const t = useT()
  return (
    <div className="brand-missing">
      <h1 className="notice-title">{title}</h1>
      <p className="notice-text">{t(`“${path}” could not be read. It may have been moved or deleted.`, `„${path}“ konnte nicht gelesen werden. Möglicherweise wurde die Datei verschoben oder gelöscht.`)}</p>
    </div>
  )
}
