/**
 * Layout field declarations and document validation.
 *
 * Pure module: no DOM, no browser APIs.
 *
 * A layout is a single Typst file. Its field declaration lives in a leading
 * Typst comment block that holds YAML (see docs/spec/layout-fields.md):
 *
 *   // ---
 *   // fields:
 *   //   recipient.name: { type: string, required: true }
 *   // profile:
 *   //   name: { type: string, required: true }
 *   // ---
 *
 * Parsing never throws. Invalid declarations produce error diagnostics with
 * file line numbers. Validation produces the shared layout diagnostics
 * `missing-required-field` and `wrong-field-type` with field paths.
 */
import { parseDocument, isMap, isScalar, isSeq } from 'yaml';
import { z } from 'zod';
import type { Diagnostic, DiagnosticLocation } from '../diagnostics';

export const LAYOUT_FIELD_TYPES = [
  'string',
  'text',
  'number',
  'date',
  'boolean',
  'list',
  'object',
] as const;

export type LayoutFieldType = (typeof LAYOUT_FIELD_TYPES)[number];

export interface LayoutField {
  type: LayoutFieldType;
  required: boolean;
  label?: string;
  help?: string;
  default?: unknown;
  /** Item fields for `list`. */
  of?: Record<string, LayoutField>;
  /** Nested fields for `object`. */
  fields?: Record<string, LayoutField>;
}

export interface LayoutDeclaration {
  fields: Record<string, LayoutField>;
  profile: Record<string, LayoutField>;
}

export interface ParseLayoutFieldsResult {
  declaration: LayoutDeclaration;
  diagnostics: Diagnostic[];
}

export const INVALID_LAYOUT_FIELDS_CODE = 'invalid-layout-fields';

const INVALID_DECLARATION_MESSAGE = 'Layout field declaration is invalid.';

function emptyDeclaration(): LayoutDeclaration {
  return { fields: {}, profile: {} };
}

function diagnosticAt(
  code: string,
  message: string,
  location: DiagnosticLocation,
): Diagnostic {
  return {
    severity: 'error',
    code,
    message,
    source: 'layout',
    location,
  };
}

/* -------------------------------------------------------------------------- */
/* Declaration block extraction                                               */
/* -------------------------------------------------------------------------- */

const BLOCK_DELIMITER = /^\s*\/\/\s*---\s*$/;
const COMMENT_LINE = /^\s*\/\//;

interface ExtractedBlock {
  hasBlock: boolean;
  yamlText: string;
  yamlStartLine: number;
  errorMessage?: string;
  errorLine?: number;
}

function extractBlock(typstSource: string): ExtractedBlock {
  const lines = typstSource.split(/\r?\n/);
  if (lines.length === 0 || !BLOCK_DELIMITER.test(lines[0])) {
    return { hasBlock: false, yamlText: '', yamlStartLine: 2 };
  }

  let closingIndex = -1;
  for (let i = 1; i < lines.length; i++) {
    if (BLOCK_DELIMITER.test(lines[i])) {
      closingIndex = i;
      break;
    }
    if (!COMMENT_LINE.test(lines[i])) {
      return {
        hasBlock: false,
        yamlText: '',
        yamlStartLine: 2,
        errorMessage:
          'Layout field declaration opened with "// ---" has no closing "// ---" before the Typst code.',
        errorLine: 1,
      };
    }
  }

  if (closingIndex === -1) {
    return {
      hasBlock: false,
      yamlText: '',
      yamlStartLine: 2,
      errorMessage: 'Layout field declaration opened with "// ---" has no closing "// ---".',
      errorLine: 1,
    };
  }

  const yamlLines: string[] = [];
  for (let i = 1; i < closingIndex; i++) {
    yamlLines.push(lines[i].replace(/^\s*\/\/ ?/, ''));
  }

  return {
    hasBlock: true,
    yamlText: yamlLines.join('\n'),
    yamlStartLine: 2,
  };
}

/* -------------------------------------------------------------------------- */
/* Declaration schema                                                         */
/* -------------------------------------------------------------------------- */

const fieldTypeSchema = z.enum(LAYOUT_FIELD_TYPES);

type RawFieldSpec =
  | LayoutFieldType
  | {
      type: LayoutFieldType;
      required?: boolean;
      label?: string;
      help?: string;
      default?: unknown;
      of?: Record<string, RawFieldSpec>;
      fields?: Record<string, RawFieldSpec>;
    };

