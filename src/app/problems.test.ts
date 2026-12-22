import { describe, expect, it } from 'vitest'
import {
  groupProblems,
  problemLocation,
  problemSourceLabel,
  problemSummary,
  problemTarget,
  renderFailureProblem,
  sortProblems,
  type Problem,
} from './problems'

function problem(overrides: Partial<Problem>): Problem {
  return { severity: 'error', message: 'bad', source: 'markdown', ...overrides }
}

describe('sortProblems', () => {
  it('puts errors before warnings, then lines, fields, files and unlocated problems', () => {
    const result = sortProblems([
      problem({ severity: 'warning', message: 'warning line 1', line: 1 }),
      problem({ message: 'line 9', line: 9 }),
      problem({ message: 'field total', source: 'formula', field: 'total' }),
      problem({ message: 'line 3', line: 3 }),
      problem({ message: 'theme field', source: 'theme', file: 'themes/acme/theme.json', field: 'colors.accent' }),
      problem({ message: 'workspace', source: 'workspace', file: 'wisch.json' }),
      problem({ message: 'unlocated', source: 'workspace' }),
    ])

    expect(result.map(item => item.message)).toEqual([
      'line 3',
      'line 9',
      'field total',
      'theme field',
      'workspace',
      'unlocated',
      'warning line 1',
    ])
  })

  it('orders fields alphabetically and does not mutate its input', () => {
    const input = [
      problem({ message: 'b', source: 'layout', field: 'b.field' }),
      problem({ message: 'a', source: 'layout', field: 'a.field' }),
    ]
    expect(sortProblems(input).map(item => item.message)).toEqual(['a', 'b'])
    expect(input.map(item => item.message)).toEqual(['b', 'a'])
  })
})

describe('groupProblems', () => {
  it('groups sorted errors and warnings, omitting empty groups', () => {
    const warnings = [problem({ severity: 'warning', message: 'w', line: 2 })]
    const errors = [
      problem({ message: 'later', line: 5 }),
      problem({ message: 'earlier', line: 1 }),
    ]

    expect(groupProblems([...warnings, ...errors])).toEqual([
      { severity: 'error', label: 'Errors', problems: [errors[1], errors[0]] },
      { severity: 'warning', label: 'Warnings', problems: warnings },
    ])
    expect(groupProblems(warnings)).toEqual([
      { severity: 'warning', label: 'Warnings', problems: warnings },
    ])
    expect(groupProblems([])).toEqual([])
  })

  it('summarises counts with singular and plural labels', () => {
    expect(problemSummary([problem({ line: 1 }), problem({ line: 2 })])).toBe('2 errors')
    expect(problemSummary([problem({ line: 1 }), problem({ severity: 'warning', line: 2 })])).toBe('1 error, 1 warning')
    expect(problemSummary([problem({ severity: 'warning', line: 2 })])).toBe('1 warning')
  })
})

describe('problemTarget and location', () => {
  it('opens field-located layout problems in the form even when a line exists', () => {
    const field = problem({ source: 'layout', code: 'missing-required-field', field: 'recipient.name', line: 5 })
    expect(problemTarget(field)).toEqual({ kind: 'field', field: 'recipient.name' })
    expect(problemLocation(field)).toBe('Field recipient.name')
  })

  it('opens line-located diagnostics in the editor', () => {
    const line = problem({ line: 7 })
    expect(problemTarget(line)).toEqual({ kind: 'line', line: 7 })
    expect(problemLocation(line)).toBe('Line 7')
    const formula = problem({ source: 'formula', field: 'total', line: 4 })
    expect(problemTarget(formula)).toEqual({ kind: 'line', line: 4 })
  })

  it('opens file-based theme, layout and workspace problems in the fields area', () => {
    const theme = problem({ source: 'theme', file: 'themes/acme/theme.json', field: 'colors.accent' })
    expect(problemTarget(theme)).toEqual({ kind: 'area', field: 'theme' })
    expect(problemLocation(theme)).toBe('themes/acme/theme.json · colors.accent')

    const layout = problem({ source: 'layout', code: 'invalid-layout-fields', file: 'layouts/broken.typ', fileLine: 4 })
    expect(problemTarget(layout)).toEqual({ kind: 'area', field: 'layout' })
    expect(problemLocation(layout)).toBe('layouts/broken.typ:4')

    const media = problem({ source: 'media', code: 'missing-media', file: 'themes/acme' })
    expect(problemTarget(media)).toEqual({ kind: 'area', field: 'theme' })
    expect(problemLocation(media)).toBe('themes/acme')

    const workspace = problem({ source: 'workspace', code: 'invalid-workspace-settings', file: 'wisch.json' })
    expect(problemTarget(workspace)).toEqual({ kind: 'area' })
    expect(problemLocation(workspace)).toBe('wisch.json')
  })

  it('keeps field-only settings problems on their field', () => {
    const locale = problem({ source: 'settings', code: 'invalid-locale', field: 'locale' })
    expect(problemTarget(locale)).toEqual({ kind: 'field', field: 'locale' })
    expect(problemLocation(locale)).toBe('Field locale')
    expect(problemLocation(problem({}))).toBe('Document')
  })

  it('labels every diagnostic source and render failures', () => {
    expect(problemSourceLabel(problem({ source: 'frontmatter' }))).toBe('frontmatter')
    expect(problemSourceLabel(problem({ source: 'settings' }))).toBe('settings')
    expect(problemSourceLabel(problem({ source: 'formula' }))).toBe('formula')
    expect(problemSourceLabel(problem({ source: 'placeholder' }))).toBe('placeholder')
    expect(problemSourceLabel(problem({ source: 'markdown' }))).toBe('markdown')
    expect(problemSourceLabel(problem({ source: 'layout' }))).toBe('layout')
    expect(problemSourceLabel(problem({ source: 'theme' }))).toBe('theme')
    expect(problemSourceLabel(problem({ source: 'media' }))).toBe('media')
    expect(problemSourceLabel(problem({ source: 'workspace' }))).toBe('workspace')

    const render = renderFailureProblem('Typst failed')
    expect(render).toEqual({
      severity: 'error',
      code: 'render-failed',
      source: 'render',
      message: 'Typst failed',
    })
    expect(problemSourceLabel(render)).toBe('render')
    expect(renderFailureProblem('   ').message).toBe('The preview could not be updated.')
  })
})
