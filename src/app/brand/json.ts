/** JSON text helpers shared by the profile and theme editors. */

export interface JsonProblem {
  message: string
  /** 1-based line in the text. */
  line: number
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function serializeJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`
}

/** 1-based line of character `position` in `text`. */
export function lineAt(text: string, position: number): number {
  let line = 1
  const end = Math.max(0, Math.min(position, text.length))
  for (let i = 0; i < end; i++) {
    if (text[i] === '\n') line++
  }
  return line
}

/** Extracts a line number from browser JSON.parse messages, falling back to a scanner. */
export function jsonSyntaxLine(text: string, error: unknown): number {
  const message = error instanceof Error ? error.message : String(error)
  const position = /position (\d+)/i.exec(message)
  if (position) return lineAt(text, Number(position[1]))
  const lineColumn = /line (\d+) column (\d+)/i.exec(message)
  if (lineColumn) return Math.max(1, Number(lineColumn[1]))
  return scanJsonErrorLine(text) ?? 1
}

/** A small recursive-descent JSON check used only to locate the line of a syntax error. */
function scanJsonErrorLine(text: string): number | null {
  let i = 0
  let line = 1
  const advance = () => {
    if (text[i] === '\n') line++
    i++
  }
  const skipWhitespace = () => {
    while (i < text.length && /\s/.test(text[i])) advance()
  }
  const fail = (): never => {
    throw line
  }
  const parseString = () => {
    if (text[i] !== '"') fail()
    advance()
    while (i < text.length) {
      const char = text[i]
      if (char === '"') {
        advance()
        return
      }
      if (char === '\\') {
        advance()
        if (i >= text.length) fail()
        advance()
        continue
      }
      if (char < ' ') fail()
      advance()
    }
    fail()
  }
  const parseValue = (): void => {
    skipWhitespace()
    const char = text[i]
    if (char === '{') {
      advance()
      skipWhitespace()
      if (text[i] === '}') {
        advance()
        return
      }
      for (;;) {
        skipWhitespace()
        parseString()
        skipWhitespace()
        if (text[i] !== ':') fail()
        advance()
        parseValue()
        skipWhitespace()
        if (text[i] === ',') {
          advance()
          continue
        }
        if (text[i] === '}') {
          advance()
          return
        }
        fail()
      }
    }
    if (char === '[') {
      advance()
      skipWhitespace()
      if (text[i] === ']') {
        advance()
        return
      }
      for (;;) {
        parseValue()
        skipWhitespace()
        if (text[i] === ',') {
          advance()
          continue
        }
        if (text[i] === ']') {
          advance()
          return
        }
        fail()
      }
    }
    if (char === '"') {
      parseString()
      return
    }
    for (const literal of ['true', 'false', 'null']) {
      if (text.startsWith(literal, i)) {
        for (let n = 0; n < literal.length; n++) advance()
        return
      }
    }
    if (char === '-' || (char >= '0' && char <= '9')) {
      const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i))
      if (!match) fail()
      for (let n = 0; n < match![0].length; n++) advance()
      return
    }
    fail()
  }
  try {
    parseValue()
    skipWhitespace()
    if (i < text.length) return line
    return null
  } catch (errorLine) {
    return typeof errorLine === 'number' ? errorLine : null
  }
}

/** Parses JSON and returns a user-facing problem when it is malformed. */
export function parseJson(
  text: string,
): { ok: true; value: unknown } | { ok: false; problem: JsonProblem } {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch (error) {
    return {
      ok: false,
      problem: {
        message: error instanceof Error ? error.message : 'Not valid JSON.',
        line: jsonSyntaxLine(text, error),
      },
    }
  }
}

/**
 * The 1-based line of the JSON key named by a diagnostic path such as
 * `colors.accent` or `fonts.files[0]`. Falls back to line 1.
 */
export function lineOfJsonProperty(text: string, path: string): number {
  const segments = path.replace(/\[\d+\]/g, '').split('.').filter(Boolean)
  const key = segments.at(-1)
  if (!key) return 1
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes(`"${key}"`)) return i + 1
  }
  return 1
}
