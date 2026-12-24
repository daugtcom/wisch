//! Moments in time as JavaScript writes them: `2026-12-19T09:30:00.000Z`.
//! The core has no clock; callers pass the current time in.

const MS_PER_DAY: i64 = 24 * 60 * 60 * 1000;

/// Milliseconds since 1970-01-01T00:00:00Z, like a JavaScript `Date`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Timestamp(pub i64);

impl Timestamp {
    pub fn from_millis(millis: i64) -> Self {
        Self(millis)
    }

    pub fn millis(self) -> i64 {
        self.0
    }

    /// The UTC date and time, from a year, month (1–12), day and time.
    pub fn from_utc(
        date: (i64, u32, u32),
        hour: u32,
        minute: u32,
        second: u32,
        millis: u32,
    ) -> Self {
        let (year, month, day) = date;
        let days = days_from_civil(year, month, day);
        let time = ((hour as i64 * 60 + minute as i64) * 60 + second as i64) * 1000 + millis as i64;
        Self(days * MS_PER_DAY + time)
    }

    /// Like `Date.prototype.toISOString`, for years 0 to 9999.
    pub fn to_iso(self) -> String {
        let (year, month, day) = self.date();
        let time = self.0.rem_euclid(MS_PER_DAY);
        let (hour, minute) = (time / 3_600_000, time / 60_000 % 60);
        let (second, millis) = (time / 1000 % 60, time % 1000);
        format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
    }

    /// The UTC calendar date as (year, month, day).
    pub fn date(self) -> (i64, u32, u32) {
        civil_from_days(self.0.div_euclid(MS_PER_DAY))
    }

    /// Days since 1970-01-01, counted in UTC.
    pub fn day_number(self) -> i64 {
        self.0.div_euclid(MS_PER_DAY)
    }

    /// Parse an ISO 8601 date or date and time such as `2026-12-19`,
    /// `2026-12-19T09:30:00.123Z` or `2026-12-19T10:30:00+01:00`. A time
    /// without an offset is read as UTC. Returns `None` for anything else,
    /// where `Date.parse` would mostly return `NaN`.
    pub fn parse_iso(text: &str) -> Option<Self> {
        let (date, rest) = text.split_at_checked(10)?;
        let date = parse_date(date)?;
        if rest.is_empty() {
            return Some(Self::from_utc(date, 0, 0, 0, 0));
        }
        let rest = rest.strip_prefix('T')?;
        let (clock, offset_minutes) = split_offset(rest)?;
        let (hour, minute, second, millis) = parse_clock(clock)?;
        let local = Self::from_utc(date, hour, minute, second, millis);
        Some(Self(local.0 - offset_minutes * 60_000))
    }
}

fn number(text: &str) -> Option<u32> {
    if text.is_empty() || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

fn parse_date(text: &str) -> Option<(i64, u32, u32)> {
    let bytes = text.as_bytes();
    if bytes.get(4) != Some(&b'-') || bytes.get(7) != Some(&b'-') {
        return None;
    }
    let year = number(&text[0..4])? as i64;
    let month = number(&text[5..7])?;
    let day = number(&text[8..10])?;
    let valid = (1..=12).contains(&month) && (1..=days_in_month(year, month)).contains(&day);
    valid.then_some((year, month, day))
}

/// `Z`, `+HH:MM` or `-HH:MM` at the end, in minutes east of UTC.
fn split_offset(text: &str) -> Option<(&str, i64)> {
    if let Some(clock) = text.strip_suffix('Z') {
        return Some((clock, 0));
    }
    let Some(at) = text.rfind(['+', '-']) else {
        return Some((text, 0));
    };
    let (clock, offset) = text.split_at(at);
    let sign = if offset.starts_with('-') { -1 } else { 1 };
    let (hours, minutes) = offset[1..].split_once(':')?;
    let (hours, minutes) = (two_digits(hours)?, two_digits(minutes)?);
    if hours > 23 || minutes > 59 {
        return None;
    }
    Some((clock, sign * (hours as i64 * 60 + minutes as i64)))
}

/// `HH:MM`, `HH:MM:SS` or `HH:MM:SS.fff` (any number of fraction digits).
fn parse_clock(text: &str) -> Option<(u32, u32, u32, u32)> {
    let (time, fraction) = match text.split_once('.') {
        Some((time, fraction)) => (time, Some(fraction)),
        None => (text, None),
    };
    let mut parts = time.split(':');
    let hour = two_digits(parts.next()?)?;
    let minute = two_digits(parts.next()?)?;
    let second = match parts.next() {
        Some(second) => two_digits(second)?,
        None if fraction.is_none() => 0,
        None => return None,
    };
    if parts.next().is_some() || hour > 24 || minute > 59 || second > 59 {
        return None;
    }
    let millis = match fraction {
        Some(digits) => {
            number(digits)?;
            let padded = format!("{digits:0<3}");
            padded[..3].parse().ok()?
        }
        None => 0,
    };
    if hour == 24 && (minute, second, millis) != (0, 0, 0) {
        return None;
    }
    Some((hour, minute, second, millis))
}

fn two_digits(text: &str) -> Option<u32> {
    if text.len() != 2 {
        return None;
    }
    number(text)
}

fn is_leap_year(year: i64) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn days_in_month(year: i64, month: u32) -> u32 {
    match month {
        2 if is_leap_year(year) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

// Calendar arithmetic from Howard Hinnant's "chrono-compatible low-level
// date algorithms": days since 1970-01-01 to and from a proleptic
// Gregorian date.
fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let year_of_era = year - era * 400;
    let month = month as i64;
    let day_of_year =
        (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + day as i64 - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let days = days + 719_468;
    let era = days.div_euclid(146_097);
    let day_of_era = days - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let day = (day_of_year - (153 * shifted_month + 2) / 5 + 1) as u32;
    let month = if shifted_month < 10 {
        shifted_month + 3
    } else {
        shifted_month - 9
    } as u32;
    let year = year_of_era + era * 400 + if month <= 2 { 1 } else { 0 };
    (year, month, day)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_iso_text() {
        let samples = [
            "1970-01-01T00:00:00.000Z",
            "2026-12-19T09:30:00.000Z",
            "2024-02-29T23:59:59.999Z",
            "1969-12-31T23:59:59.999Z",
            "2000-03-01T00:00:00.001Z",
        ];
        for text in samples {
            let parsed = Timestamp::parse_iso(text);
            assert_eq!(parsed.map(Timestamp::to_iso).as_deref(), Some(text));
        }
        assert_eq!(
            Timestamp::parse_iso("2026-12-19T09:30:00.000Z").map(|t| t.0),
            Some(1_797_672_600_000)
        );
    }

    #[test]
    fn reads_other_iso_forms() {
        let utc = Timestamp::parse_iso("2026-12-19T09:30:00.000Z");
        assert_eq!(Timestamp::parse_iso("2026-12-19T10:30:00+01:00"), utc);
        assert_eq!(Timestamp::parse_iso("2026-12-19T09:30:00Z"), utc);
        assert_eq!(Timestamp::parse_iso("2026-12-19T09:30Z"), utc);
        assert_eq!(
            Timestamp::parse_iso("2026-12-19")
                .map(Timestamp::to_iso)
                .as_deref(),
            Some("2026-12-19T00:00:00.000Z")
        );
        for bad in [
            "",
            "yesterday",
            "2026-13-01",
            "2026-02-30",
            "2026-12-19 09:30",
            "2026-12-19T9:30Z",
        ] {
            assert_eq!(Timestamp::parse_iso(bad), None, "{bad}");
        }
    }
}
