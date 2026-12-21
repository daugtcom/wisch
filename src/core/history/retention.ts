import type { HistoryEntryKind } from './types'
import { AUTOMATIC_HISTORY_KINDS, KEPT_HISTORY_KINDS } from './types'

const DAY_MS = 24 * 60 * 60 * 1000

/** Keep every automatic entry for this long. */
export const KEEP_ALL_MS = 7 * DAY_MS
/** Keep the newest automatic entry per day up to this age, then per ISO week. */
export const KEEP_DAILY_UNTIL_MS = 37 * DAY_MS

export type RetainableEntry = {
  id: string
  createdAt: string
  kind: HistoryEntryKind
}

type Bucketed<T> = { entry: T; time: number; index: number }

/**
 * Chooses which history entries survive retention at `now`.
 *
 * - `named` and `sent` entries are always kept.
 * - Automatic entries no older than 7 days are all kept.
 * - Automatic entries older than 7 and no older than 37 days keep the newest
 *   entry per UTC calendar day.
 * - Older automatic entries keep the newest per ISO week.
 *
 * Returns the kept entries in their original order.
 */
export function selectEntriesToKeep<T extends RetainableEntry>(
  entries: readonly T[],
  now: Date | number = new Date(),
): T[] {
  const nowMs = typeof now === 'number' ? now : now.getTime()
  const kept = new Set<number>()
  const daily = new Map<string, Bucketed<T>>()
  const weekly = new Map<string, Bucketed<T>>()

  const automatic = new Set<HistoryEntryKind>(AUTOMATIC_HISTORY_KINDS)
  const forever = new Set<HistoryEntryKind>(KEPT_HISTORY_KINDS)

  entries.forEach((entry, index) => {
    if (forever.has(entry.kind)) {
      kept.add(index)
      return
    }
    if (!automatic.has(entry.kind)) {
      kept.add(index)
      return
    }
    const time = Date.parse(entry.createdAt)
    if (Number.isNaN(time)) {
      kept.add(index)
      return
    }
    const age = nowMs - time
    if (age <= KEEP_ALL_MS) {
      kept.add(index)
      return
    }
    if (age <= KEEP_DAILY_UNTIL_MS) {
      keepNewest(daily, utcDayKey(new Date(time)), { entry, time, index })
      return
    }
    keepNewest(weekly, isoWeekKey(new Date(time)), { entry, time, index })
  })

  for (const bucket of [...daily.values(), ...weekly.values()]) {
    kept.add(bucket.index)
  }

  return entries.filter((_, index) => kept.has(index))
}

function keepNewest<T>(buckets: Map<string, Bucketed<T>>, key: string, candidate: Bucketed<T>) {
  const current = buckets.get(key)
  if (
    !current ||
    candidate.time > current.time ||
    (candidate.time === current.time && candidate.index > current.index)
  ) {
    buckets.set(key, candidate)
  }
}

/** UTC calendar day as `YYYY-MM-DD`. */
export function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/** ISO 8601 week key as `YYYY-Www`, computed in UTC. */
export function isoWeekKey(date: Date): string {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  const weekday = day.getUTCDay() || 7
  day.setUTCDate(day.getUTCDate() + 4 - weekday)
  const isoYear = day.getUTCFullYear()
  const yearStart = new Date(Date.UTC(isoYear, 0, 1))
  const week = Math.ceil(((day.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7)
  return `${isoYear}-W${String(week).padStart(2, '0')}`
}
