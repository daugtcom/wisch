use super::*;
use numbers::{Decimal, ToPrimitive, Zero};
use std::collections::BTreeMap;

#[derive(Debug, thiserror::Error)]
#[error("{message}")]
struct Fault {
    code: &'static str,
    message: String,
}
fn fault(code: &'static str, message: impl Into<String>) -> Fault {
    Fault {
        code,
        message: message.into(),
    }
}
fn syntax(message: impl Into<String>) -> Fault {
    fault("formula-syntax", message)
}
fn bad(message: impl Into<String>) -> Fault {
    fault("formula-bad-arguments", message)
}

enum Expr {
    Number(Decimal),
    Field(String),
    Op(char, Box<Expr>, Box<Expr>),
    Call(String, Vec<Expr>),
}
struct Parser {
    tokens: Vec<(usize, String)>,
    i: usize,
}
impl Parser {
    fn parse(source: &str) -> Result<Expr, Fault> {
        let mut tokens = Vec::new();
        let mut chars = source.char_indices().peekable();
        while let Some((pos, c)) = chars.next() {
            if c.is_whitespace() {
                continue;
            }
            let mut s = c.to_string();
            if c.is_ascii_alphanumeric() || c == '_' {
                let numeric = c.is_ascii_digit();
                while let Some((_, ch)) = chars.next_if(|(_, ch)| {
                    if numeric {
                        ch.is_ascii_digit()
                    } else {
                        ch.is_ascii_alphanumeric() || *ch == '_'
                    }
                }) {
                    s.push(ch)
                }
                if numeric
                    && chars.peek().is_some_and(|(i, ch)| {
                        *ch == '.' && source.as_bytes().get(i + 1).is_some_and(u8::is_ascii_digit)
                    })
                {
                    chars.next();
                    s.push('.');
                    while let Some((_, ch)) = chars.next_if(|(_, ch)| ch.is_ascii_digit()) {
                        s.push(ch)
                    }
                }
            } else if !"+-*/(),.".contains(c) {
                return Err(syntax(format!(
                    "Unexpected character \"{c}\" at position {pos}."
                )));
            }
            tokens.push((pos, s));
            if tokens.len() > 512 {
                return Err(syntax("Formula is too complex."));
            }
        }
        if tokens.is_empty() {
            return Err(syntax("Formula is empty."));
        }
        let mut p = Self { tokens, i: 0 };
        let expr = p.expression(0, 0)?;
        if p.peek() != "" {
            return Err(p.unexpected());
        }
        Ok(expr)
    }
    fn peek(&self) -> &str {
        self.tokens.get(self.i).map_or("", |t| &t.1)
    }
    fn eat(&mut self, s: &str) -> bool {
        if self.peek() != s {
            return false;
        }
        self.i += 1;
        true
    }
    fn unexpected(&self) -> Fault {
        if let Some((at, s)) = self.tokens.get(self.i) {
            syntax(format!("Unexpected \"{s}\" at position {at}."))
        } else {
            syntax("Unexpected end of formula.")
        }
    }
    fn close(&mut self) -> Result<(), Fault> {
        if self.eat(")") {
            return Ok(());
        }
        if let Some((at, s)) = self.tokens.get(self.i) {
            Err(syntax(format!(
                "Expected \")\" but found \"{s}\" at position {at}."
            )))
        } else {
            Err(syntax("Expected \")\" but reached end of formula."))
        }
    }
    fn expression(&mut self, min: u8, depth: usize) -> Result<Expr, Fault> {
        if depth > 64 {
            return Err(syntax("Formula is too complex."));
        }
        let mut left = if self.eat("-") {
            Expr::Op(
                '-',
                Box::new(Expr::Number(Decimal::zero())),
                Box::new(self.expression(3, depth + 1)?),
            )
        } else if self.eat("(") {
            let expr = self.expression(0, depth + 1)?;
            self.close()?;
            expr
        } else if let Ok(n) = self.peek().parse::<Decimal>() {
            self.i += 1;
            Expr::Number(n)
        } else if self
            .peek()
            .starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
        {
            let mut name = self.peek().to_owned();
            self.i += 1;
            if self.eat("(") {
                let mut args = Vec::new();
                if !self.eat(")") {
                    loop {
                        args.push(self.expression(0, depth + 1)?);
                        if !self.eat(",") {
                            break;
                        }
                    }
                    self.close()?;
                }
                Expr::Call(name, args)
            } else {
                while self.eat(".") {
                    if !self
                        .peek()
                        .starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_')
                    {
                        return Err(syntax("Expected a field name after \".\"."));
                    }
                    name.push('.');
                    name.push_str(self.peek());
                    self.i += 1
                }
                Expr::Field(name)
            }
        } else {
            return Err(self.unexpected());
        };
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
            self.i += 1;
            let right = self.expression(rank + 1, depth + 1)?;
            left = Expr::Op(op, Box::new(left), Box::new(right));
        }
        Ok(left)
    }
}

