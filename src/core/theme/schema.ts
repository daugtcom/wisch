import { z } from 'zod'
import { normalizePath } from '../storage/provider'

/**
 * Font families shipped with Wisch and loaded for every render, usable in any
 * theme without a font file. Other names need the theme's own font files.
 */
export const BUILTIN_FONTS = ['Inter', 'Literata', 'Manrope'] as const

export type BuiltinFont = (typeof BUILTIN_FONTS)[number]

export interface ThemeColors {
  text: string
  accent: string
  muted: string
}

export interface ThemeFonts {
  /** Font family name selected by Typst, e.g. `Inter` or a built-in family. */
  body: string
  heading: string
  /** Optional font files relative to the theme folder (`.ttf` or `.otf`). */
  files?: string[]
}

export interface ThemeSizes {
  /** Points. */
  body: number
  small: number
  h1: number
  h2: number
  h3: number
}

export interface ThemeSpacing {
  /** Millimetres. */
  paragraph: number
  /** Millimetres. */
  margin: { top: number; right: number; bottom: number; left: number }
}

export interface Theme {
  name: string
  /** Path relative to the theme folder, e.g. `logo.svg`. */
  logo?: string
  colors: ThemeColors
  /** Font family names, plus optional custom font files relative to the theme folder. */
  fonts: ThemeFonts
  sizes: ThemeSizes
  spacing: ThemeSpacing
}

export type ThemeDiagnosticSeverity = 'error' | 'warning'

export interface ThemeDiagnostic {
  severity: ThemeDiagnosticSeverity
  code: string
  message: string
  path: string
}

export interface ParsedTheme {
  theme: Theme
  diagnostics: ThemeDiagnostic[]
}

export const DEFAULT_THEME: Theme = {
  name: 'Untitled',
  colors: { text: '#1a1a1a', accent: '#165949', muted: '#6b7280' },
  fonts: { body: 'Inter', heading: 'Inter' },
  sizes: { body: 11, small: 9, h1: 24, h2: 16, h3: 13 },
  spacing: { paragraph: 3, margin: { top: 22, right: 22, bottom: 22, left: 22 } },
}

const colorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'must be a #rrggbb hex color')

const relativePathSchema = z.string().transform((value, ctx) => {
  const result = normalizePath(value)
  if (!result.ok) {
    ctx.addIssue({ code: 'custom', message: 'must be a relative path inside the theme folder' })
    return z.NEVER
  }
  return result.value
})

const familySchema = z.string().refine(value => value.trim().length > 0, 'must not be empty')

const fontFileSchema = z.string().transform((value, ctx) => {
  const result = normalizePath(value)
  if (!result.ok) {
    ctx.addIssue({ code: 'custom', message: 'must be a relative path inside the theme folder' })
    return z.NEVER
  }
  if (!/\.(ttf|otf)$/i.test(result.value)) {
    ctx.addIssue({ code: 'custom', message: 'must be a .ttf or .otf font file' })
    return z.NEVER
  }
  return result.value
})

const sizeSchema = z.number().finite().positive()
const spacingSchema = z.number().finite().min(0)
const nameSchema = z.string().refine(value => value.trim().length > 0, 'must not be empty')

const colorsSchema = z.object({
  text: colorSchema,
  accent: colorSchema,
  muted: colorSchema,
})

const fontsSchema = z.object({
  body: familySchema,
  heading: familySchema,
  files: z.array(fontFileSchema).optional(),
})

const sizesSchema = z.object({
  body: sizeSchema,
  small: sizeSchema,
  h1: sizeSchema,
  h2: sizeSchema,
  h3: sizeSchema,
})

const marginSchema = z.object({
  top: spacingSchema,
  right: spacingSchema,
  bottom: spacingSchema,
  left: spacingSchema,
})

const spacingSchemaObject = z.object({
  paragraph: spacingSchema,
  margin: marginSchema,
})

