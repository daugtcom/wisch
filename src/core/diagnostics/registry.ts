import type { DiagnosticSeverity, DiagnosticSource } from './types'

export interface DiagnosticCodeInfo {
  source: DiagnosticSource
  severity: DiagnosticSeverity
  blocksExport: boolean
  summary: string
}

/**
 * Every stable diagnostic code Wisch can emit.
 *
 * Warnings never block export; errors do. Codes missing from this registry are
 * treated as blocking when their severity is `error`.
 */
export const DIAGNOSTIC_CODES = {
  // Frontmatter
  'missing-closing-frontmatter': {
    source: 'frontmatter',
    severity: 'error',
    blocksExport: true,
    summary: 'Frontmatter opened with "---" but has no closing "---".',
  },
  'empty-frontmatter': {
    source: 'frontmatter',
    severity: 'warning',
    blocksExport: false,
    summary: 'The frontmatter block is empty.',
  },
  'malformed-yaml': {
    source: 'frontmatter',
    severity: 'error',
    blocksExport: true,
    summary: 'Frontmatter is not valid YAML.',
  },
  'frontmatter-not-mapping': {
    source: 'frontmatter',
    severity: 'error',
    blocksExport: true,
    summary: 'Frontmatter must be a mapping of fields.',
  },
  'invalid-profile': {
    source: 'frontmatter',
    severity: 'error',
    blocksExport: true,
    summary: 'The profile setting must be a string or null.',
  },
  'invalid-layout': {
    source: 'frontmatter',
    severity: 'error',
    blocksExport: true,
    summary: 'The layout setting must be a string.',
  },
  'invalid-locale-type': {
    source: 'frontmatter',
    severity: 'error',
    blocksExport: true,
    summary: 'The locale setting must be a string.',
  },
  'invalid-title': {
    source: 'frontmatter',
    severity: 'error',
    blocksExport: true,
    summary: 'The title setting must be a string.',
  },
  'invalid-date': {
    source: 'frontmatter',
    severity: 'error',
    blocksExport: true,
    summary: 'The date setting must be a valid ISO date (YYYY-MM-DD).',
  },
  'invalid-template': {
    source: 'frontmatter',
    severity: 'error',
    blocksExport: true,
    summary: 'The template setting must be a string.',
  },

  // Settings resolution
  'missing-profile': {
    source: 'settings',
    severity: 'error',
    blocksExport: true,
    summary: 'The selected profile does not exist in the workspace.',
  },
  'missing-theme': {
    source: 'settings',
    severity: 'error',
    blocksExport: true,
    summary: 'The selected theme does not exist in the workspace.',
  },
  'missing-layout': {
    source: 'settings',
    severity: 'error',
    blocksExport: true,
    summary: 'The selected layout does not exist in the workspace.',
  },
  'invalid-locale': {
    source: 'settings',
    severity: 'error',
    blocksExport: true,
    summary: 'The locale is not a valid BCP 47 language tag.',
  },

  // Theme
  'invalid-theme': {
    source: 'theme',
    severity: 'error',
    blocksExport: true,
    summary: 'The theme JSON is not a valid theme object, or the theme setting is not a string.',
  },
  'missing-name': {
    source: 'theme',
    severity: 'error',
    blocksExport: true,
    summary: 'A theme requires a non-empty name.',
  },
  'invalid-name': {
    source: 'theme',
    severity: 'error',
    blocksExport: true,
    summary: 'The theme name must be a non-empty string.',
  },
  'invalid-logo': {
    source: 'theme',
    severity: 'error',
    blocksExport: true,
    summary: 'The theme logo must be a relative path inside the theme folder.',
  },
  'invalid-color': {
    source: 'theme',
    severity: 'error',
    blocksExport: true,
    summary: 'A theme color must be a #rrggbb hex value.',
  },
  'invalid-font': {
    source: 'theme',
    severity: 'error',
    blocksExport: true,
    summary: 'A theme font family name must be a non-empty string.',
  },
  'invalid-font-file': {
    source: 'theme',
    severity: 'error',
    blocksExport: true,
    summary: 'A theme font file must be a relative .ttf or .otf path inside the theme folder.',
  },
  'invalid-size': {
    source: 'theme',
    severity: 'error',
    blocksExport: true,
    summary: 'A theme font size must be a positive number.',
  },
  'invalid-spacing': {
    source: 'theme',
    severity: 'error',
    blocksExport: true,
    summary: 'A theme spacing value must be a number of zero or more.',
  },
  'invalid-type': {
    source: 'theme',
    severity: 'error',
    blocksExport: true,
    summary: 'A theme section must be an object.',
  },

  // Markdown
  'raw-html': {
    source: 'markdown',
    severity: 'warning',
    blocksExport: false,
    summary: 'Raw HTML is shown as plain text and is never rendered.',
  },
  'unknown-directive': {
    source: 'markdown',
    severity: 'warning',
    blocksExport: false,
    summary: 'An unknown directive is kept as plain text.',
  },
  'invalid-code-language': {
    source: 'markdown',
    severity: 'warning',
    blocksExport: false,
    summary: 'A code fence language is invalid; emitted without language info.',
  },
  'broken-reference': {
    source: 'markdown',
    severity: 'error',
    blocksExport: true,
    summary: 'A reference points to a heading label that does not exist.',
  },
  'duplicate-label': {
    source: 'markdown',
    severity: 'error',
    blocksExport: true,
    summary: 'More than one heading uses the same label.',
  },
  'invalid-label': {
    source: 'markdown',
    severity: 'error',
    blocksExport: true,
    summary: 'A heading label or link target is not a valid Typst label id.',
  },

  // Placeholders
  'blank-placeholder': {
    source: 'placeholder',
    severity: 'error',
    blocksExport: true,
    summary: 'A placeholder resolves to a blank value.',
  },
  'unknown-placeholder': {
    source: 'placeholder',
    severity: 'error',
    blocksExport: true,
    summary: 'A placeholder references a field that does not exist.',
  },

  // Formulas
  'formula-syntax': {
    source: 'formula',
    severity: 'error',
    blocksExport: true,
    summary: 'A formula has invalid syntax.',
  },
  'formula-unknown-field': {
    source: 'formula',
    severity: 'error',
    blocksExport: true,
    summary: 'A formula references a field that does not exist.',
  },
  'formula-not-a-number': {
    source: 'formula',
    severity: 'error',
    blocksExport: true,
    summary: 'A formula references or produces a value that is not a number.',
  },
  'formula-cycle': {
    source: 'formula',
    severity: 'error',
    blocksExport: true,
    summary: 'Formulas reference each other in a cycle.',
  },
  'formula-division-by-zero': {
    source: 'formula',
    severity: 'error',
    blocksExport: true,
    summary: 'A formula divides by zero.',
  },
  'formula-unknown-function': {
    source: 'formula',
    severity: 'error',
    blocksExport: true,
    summary: 'A formula calls a function Wisch does not support.',
  },
  'formula-bad-arguments': {
    source: 'formula',
    severity: 'error',
    blocksExport: true,
    summary: 'A formula calls a function with the wrong arguments.',
  },

  // Layout fields
  'invalid-layout-fields': {
    source: 'layout',
    severity: 'error',
    blocksExport: true,
    summary: 'A layout field declaration block is malformed or invalid.',
  },
  'missing-required-field': {
    source: 'layout',
    severity: 'error',
    blocksExport: true,
    summary: 'A field the layout declares as required is missing.',
  },
  'wrong-field-type': {
    source: 'layout',
    severity: 'error',
    blocksExport: true,
    summary: 'A field value does not match the type declared by the layout.',
  },

  // Media and fonts
  'missing-media': {
    source: 'media',
    severity: 'error',
    blocksExport: true,
    summary: 'A referenced image or media file does not exist.',
  },
  'missing-font': {
    source: 'media',
    severity: 'error',
    blocksExport: true,
    summary: 'A theme font family is neither built in nor provided by a loaded font file.',
  },
  'remote-media': {
    source: 'media',
    severity: 'error',
    blocksExport: true,
    summary: 'Media must be local; nothing is fetched from the internet.',
  },

  // Workspace
  'invalid-workspace-settings': {
    source: 'workspace',
    severity: 'error',
    blocksExport: true,
    summary: 'wisch.json is not valid JSON or is not a JSON object.',
  },
  'missing-template': {
    source: 'workspace',
    severity: 'error',
    blocksExport: true,
    summary: 'A referenced template does not exist in the workspace.',
  },
} as const satisfies Record<string, DiagnosticCodeInfo>

export type DiagnosticCode = keyof typeof DIAGNOSTIC_CODES

/** Returns the registry entry for `code`, or undefined for an unknown code. */
export function getDiagnosticInfo(code: string): DiagnosticCodeInfo | undefined {
  return (DIAGNOSTIC_CODES as Record<string, DiagnosticCodeInfo>)[code]
}
