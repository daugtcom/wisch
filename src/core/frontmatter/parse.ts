import { parseDocument as parseYamlDocument, Document } from 'yaml';
import type { Diagnostic } from './types';

export interface Line {
  text: string;
  startOffset: number;
  endOffset: number;
}

export function splitLines(source: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  while (start <= source.length) {
    const nl = source.indexOf('\n', start);
    const raw = nl === -1 ? source.slice(start) : source.slice(start, nl + 1);
    const lineBreakLength = raw.endsWith('\r\n') ? 2 : raw.endsWith('\n') ? 1 : 0;
    const text = raw.slice(0, raw.length - lineBreakLength);
    const endOffset = nl === -1 ? source.length : nl + 1;
    lines.push({ text, startOffset: start, endOffset });
    start = endOffset;
    if (nl === -1) break;
  }
  return lines;
}

export interface FrontmatterRegion {
  hasFrontmatter: boolean;
  frontmatterText: string;
  bodyText: string;
  bodyStartLine: number;
}

export function locateFrontmatter(source: string, diagnostics: Diagnostic[], filename: string): FrontmatterRegion {
  const lines = splitLines(source);
  const hasOpening = lines.length > 0 && lines[0].text.trim() === '---';

  if (!hasOpening) {
    return { hasFrontmatter: false, frontmatterText: '', bodyText: source, bodyStartLine: 1 };
  }

  let closingIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].text.trim() === '---') {
      closingIdx = i;
      break;
    }
  }

  if (closingIdx === -1) {
    diagnostics.push({
      severity: 'error',
      code: 'missing-closing-frontmatter',
      message: 'Frontmatter opened with "---" but no closing "---" found.',
      line: 1,
      path: filename,
    });
    return { hasFrontmatter: false, frontmatterText: '', bodyText: source, bodyStartLine: 1 };
  }

  const frontmatterStart = lines.length > 1 ? lines[1].startOffset : source.length;
  const frontmatterEnd = lines[closingIdx].startOffset;
  const frontmatterText = source.slice(frontmatterStart, frontmatterEnd);
  const bodyText = source.slice(lines[closingIdx].endOffset);
  const bodyStartLine = closingIdx + 2; // 1-based line number of first body line

  return {
    hasFrontmatter: true,
    frontmatterText,
    bodyText,
    bodyStartLine,
  };
}

export interface YamlParseResult {
  data: Record<string, any>;
  yamlDocument: Document | null;
}

export function parseFrontmatterYaml(frontmatterText: string, diagnostics: Diagnostic[], filename: string): YamlParseResult {
  const trimmed = frontmatterText.trim();
  if (!trimmed) {
    diagnostics.push({
      severity: 'warning',
      code: 'empty-frontmatter',
      message: 'Frontmatter block is empty.',
      line: 1,
      path: filename,
    });
    return { data: {}, yamlDocument: null };
  }

  // `yaml` never throws on bad input; it collects errors on the document.
  // The opening `---` is file line 1, so frontmatter line N is file line N + 1.
  const doc = parseYamlDocument(frontmatterText, { prettyErrors: true });
  if (doc.errors.length > 0) {
    for (const error of doc.errors) {
      diagnostics.push({
        severity: 'error',
        code: 'malformed-yaml',
        message: error.message.split('\n')[0],
        line: (error.linePos?.[0]?.line ?? 1) + 1,
        path: filename,
      });
    }
    return { data: {}, yamlDocument: doc };
  }
  const contents = doc.toJS() as unknown;
  if (contents !== null && (typeof contents !== 'object' || Array.isArray(contents))) {
    diagnostics.push({
      severity: 'error',
      code: 'frontmatter-not-mapping',
      message: 'Frontmatter must be a mapping of fields, such as `title: Offer`.',
      line: 2,
      path: filename,
    });
    return { data: {}, yamlDocument: doc };
  }
  return { data: (contents ?? {}) as Record<string, any>, yamlDocument: doc };
}

export function firstHeading(body: string): string | null {
  const lines = body.split(/\r?\n/);
  let inCodeBlock = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) {
      continue;
    }
    const match = trimmed.match(/^#{1,6}\s(.*)/);
    if (match) {
      return match[1].trim();
    }
  }
  return null;
}

export function labelFromFilename(filename: string): string {
  return filename.replace(/\.md$/i, '');
}