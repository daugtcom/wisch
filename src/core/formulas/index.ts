/**
 * Compute frontmatter formulas (see docs/spec/markdown-and-variables.md).
 *
 * Pure module: no DOM, no browser APIs.
 *
 * Arithmetic uses decimal.js with 64 significant digits, so decimal
 * calculations such as 0.1 + 0.2 are exact instead of binary floating point.
 * +, - and * are exact as long as the result fits in 64 significant digits;
 * division rounds to the same precision when it does not terminate.
 *
 * Results are stored back into the data as JavaScript numbers via
 * `Decimal.toNumber()`, with no extra rounding step. `round(value, places)`
 * is the only operation that rounds explicitly. Because the decimal value is
 * computed exactly first, `0.1 + 0.2` converts to the JS number `0.3` and
 * `round(10.005, 2)` converts to `10.01`.
 *
 * Rounding mode: ROUND_HALF_UP (ties round away from zero), used by
 * `round(value, places)`.
 */
import Decimal from 'decimal.js';
import {
  FormulaError,
  parseFormula,
  type Expr,
  type FormulaErrorCode,
} from './expression';

const D = Decimal.clone({ precision: 64, rounding: Decimal.ROUND_HALF_UP });

export interface FormulaDiagnostic {
  severity: 'error';
  code: FormulaErrorCode;
  message: string;
  path: string;
}

export interface ComputeFormulasResult {
  data: Record<string, unknown>;
  diagnostics: FormulaDiagnostic[];
}

interface FormulaCell {
  /** Key used for cycle detection and memoization (collision-safe). */
  key: string;
  /** Dotted field path reported in diagnostics. */
  path: string;
  segments: string[];
  /** Formula source without the leading `=`. */
  source: string;
}

interface ScopeFrame {
  value: unknown;
  /** Absolute path segments of this frame's object in the cloned document. */
  segments: string[];
}

interface EvalContext {
  root: Record<string, unknown>;
  cells: Map<string, FormulaCell>;
  memo: Map<string, Decimal>;
  stack: FormulaCell[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function pathKey(segments: string[]): string {
  return JSON.stringify(segments);
}

/**
 * Clone the data, turning `\=` escapes into literal strings and recording
 * every `=` formula cell with its path. The input object is not mutated.
 */
function prepare(
  value: unknown,
  segments: string[],
  cells: Map<string, FormulaCell>,
): unknown {
  if (typeof value === 'string') {
    if (value.startsWith('\\=')) {
      return value.slice(1);
    }
    if (value.startsWith('=')) {
      const key = pathKey(segments);
      cells.set(key, {
        key,
        path: segments.join('.'),
        segments,
        source: value.slice(1),
      });
      return value;
    }
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item, index) =>
      prepare(item, [...segments, String(index)], cells),
    );
  }

  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      out[key] = prepare(child, [...segments, key], cells);
    }
    return out;
  }

  return value;
}

function setPath(root: unknown, segments: string[], value: unknown): void {
  let current: unknown = root;
  for (let i = 0; i < segments.length - 1; i++) {
    if (current === null || typeof current !== 'object') return;
    current = (current as Record<string, unknown>)[segments[i]];
  }
  if (current === null || typeof current !== 'object') return;
  (current as Record<string, unknown>)[segments[segments.length - 1]] = value;
}

type LookupResult =
  | { found: true; value: unknown }
  | { found: false };

function lookupPath(base: unknown, segments: string[]): LookupResult {
  let current = base;
  for (const segment of segments) {
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) return { found: false };
      const index = Number(segment);
      if (index >= current.length) return { found: false };
      current = current[index];
      continue;
    }
    if (current !== null && typeof current === 'object') {
      if (!Object.prototype.hasOwnProperty.call(current, segment)) {
        return { found: false };
      }
      current = (current as Record<string, unknown>)[segment];
      continue;
    }
    return { found: false };
  }
  return { found: true, value: current };
}

function resolveInScope(
  path: string[],
  scope: ScopeFrame[],
): { value: unknown; frame: ScopeFrame } | null {
  for (const frame of scope) {
    const result = lookupPath(frame.value, path);
    if (result.found) return { value: result.value, frame };
  }
  return null;
}

/**
 * Where a formula looks up its fields: the object that contains it first, then
 * each surrounding object, and the document last. An item's own `price`
 * therefore wins over a `price` field of the document.
 */
function scopeOf(cell: FormulaCell, root: Record<string, unknown>): ScopeFrame[] {
  const frames: ScopeFrame[] = [{ value: root, segments: [] }];
  let current: unknown = root;
  for (let depth = 0; depth < cell.segments.length - 1; depth++) {
    current = (current as Record<string, unknown>)[cell.segments[depth]];
    if (isPlainObject(current)) {
      frames.unshift({ value: current, segments: cell.segments.slice(0, depth + 1) });
    }
  }
  return frames;
}

function evaluateCell(cell: FormulaCell, ctx: EvalContext): Decimal {
  const cached = ctx.memo.get(cell.key);
  if (cached !== undefined) return cached;

  const cycleStart = ctx.stack.findIndex((entry) => entry.key === cell.key);
  if (cycleStart !== -1) {
    const cycle = [
      ...ctx.stack.slice(cycleStart).map((entry) => entry.path),
      cell.path,
    ];
    throw new FormulaError(
      'formula-cycle',
      `Circular reference: ${cycle.join(' -> ')}.`,
    );
  }

  ctx.stack.push(cell);
  try {
    const ast = parseFormula(cell.source);
    const result = evaluateNode(ast, scopeOf(cell, ctx.root), ctx);
    ctx.memo.set(cell.key, result);
    return result;
  } finally {
    ctx.stack.pop();
  }
}

