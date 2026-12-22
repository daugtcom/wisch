import type { ParsedDocument } from '../frontmatter/types';
import { parseDocument } from '../frontmatter';
import { diffWordsWithSpace } from 'diff';
import { listEntries, readEntry } from './index';
import type { StorageProvider } from '../storage/provider';
import type { HistoryEntry } from './types';

export interface FieldChange {
  path: string;
  kind: 'added' | 'removed' | 'changed';
  before?: unknown;
  after?: unknown;
}

export interface TextChange {
  kind: 'equal' | 'added' | 'removed';
  value: string;
}

export interface CompareResult {
  fields: FieldChange[];
  text: TextChange[];
  fieldsUnavailable?: boolean;
}

/** A diagnostic error code that means the frontmatter is malformed. */
const MALFORMED_CODES = new Set(['malformed-yaml', 'frontmatter-not-mapping', 'missing-closing-frontmatter']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    !(value instanceof RegExp)
  );
}

/**
 * Flatten a JSON-like data structure into a map of dotted paths to leaf
 * values. Nested objects recurse, arrays compare by index (each element is
 * addressed by its index in the path). The deepest changed path is reported
 * because only leaves become map entries.
 */
function flattenValue(value: unknown, path: string, out: Map<string, unknown>): void {
  if (isPlainObject(value)) {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      const childPath = path ? `${path}.${key}` : key;
      flattenValue((value as Record<string, unknown>)[key], childPath, out);
    }
  } else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const childPath = path ? `${path}.${i}` : String(i);
      flattenValue(value[i], childPath, out);
    }
  } else {
    if (path !== '') {
      out.set(path, value);
    }
  }
}

/**
 * Compare two frontmatter `data` objects deeply. Only leaves are reported,
 * with dotted paths. Arrays compare by index.
 */
function compareFieldData(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): FieldChange[] {
  const beforeMap = new Map<string, unknown>();
  const afterMap = new Map<string, unknown>();
  flattenValue(before, '', beforeMap);
  flattenValue(after, '', afterMap);

  const allPaths = new Set<string>([...beforeMap.keys(), ...afterMap.keys()]);
  const changes: FieldChange[] = [];

  for (const path of allPaths) {
    const bVal = beforeMap.get(path);
    const aVal = afterMap.get(path);
    if (bVal === undefined && aVal === undefined) continue;
    if (bVal === undefined) {
      changes.push({ path, kind: 'added', after: aVal });
    } else if (aVal === undefined) {
      changes.push({ path, kind: 'removed', before: bVal });
    } else if (bVal !== aVal) {
      changes.push({ path, kind: 'changed', before: bVal, after: aVal });
    }
  }

  changes.sort((a, b) => a.path.localeCompare(b.path));
  return changes;
}

/** Map a jsdiff word-diff result to a TextChange. */
function wordDiffToTextChanges(diffs: unknown[]): TextChange[] {
  return (diffs as Array<{ value: string; added?: boolean; removed?: boolean }>).map(diff => {
    if (diff.added) return { kind: 'added', value: diff.value };
    if (diff.removed) return { kind: 'removed', value: diff.value };
    return { kind: 'equal', value: diff.value };
  });
}

/** True when any diagnostic marks the source as malformed frontmatter. */
function hasMalformedFrontmatter(doc: ParsedDocument): boolean {
  return doc.diagnostics.some(d => d.severity === 'error' && MALFORMED_CODES.has(d.code));
}

/**
 * Compare two full document sources (frontmatter + body).
 *
 * Changed frontmatter fields are listed first (deepest paths, sorted by
 * path), followed by a word-level diff of the Markdown bodies (frontmatter
 * excluded). If either source has malformed frontmatter, the bodies are
 * still diffed and `fields` is `[]` with `fieldsUnavailable: true`.
 *
 * @param before The "before" document source (Markdown with optional frontmatter).
 * @param after  The "after" document source (Markdown with optional frontmatter).
 * @param filename Used for frontmatter parsing diagnostics.
 */
export function compareSources(
  before: string,
  after: string,
  filename: string,
): CompareResult {
  const beforeDoc = parseDocument(before, filename);
  const afterDoc = parseDocument(after, filename);

  const result: CompareResult = { fields: [], text: [] };

  if (hasMalformedFrontmatter(beforeDoc) || hasMalformedFrontmatter(afterDoc)) {
    result.fieldsUnavailable = true;
    // Still diff the bodies.
    result.text = wordDiffToTextChanges(diffWordsWithSpace(beforeDoc.body, afterDoc.body));
    return result;
  }

  result.fields = compareFieldData(beforeDoc.data, afterDoc.data);
  result.text = wordDiffToTextChanges(diffWordsWithSpace(beforeDoc.body, afterDoc.body));
  return result;
}

/**
 * Compare two history entries from the same document, identified by entry
 * IDs. `fromEntryId` is the "before" entry; `toEntryId` is the "after" entry
 * id, or `'current'` to compare against the current source.
 *
 * @param provider Storage provider for reading history entries.
 * @param documentPath Normalized document path.
 * @param fromEntryId The "before" entry ID.
 * @param toEntryId An entry ID, or `'current'`.
 * @param currentSource Current document source; required when toEntryId is `'current'`.
 */
export async function compareEntries(
  provider: StorageProvider,
  documentPath: string,
  fromEntryId: string,
  toEntryId: string | 'current',
  currentSource?: string,
): Promise<CompareResult> {
  const beforeResult = await readEntry(provider, documentPath, fromEntryId);
  if (!beforeResult.ok) {
    throw new Error(`Failed to read entry ${fromEntryId}: ${beforeResult.error?.code}`);
  }
  const beforeSource = beforeResult.value;

  let afterSource: string;
  if (toEntryId === 'current') {
    if (currentSource === undefined) {
      throw new Error('currentSource is required when toEntryId is "current"');
    }
    afterSource = currentSource;
  } else {
    const afterResult = await readEntry(provider, documentPath, toEntryId);
    if (!afterResult.ok) {
      throw new Error(`Failed to read entry ${toEntryId}: ${afterResult.error?.code}`);
    }
    afterSource = afterResult.value;
  }

  return compareSources(beforeSource, afterSource, documentPath);
}

/**
 * Return the newest history entry of kind `sent`, or `null` when there is
 * none. Used for "Since sent".
 */
export async function latestSentEntry(
  provider: StorageProvider,
  documentPath: string,
): Promise<HistoryEntry | null> {
  const result = await listEntries(provider, documentPath);
  if (!result.ok) return null;
  // listEntries returns entries newest first.
  const sent = result.value.filter(entry => entry.kind === 'sent');
  if (sent.length === 0) return null;
  return sent[0];
}
