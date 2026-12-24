//! Which history entries to keep. Mirrors src/core/history/retention.ts.
use super::{Entry, Timestamp};
use std::collections::BTreeMap;

const DAY_MS: i64 = 24 * 60 * 60 * 1000;
/// Keep every automatic entry for this long.
pub const KEEP_ALL_MS: i64 = 7 * DAY_MS;
/// Keep the newest automatic entry per day up to this age, then per ISO week.
pub const KEEP_DAILY_UNTIL_MS: i64 = 37 * DAY_MS;

/// The entries that survive retention at `now`, in their original order:
///
/// - `named` and `sent` entries are always kept;
/// - automatic entries up to 7 days old are all kept;
/// - from 7 to 37 days, the newest per UTC calendar day;
/// - older, the newest per ISO week.
///
/// Entries with an unreadable time are kept.
pub fn select_entries_to_keep(entries: &[Entry], now: Timestamp) -> Vec<Entry> {
    let mut kept = vec![false; entries.len()];
    // The newest candidate per day or week: (time, index).
    let mut daily: BTreeMap<String, (i64, usize)> = BTreeMap::new();
    let mut weekly: BTreeMap<String, (i64, usize)> = BTreeMap::new();
    for (index, entry) in entries.iter().enumerate() {
        let time = Timestamp::parse_iso(&entry.created_at);
        let Some(time) = time.filter(|_| entry.kind.is_automatic()) else {
            kept[index] = true;
            continue;
        };
        let age = now.millis() - time.millis();
        if age <= KEEP_ALL_MS {
            kept[index] = true;
        } else if age <= KEEP_DAILY_UNTIL_MS {
            keep_newest(&mut daily, utc_day_key(time), time.millis(), index);
        } else {
            keep_newest(&mut weekly, iso_week_key(time), time.millis(), index);
        }
    }
    for (_, index) in daily.values().chain(weekly.values()) {
        kept[*index] = true;
    }
    entries
        .iter()
        .zip(kept)
        .filter(|(_, keep)| *keep)
        .map(|(entry, _)| entry.clone())
        .collect()
}

/// Later entries win ties, like the TypeScript core.
fn keep_newest(buckets: &mut BTreeMap<String, (i64, usize)>, key: String, time: i64, index: usize) {
    let current = buckets.get(&key);
    if current.is_none_or(|&(t, i)| time > t || (time == t && index > i)) {
        buckets.insert(key, (time, index));
    }
}

/// The UTC calendar day as `YYYY-MM-DD`.
pub fn utc_day_key(time: Timestamp) -> String {
    let (year, month, day) = time.date();
    format!("{year:04}-{month:02}-{day:02}")
}

/// The ISO 8601 week as `YYYY-Www`, computed in UTC.
pub fn iso_week_key(time: Timestamp) -> String {
    let day = time.day_number();
    // 1970-01-01 was a Thursday; ISO weekdays run from Monday (1) to Sunday (7).
    let weekday = (day + 3).rem_euclid(7) + 1;
    // The Thursday of the same week decides the ISO year.
    let thursday = day + 4 - weekday;
    let (iso_year, _, _) = Timestamp(thursday * DAY_MS).date();
    let year_start = Timestamp::from_utc((iso_year, 1, 1), 0, 0, 0, 0).day_number();
    let week = (thursday - year_start) / 7 + 1;
    format!("{iso_year}-W{week:02}")
}
