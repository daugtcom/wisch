import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { yamlFrontmatter } from '@codemirror/lang-yaml'
import { linter, lintGutter, openLintPanel, setDiagnostics, type Diagnostic as LintDiagnostic } from '@codemirror/lint'
import { Compartment, EditorState, StateEffect, StateField, type Range } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  drawSelection,
  dropCursor,
  keymap,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { Problem } from '../preview-source'
import { lintProblems } from './diagnostics'
import { scanDirectives, scanLiquid, type PlaceholderMark } from './liquid'
import { editorTheme, wischSyntaxHighlighting } from './theme'

export interface CodeEditorHandle {
  focus(): void
  /** Highlights [from, to) in draft blue; cleared on the next edit. */
  markAgentEdit(from: number, to: number): void
  clearAgentEdit(): void
  /** Opens the list of problems; choosing one jumps to its line. */
  openProblems(): void
  /** Selects a 1-based source line, scrolls it to the middle and focuses the editor. */
  revealLine(line: number): void
}

export interface CodeEditorProps {
  value: string
  disabled?: boolean
  /** Problems from the export gate, with 1-based source lines. */
  problems: readonly Problem[]
  /** Output placeholders that resolve to blank or unknown values. */
  placeholders: readonly PlaceholderMark[]
  /** The source text the problems and placeholders were computed from. */
  analysisText?: string
  agentEditRange?: { from: number; to: number } | null
  /** Accessible name of the editing surface; documents use the default. */
  ariaLabel?: string
  onChange: (next: string) => void
  /** Called with the 1-based line of the primary cursor when it moves. */
  onCursorLine?: (line: number) => void
}

const outputMark = Decoration.mark({ class: 'cm-placeholder cm-liquid' })
const tagMark = Decoration.mark({ class: 'cm-liquid-tag' })
const keywordMark = Decoration.mark({ class: 'cm-liquid-keyword' })
const directiveMark = Decoration.mark({ class: 'cm-directive' })
const directiveFenceMark = Decoration.mark({ class: 'cm-directive-fence' })
const directiveNameMark = Decoration.mark({ class: 'cm-directive-name' })
const directiveAttrsMark = Decoration.mark({ class: 'cm-directive-attrs' })
const agentEditMark = Decoration.mark({ class: 'cm-agent-edit' })

function buildMarkupDecorations(view: EditorView): DecorationSet {
  const source = view.state.doc.toString()
  const visible = view.visibleRanges
  const inView = (from: number, to: number) =>
    visible.some(range => to >= range.from && from <= range.to)
  const ranges: Range<Decoration>[] = []

  for (const token of scanLiquid(source)) {
    if (!inView(token.from, token.to)) continue
    if (token.kind === 'output') {
      ranges.push(outputMark.range(token.from, token.to))
    } else {
      ranges.push(tagMark.range(token.from, token.to))
      if (token.keyword) {
        const end = token.contentFrom + token.keyword.length
        if (end > token.contentFrom) ranges.push(keywordMark.range(token.contentFrom, end))
      }
    }
  }

  for (const directive of scanDirectives(source)) {
    if (!inView(directive.from, directive.to)) continue
    if (directive.to > directive.from) ranges.push(directiveMark.range(directive.from, directive.to))
    ranges.push(directiveFenceMark.range(directive.fenceFrom, directive.fenceTo))
    if (directive.nameFrom !== undefined && directive.nameTo !== undefined) {
      ranges.push(directiveNameMark.range(directive.nameFrom, directive.nameTo))
    }
    if (directive.attrsFrom !== undefined && directive.attrsTo !== undefined) {
      ranges.push(directiveAttrsMark.range(directive.attrsFrom, directive.attrsTo))
    }
  }

  return Decoration.set(ranges, true)
}

const markupPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.decorations = buildMarkupDecorations(view)
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildMarkupDecorations(update.view)
      }
    }
  },
  { decorations: plugin => plugin.decorations },
)

const setPlaceholderMarksEffect = StateEffect.define<readonly PlaceholderMark[]>()

const placeholderMarksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, transaction) {
    let next = transaction.docChanged ? Decoration.none : decorations
    for (const effect of transaction.effects) {
      if (!effect.is(setPlaceholderMarksEffect)) continue
      const ranges: Range<Decoration>[] = []
      const length = transaction.state.doc.length
      for (const mark of effect.value) {
        const from = Math.max(0, Math.min(mark.from, length))
        const to = Math.max(0, Math.min(mark.to, length))
        if (to <= from) continue
        const className = mark.status === 'blank'
          ? 'cm-placeholder-problem cm-placeholder-blank'
          : 'cm-placeholder-problem cm-placeholder-unknown'
        ranges.push(Decoration.mark({ class: className }).range(from, to))
      }
      next = Decoration.set(ranges, true)
    }
    return next
  },
  provide: field => EditorView.decorations.from(field),
})

const setAgentEditEffect = StateEffect.define<{ from: number; to: number } | null>()