function valueToDecimal(
  value: unknown,
  absoluteSegments: string[],
  ctx: EvalContext,
): Decimal {
  const cell = ctx.cells.get(pathKey(absoluteSegments));
  if (cell !== undefined) {
    return evaluateCell(cell, ctx);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new D(value);
  }
  throw new FormulaError(
    'formula-not-a-number',
    `Field "${absoluteSegments.join('.')}" is not a number.`,
  );
}

function resolveReference(
  path: string[],
  scope: ScopeFrame[],
  ctx: EvalContext,
): Decimal {
  const found = resolveInScope(path, scope);
  if (found === null) {
    throw new FormulaError(
      'formula-unknown-field',
      `Unknown field "${path.join('.')}".`,
    );
  }
  return valueToDecimal(
    found.value,
    [...found.frame.segments, ...path],
    ctx,
  );
}

function evaluateCall(
  name: string,
  args: Expr[],
  scope: ScopeFrame[],
  ctx: EvalContext,
): Decimal {
  if (name === 'sum') {
    if (args.length !== 2) {
      throw new FormulaError(
        'formula-bad-arguments',
        'sum expects two arguments: sum(list, expression).',
      );
    }
    const listArg = args[0];
    if (listArg.kind !== 'reference') {
      throw new FormulaError(
        'formula-bad-arguments',
        'The first argument to sum must be a field reference to an array.',
      );
    }
    const listFound = resolveInScope(listArg.path, scope);
    if (listFound === null) {
      throw new FormulaError(
        'formula-unknown-field',
        `Unknown field "${listArg.path.join('.')}".`,
      );
    }
    const listSegments = [...listFound.frame.segments, ...listArg.path];
    if (ctx.cells.has(pathKey(listSegments))) {
      throw new FormulaError(
        'formula-bad-arguments',
        `The first argument to sum must be an array, but "${listArg.path.join('.')}" is a formula.`,
      );
    }
    const list = listFound.value;
    if (!Array.isArray(list)) {
      throw new FormulaError(
        'formula-bad-arguments',
        `The first argument to sum must be an array, but "${listArg.path.join('.')}" is not.`,
      );
    }

    const elementExpr = args[1];
    let total = new D(0);
    for (let index = 0; index < list.length; index++) {
      const element: unknown = list[index];
      if (element === null || typeof element !== 'object') {
        throw new FormulaError(
          'formula-bad-arguments',
          `sum expects an array of objects, but "${[...listSegments, String(index)].join('.')}" is not an object.`,
        );
      }
      const elementFrame: ScopeFrame = {
        value: element,
        segments: [...listSegments, String(index)],
      };
      // Element fields shadow root fields; root fields remain as fallback.
      const value = evaluateNode(elementExpr, [elementFrame, ...scope], ctx);
      total = total.plus(value);
    }
    return total;
  }

  if (name === 'round') {
    if (args.length !== 2) {
      throw new FormulaError(
        'formula-bad-arguments',
        'round expects two arguments: round(value, places).',
      );
    }
    const value = evaluateNode(args[0], scope, ctx);
    const places = evaluateNode(args[1], scope, ctx);
    if (!places.isInteger() || places.isNegative() || places.gt(1_000_000_000)) {
      throw new FormulaError(
        'formula-bad-arguments',
        'The second argument to round must be a non-negative integer.',
      );
    }
    return value.toDecimalPlaces(places.toNumber(), D.ROUND_HALF_UP);
  }

  throw new FormulaError(
    'formula-unknown-function',
    `Unknown function "${name}".`,
  );
}

function evaluateNode(
  node: Expr,
  scope: ScopeFrame[],
  ctx: EvalContext,
): Decimal {
  switch (node.kind) {
    case 'number':
      return new D(node.value);
    case 'reference':
      return resolveReference(node.path, scope, ctx);
    case 'unary':
      return evaluateNode(node.operand, scope, ctx).neg();
    case 'binary': {
      const left = evaluateNode(node.left, scope, ctx);
      const right = evaluateNode(node.right, scope, ctx);
      switch (node.operator) {
        case '+':
          return left.plus(right);
        case '-':
          return left.minus(right);
        case '*':
          return left.times(right);
        case '/':
          if (right.isZero()) {
            throw new FormulaError('formula-division-by-zero', 'Division by zero.');
          }
          return left.dividedBy(right);
      }
    }
    case 'call':
      return evaluateCall(node.name, node.args, scope, ctx);
  }
}

export function computeFormulas(
  data: Record<string, unknown>,
): ComputeFormulasResult {
  const cells = new Map<string, FormulaCell>();
  const cloned = prepare(data, [], cells) as Record<string, unknown>;
  const diagnostics: FormulaDiagnostic[] = [];
  const ctx: EvalContext = {
    root: cloned,
    cells,
    memo: new Map(),
    stack: [],
  };

  for (const cell of cells.values()) {
    try {
      const value = evaluateCell(cell, ctx);
      const numeric = value.toNumber();
      if (!Number.isFinite(numeric)) {
        throw new FormulaError(
          'formula-not-a-number',
          'Formula result is not a finite number.',
        );
      }
      setPath(cloned, cell.segments, numeric);
    } catch (error) {
      if (error instanceof FormulaError) {
        diagnostics.push({
          severity: 'error',
          code: error.code,
          message: error.message,
          path: cell.path,
        });
      } else {
        throw error;
      }
    }
  }

  return { data: cloned, diagnostics };
}