const fieldSpecSchema: z.ZodType<RawFieldSpec> = z.lazy(() =>
  z.union([
    fieldTypeSchema,
    z.strictObject({
      type: fieldTypeSchema,
      required: z.boolean().optional(),
      label: z.string().optional(),
      help: z.string().optional(),
      default: z.unknown().optional(),
      of: z.record(z.string(), fieldSpecSchema).optional(),
      fields: z.record(z.string(), fieldSpecSchema).optional(),
    }),
  ]),
) as unknown as z.ZodType<RawFieldSpec>;

const declarationSchema = z.strictObject({
  fields: z.record(z.string(), fieldSpecSchema).optional(),
  profile: z.record(z.string(), fieldSpecSchema).optional(),
});

type RawDeclaration = {
  fields?: Record<string, RawFieldSpec>;
  profile?: Record<string, RawFieldSpec>;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** 1-based line in the `.typ` file for an offset in the extracted YAML text. */
function lineForOffset(yamlText: string, offset: number, yamlStartLine: number): number {
  let line = yamlStartLine;
  const end = Math.min(offset, yamlText.length);
  for (let i = 0; i < end; i++) {
    if (yamlText[i] === '\n') line++;
  }
  return line;
}

type YamlNode = {
  range?: [number, number, number];
  items?: unknown[];
  value?: unknown;
};

function childYamlNode(node: unknown, segment: string | number): unknown {
  if (isMap(node as never)) {
    const map = node as { items: { key: unknown; value: unknown }[] };
    for (const pair of map.items) {
      if (isScalar(pair.key) && String(pair.key.value) === String(segment)) {
        return pair.value;
      }
    }
    return undefined;
  }
  if (isSeq(node as never) && typeof segment === 'number') {
    return (node as { items: unknown[] }).items[segment];
  }
  return undefined;
}

function findYamlNode(root: unknown, path: (string | number)[]): YamlNode | undefined {
  let current: unknown = root;
  for (const segment of path) {
    current = childYamlNode(current, segment);
    if (current === undefined) return undefined;
  }
  if (current && typeof current === 'object' && 'range' in current) {
    return current as YamlNode;
  }
  return undefined;
}

/** Finds the YAML key node for a mapping entry, for key-accurate line numbers. */
function findYamlKeyNode(root: unknown, path: (string | number)[]): YamlNode | undefined {
  if (path.length === 0) return undefined;
  let parent: unknown = root;
  for (const segment of path.slice(0, -1)) {
    parent = childYamlNode(parent, segment);
    if (parent === undefined) return undefined;
  }
  if (!isMap(parent as never)) return undefined;
  const map = parent as { items: { key: unknown; value: unknown }[] };
  const wanted = path[path.length - 1];
  for (const pair of map.items) {
    if (isScalar(pair.key) && String(pair.key.value) === String(wanted)) {
      const key = pair.key as YamlNode;
      return key && typeof key === 'object' && 'range' in key ? key : undefined;
    }
  }
  return undefined;
}

/* -------------------------------------------------------------------------- */
/* Value checks                                                               */
/* -------------------------------------------------------------------------- */

function isFailedFormula(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith('=');
}

function isMissingValue(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '')
  );
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

/** Whether `value` is a valid ISO calendar date in `YYYY-MM-DD` form. */
export function isValidIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = [
    31,
    isLeapYear(year) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  return day <= daysInMonth[month - 1];
}

function expectedTypeDescription(field: LayoutField): string {
  switch (field.type) {
    case 'string':
      return 'a string';
    case 'text':
      return 'text (a string)';
    case 'number':
      return 'a number';
    case 'date':
      return 'a valid ISO date (YYYY-MM-DD)';
    case 'boolean':
      return 'a boolean';
    case 'list':
      return 'a list';
    case 'object':
      return 'an object';
  }
}

type ValidationProblemCode = 'missing-required-field' | 'wrong-field-type';

interface ValidationProblem {
  code: ValidationProblemCode;
  message: string;
  path: string;
}

function missingProblem(path: string): ValidationProblem {
  return {
    code: 'missing-required-field',
    message: `Required field "${path}" is missing.`,
    path,
  };
}

