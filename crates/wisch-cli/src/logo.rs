//! What `wisch` alone prints: the mark drawn in block characters, the
//! version and the commands people need first. Without a terminal (or with
//! `NO_COLOR`) the mark is left out.

use console::style;

/// The Wisch mark, a sharp four-point turn with a split arm, drawn as half
/// blocks from src/app/WischMark.tsx. It needs a font with block elements;
/// piped output leaves it out.
const MARK: [&str; 10] = [
    r"               ▄█",
    r" ▀▄▄        ▄▄██",
    r"    ▀▀█▄▄▄█████",
    r"▀██▄▄▄ ▀███████",
    r"   ▀████▄██████▄",
    r"     ▀███████████",
    r"      ████████████▄▄",
    r"      ████▀▀",
    r"     ▄█▀",
    r"     █",
];

/// Wisch primary-400, the soft brand green, for terminals with 24-bit
/// colour. Other decorated terminals get their default green; piped, plain
/// and `NO_COLOR` output leaves the mark out.
const MARK_COLOR: (u8, u8, u8) = (122, 169, 124);

const COMMANDS: [(&str, &str); 11] = [
    ("wisch init", "Set up this folder"),
    ("wisch validate <file>", "List problems and how to fix them"),
    ("wisch render <file>", "Create the PDF"),
    ("wisch ui [file]", "Edit this folder in your web browser"),
    ("wisch versions <file>", "List saved versions"),
    (
        "wisch save-version <file>",
        "Save a version with an optional note",
    ),
    ("wisch changelog <file>", "Print the generated changelog"),
    (
        "wisch diff <file> <from> [<to>]",
        "Compare versions or current",
    ),
    (
        "wisch restore <file> <version>",
        "Restore from a saved version",
    ),
    ("wisch fields <layout>", "Show the fields a layout reads"),
    (
        "wisch guide",
        "Print the format guide for writing documents",
    ),
];

const TAGLINE: &str = "Plain text. Proper paperwork.";
const CREDIT: &str = "provided by daugt";

pub fn home(decorated: bool) -> String {
    home_with(decorated, crate::terminal::truecolor())
}

/// The mark cell, in truecolour brand green or the terminal's default green.
fn mark_cell(line: &str, width: usize, truecolor: bool) -> console::StyledObject<String> {
    let style = style(format!("  {line:<width$}"));
    if truecolor {
        style.true_color(MARK_COLOR.0, MARK_COLOR.1, MARK_COLOR.2)
    } else {
        style.green()
    }
}

fn home_with(decorated: bool, truecolor: bool) -> String {
    let version = env!("CARGO_PKG_VERSION");
    let bold = |s: &str| crate::terminal::bold(s, false);
    let dim = |s: &str| crate::terminal::dim(s, false);
    let mut out = String::new();
    if decorated {
        out.push('\n');
        // The name and tagline sit beside the mark, level with its middle.
        let width = MARK.iter().map(|l| l.chars().count()).max().unwrap_or(0) + 5;
        for (i, line) in MARK.iter().enumerate() {
            let mark = mark_cell(line, width, truecolor);
            let beside = match i {
                4 => format!("{} {}", bold("Wisch"), dim(version)),
                5 => dim(TAGLINE),
                6 => dim(CREDIT),
                _ => String::new(),
            };
            out.push_str(&format!("{mark}{beside}\n"));
        }
    } else {
        out.push_str(&format!("Wisch {version}\n{TAGLINE}\n{CREDIT}\n"));
    }
    out.push('\n');
    let width = COMMANDS.iter().map(|(c, _)| c.len()).max().unwrap_or(0) + 3;
    for (command, what) in COMMANDS {
        out.push_str(&format!("  {command:<width$}{}\n", dim(what)));
    }
    out.push('\n');
    out.push_str(&format!(
        "  {}\n",
        dim("Run wisch <command> --help for details.")
    ));
    if decorated {
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn fits_80_columns() {
        console::set_colors_enabled(false);
        for line in super::home(true).lines() {
            assert!(line.chars().count() <= 80, "{line}");
        }
    }

    #[test]
    fn truecolor_mark_uses_primary_400() {
        let cell = super::mark_cell("▄█", 4, true)
            .force_styling(true)
            .to_string();
        assert!(cell.contains("\x1b[38;2;122;169;124m"), "{cell:?}");
    }

    #[test]
    fn sixteen_colour_mark_uses_default_green() {
        let cell = super::mark_cell("▄█", 4, false)
            .force_styling(true)
            .to_string();
        assert!(cell.contains("\x1b[32m"), "{cell:?}");
        assert!(!cell.contains("38;2;"), "{cell:?}");
    }

    #[test]
    fn decorated_home_uses_wordmark_without_full_stop_tagline_and_credit() {
        let out = super::home_with(true, true);
        assert!(out.contains("Wisch 0."), "{out}");
        assert!(!out.contains("Wisch."), "{out}");
        assert!(out.contains("Plain text. Proper paperwork."), "{out}");
        assert!(out.contains("provided by daugt"), "{out}");
        assert!(out.contains('█'), "{out}");
    }

    #[test]
    fn plain_home_has_no_mark_or_escape_codes() {
        let out = super::home_with(false, true);
        assert!(!out.contains('█'), "{out}");
        assert!(!out.contains('\u{1b}'), "{out:?}");
        assert!(out.contains("Plain text. Proper paperwork."), "{out}");
        assert!(out.contains("provided by daugt"), "{out}");
    }
}
