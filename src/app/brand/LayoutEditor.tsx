import { useMemo } from 'react'
import { parseLayoutFields } from '../../core/layouts'
import { CodeEditor } from '../editor/CodeEditor'
import type { Problem } from '../preview-source'
import { BrandLoading, BrandMissing } from './BrandBits'
import type { BrandFileState } from './useBrandFile'

export interface LayoutEditorProps {
  layoutId: string
  path: string
  state: BrandFileState
  update: (next: string) => void
}

/** A workspace layout in the shared CodeMirror editor, with field-declaration diagnostics. */
export function LayoutEditor({ layoutId, path, state, update }: LayoutEditorProps) {
  const ready = state.status === 'ready' && state.path === path
  const problems = useMemo<Problem[]>(() => {
    if (!ready) return []
    return parseLayoutFields(state.text).diagnostics.map(diagnostic => ({
      severity: diagnostic.severity,
      code: diagnostic.code,
      message: diagnostic.message,
      ...(diagnostic.location && 'line' in diagnostic.location ? { line: diagnostic.location.line } : {}),
    }))
  }, [ready, state.text])

  return (
    <section className="brand-editor-pane" aria-label="Layout editor">
      <header className="brand-editor-head">
        <div className="brand-editor-title">
          <h2 className="pane-title">{layoutId}</h2>
          <p className="brand-path">{path}</p>
        </div>
      </header>
      {!ready ? (
        <div className="brand-editor-body">
          {state.status === 'missing' && state.path === path
            ? <BrandMissing title="This layout no longer exists" path={path} />
            : <BrandLoading label="Opening layout…" />}
        </div>
      ) : (
        <div className="brand-json">
          <CodeEditor
            ariaLabel="Layout source"
            value={state.text}
            problems={problems}
            placeholders={[]}
            analysisText={state.text}
            onChange={update}
          />
        </div>
      )}
    </section>
  )
}