const agentEditField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, transaction) {
    let next = decorations.map(transaction.changes)
    const length = transaction.state.doc.length
    let applied = false
    for (const effect of transaction.effects) {
      if (!effect.is(setAgentEditEffect)) continue
      applied = true
      if (!effect.value) {
        next = Decoration.none
        continue
      }
      const from = Math.max(0, Math.min(effect.value.from, length))
      const to = Math.max(0, Math.min(effect.value.to, length))
      next = to > from ? Decoration.set([agentEditMark.range(from, to)]) : Decoration.none
    }
    if (transaction.docChanged && !applied) next = Decoration.none
    return next
  },
  provide: field => EditorView.decorations.from(field),
})

/**
 * The document source editor: CodeMirror 6 with YAML frontmatter, Markdown,
 * Liquid and directive highlighting, inline lint diagnostics, blank
 * placeholder marks and agent-edit highlights. Uncontrolled while typing;
 * external `value` changes replace the document.
 */
export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  { value, disabled = false, problems, placeholders, analysisText, agentEditRange, ariaLabel = 'Document source', onChange, onCursorLine },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const onCursorLineRef = useRef(onCursorLine)
  const lastLineRef = useRef<number | null>(null)
  const lastEmittedRef = useRef<string | null>(null)
  const syncingRef = useRef(false)
  const problemsRef = useRef<readonly LintDiagnostic[]>([])
  const initialRef = useRef({ value, disabled, ariaLabel })
  const [editable] = useState(() => new Compartment())

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    onCursorLineRef.current = onCursorLine
  }, [onCursorLine])

  useImperativeHandle(ref, () => ({
    focus() {
      viewRef.current?.focus()
    },
    markAgentEdit(from, to) {
      viewRef.current?.dispatch({ effects: setAgentEditEffect.of({ from, to }) })
    },
    clearAgentEdit() {
      viewRef.current?.dispatch({ effects: setAgentEditEffect.of(null) })
    },
    openProblems() {
      const view = viewRef.current
      if (view) openLintPanel(view)
    },
    revealLine(line) {
      const view = viewRef.current
      if (!view) return
      const doc = view.state.doc
      const number = Math.max(1, Math.min(Math.trunc(line), doc.lines))
      const target = doc.line(number)
      view.dispatch({
        selection: { anchor: target.from, head: target.to },
        effects: EditorView.scrollIntoView(target.from, { y: 'center' }),
      })
      view.focus()
    },
  }), [])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const initial = initialRef.current
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: initial.value,
        extensions: [
          history(),
          drawSelection(),
          dropCursor(),
          EditorState.allowMultipleSelections.of(true),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({
            'aria-label': initial.ariaLabel,
            spellcheck: 'false',
            autocapitalize: 'off',
            autocorrect: 'off',
          }),
          editable.of([
            EditorView.editable.of(!initial.disabled),
            EditorState.readOnly.of(initial.disabled),
          ]),
          yamlFrontmatter({ content: markdown({ base: markdownLanguage }) }),
          wischSyntaxHighlighting,
          editorTheme,
          markupPlugin,
          placeholderMarksField,
          agentEditField,
          linter(() => problemsRef.current, { delay: 300 }),
          lintGutter(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.updateListener.of(update => {
            if (update.docChanged && !syncingRef.current) {
              const next = update.state.doc.toString()
              lastEmittedRef.current = next
              problemsRef.current = []
              onChangeRef.current(next)
            }
            if (!syncingRef.current && (update.selectionSet || update.docChanged)) {
              const line = update.state.doc.lineAt(update.state.selection.main.head).number
              hostRef.current?.setAttribute('data-cursor-line', String(line))
              if (line !== lastLineRef.current) {
                lastLineRef.current = line
                onCursorLineRef.current?.(line)
              }
            }
          }),
        ],
      }),
    })
    viewRef.current = view
    host.setAttribute('data-cursor-line', '1')
    return () => {
      viewRef.current = null
      view.destroy()
    }
    // The editor is created once per document; props are synced by the effects below.
  }, [editable])

  // External value changes (document load, Paste from AI) replace the content;
  // edits echoed back from our own update listener are ignored.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (value === lastEmittedRef.current) return
    if (value === view.state.doc.toString()) {
      lastEmittedRef.current = value
      return
    }
    syncingRef.current = true
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } })
    syncingRef.current = false
    lastEmittedRef.current = value
  }, [value])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: editable.reconfigure([
        EditorView.editable.of(!disabled),
        EditorState.readOnly.of(disabled),
      ]),
    })
  }, [disabled, editable])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({ effects: setAgentEditEffect.of(agentEditRange ?? null) })
  }, [agentEditRange])

  useEffect(() => {
    const view = viewRef.current
    if (!view || analysisText === undefined) return
    // Ignore stale analysis; a newer edit arrived before the debounce fired.
    if (view.state.doc.toString() !== analysisText) return
    const diagnostics = lintProblems(view.state.doc, problems)
    problemsRef.current = diagnostics
    view.dispatch(setDiagnostics(view.state, diagnostics))
  }, [problems, analysisText])

  useEffect(() => {
    const view = viewRef.current
    if (!view || analysisText === undefined) return
    if (view.state.doc.toString() !== analysisText) return
    view.dispatch({ effects: setPlaceholderMarksEffect.of(placeholders) })
  }, [placeholders, analysisText])

  return <div className="code-editor" ref={hostRef} />
})
