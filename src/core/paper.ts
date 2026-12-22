/** Page formats a workspace can choose. Typst names differ for US Letter. */
export const PAPER_FORMATS = ['a4', 'letter'] as const
export type PaperFormat = (typeof PAPER_FORMATS)[number]
export const DEFAULT_PAPER_FORMAT: PaperFormat = 'a4'

export function isPaperFormat(value: unknown): value is PaperFormat {
  return value === 'a4' || value === 'letter'
}

export function typstPaper(format: PaperFormat): 'a4' | 'us-letter' {
  return format === 'letter' ? 'us-letter' : 'a4'
}
