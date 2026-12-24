import { stringify } from 'yaml';
import { readText, writeText } from '../storage/provider';
import type {
  StorageProvider,
  StorageResult,
  VersionTag,
} from '../storage/provider';

/**
 * Sets the `template` field in a markdown source's frontmatter.
 *
 * If the source already has a top-level `template:` field, it is replaced,
 * including any lines of a multi-line value.
 * If the source has a frontmatter block but no `template:` line, the line
 * is appended at the end of the frontmatter.
 * If the source has no frontmatter block, one is created with `template:`.
 *
 * The `templateId` value is YAML-quoted via `stringify` from the `yaml` package
 * so that values that YAML would read as numbers or booleans are handled
 * correctly.
 */
export function setTemplateField(source: string, templateId: string): string {
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = splitLines(source);
  const hasFrontmatter = lines.length > 0 && lines[0].trim() === '---';

  if (!hasFrontmatter) {
    // No frontmatter → create one with `template:` as the only field.
    return ['---', `template: ${stringify(templateId).trimEnd()}`, '---', ...lines].join(newline) + trailingNewline(source);
  }

  // Find the closing `---` of the frontmatter block.
  let closingIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') {
      closingIdx = i;
      break;
    }
  }
  if (closingIdx === -1) {
    // Opening `---` found but no closing `---`; treat as no frontmatter.
    return ['---', `template: ${stringify(templateId).trimEnd()}`, '---', ...lines].join(newline) + trailingNewline(source);
  }

  // Frontmatter body lines are between the opening and closing `---`.
  const field = `template: ${stringify(templateId).trimEnd()}`;
  const fmBody = lines.slice(1, closingIdx);
  const ranges = templateFieldRanges(fmBody);
  if (ranges.length === 0) {
    fmBody.push(field);
  } else {
    // Replace each top-level `template:` field, with all lines of its value.
    for (let r = ranges.length - 1; r >= 0; r--) fmBody.splice(ranges[r][0], ranges[r][1] - ranges[r][0], field);
  }

  const next = [...lines.slice(0, 1), ...fmBody, ...lines.slice(closingIdx)];
  return next.join(newline) + trailingNewline(source);
}

/**
 * Removes the top-level `template` field from a markdown source's frontmatter,
 * if present.
 *
 * Only the field's lines are removed; all other bytes (including other
 * frontmatter fields, nested `template:` keys, the `---` markers, and the
 * body) remain unchanged.
 */
export function removeTemplateField(source: string): string {
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = splitLines(source);
  const hasFrontmatter = lines.length > 0 && lines[0].trim() === '---';

  if (!hasFrontmatter) {
    return source;
  }

  // Find the closing `---` of the frontmatter block.
  let closingIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') {
      closingIdx = i;
      break;
    }
  }
  if (closingIdx === -1) {
    return source;
  }

  // Remove the top-level `template:` field(s), with all lines of their value.
  // Lines after the closing `---` belong to the body and stay untouched.
  const fmBody = lines.slice(1, closingIdx);
  const ranges = templateFieldRanges(fmBody);
  for (let r = ranges.length - 1; r >= 0; r--) fmBody.splice(ranges[r][0], ranges[r][1] - ranges[r][0]);
  const next = [lines[0], ...fmBody, ...lines.slice(closingIdx)];

  return next.join(newline) + trailingNewline(source);
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/**
 * Finds the top-level `template:` fields in the frontmatter lines, as
 * `[start, end)` line ranges that include a multi-line value (indented lines,
 * or `- ` items right below the key). A `template:` key nested in another
 * field is not top-level and is left alone.
 */
