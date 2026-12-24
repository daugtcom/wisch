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
    let a = weights(a);
    let b = weights(b);
    let primary = |w: &[Weight]| w.iter().map(|w| w.primary).collect::<Vec<_>>();
    let secondary = |w: &[Weight]| w.iter().map(|w| w.accent).collect::<Vec<_>>();
    let tertiary = |w: &[Weight]| w.iter().map(|w| w.upper).collect::<Vec<_>>();
    primary(&a)
        .cmp(&primary(&b))
        .then_with(|| secondary(&a).cmp(&secondary(&b)))
        .then_with(|| tertiary(&a).cmp(&tertiary(&b)))
}

/// Sort strings like `list.sort((a, b) => a.localeCompare(b))`.
pub fn sort(list: &mut [String]) {
    list.sort_by(|a, b| compare(a, b));
}

struct Weight {
    primary: u32,
    /// The combining accents on this character, 0 for none.
    accent: u32,
    upper: bool,
}

fn weights(text: &str) -> Vec<Weight> {
    let mut weights: Vec<Weight> = Vec::new();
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
    if let Some(i) = ASCII_ORDER.find(c) {
        let i = i as u32;
        // Every ASCII character before `$` stays in place; digits and
        // letters move up so other symbols fit before them.
        return match c {
            '0'..='9' => DIGITS + (c as u32 - '0' as u32),
            'a'..='z' => LETTERS + (c as u32 - 'a' as u32),
            _ => i,
        };
    }
    if c.is_whitespace() {
        return 0;
    }
    if c.is_alphanumeric() {
        return OTHER_SCRIPTS + c as u32;
    }
    OTHER_SYMBOLS
}