/** Complete theme JSON schema, with defaults for every field except `name`. */
export const themeSchema = z.object({
  name: nameSchema,
  logo: relativePathSchema.optional(),
  colors: colorsSchema.default(() => ({ ...DEFAULT_THEME.colors })),
  fonts: fontsSchema.default(() => ({ ...DEFAULT_THEME.fonts })),
  sizes: sizesSchema.default(() => ({ ...DEFAULT_THEME.sizes })),
  spacing: spacingSchemaObject.default(() => ({
    paragraph: DEFAULT_THEME.spacing.paragraph,
    margin: { ...DEFAULT_THEME.spacing.margin },
  })),
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function field<T>(
  schema: z.ZodType<T>,
  value: unknown,
  path: string,
  fallback: T,
  diagnostics: ThemeDiagnostic[],
  code: string,
  missingCode?: string,
): T {
  if (value === undefined) {
    if (missingCode) {
      diagnostics.push({ severity: 'error', code: missingCode, message: 'is required', path })
    }
    return fallback
  }
  const parsed = schema.safeParse(value)
  if (parsed.success) return parsed.data
  diagnostics.push({
    severity: 'error',
    code,
    message: parsed.error.issues[0]?.message ?? 'is invalid',
    path,
  })
  return fallback
}

function section(
  value: unknown,
  path: string,
  diagnostics: ThemeDiagnostic[],
): Record<string, unknown> | undefined {
  if (value === undefined) return undefined
  if (isRecord(value)) return value
  diagnostics.push({ severity: 'error', code: 'invalid-type', message: 'must be an object', path })
  return undefined
}

function parseSection<T extends object>(
  value: unknown,
  path: string,
  diagnostics: ThemeDiagnostic[],
  parseFields: (source: Record<string, unknown>) => T,
  fallback: T,
): T {
  const source = section(value, path, diagnostics)
  return source ? parseFields(source) : fallback
}

/**
 * Parses theme JSON without throwing. Every invalid field produces an error
 * diagnostic and falls back to its default; missing optional fields use defaults silently.
 */
export function parseTheme(json: unknown): ParsedTheme {
  const diagnostics: ThemeDiagnostic[] = []
  try {
    if (!isRecord(json)) {
      diagnostics.push({
        severity: 'error',
        code: 'invalid-theme',
        message: 'theme must be a JSON object',
        path: '',
      })
      return { theme: structuredClone(DEFAULT_THEME), diagnostics }
    }

    const name = field(
      nameSchema,
      json.name,
      'name',
      DEFAULT_THEME.name,
      diagnostics,
      'invalid-name',
      'missing-name',
    )

    let logo: string | undefined
    if (json.logo !== undefined) {
      const parsed = relativePathSchema.safeParse(json.logo)
      if (parsed.success) logo = parsed.data
      else {
        diagnostics.push({
          severity: 'error',
          code: 'invalid-logo',
          message: parsed.error.issues[0]?.message ?? 'is invalid',
          path: 'logo',
        })
      }
    }

    const colors = parseSection(
      json.colors,
      'colors',
      diagnostics,
      source => ({
        text: field(colorSchema, source.text, 'colors.text', DEFAULT_THEME.colors.text, diagnostics, 'invalid-color'),
        accent: field(colorSchema, source.accent, 'colors.accent', DEFAULT_THEME.colors.accent, diagnostics, 'invalid-color'),
        muted: field(colorSchema, source.muted, 'colors.muted', DEFAULT_THEME.colors.muted, diagnostics, 'invalid-color'),
      }),
      { ...DEFAULT_THEME.colors },
    )

    const fonts = parseSection(
      json.fonts,
      'fonts',
      diagnostics,
      source => {
        const body = field(
          familySchema,
          source.body,
          'fonts.body',
          DEFAULT_THEME.fonts.body,
          diagnostics,
          'invalid-font',
        )
        const heading = field(
          familySchema,
          source.heading,
          'fonts.heading',
          DEFAULT_THEME.fonts.heading,
          diagnostics,
          'invalid-font',
        )
        let files: string[] | undefined
        if (source.files !== undefined) {
          if (!Array.isArray(source.files)) {
            diagnostics.push({
              severity: 'error',
              code: 'invalid-font-file',
              message: 'must be a list of .ttf or .otf font file paths',
              path: 'fonts.files',
            })
          } else {
            files = []
            source.files.forEach((entry, index) => {
              const parsed = fontFileSchema.safeParse(entry)
              if (parsed.success) files!.push(parsed.data)
              else {
                diagnostics.push({
                  severity: 'error',
                  code: 'invalid-font-file',
                  message: parsed.error.issues[0]?.message ?? 'is invalid',
                  path: `fonts.files[${index}]`,
                })
              }
            })
          }
        }
        return { body, heading, ...(files === undefined ? {} : { files }) }
      },
      { ...DEFAULT_THEME.fonts },
    )

    const sizes = parseSection(
      json.sizes,
      'sizes',
      diagnostics,
      source => ({
        body: field(sizeSchema, source.body, 'sizes.body', DEFAULT_THEME.sizes.body, diagnostics, 'invalid-size'),
        small: field(sizeSchema, source.small, 'sizes.small', DEFAULT_THEME.sizes.small, diagnostics, 'invalid-size'),
        h1: field(sizeSchema, source.h1, 'sizes.h1', DEFAULT_THEME.sizes.h1, diagnostics, 'invalid-size'),
        h2: field(sizeSchema, source.h2, 'sizes.h2', DEFAULT_THEME.sizes.h2, diagnostics, 'invalid-size'),
        h3: field(sizeSchema, source.h3, 'sizes.h3', DEFAULT_THEME.sizes.h3, diagnostics, 'invalid-size'),
      }),
      { ...DEFAULT_THEME.sizes },
    )

    const spacing = parseSection(
      json.spacing,
      'spacing',
      diagnostics,
      source => ({
        paragraph: field(
          spacingSchema,
          source.paragraph,
          'spacing.paragraph',
          DEFAULT_THEME.spacing.paragraph,
          diagnostics,
          'invalid-spacing',
        ),
        margin: parseSection(
          source.margin,
          'spacing.margin',
          diagnostics,
          marginSource => ({
            top: field(
              spacingSchema,
              marginSource.top,
              'spacing.margin.top',
              DEFAULT_THEME.spacing.margin.top,
              diagnostics,
              'invalid-spacing',
            ),
            right: field(
              spacingSchema,
              marginSource.right,
              'spacing.margin.right',
              DEFAULT_THEME.spacing.margin.right,
              diagnostics,
              'invalid-spacing',
            ),
            bottom: field(
              spacingSchema,
              marginSource.bottom,
              'spacing.margin.bottom',
              DEFAULT_THEME.spacing.margin.bottom,
              diagnostics,
              'invalid-spacing',
            ),
            left: field(
              spacingSchema,
              marginSource.left,
              'spacing.margin.left',
              DEFAULT_THEME.spacing.margin.left,
              diagnostics,
              'invalid-spacing',
            ),
          }),
          { ...DEFAULT_THEME.spacing.margin },
        ),
      }),
      { paragraph: DEFAULT_THEME.spacing.paragraph, margin: { ...DEFAULT_THEME.spacing.margin } },
    )

    return { theme: { name, ...(logo === undefined ? {} : { logo }), colors, fonts, sizes, spacing }, diagnostics }
  } catch (error) {
    diagnostics.push({
      severity: 'error',
      code: 'invalid-theme',
      message: error instanceof Error ? error.message : 'theme could not be parsed',
      path: '',
    })
    return { theme: structuredClone(DEFAULT_THEME), diagnostics }
  }
}