function wrongTypeProblem(field: LayoutField, path: string): ValidationProblem {
  return {
    code: 'wrong-field-type',
    message: `Field "${path}" must be ${expectedTypeDescription(field)}.`,
    path,
  };
}

function joinPath(prefix: string, name: string): string {
  return prefix ? `${prefix}.${name}` : name;
}

function validateValue(
  field: LayoutField,
  value: unknown,
  path: string,
  problems: ValidationProblem[],
): void {
  switch (field.type) {
    case 'string':
    case 'text':
      if (typeof value !== 'string') problems.push(wrongTypeProblem(field, path));
      return;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        problems.push(wrongTypeProblem(field, path));
      }
      return;
    case 'date':
      if (typeof value !== 'string' || !isValidIsoDate(value)) {
        problems.push(wrongTypeProblem(field, path));
      }
      return;
    case 'boolean':
      if (typeof value !== 'boolean') problems.push(wrongTypeProblem(field, path));
      return;
    case 'object':
      if (!isPlainObject(value)) {
        problems.push(wrongTypeProblem(field, path));
        return;
      }
      validateFieldMap(field.fields ?? {}, value, path, problems);
      return;
    case 'list':
      if (!Array.isArray(value)) {
        problems.push(wrongTypeProblem(field, path));
        return;
      }
      value.forEach((item, index) => {
        const itemPath = `${path}.${index}`;
        if (isFailedFormula(item)) return;
        if (!isPlainObject(item)) {
          problems.push({
            code: 'wrong-field-type',
            message: `Field "${itemPath}" must be an object.`,
            path: itemPath,
          });
          return;
        }
        validateFieldMap(field.of ?? {}, item, itemPath, problems);
      });
      return;
  }
}

function validateFieldMap(
  fields: Record<string, LayoutField>,
  data: Record<string, unknown>,
  prefix: string,
  problems: ValidationProblem[],
): void {
  for (const [name, field] of Object.entries(fields)) {
    const path = joinPath(prefix, name);
    const value = Object.prototype.hasOwnProperty.call(data, name) ? data[name] : undefined;

    if (isMissingValue(value)) {
      // A declared default supplies the value, so the field is not missing.
      if (field.default !== undefined) continue;
      if (field.type === 'object' && !field.required) {
        // A missing optional object can still have required nested fields.
        validateFieldMap(field.fields ?? {}, {}, path, problems);
        continue;
      }
      if (field.required) problems.push(missingProblem(path));
      continue;
    }

    // A string starting with `=` that survived formula computation means the
    // formula failed. The formula module reports it; do not add a type error.
    if (isFailedFormula(value)) continue;

    validateValue(field, value, path, problems);
  }
}

/* -------------------------------------------------------------------------- */
/* Declaration building                                                       */
/* -------------------------------------------------------------------------- */

interface SemanticError {
  message: string;
  path: (string | number)[];
}

function buildFieldMap(
  rawMap: Record<string, RawFieldSpec>,
  basePath: (string | number)[],
  errors: SemanticError[],
): Record<string, LayoutField> {
  const result: Record<string, LayoutField> = {};

  for (const [rawName, rawSpec] of Object.entries(rawMap)) {
    const specPath = [...basePath, rawName];
    const segments = rawName.split('.');
    if (rawName.trim() === '' || segments.some((segment) => segment.trim() === '')) {
      errors.push({
        message: `Field name "${rawName}" is not valid; use dot-separated names like "recipient.name".`,
        path: specPath,
      });
      continue;
    }

    const field = buildField(rawSpec, specPath, errors);
    if (!field) continue;

    let container = result;
    let collision = false;
    for (let i = 0; i < segments.length - 1; i++) {
      const segment = segments[i];
      const existing = container[segment];
      if (!existing) {
        const implicit: LayoutField = { type: 'object', required: false, fields: {} };
        container[segment] = implicit;
        container = implicit.fields!;
      } else if (existing.type === 'object' && existing.fields) {
        container = existing.fields;
      } else {
        errors.push({
          message: `Field "${segments.slice(0, i + 1).join('.')}" is used as both a field and a parent of "${rawName}".`,
          path: specPath,
        });
        collision = true;
        break;
      }
    }
    if (collision) continue;

    const leaf = segments[segments.length - 1];
    if (Object.prototype.hasOwnProperty.call(container, leaf)) {
      errors.push({
        message: `Field "${rawName}" is declared more than once.`,
        path: specPath,
      });
      continue;
    }
    container[leaf] = field;
  }

  return result;
}

