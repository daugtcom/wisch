/** A calendar day in the user's time zone, without a conversion to UTC. */
export function localDateString(date: Date = new Date()): string {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  if (month < 1 || month > 12 || day < 1) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
}

export function isBlankDate(value: unknown): boolean {
  return value == null || (typeof value === 'string' && value.trim() === '')
}

/** Leave invalid explicit dates visible to diagnostics. Never persist these derived values. */
export function withDocumentDates(data: Record<string, unknown>, now?: Date) {
  const currentDate = isCalendarDate(data.date) ? data.date : localDateString(now)
  return { ...data, date: isBlankDate(data.date) ? currentDate : data.date, currentDate }
}