fn prepare(data: &mut Value, path: &str, cells: &mut Vec<String>) {
    match data {
        Value::String(s) if s.starts_with("\\=") => {
            s.remove(0);
        }
        Value::String(s) if s.starts_with('=') => cells.push(path.into()),
        Value::Array(a) => {
            for (i, v) in a.iter_mut().enumerate() {
                prepare(v, &format!("{path}/{i}"), cells)
            }
        }
        Value::Object(m) => {
            for (k, v) in m {
                prepare(
                    v,
                    &format!("{path}/{}", k.replace('~', "~0").replace('/', "~1")),
                    cells,
                )
            }
        }
        _ => {}
    }
}
/// The objects and lists around the field at `path`, outermost first. A
/// formula looks for names in its own item first, then outward.
fn containers(path: &str) -> Vec<String> {
    let ends = path.match_indices('/').map(|(i, _)| i).filter(|i| *i > 0);
    ends.map(|end| path[..end].to_owned()).collect()
}
fn dotted(path: &str) -> String {
    path.trim_start_matches('/')
        .replace('/', ".")
        .replace("~1", "/")
        .replace("~0", "~")
}
struct Evaluation {
    data: Value,
    memo: BTreeMap<String, Decimal>,
    stack: Vec<String>,
    remaining: usize,
}
impl Evaluation {
    fn cell(&mut self, path: &str) -> Result<Decimal, Fault> {
        if let Some(v) = self.memo.get(path) {
            return Ok(v.clone());
        }
        if let Some(i) = self.stack.iter().position(|p| p == path) {
            let mut cycle: Vec<_> = self.stack[i..].iter().map(|p| dotted(p)).collect();
            cycle.push(dotted(path));
            return Err(fault(
                "formula-cycle",
                format!("Circular reference: {}.", cycle.join(" -> ")),
            ));
        }
        let value = self
            .data
            .pointer(path)
            .ok_or_else(|| syntax("Invalid path."))?;
        if value.is_number() {
            return value
                .to_string()
                .parse()
                .map_err(|_| syntax("Invalid number."));
        }
        let Some(source) = text(value).strip_prefix('=') else {
            return Err(fault(
                "formula-not-a-number",
                format!("Field \"{}\" is not a number.", dotted(path)),
            ));
        };
        if self.stack.len() >= 64 {
            return Err(syntax("Formula is too complex."));
        }
        let tree = Parser::parse(source)?;
        self.stack.push(path.into());
        let result = self.eval(&tree, &mut containers(path), 0);
        self.stack.pop();
        let value = result?;
        self.memo.insert(path.into(), value.clone());
        Ok(value)
    }
    fn resolve(&self, name: &str, scope: &[String]) -> Result<String, Fault> {
        let key = name.replace('.', "/");
        for root in scope.iter().rev().map(String::as_str).chain([""]) {
            let path = format!("{root}/{key}");
            if self.data.pointer(&path).is_some() {
                return Ok(path);
            }
        }
        Err(fault(
            "formula-unknown-field",
            format!("Unknown field \"{name}\"."),
        ))
    }
    fn eval(
        &mut self,
        expr: &Expr,
        scope: &mut Vec<String>,
        depth: usize,
    ) -> Result<Decimal, Fault> {
        if depth + self.stack.len() > 96 || self.remaining == 0 {
            return Err(syntax("Formula is too complex."));
        }
        self.remaining -= 1;
        match expr {
            Expr::Number(n) => Ok(n.clone()),
            Expr::Field(name) => self.cell(&self.resolve(name, scope)?),
            Expr::Op(op, a, b) => {
                // `a + b + c` nests to the left; the token limit bounds that.
                let x = self.eval(a, scope, depth)?;
                let y = self.eval(b, scope, depth + 1)?;
                let v = match op {
                    '+' => x + y,
                    '-' => x - y,
                    '*' => x * y,
                    _ if y.is_zero() => {
                        return Err(fault("formula-division-by-zero", "Division by zero."));
                    }
                    _ => x / y,
                };
                if v.fractional_digit_count().unsigned_abs() > 10000 {
                    return Err(syntax("Formula is too complex."));
                }
                Ok(numbers::precision(
                    v,
                    std::num::NonZeroU64::new(64).unwrap_or(std::num::NonZeroU64::MIN),
                ))
            }
            Expr::Call(name, args) if name == "round" => {
                let [a, b] = args.as_slice() else {
                    return Err(bad("round expects two arguments: round(value, places)."));
                };
                let v = self.eval(a, scope, depth + 1)?;
                let n = self.eval(b, scope, depth + 1)?;
                let places = n
                    .to_u32()
                    .filter(|p| *p <= 1_000_000_000 && n == *p)
                    .ok_or_else(|| {
                        bad("The second argument to round must be a non-negative integer.")
                    })?;
                Ok(numbers::round(&v, places))
            }
            Expr::Call(name, args) if name == "sum" => {
                let [a, b] = args.as_slice() else {
                    return Err(bad("sum expects two arguments: sum(list, expression)."));
                };
                let Expr::Field(list) = a else {
                    return Err(bad(
                        "The first argument to sum must be a field reference to an array.",
                    ));
                };
                let path = self.resolve(list, scope)?;
                let v = self
                    .data
                    .pointer(&path)
                    .ok_or_else(|| bad("Missing list."))?;
                let Some(items) = v.as_array() else {
                    let reason = if text(v).starts_with('=') {
                        "a formula"
                    } else {
                        "not"
                    };
                    return Err(bad(format!(
                        "The first argument to sum must be an array, but \"{list}\" is {reason}."
                    )));
                };
                let mut total = Decimal::zero();
                for i in 0..items.len() {
                    let child = format!("{path}/{i}");
                    if !self
                        .data
                        .pointer(&child)
                        .is_some_and(|v| v.is_object() || v.is_array())
                    {
                        return Err(bad(format!(
                            "sum expects an array of objects, but \"{}\" is not an object.",
                            dotted(&child)
                        )));
                    }
                    scope.push(child);
                    total += self.eval(b, scope, depth + 1)?;
                    scope.pop();
                }
                Ok(total)
            }
            Expr::Call(name, _) => Err(fault(
                "formula-unknown-function",
                format!("Unknown function \"{name}\"."),
            )),
        }
    }
}
// The TypeScript core stores results as JavaScript numbers (64-bit floats).
// Do the same so printed results match: exact results up to 15 significant
// digits print unchanged, and 10 / 3 prints 3.3333333333333335 rather than
// the 64 digits of the internal division.
fn stored_number(value: &Decimal) -> Option<serde_json::Number> {
    let float: f64 = value.to_plain_string().parse().ok()?;
    if !float.is_finite() {
        return None;
    }
    if float.fract() == 0.0 && float.abs() < 9_007_199_254_740_992.0 {
        return Some((float as i64).into());
    }
    serde_json::Number::from_f64(float)
}

pub fn compute(input: &Value) -> Value {
    let mut data = input.clone();
    let mut cells = Vec::new();
    prepare(&mut data, "", &mut cells);
    let mut ctx = Evaluation {
        data: input.clone(),
        memo: BTreeMap::new(),
        stack: vec![],
        remaining: 1_000_000,
    };
    let mut diagnostics = Vec::new();
    for path in cells {
        match ctx.cell(&path).and_then(|v| {
            stored_number(&v).ok_or_else(|| {
                fault(
                    "formula-not-a-number",
                    "Formula result is not a finite number.",
                )
            })
        }) {
            Ok(n) => {
                if let Some(v) = data.pointer_mut(&path) {
                    *v = Value::Number(n)
                }
            }
            Err(e) => {
                let mut d = error(e.code, &e.message);
                d["path"] = json!(dotted(&path));
                diagnostics.push(d)
            }
        }
    }
    json!({"data":data,"diagnostics":diagnostics})
}
