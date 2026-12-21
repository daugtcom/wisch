import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { EditorView } from '@codemirror/view'

/**
 * Editor chrome styled entirely through the app's design tokens, so light and
 * dark follow `prefers-color-scheme` without a separate theme.
 */
export const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'var(--ground)',
    color: 'var(--ink)',
    fontSize: '0.84375rem',
  },
  '&.cm-focused': {
    outline: 'none',
    boxShadow: 'inset 0 0 0 1px color-mix(in oklab, var(--focus) 50%, transparent)',
  },
  '.cm-scroller': {
    fontFamily: 'var(--font-code)',
    lineHeight: '1.7',
    color: 'var(--ink)',
    overflow: 'auto',
  },
  '.cm-content': {
    padding: '18px 22px 48px 4px',
    caretColor: 'var(--focus)',
    minHeight: '100%',
  },
  '.cm-line': {
    padding: '0',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--focus)',
    borderLeftWidth: '1.5px',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--selection)',
  },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    color: 'var(--faint)',
    border: 'none',
  },
  '.cm-gutter-lint': {
    width: '16px',
    paddingLeft: '6px',
  },
  '.cm-gutter-lint .cm-gutterElement': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0',
  },
  '.cm-gutter-lint .cm-lint-marker': {
    width: '7px',
    height: '7px',
  },
  '.cm-lint-marker-error': {
    content: '""',
    display: 'block',
    width: '7px',
    height: '7px',
    borderRadius: '50%',
    backgroundColor: 'var(--error)',
  },
  '.cm-lint-marker-warning': {
    content: '""',
    display: 'block',
    width: '0',
    height: '0',
    borderLeft: '4px solid transparent',
    borderRight: '4px solid transparent',
    borderBottom: '7px solid var(--warning)',
  },
  '.cm-lintRange': {
    backgroundImage: 'none',
    paddingBottom: '0',
  },
  '.cm-lintRange-error': {
    textDecorationLine: 'underline',
    textDecorationStyle: 'wavy',
    textDecorationColor: 'var(--error)',
    textUnderlineOffset: '3px',
  },
  '.cm-lintRange-warning': {
    textDecorationLine: 'underline',
    textDecorationStyle: 'wavy',
    textDecorationColor: 'var(--warning)',
    textUnderlineOffset: '3px',
  },
  '.cm-lintRange-active': {
    backgroundColor: 'var(--error-soft)',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--raised)',
    color: 'var(--ink)',
    border: '1px solid var(--line)',
    borderRadius: '8px',
    boxShadow: 'var(--popup-shadow)',
    overflow: 'hidden',
  },
  '.cm-tooltip-lint': {
    padding: '0',
    margin: '0',
  },
  '.cm-diagnostic': {
    padding: '7px 10px',
    fontFamily: 'var(--font-ui)',
    fontSize: 'var(--text-sm)',
    lineHeight: '1.5',
    borderLeft: '3px solid var(--line-strong)',
  },
  '.cm-diagnostic-error': {
    borderLeftColor: 'var(--error)',
  },
  '.cm-diagnostic-warning': {
    borderLeftColor: 'var(--warning)',
  },
  '.cm-diagnosticText': {
    color: 'var(--ink)',
  },
})

/**
 * Syntax colours map to CSS classes in `workbench.css`; the classes use the
 * design tokens so the same style works in light and dark mode.
 */
export const wischHighlightStyle = HighlightStyle.define([
  { tag: [tags.heading1, tags.heading2, tags.heading3, tags.heading4, tags.heading5, tags.heading6, tags.heading], class: 'cm-heading' },
  { tag: tags.strong, class: 'cm-strong' },
  { tag: tags.emphasis, class: 'cm-emphasis' },
  { tag: tags.strikethrough, class: 'cm-strike' },
  { tag: tags.link, class: 'cm-link' },
  { tag: tags.url, class: 'cm-url' },
  { tag: tags.monospace, class: 'cm-code' },
  { tag: tags.quote, class: 'cm-quote' },
  { tag: tags.list, class: 'cm-list' },
  { tag: [tags.processingInstruction, tags.contentSeparator], class: 'cm-mark' },
  { tag: tags.labelName, class: 'cm-label' },
  { tag: [tags.meta, tags.typeName], class: 'cm-meta' },
  { tag: [tags.comment, tags.lineComment], class: 'cm-comment' },
  { tag: tags.string, class: 'cm-string' },
  { tag: [tags.integer, tags.float], class: 'cm-number' },
  { tag: tags.bool, class: 'cm-bool' },
  { tag: tags.null, class: 'cm-null' },
  { tag: [tags.propertyName, tags.definition(tags.propertyName)], class: 'cm-key' },
  { tag: [tags.punctuation, tags.separator], class: 'cm-punctuation' },
  { tag: tags.escape, class: 'cm-escape' },
  { tag: tags.character, class: 'cm-escape' },
])

export const wischSyntaxHighlighting = syntaxHighlighting(wischHighlightStyle)
