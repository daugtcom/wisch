//! Formula syntax: tokens and the expression tree. Mirrors
//! src/core/formulas/expression.ts.
//!
//! A formula is arithmetic (`+ - * /`, parentheses, unary minus) on
//! numbers, dotted field names and the calls `sum(list, expr)` and
//! `round(value, places)`.
use super::{Fault, syntax};
use numbers::{Decimal, Zero};

/// Limits that keep a hostile formula from using unbounded time or stack.
const MAX_TOKENS: usize = 512;
const MAX_NESTING: usize = 64;

pub enum Expr {
    Number(Decimal),
    Field(String),
    /// A binary operation: `+`, `-`, `*` or `/`.
    Op(char, Box<Expr>, Box<Expr>),
    Call(String, Vec<Expr>),
}

/// A token and the character position where it starts, for messages.
struct Token {
    position: usize,
    text: String,
}

/// Parse a formula, without its leading `=`.
pub fn parse(source: &str) -> Result<Expr, Fault> {
    let tokens = tokenize(source)?;
    if tokens.is_empty() {
        return Err(syntax("Formula is empty."));
    }
    let mut parser = Parser { tokens, next: 0 };
    let expr = parser.expression(0, 0)?;
    if !parser.peek().is_empty() {
        return Err(parser.unexpected());
    }
    Ok(expr)
}

fn is_word_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

fn tokenize(source: &str) -> Result<Vec<Token>, Fault> {
    let mut tokens = Vec::new();
    let mut chars = source.char_indices().peekable();
    while let Some((position, c)) = chars.next() {
        if c.is_whitespace() {
            continue;
        }
        let mut text = c.to_string();
        if c.is_ascii_digit() {
            read_number(source, &mut chars, &mut text);
        } else if is_word_char(c) {
            while let Some((_, next)) = chars.next_if(|(_, next)| is_word_char(*next)) {
                text.push(next);
            }
        } else if !"+-*/(),.".contains(c) {
            return Err(syntax(format!(
                "Unexpected character \"{c}\" at position {position}."
            )));
        }
        tokens.push(Token { position, text });
        if tokens.len() > MAX_TOKENS {
            return Err(syntax("Formula is too complex."));
        }
    }
    Ok(tokens)
}

/// Digits, then a `.` and more digits only when a digit follows the dot,
/// so `items.0.price` still splits at its dots.
fn read_number(
    source: &str,
    chars: &mut std::iter::Peekable<std::str::CharIndices<'_>>,
    text: &mut String,
) {
    while let Some((_, digit)) = chars.next_if(|(_, c)| c.is_ascii_digit()) {
        text.push(digit);
    }
    let digit_after_dot = chars.peek().is_some_and(|(i, c)| {
        *c == '.' && source.as_bytes().get(i + 1).is_some_and(u8::is_ascii_digit)
    });
    if digit_after_dot {
        chars.next();
        text.push('.');
        while let Some((_, digit)) = chars.next_if(|(_, c)| c.is_ascii_digit()) {
            text.push(digit);
        }
    }
}

struct Parser {
    tokens: Vec<Token>,
    next: usize,
}

impl Parser {
    fn peek(&self) -> &str {
        self.tokens.get(self.next).map_or("", |t| &t.text)
    }

    /// Skip the next token if it is `text`.
    fn eat(&mut self, text: &str) -> bool {
        if self.peek() != text {
            return false;
        }
        self.next += 1;
        true
    }

    fn unexpected(&self) -> Fault {
        match self.tokens.get(self.next) {
            Some(t) => syntax(format!(
                "Unexpected \"{}\" at position {}.",
                t.text, t.position
            )),
            None => syntax("Unexpected end of formula."),
        }
    }

    fn close(&mut self) -> Result<(), Fault> {
        if self.eat(")") {
            return Ok(());
        }
        Err(match self.tokens.get(self.next) {
            Some(t) => syntax(format!(
                "Expected \")\" but found \"{}\" at position {}.",
                t.text, t.position
            )),
            None => syntax("Expected \")\" but reached end of formula."),
        })
    }

    /// Precedence climbing: `min` is the lowest operator rank this call may
    /// consume (1 for `+ -`, 2 for `* /`).
    fn expression(&mut self, min: u8, depth: usize) -> Result<Expr, Fault> {
        if depth > MAX_NESTING {
            return Err(syntax("Formula is too complex."));
        }
        let mut left = self.operand(depth)?;
        loop {
            let op = self.peek().chars().next().unwrap_or_default();
            let rank = match op {
                '+' | '-' => 1,
                '*' | '/' => 2,
                _ => break,
            };
            if rank < min {
                break;
            }
            self.next += 1;
            let right = self.expression(rank + 1, depth + 1)?;
            left = Expr::Op(op, Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    /// A number, a field, a call, a parenthesised expression or a negation.
    fn operand(&mut self, depth: usize) -> Result<Expr, Fault> {
        if self.eat("-") {
            // Unary minus binds tighter than `*`: `-a * b` is `(0 - a) * b`.
            let negated = self.expression(3, depth + 1)?;
            return Ok(Expr::Op(
                '-',
                Box::new(Expr::Number(Decimal::zero())),
                Box::new(negated),
            ));
        }
        if self.eat("(") {
            let expr = self.expression(0, depth + 1)?;
            self.close()?;
            return Ok(expr);
        }
        if let Ok(number) = self.peek().parse::<Decimal>() {
            self.next += 1;
            return Ok(Expr::Number(number));
        }
        if self
            .peek()
            .starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
        {
            let name = self.peek().to_owned();
            self.next += 1;
            if self.eat("(") {
                let args = self.arguments(depth)?;
                return Ok(Expr::Call(name, args));
            }
            return self.field(name);
        }
        Err(self.unexpected())
    }

    /// The arguments of a call, after its `(`.
    fn arguments(&mut self, depth: usize) -> Result<Vec<Expr>, Fault> {
        let mut args = Vec::new();
        if self.eat(")") {
            return Ok(args);
        }
        loop {
            args.push(self.expression(0, depth + 1)?);
            if !self.eat(",") {
                break;
            }
        }
        self.close()?;
        Ok(args)
    }

    /// A dotted field name such as `items.0.price`, after its first part.
    fn field(&mut self, mut name: String) -> Result<Expr, Fault> {
        while self.eat(".") {
            if !self.peek().starts_with(is_word_char) {
                return Err(syntax("Expected a field name after \".\"."));
            }
            name.push('.');
            name.push_str(self.peek());
            self.next += 1;
        }
        Ok(Expr::Field(name))
    }
}
