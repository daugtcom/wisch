/**
 * Framework-free document engine.
 *
 * Pure function — no React, no browser/UI libraries.
 */
export function documentLabel(filename: string): string {
  return filename.replace(/\.md$/, '');
}
