//! Sorting like JavaScript's `a.localeCompare(b)`, which the TypeScript core
//! uses for file lists, field paths and `.wisch/history/index.json`.
//!
//! ICU's root collation compares base characters first, then accents, then
//! case (lower before upper). Punctuation counts, in ICU's order. This
//! covers ASCII exactly and Latin letters with accents; other scripts sort
//! by code point after Latin, which is close but not exact. A full ICU
//! collator would add several hundred kilobytes to the browser download.
use std::cmp::Ordering;
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

/// Printable ASCII in ICU root order, from `localeCompare` in Node 24.
const ASCII_ORDER: &str = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789aAbBcCdDeEfFgGhHiIjJkKlLmMnNoOpPqQrRsStTuUvVwWxXyYzZ";

/// Compare two strings like `a.localeCompare(b)` in the TypeScript core.
pub fn compare(a: &str, b: &str) -> Ordering {
    key(a).cmp(&key(b))
}

/// What `compare` orders by, for sorting long lists without recomputing it.
pub fn key(text: &str) -> (Vec<u32>, Vec<u32>, Vec<bool>) {
    let weights = weights(text);
    (
        weights.iter().map(|w| w.primary).collect(),
        weights.iter().map(|w| w.accent).collect(),
        weights.iter().map(|w| w.upper).collect(),
    )
}

/// Sort strings like `list.sort((a, b) => a.localeCompare(b))`.
pub fn sort(list: &mut [String]) {
    list.sort_by_cached_key(|text| key(text));
}

struct Weight {
    primary: u32,
    /// The combining accents on this character, 0 for none.
    accent: u32,
    upper: bool,
}

fn weights(text: &str) -> Vec<Weight> {
    // ASCII has nothing to decompose or expand.
    if text.is_ascii() {
        return text
            .chars()
            .map(|c| Weight {
                primary: primary(c.to_ascii_lowercase()),
                accent: 0,
                upper: c.is_ascii_uppercase(),
            })
            .collect();
    }
    let mut weights: Vec<Weight> = Vec::with_capacity(text.len());
    for c in text.nfd() {
        if is_combining_mark(c) {
            if let Some(last) = weights.last_mut() {
                last.accent = last.accent.wrapping_mul(31).wrapping_add(c as u32);
            }
            continue;
        }
        for (base, upper) in expand(c) {
            weights.push(Weight {
                primary: primary(base),
                accent: 0,
                upper,
            });
        }
    }
    weights
}

/// Letters ICU treats as two letters, or as a letter with an accent that
/// has no decomposition. Returns lowercase base letters and the case.
fn expand(c: char) -> Vec<(char, bool)> {
    let upper = c.is_uppercase();
    let lower = c.to_lowercase().next().unwrap_or(c);
    let letters: &[char] = match lower {
        'ß' => &['s', 's'],
        'æ' => &['a', 'e'],
        'œ' => &['o', 'e'],
        'ø' => &['o'],
        'đ' => &['d'],
        'ł' => &['l'],
        'þ' => &['t', 'h'],
        _ => return vec![(lower, upper)],
    };
    letters.iter().map(|l| (*l, upper)).collect()
}

/// Spaces, then punctuation and symbols, then digits, then letters, then
/// other scripts by code point.
fn primary(c: char) -> u32 {
    const OTHER_SYMBOLS: u32 = 33;
    const DIGITS: u32 = 40;
    const LETTERS: u32 = 100;
    const OTHER_SCRIPTS: u32 = 1000;
    // Digits and letters first, without the search: they are most of a path.
    // They move up so other symbols fit before them.
    match c {
        '0'..='9' => return DIGITS + (c as u32 - '0' as u32),
        'a'..='z' => return LETTERS + (c as u32 - 'a' as u32),
        _ => {}
    }
    // Every ASCII character before `$` stays in place.
    if let Some(i) = ASCII_ORDER.find(c) {
        return i as u32;
    }
    if c.is_whitespace() {
        return 0;
    }
    if c.is_alphanumeric() {
        return OTHER_SCRIPTS + c as u32;
    }
    OTHER_SYMBOLS
}