function buildField(
  rawSpec: RawFieldSpec,
  specPath: (string | number)[],
  errors: SemanticError[],
): LayoutField | null {
  const fieldName = String(specPath[specPath.length - 1]);

  if (typeof rawSpec === 'string') {
    return { type: rawSpec, required: false };
  }

  const field: LayoutField = {
    type: rawSpec.type,
    required: rawSpec.required ?? false,
  };
  if (rawSpec.label !== undefined) field.label = rawSpec.label;
  if (rawSpec.help !== undefined) field.help = rawSpec.help;

  const hasOf = rawSpec.of !== undefined;
  const hasFields = rawSpec.fields !== undefined;

  if (rawSpec.type === 'list') {
    if (hasFields) {
      errors.push({
        message: `List field "${fieldName}" declares item fields with "of", not "fields".`,
        path: [...specPath, 'fields'],
      });
    }
    if (!hasOf) {
      errors.push({
        message: `List field "${fieldName}" requires "of" with its item fields.`,
        path: specPath,
      });
    } else {
      field.of = buildFieldMap(rawSpec.of!, [...specPath, 'of'], errors);
    }
  } else if (rawSpec.type === 'object') {
    if (hasOf) {
      errors.push({
        message: `Object field "${fieldName}" declares nested fields with "fields", not "of".`,
        path: [...specPath, 'of'],
      });
    }
    if (!hasFields) {
      errors.push({
        message: `Object field "${fieldName}" requires "fields" with its nested fields.`,
        path: specPath,
      });
    } else {
      field.fields = buildFieldMap(rawSpec.fields!, [...specPath, 'fields'], errors);
    }
  } else {
    if (hasOf) {
      errors.push({
        message: `"of" is only allowed on list fields, not on "${fieldName}".`,
        path: [...specPath, 'of'],
      });
    }
    if (hasFields) {
      errors.push({
        message: `"fields" is only allowed on object fields, not on "${fieldName}".`,
        path: [...specPath, 'fields'],
      });
    }
  }

  if (rawSpec.default !== undefined) {
    const problems: ValidationProblem[] = [];
    if (isMissingValue(rawSpec.default)) {
      // A blank default cannot satisfy a required field; reject it.
      if (field.required) {
        problems.push({
          code: 'wrong-field-type',
          message: `Default value for required field "${fieldName}" must not be blank.`,
          path: fieldName,
        });
      }
    } else {
      validateValue(field, rawSpec.default, 'default', problems);
    }
    if (problems.length > 0) {
      errors.push({
        message: `Default value of field "${fieldName}" does not match its type: ${problems[0].message}`,
        path: [...specPath, 'default'],
      });
    } else {
      field.default = rawSpec.default;
    }
  }

  return field;
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Parse the leading `// ---` YAML comment block of a layout Typst source.
 *
 * A source without a block has an empty declaration and no diagnostics.
 * Invalid declarations produce error diagnostics with line numbers and an
 * empty declaration; parsing never throws.
 */
export function parseLayoutFields(typstSource: string): ParseLayoutFieldsResult {
  const diagnostics: Diagnostic[] = [];
  // Keeps the line lookup state available for both zod and semantic errors.
  let doc: ReturnType<typeof parseDocument> | undefined;
  let yamlText = '';
  let yamlStartLine = 2;

  const lineAtPath = (path: (string | number)[]): number => {
    if (!doc) return yamlStartLine;
    for (let length = path.length; length >= 0; length--) {
      const keyNode = findYamlKeyNode(doc.contents, path.slice(0, length));
      const keyOffset = keyNode?.range?.[0];
      if (typeof keyOffset === 'number') {
        return lineForOffset(yamlText, keyOffset, yamlStartLine);
      }
      const node = findYamlNode(doc.contents, path.slice(0, length));
      const offset = node?.range?.[0];
      if (typeof offset === 'number') {
        return lineForOffset(yamlText, offset, yamlStartLine);
      }
    }
    return yamlStartLine;
  };

  try {
    const block = extractBlock(typstSource);
    if (block.errorMessage !== undefined) {
      diagnostics.push(
        diagnosticAt(INVALID_LAYOUT_FIELDS_CODE, block.errorMessage, {
          line: block.errorLine ?? 1,
        }),
      );
      return { declaration: emptyDeclaration(), diagnostics };
    }
    if (!block.hasBlock) {
      return { declaration: emptyDeclaration(), diagnostics };
    }

    yamlText = block.yamlText;
    yamlStartLine = block.yamlStartLine;

    if (yamlText.trim() === '') {
      return { declaration: emptyDeclaration(), diagnostics };
    }

    const parsedDoc = parseDocument(yamlText, { prettyErrors: true });
    doc = parsedDoc;
    if (parsedDoc.errors.length > 0) {
      for (const error of parsedDoc.errors) {
        const yamlLine = error.linePos?.[0]?.line ?? 1;
        diagnostics.push(
          diagnosticAt(
            INVALID_LAYOUT_FIELDS_CODE,
            error.message.split('\n')[0],
            { line: yamlStartLine + yamlLine - 1 },
          ),
        );
      }
      return { declaration: emptyDeclaration(), diagnostics };
    }

    const raw: unknown = parsedDoc.toJS();
    if (raw === null || raw === undefined) {
      return { declaration: emptyDeclaration(), diagnostics };
    }
    if (!isPlainObject(raw)) {
      const rootNode = findYamlNode(parsedDoc.contents, []);
      const offset = rootNode?.range?.[0] ?? 0;
      diagnostics.push(
        diagnosticAt(
          INVALID_LAYOUT_FIELDS_CODE,
          'Layout field declaration must be a mapping with "fields" and/or "profile".',
          { line: lineForOffset(yamlText, offset, yamlStartLine) },
        ),
      );
      return { declaration: emptyDeclaration(), diagnostics };
    }

    const parsed = declarationSchema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const basePath = issue.path.map((part) =>
          typeof part === 'symbol' ? String(part) : part,
        ) as (string | number)[];
        if (issue.code === 'unrecognized_keys' && Array.isArray(issue.keys) && issue.keys.length > 0) {
          for (const key of issue.keys) {
            diagnostics.push(
              diagnosticAt(
                INVALID_LAYOUT_FIELDS_CODE,
                `Unknown property "${key}" in layout field declaration.`,
                { line: lineAtPath([...basePath, key]) },
              ),
            );
          }
          continue;
        }
        let message = issue.message;
        if (issue.code === 'invalid_union') {
          message = `Expected a field type (${LAYOUT_FIELD_TYPES.join(', ')}) or a mapping with "type".`;
        }
        diagnostics.push(
          diagnosticAt(INVALID_LAYOUT_FIELDS_CODE, message, {
            line: lineAtPath(basePath),
          }),
        );
      }
      return { declaration: emptyDeclaration(), diagnostics };
    }

    const data = parsed.data as RawDeclaration;
    const errors: SemanticError[] = [];
    const declaration: LayoutDeclaration = {
      fields: buildFieldMap(data.fields ?? {}, ['fields'], errors),
      profile: buildFieldMap(data.profile ?? {}, ['profile'], errors),
    };

    if (errors.length > 0) {
      for (const error of errors) {
        diagnostics.push(
          diagnosticAt(INVALID_LAYOUT_FIELDS_CODE, error.message, {
            line: lineAtPath(error.path),
          }),
        );
      }
      return { declaration: emptyDeclaration(), diagnostics };
    }

    return { declaration, diagnostics };
  } catch (error) {
    const message =
      error instanceof Error && error.message
        ? `Layout field declaration could not be parsed: ${error.message}`
        : INVALID_DECLARATION_MESSAGE;
    return {
      declaration: emptyDeclaration(),
      diagnostics: [diagnosticAt(INVALID_LAYOUT_FIELDS_CODE, message, { line: yamlStartLine })],
    };
  }
}

/**
 * Validate document data and the selected profile against a layout
 * declaration. Formula values must already be computed; strings that still
 * start with `=` are failed formulas and are skipped here.
 */
export function validateAgainstLayout(
  declaration: LayoutDeclaration,
  data: Record<string, unknown>,
  profile: Record<string, unknown> | null,
): Diagnostic[] {
  const problems: ValidationProblem[] = [];
  validateFieldMap(declaration.fields, data ?? {}, '', problems);
  validateFieldMap(declaration.profile, profile ?? {}, 'profile', problems);
  return problems.map((problem) =>
    diagnosticAt(problem.code, problem.message, { field: problem.path }),
  );
}
