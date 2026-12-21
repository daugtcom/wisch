/**
 * Tokenizer and recursive-descent parser for frontmatter formulas.
 *
 * Grammar:
 *   expression     -> additive
 *   additive       -> multiplicative (('+' | '-') multiplicative)*
 *   multiplicative -> unary (('*' | '/') unary)*
 *   unary          -> '-' unary | primary
 *   primary        -> NUMBER
 *                   | '(' expression ')'
 *                   | call
 *                   | reference
 *   call           -> IDENT '(' (expression (',' expression)*)? ')'
 *   reference      -> IDENT ('.' (IDENT | UINT))*
 *
 * No eval, no Function, no third-party expression parser.
 */

export type FormulaErrorCode =
  | 'formula-syntax'
  | 'formula-unknown-field'
  | 'formula-not-a-number'
  | 'formula-cycle'
  | 'formula-division-by-zero'
  | 'formula-unknown-function'
  | 'formula-bad-arguments';

export class FormulaError extends Error {
  readonly code: FormulaErrorCode;

  constructor(code: FormulaErrorCode, message: string) {
    super(message);
    this.name = 'FormulaError';
    this.code = code;
  }
}

export type BinaryOperator = '+' | '-' | '*' | '/';

export type Expr =
  | { kind: 'number'; value: string }
  | { kind: 'reference'; path: string[] }
  | { kind: 'unary'; operator: '-'; operand: Expr }
  | { kind: 'binary'; operator: BinaryOperator; left: Expr; right: Expr }
  | { kind: 'call'; name: string; args: Expr[] };

type SymbolText = '+' | '-' | '*' | '/' | '(' | ')' | ',' | '.';

type NumberToken = { type: 'number'; text: string; pos: number };
type IdentToken = { type: 'ident'; text: string; pos: number };
type SymbolToken = { type: 'symbol'; text: SymbolText; pos: number };
type EofToken = { type: 'eof'; pos: number };
type Token = NumberToken | IdentToken | SymbolToken | EofToken;

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function isIdentStart(ch: string): boolean {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || isDigit(ch);
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < source.length) {
    const ch = source[i];

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (isDigit(ch)) {
      const start = i;
      while (i < source.length && isDigit(source[i])) i++;
      // Only consume the dot when a digit follows it, so `items.0.amount`
      // tokenizes as ident, dot, number, dot, ident.
      if (i < source.length && source[i] === '.' && isDigit(source[i + 1] ?? '')) {
        i++;
        while (i < source.length && isDigit(source[i])) i++;
      }
      tokens.push({ type: 'number', text: source.slice(start, i), pos: start });
      continue;
    }

    if (isIdentStart(ch)) {
      const start = i;
      while (i < source.length && isIdentPart(source[i])) i++;
      tokens.push({ type: 'ident', text: source.slice(start, i), pos: start });
      continue;
    }

    if ('+-*/(),.'.includes(ch)) {
      tokens.push({ type: 'symbol', text: ch as SymbolText, pos: i });
      i++;
      continue;
    }

    throw new FormulaError('formula-syntax', `Unexpected character "${ch}" at position ${i}.`);
  }

  tokens.push({ type: 'eof', pos: source.length });
  return tokens;
}

class Parser {
  private index = 0;

  constructor(private readonly tokens: Token[]) {}

  parse(): Expr {
    if (this.peek().type === 'eof') {
      throw new FormulaError('formula-syntax', 'Formula is empty.');
    }
    const expression = this.parseExpression();
    const trailing = this.peek();
    if (trailing.type !== 'eof') {
      throw new FormulaError('formula-syntax', this.unexpected(trailing));
    }
    return expression;
  }

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.index + offset, this.tokens.length - 1)];
  }

  private next(): Token {
    return this.tokens[this.index++];
  }

  private unexpected(token: Token): string {
    if (token.type === 'eof') return 'Unexpected end of formula.';
    return `Unexpected "${token.text}" at position ${token.pos}.`;
  }

  private expectSymbol(symbol: SymbolText): SymbolToken {
    const token = this.peek();
    if (token.type !== 'symbol' || token.text !== symbol) {
      if (token.type === 'eof') {
        throw new FormulaError(
          'formula-syntax',
          `Expected "${symbol}" but reached end of formula.`,
        );
      }
      throw new FormulaError(
        'formula-syntax',
        `Expected "${symbol}" but found "${token.text}" at position ${token.pos}.`,
      );
    }
    this.next();
    return token;
  }

  private parseExpression(): Expr {
    return this.parseAdditive();
  }

  private parseAdditive(): Expr {
    let left = this.parseMultiplicative();
    for (;;) {
      const token = this.peek();
      if (token.type === 'symbol' && (token.text === '+' || token.text === '-')) {
        this.next();
        const right = this.parseMultiplicative();
        left = { kind: 'binary', operator: token.text, left, right };
      } else {
        return left;
      }
    }
  }

  private parseMultiplicative(): Expr {
    let left = this.parseUnary();
    for (;;) {
      const token = this.peek();
      if (token.type === 'symbol' && (token.text === '*' || token.text === '/')) {
        this.next();
        const right = this.parseUnary();
        left = { kind: 'binary', operator: token.text, left, right };
      } else {
        return left;
      }
    }
  }

  private parseUnary(): Expr {
    const token = this.peek();
    if (token.type === 'symbol' && token.text === '-') {
      this.next();
      return { kind: 'unary', operator: '-', operand: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): Expr {
    const token = this.peek();

    if (token.type === 'number') {
      this.next();
      return { kind: 'number', value: token.text };
    }

    if (token.type === 'symbol' && token.text === '(') {
      this.next();
      const inner = this.parseExpression();
      this.expectSymbol(')');
      return inner;
    }

    if (token.type === 'ident') {
      const following = this.peek(1);
      if (following.type === 'symbol' && following.text === '(') {
        return this.parseCall();
      }
      return this.parseReference();
    }

    throw new FormulaError('formula-syntax', this.unexpected(token));
  }

  private parseReference(): Expr {
    const first = this.next() as IdentToken;
    const path = [first.text];

    for (;;) {
      const token = this.peek();
      if (token.type === 'symbol' && token.text === '.') {
        this.next();
        const segment = this.peek();
        if (segment.type === 'ident') {
          this.next();
          path.push(segment.text);
          continue;
        }
        if (segment.type === 'number' && /^\d+$/.test(segment.text)) {
          this.next();
          path.push(segment.text);
          continue;
        }
        if (segment.type === 'eof') {
          throw new FormulaError('formula-syntax', 'Expected a field name after ".".');
        }
        throw new FormulaError(
          'formula-syntax',
          `Expected a field name after "." but found "${segment.text}" at position ${segment.pos}.`,
        );
      }
      break;
    }

    return { kind: 'reference', path };
  }

  private parseCall(): Expr {
    const nameToken = this.next() as IdentToken;
    this.expectSymbol('(');
    const args: Expr[] = [];

    const closed = this.peek().type === 'symbol' && (this.peek() as SymbolToken).text === ')';
    if (!closed) {
      args.push(this.parseExpression());
      while (this.peek().type === 'symbol' && (this.peek() as SymbolToken).text === ',') {
        this.next();
        args.push(this.parseExpression());
      }
    }

    this.expectSymbol(')');
    return { kind: 'call', name: nameToken.text, args };
  }
}

export function parseFormula(source: string): Expr {
  return new Parser(tokenize(source)).parse();
}
