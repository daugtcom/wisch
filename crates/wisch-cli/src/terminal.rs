//! What the terminal allows. Results go to stdout and everything else to
//! stderr. Logo, colour and animation only appear in an interactive
//! terminal without `NO_COLOR`, and questions are only asked when someone
//! can answer them.
use std::io::IsTerminal;

#[derive(Clone, Copy, Debug)]
pub struct Terminal {
    /// Logo and colour on stdout.
    pub stdout_decorated: bool,
    /// Colour and spinners on stderr.
    pub stderr_decorated: bool,
    /// A person can answer questions: stdin and stderr are terminals.
    pub interactive: bool,
}

impl Terminal {
    pub fn detect() -> Self {
        let plain = std::env::var_os("NO_COLOR").is_some_and(|v| !v.is_empty())
            || std::env::var_os("TERM").is_some_and(|t| t == "dumb");
        let stderr = std::io::stderr().is_terminal();
        Self {
            stdout_decorated: !plain && std::io::stdout().is_terminal(),
            stderr_decorated: !plain && stderr,
            interactive: std::io::stdin().is_terminal() && stderr,
        }
    }

    /// Set colour for both streams and the prompt theme.
    pub fn apply(&self) {
        console::set_colors_enabled(self.stdout_decorated);
        console::set_colors_enabled_stderr(self.stderr_decorated);
        cliclack::set_theme(crate::theme::Plain);
    }

    /// A spinner on stderr, or nothing when animation is not wanted.
    pub fn spinner(&self, message: &str) -> Option<cliclack::ProgressBar> {
        if !self.stderr_decorated {
            return None;
        }
        let spinner = cliclack::spinner();
        spinner.start(message);
        Some(spinner)
    }
}

/// Secondary text, dimmed when colour is on.
pub fn dim(text: &str, stderr: bool) -> String {
    let styled = console::style(text).dim();
    if stderr {
        styled.for_stderr().to_string()
    } else {
        styled.to_string()
    }
}

pub fn bold(text: &str, stderr: bool) -> String {
    let styled = console::style(text).bold();
    if stderr {
        styled.for_stderr().to_string()
    } else {
        styled.to_string()
    }
}

pub fn red(text: &str, stderr: bool) -> String {
    let styled = console::style(text).red();
    if stderr {
        styled.for_stderr().to_string()
    } else {
        styled.to_string()
    }
}

pub fn yellow(text: &str, stderr: bool) -> String {
    let styled = console::style(text).yellow();
    if stderr {
        styled.for_stderr().to_string()
    } else {
        styled.to_string()
    }
}
