/**
 * Wisch-specific Liquid filters. Every filter formats with the document
 * locale from the render context, never with the runtime's default locale.
 */

const DATE_STYLES = ['full', 'long', 'medium', 'short'] as const
type DateStyle = (typeof DATE_STYLES)[number]

function toFiniteNumber(value: unknown, filter: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  throw new Error(`${filter} filter expects a number.`)
}

/**
 * `money` formats a number as currency.
 *
 * Arguments:
 * - `currency` (optional, 3-letter ISO 4217 code): overrides the document
 *   `currency` setting for this value, e.g. `{{ total | money: "USD" }}`.
 *
 * Without an argument it uses `context.currency` (falling back to the
 * frontmatter `currency` field). Uses the document locale for grouping,
 * decimal separator and currency placement.
 */
export function createMoneyFilter(locale: string, defaultCurrency?: string) {
  return function money(value: unknown, currencyArg?: unknown): string {
    const rawCurrency =
      currencyArg === undefined || currencyArg === null || currencyArg === ''
        ? defaultCurrency
        : currencyArg
    if (typeof rawCurrency !== 'string' || !/^[A-Za-z]{3}$/.test(rawCurrency)) {
      throw new Error(
        'money filter needs a 3-letter currency code (set currency in frontmatter or pass it as an argument).',
      )
    }
    const currency = rawCurrency.toUpperCase()
    const amount = toFiniteNumber(value, 'money')
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
    }).format(amount)
  }
}

/**
 * `number` formats a number with locale-aware grouping and decimal separators.
 *
 * Arguments:
 * - `digits` (optional non-negative integer): number of fraction digits to
 *   show, e.g. `{{ quantity | number: 2 }}`.
 * - `maxDigits` (optional non-negative integer): when two numbers are given,
 *   `digits` is the minimum and `maxDigits` the maximum fraction digits.
 */
export function createNumberFilter(locale: string) {
  return function numberFormat(
    value: unknown,
    digitsArg?: unknown,
    maxDigitsArg?: unknown,
  ): string {
    const amount = toFiniteNumber(value, 'number')
    const options: Intl.NumberFormatOptions = {}
    if (digitsArg !== undefined && digitsArg !== null) {
      const digits = Number(digitsArg)
      if (!Number.isInteger(digits) || digits < 0 || digits > 20) {
        throw new Error('number filter fraction digits must be an integer from 0 to 20.')
      }
      options.minimumFractionDigits = digits
      options.maximumFractionDigits = digits
    }
    if (maxDigitsArg !== undefined && maxDigitsArg !== null) {
      const maxDigits = Number(maxDigitsArg)
      if (!Number.isInteger(maxDigits) || maxDigits < 0 || maxDigits > 20) {
        throw new Error('number filter fraction digits must be an integer from 0 to 20.')
      }
      if (
        options.maximumFractionDigits !== undefined &&
        maxDigits < options.maximumFractionDigits
      ) {
        throw new Error('number filter maxDigits cannot be smaller than digits.')
      }
      options.maximumFractionDigits = maxDigits
    }
    return new Intl.NumberFormat(locale, options).format(amount)
  }
}

/**
 * `date` formats an ISO date (YYYY-MM-DD) or ISO date-time string.
 *
 * Arguments:
 * - `style` (optional): one of `full`, `long` (default), `medium`, `short`.
 *   It maps to Intl.DateTimeFormat's `dateStyle`.
 *
 * Date-only values are formatted in UTC so the printed day always matches
 * the written ISO date regardless of the machine timezone.
 */
export function createDateFilter(locale: string) {
  return function dateFilter(value: unknown, styleArg?: unknown): string {
    const style = (styleArg === undefined || styleArg === null ? 'long' : String(styleArg)) as DateStyle
    if (!DATE_STYLES.includes(style)) {
      throw new Error(`date filter style must be one of ${DATE_STYLES.join(', ')}.`)
    }

    let date: Date
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      date = value
    } else if (typeof value === 'string') {
      const text = value.trim()
      const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
      if (dateOnly) {
        const year = Number(dateOnly[1])
        const month = Number(dateOnly[2])
        const day = Number(dateOnly[3])
        const calendar = new Date(Date.UTC(year, month - 1, day))
        if (
          calendar.getUTCFullYear() !== year ||
          calendar.getUTCMonth() !== month - 1 ||
          calendar.getUTCDate() !== day
        ) {
          throw new Error(`date filter received an invalid ISO date "${value}".`)
        }
        date = calendar
      } else {
        const parsed = new Date(text)
        if (Number.isNaN(parsed.getTime())) {
          throw new Error(`date filter expected an ISO date, got "${value}".`)
        }
        date = parsed
      }
    } else {
      throw new Error('date filter expects an ISO date string.')
    }

    return new Intl.DateTimeFormat(locale, {
      dateStyle: style,
      timeZone: 'UTC',
    }).format(date)
  }
}
