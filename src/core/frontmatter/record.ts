import { stringify } from 'yaml';
import { parseDocument } from './index';
import { locateFrontmatter } from './parse';

export interface ActiveSettings {
  profile: string | null;
  theme: string;
  layout: string;
  locale: string;
}

export interface RecordSettingsResult {
  source: string;
  changed: boolean;
}

const RESERVED_SETTINGS: Array<keyof ActiveSettings> = [
  'profile',
  'theme',
  'layout',
  'locale',
];

export function recordSettings(
  source: string,
  filename: string,
  active: ActiveSettings
): RecordSettingsResult {
  const parsed = parseDocument(source, filename);

  // Never rewrite invalid frontmatter.
  if (parsed.diagnostics.some((d) => d.severity === 'error')) {
    return { source, changed: false };
  }

  // Determine which reserved settings are missing from the frontmatter.
  // Existing values (including `profile: null`) are never changed.
  const missing = RESERVED_SETTINGS.filter((key) => parsed.data[key] === undefined);

  if (missing.length === 0) {
    return { source, changed: false };
  }

  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  // Quote values YAML would otherwise read as numbers or booleans (`2026`, `yes`).
  const missingLines = missing
    .map((key) => `${key}: ${stringify(active[key]).trimEnd()}${newline}`)
    .join('');

  const { hasFrontmatter, frontmatterText, bodyText } = locateFrontmatter(
    source,
    [],
    filename
  );

  const newSource =
    `---${newline}` +
    frontmatterText +
    missingLines +
    `---${newline}` +
    bodyText;

  return { source: newSource, changed: true };
}