function templateFieldRanges(fmBody: string[]): Array<[number, number]> {
  const first = fmBody.find((line) => line.trim() !== '' && !line.trimStart().startsWith('#'));
  if (first === undefined) return [];
  const top = indentOf(first);
  const ranges: Array<[number, number]> = [];
  for (let i = 0; i < fmBody.length; i++) {
    const line = fmBody[i];
    if (indentOf(line) !== top || !/^template:(\s|$)/.test(line.slice(top))) continue;
    const valueOnNextLines = line.slice(top + 'template:'.length).trim() === '';
    let end = i + 1;
    for (let j = i + 1; j < fmBody.length; j++) {
      const next = fmBody[j];
      if (next.trim() === '') continue;
      const indent = indentOf(next);
      const listItem = valueOnNextLines && indent === top && /^-(\s|$)/.test(next.slice(top));
      if (indent <= top && !listItem) break;
      end = j + 1;
    }
    ranges.push([i, end]);
    i = end - 1;
  }
  return ranges;
}

/** Split `source` into lines (without line-break suffixes). */
function splitLines(source: string): string[] {
  const lines: string[] = [];
  let start = 0;
  while (start < source.length) {
    const nl = source.indexOf('\n', start);
    if (nl === -1) {
      lines.push(source.slice(start));
      break;
    }
    const raw = source.slice(start, nl + 1);
    const lineBreakLength = raw.endsWith('\r\n') ? 2 : 1;
    lines.push(raw.slice(0, raw.length - lineBreakLength));
    start = nl + 1;
  }
  if (lines.length === 0 && source.length > 0) {
    // Empty string edge case.
    lines.push('');
  }
  return lines;
}

/**
 * Copies `templates/<templateId>.md` to `targetPath`, adding
 * `template: <templateId>` to the copy's frontmatter.
 *
 * Returns a typed `target-exists` error if `targetPath` already exists,
 * or `missing-template` if the template cannot be read.
 */
export async function createFromTemplate(
  provider: StorageProvider,
  templateId: string,
  targetPath: string,
): Promise<StorageResult<VersionTag>> {
  const templatePath = `templates/${templateId}.md`;

  const template = await readText(provider, templatePath);
  if (!template.ok) {
    return {
      ok: false,
      error: { code: 'missing-template', path: templatePath },
    };
  }

  const source = template.value.text;
  const next = setTemplateField(source, templateId);

  const written = await writeText(provider, targetPath, next, null);
  if (!written.ok && written.error.code === 'conflict') {
    return { ok: false, error: { code: 'target-exists', path: targetPath } };
  }
  return written;
}

/**
 * Byte-for-byte copies `sourcePath` to `targetPath`.
 * The source's `template:` field is left unchanged.
 * Returns a typed `target-exists` error if `targetPath` already exists.
 */
export async function duplicateDocument(
  provider: StorageProvider,
  sourcePath: string,
  targetPath: string,
): Promise<StorageResult<VersionTag>> {
  const source = await readText(provider, sourcePath);
  if (!source.ok) {
    return {
      ok: false,
      error: { code: 'not-found', path: sourcePath },
    };
  }

  const written = await writeText(provider, targetPath, source.value.text, null);
  if (!written.ok && written.error.code === 'conflict') {
    return { ok: false, error: { code: 'target-exists', path: targetPath } };
  }
  return written;
}

/**
 * Copies `documentPath` to `templates/<templateId>.md`, removing the
 * `template:` line from the copy's frontmatter if present.
 *
 * Returns a typed `target-exists` error if the template file already exists.
 */
export async function saveAsTemplate(
  provider: StorageProvider,
  documentPath: string,
  templateId: string,
): Promise<StorageResult<VersionTag>> {
  const document = await readText(provider, documentPath);
  if (!document.ok) {
    return {
      ok: false,
      error: { code: 'not-found', path: documentPath },
    };
  }

  const source = document.value.text;
  const next = removeTemplateField(source);

  const written = await writeText(
    provider,
    `templates/${templateId}.md`,
    next,
    null,
  );
  if (!written.ok && written.error.code === 'conflict') {
    return { ok: false, error: { code: 'target-exists', path: `templates/${templateId}.md` } };
  }
  return written;
}

/** Whether the source ends with a line break, and which one. */
function trailingNewline(source: string): string {
  if (source.endsWith('\r\n')) return '\r\n';
  if (source.endsWith('\n')) return '\n';
  return '';
}
