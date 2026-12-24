//! The prompt look with plain characters only, so it works in every
//! terminal font. cliclack's default theme draws box-drawing lines and
//! geometric symbols; these methods replace each of them. The layout and
//! colours stay cliclack's.
use cliclack::{StringCursor, Theme, ThemeState};
use console::style;

const BAR: &str = "|";
const START: &str = "+";
const END: &str = "+";

pub struct Plain;

impl Plain {
    fn bar(&self, state: &ThemeState) -> String {
        self.bar_color(state).apply_to(BAR).to_string()
    }

    fn quiet_bar(&self) -> String {
        self.bar(&ThemeState::Submit)
    }

    /// Each line of `text` after a bar, in `text_style`.
    fn barred(&self, state: &ThemeState, text: &str, text_style: &console::Style) -> String {
        text.lines()
            .map(|line| format!("{}  {}\n", self.bar(state), text_style.apply_to(line)))
            .collect()
    }
}

impl Theme for Plain {
    fn state_symbol(&self, state: &ThemeState) -> String {
        let symbol = match state {
            ThemeState::Active => "?",
            ThemeState::Cancel => "x",
            ThemeState::Submit => "+",
            ThemeState::Error(_) => "!",
        };
        self.state_symbol_color(state).apply_to(symbol).to_string()
    }

    fn radio_symbol(&self, state: &ThemeState, selected: bool) -> String {
        match state {
            ThemeState::Active | ThemeState::Error(_) if selected => style(">").green().to_string(),
            ThemeState::Active | ThemeState::Error(_) => " ".into(),
            _ => String::new(),
        }
    }

    fn remark_symbol(&self) -> String {
        self.quiet_bar()
    }

    fn info_symbol(&self) -> String {
        style("*").blue().to_string()
    }

    fn warning_symbol(&self) -> String {
        style("!").yellow().to_string()
    }

    fn error_symbol(&self) -> String {
        style("x").red().to_string()
    }

    fn active_symbol(&self) -> String {
        style("?").green().to_string()
    }

    fn submit_symbol(&self) -> String {
        style("+").green().to_string()
    }

    fn password_mask(&self) -> char {
        '*'
    }

    fn format_intro(&self, title: &str) -> String {
        let color = self.bar_color(&ThemeState::Submit);
        format!(
            "{}  {title}\n{}\n",
            color.apply_to(START),
            color.apply_to(BAR)
        )
    }

    fn format_outro(&self, message: &str) -> String {
        format!(
            "{}  {message}\n",
            self.bar_color(&ThemeState::Submit).apply_to(END)
        )
    }

    fn format_outro_cancel(&self, message: &str) -> String {
        let end = self.bar_color(&ThemeState::Submit).apply_to(END);
        format!("{end}  {}\n", style(message).red())
    }

    fn format_header(&self, state: &ThemeState, prompt: &str) -> String {
        let mut out = String::new();
        for (i, line) in prompt.lines().enumerate() {
            let lead = if i == 0 {
                self.state_symbol(state)
            } else {
                self.bar(state)
            };
            out.push_str(&format!("{lead}  {line}\n"));
        }
        out
    }

    fn format_footer_with_message(&self, state: &ThemeState, message: &str) -> String {
        let text = match state {
            ThemeState::Active => format!("{END}  {message}"),
            ThemeState::Cancel => format!("{END}  Cancelled."),
            ThemeState::Submit => BAR.to_string(),
            ThemeState::Error(err) => format!("{END}  {err}"),
        };
        format!("{}\n", self.bar_color(state).apply_to(text))
    }

    fn format_scroll_indicator(
        &self,
        state: &ThemeState,
        has_above: bool,
        has_below: bool,
    ) -> String {
        if !has_above && !has_below {
            return String::new();
        }
        let arrow = |show: bool, symbol: &str| {
            if show {
                style(symbol).cyan().to_string()
            } else {
                style(symbol).dim().to_string()
            }
        };
        let slash = self.bar_color(state).apply_to('/');
        format!("{}{slash}{}", arrow(has_above, "^"), arrow(has_below, "v"))
    }

    fn format_input(&self, state: &ThemeState, cursor: &StringCursor) -> String {
        let text_style = self.input_style(state);
        let mut input = match state {
            ThemeState::Active | ThemeState::Error(_) => {
                self.cursor_with_style(cursor, &text_style)
            }
            _ => cursor.to_string(),
        };
        if input.ends_with('\n') {
            input.push('\n');
        }
        self.barred(state, &input, &console::Style::new())
    }

    fn format_placeholder(&self, state: &ThemeState, cursor: &StringCursor) -> String {
        let text_style = self.placeholder_style(state);
        let text = match state {
            ThemeState::Active | ThemeState::Error(_) => {
                self.cursor_with_style(cursor, &text_style)
            }
            ThemeState::Cancel => String::new(),
            _ => cursor.to_string(),
        };
        self.barred(state, &text, &text_style)
    }

    fn format_select_item(
        &self,
        state: &ThemeState,
        selected: bool,
        label: &str,
        hint: &str,
    ) -> String {
        match state {
            ThemeState::Cancel | ThemeState::Submit if !selected => String::new(),
            _ => format!(
                "{}  {}\n",
                self.bar(state),
                self.radio_item(state, selected, label, hint)
            ),
        }
    }

    fn format_confirm(&self, state: &ThemeState, confirm: bool) -> String {
        let yes = self.radio_item(state, confirm, "Yes", "");
        let no = self.radio_item(state, !confirm, "No", "");
        let divider = match state {
            ThemeState::Active => self.placeholder_style(state).apply_to(" / ").to_string(),
            _ => String::new(),
        };
        format!("{}  {yes}{divider}{no}\n", self.bar(state))
    }

    fn format_progress_message(&self, text: &str) -> String {
        let lines: Vec<&str> = text.lines().collect();
        let end = self.bar_color(&ThemeState::Submit).apply_to(END);
        lines
            .iter()
            .enumerate()
            .map(|(i, line)| match i {
                0 => line.to_string(),
                _ if i < lines.len() - 1 => format!("{}  {line}", self.quiet_bar()),
                _ => format!("{end}  {line}"),
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn format_progress_with_state(
        &self,
        msg: &str,
        grouped: bool,
        last: bool,
        state: &ThemeState,
    ) -> String {
        let prefix = match (grouped, state) {
            (true, _) => format!("{}  ", self.bar(state)),
            (false, ThemeState::Active) => String::new(),
            (false, _) => format!("{}  ", self.state_symbol(state)),
        };
        let suffix = match (grouped, last, state) {
            (true, true, _) => format!("\n{}", self.format_footer(state)),
            (true, false, _) | (false, _, ThemeState::Active) => String::new(),
            (false, _, _) => format!("\n{}", self.quiet_bar()),
        };
        if msg.is_empty() {
            suffix
        } else {
            format!("{prefix}{msg}{suffix}")
        }
    }

    fn spinner_chars(&self) -> String {
        "-\\|/".into()
    }

    fn progress_chars(&self) -> String {
        "#-".into()
    }

    fn format_log_with_spacing(&self, text: &str, symbol: &str, spacing: bool) -> String {
        let mut lines = text.lines();
        let mut parts = Vec::new();
        if let Some(first) = lines.next() {
            parts.push(format!("{symbol}  {first}"));
        }
        for line in lines {
            parts.push(format!("{}  {line}", self.quiet_bar()));
        }
        if spacing {
            parts.push(self.quiet_bar());
        }
        parts.push(String::new());
        parts.join("\n")
    }
}
