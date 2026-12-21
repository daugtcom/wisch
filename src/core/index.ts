/**
 * Framework-free document engine.
 *
 * Pure function — no React, no browser/UI libraries.
 */
import { parseDocument } from './frontmatter';

export {
  fillPlaceholders,
  escapeMarkdown,
  type FillPlaceholdersResult,
  type PlaceholderContext,
  type PlaceholderOptions,
} from './placeholders';

/**
 * Label a document by its frontmatter `title`, then its first Markdown
 * heading (ignoring fenced code blocks), then its filename without `.md`.
 */
export function documentLabel(source: string, filename: string): string {
  const parsed = parseDocument(source, filename);
  return parsed.label;
}
