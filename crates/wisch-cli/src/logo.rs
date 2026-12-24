//! What `wisch` alone prints: the mark drawn in block characters, the
//! version and the commands people need first. Without a terminal (or with
//! `NO_COLOR`) the mark is left out.

/// The Wisch mark, a sharp four-point turn with a split arm, as in
/// src/app/WischMark.tsx.
/// The Wisch mark, a sharp four-point turn with a split arm, drawn as half
/// blocks from src/app/WischMark.tsx. It needs a font with block elements;
/// piped output leaves it out.
const MARK: [&str; 20] = [
    r"                               ▄██▀",
    r"                             ▄███▀",
    r"  ██▄▄                     ▄████▀",
    r"    ▀▀█▄▄▄             ▄▄██████▀",
    r"        ▀▀██▄▄▄▄▄▄▄▄▄██████████",
    r"           ▀▀█████████████████▀",
    r"████▄▄▄▄      ▀███████████████",
    r"  ▀▀██████▄▄    ▀█████████████",
    r"     ▀████████▄▄  █████████████",
    r"        ▀██████████████████████▄",
    r"          ███████████████████████",
    r"           ███████████████████████▄",
    r"            ████████████████████████▄▄",
    r"            ███████████████████████████▄",
    r"            ██████████▀▀▀           ▀▀▀▀",
    r"            ███████▀",
    r"           █████▀▀",
    r"          ▄███▀",
    r"          ███",
    r"         ▀▀▀",
];

const COMMANDS: [(&str, &str); 5] = [
    ("wisch init", "Set up this folder"),
    ("wisch validate <file>", "List problems and how to fix them"),
    ("wisch render <file>", "Create the PDF"),
    ("wisch fields <layout>", "Show the fields a layout reads"),
    (
        "wisch guide",
        "Print the format guide for writing documents",
    ),
];

const TAGLINE: &str = "Plain text. Proper paperwork.";

pub fn home(decorated: bool) -> String {
    let version = env!("CARGO_PKG_VERSION");
    let bold = |s: &str| crate::terminal::bold(s, false);
    let dim = |s: &str| crate::terminal::dim(s, false);
    let mut out = String::new();
    if decorated {
        out.push('\n');
        // The name and tagline sit beside the mark, level with its middle.
        let width = MARK.iter().map(|l| l.chars().count()).max().unwrap_or(0) + 5;
        for (i, line) in MARK.iter().enumerate() {
            let beside = match i {
                8 => format!("{} {}", bold("Wisch"), dim(version)),
                9 => dim(TAGLINE),
                _ => String::new(),
            };
            let row = format!("  {line:<width$}{beside}");
            out.push_str(row.trim_end());
            out.push('\n');
        }
    } else {
        out.push_str(&format!("Wisch {version}\n{TAGLINE}\n"));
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
}
