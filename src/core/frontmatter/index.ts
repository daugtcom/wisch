import { readFileSync } from 'fs';
import type { ParsedDocument, Settings, Diagnostic } from './types';
import { parseDocument as parseYamlDocument, Document } from 'yaml';
import { locateFrontmatter } from './parse';
import { parseFrontmatterYaml } from './parse';
import { firstHeading } from './parse';
import { validateReservedFields } from './validate';

export function parseDocument(source: string, filename: string): ParsedDocument {
  const diagnostics: Diagnostic[] = [];

  // 1. Locate frontmatter region
  const { hasFrontmatter, frontmatterText, bodyText, bodyStartLine } = locateFrontmatter(
    source,
    diagnostics,
    filename,
  );

  // 2. Parse frontmatter YAML if present
  let yamlDocument: Document | null = null;
  let data: Record<string, any> = {};
  if (hasFrontmatter && frontmatterText.trim() !== '') {
    const yamlResult = parseFrontmatterYaml(frontmatterText, diagnostics, filename);
    data = yamlResult.data;
    yamlDocument = yamlResult.yamlDocument;
  }

  // 3. Validate reserved fields and build settings
  const settings = validateReservedFields(data, diagnostics, filename);

  // 4. Compute label
  let label: string;
  if (settings.title && typeof settings.title === 'string' && settings.title.trim() !== '') {
    label = settings.title.trim();
  } else {
    const heading = firstHeading(bodyText);
    if (heading !== null) {
      label = heading;
    } else {
      label = filename.replace(/\.md$/i, '');
    }
  }

  // 5. Ensure yamlDocument is null when there was no frontmatter
  if (!hasFrontmatter) {
    yamlDocument = null;
  }

  return {
    data,
    settings,
    body: bodyText,
    bodyStartLine,
    label,
    diagnostics,
    yamlDocument,
  };
}

/**
 * Read a .md file and parse its frontmatter.
 * @param filename Path to the markdown file.
 * @returns Parsed document with data, settings, body, label, diagnostics and yaml document.
 */
export function readDocument(filename: string): ParsedDocument {
  const source = readFileSync(filename, 'utf8');
  return parseDocument(source, filename);
}