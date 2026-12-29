import { bracketMatching, HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { yamlLanguage } from '@codemirror/lang-yaml'
import { type EditorState, type Range } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'
import { highlightTree, tags } from '@lezer/highlight'
import { typst_lezer } from 'codemirror-lang-typst/lezer'
import type { ReactNode } from 'react'
import { chain, parseLayoutFields } from '../../core-wasm'
import { useCoreQuery } from '../core-hooks'
import { CodeEditor } from '../editor/CodeEditor'
import { wischHighlightStyle } from '../editor/theme'
import type { Problem } from '../preview-source'
import { BrandLoading, BrandMissing } from './BrandBits'
import type { BrandFileState } from './useBrandFile'
import { useT } from '../preferences'

// The field declaration is YAML inside Typst comments. Replace the slashes
// with spaces so the YAML token offsets still match the original document.
function highlightDeclaration({ doc }: EditorState) {
  if (!/^\/\/\s*---\s*$/.test(doc.line(1).text)) return Decoration.none
  const lines = ['']
  for (let i = 2; i <= doc.lines; i++) {
    const line = doc.line(i).text
    if (!line.startsWith('//') || /^\/\/\s*---\s*$/.test(line)) break
    lines.push(`  ${line.slice(2)}`)
  }
  const tree = yamlLanguage.parser.parse(lines.join('\n'))
  const marks: Range<Decoration>[] = []
  highlightTree(tree, wischHighlightStyle, (start, end, classes) => {
    const offset = doc.line(1).length
    marks.push(Decoration.mark({ class: `cm-layout-field ${classes}` }).range(start + offset, end + offset))
  })
  return Decoration.set(marks)
}

export const typstLanguage = [
  typst_lezer(),
  bracketMatching(),
  EditorView.decorations.compute(['doc'], highlightDeclaration),
  syntaxHighlighting(HighlightStyle.define([
    { tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword], class: 'cm-typst-keyword' },
    { tag: [tags.function(tags.variableName), tags.definition(tags.variableName), tags.propertyName], class: 'cm-key' },
    { tag: [tags.number, tags.unit, tags.bool], class: 'cm-number' },
    { tag: tags.string, class: 'cm-typst-string' },
  ])),
]

export interface LayoutEditorProps {
  layoutId: string
  path: string
  state: BrandFileState
  update: (next: string) => void
  action?: ReactNode
}

/** A workspace layout in the shared CodeMirror editor, with field-declaration diagnostics. */
export function LayoutEditor({ layoutId, path, state, update, action }: LayoutEditorProps) {
  const t = useT()
  const ready = state.status === 'ready' && state.path === path
  const problems = useCoreQuery<Problem[]>([ready, state.text], () => (
    ready
      ? chain(parseLayoutFields(state.text), ({ diagnostics }) => diagnostics.map(diagnostic => ({
          severity: diagnostic.severity,
          code: diagnostic.code,
          message: diagnostic.message,
          ...(diagnostic.location && 'line' in diagnostic.location ? { line: diagnostic.location.line } : {}),
        })))
      : []
  ), { keepPrevious: true }) ?? []

  return (
    <section className="brand-editor-pane" aria-label={t('Layout editor', 'Layout-Editor')}>
      <header className="brand-editor-head">
        <div className="brand-editor-title">
          <h2 className="pane-title">{layoutId}</h2>
          <p className="brand-path">{path}</p>
        </div>
        {action}
      </header>
      {!ready ? (
        <div className="brand-editor-body">
          {state.status === 'missing' && state.path === path
            ? <BrandMissing title={t('This layout no longer exists', 'Dieses Layout existiert nicht mehr')} path={path} />
            : <BrandLoading label={t('Opening layout…', 'Layout wird geöffnet…')} />}
        </div>
      ) : (
        <div className="brand-json">
          <CodeEditor
            ariaLabel={t('Layout source', 'Layout-Quelltext')}
            language={typstLanguage}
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
