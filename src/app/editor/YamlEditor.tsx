import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { yaml } from '@codemirror/lang-yaml'
import { EditorState } from '@codemirror/state'
import { EditorView, drawSelection, keymap } from '@codemirror/view'
import { useEffect, useRef } from 'react'
import { editorTheme, wischSyntaxHighlighting } from './theme'

export interface YamlEditorProps {
  value: string
  onChange: (next: string) => void
}

/** The closing `---` needs a line break before it; the editor does not show that one. */
function withoutClosingNewline(text: string): string {
  return text.endsWith('\n') ? text.slice(0, -1) : text
}

/**
 * A small YAML editor for the frontmatter block only. The Fields pane shows it
 * in "Edit as YAML" mode; changes write back to the same document source.
 */
export function YamlEditor({ value, onChange }: YamlEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const lastEmittedRef = useRef<string | null>(null)
  const initialValueRef = useRef(withoutClosingNewline(value))

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: initialValueRef.current,
        extensions: [
          history(),
          drawSelection(),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({
            'aria-label': 'Frontmatter YAML',
            spellcheck: 'false',
            autocapitalize: 'off',
            autocorrect: 'off',
          }),
          yaml(),
          wischSyntaxHighlighting,
          editorTheme,
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.updateListener.of(update => {
            if (!update.docChanged) return
            const next = update.state.doc.toString()
            lastEmittedRef.current = next
            onChangeRef.current(next)
          }),
        ],
      }),
    })
    viewRef.current = view
    return () => {
      viewRef.current = null
      view.destroy()
    }
    // Created once; external value changes are synced below.
  }, [])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const incoming = withoutClosingNewline(value)
    if (view.state.doc.toString() === incoming) return
    // Echoes of our own edits come back with the closing newline restored.
    if (lastEmittedRef.current !== null && withoutClosingNewline(lastEmittedRef.current) === incoming) {
      return
    }
    lastEmittedRef.current = null
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: incoming } })
  }, [value])

  return <div className="yaml-editor" ref={hostRef} />
}
