//! Frontmatter formulas such as `total: =sum(items, quantity * price)`.
//! Mirrors the retired TypeScript core
//!
//! Every string field starting with `=` is a formula; `\=` escapes a
//! literal `=`. Formulas may refer to other fields, including other
//! formulas, and are computed exactly with decimals before the result is
//! stored as a number.
mod expression;

use crate::{error, text};
use expression::Expr;
use numbers::{Decimal, ToPrimitive, Zero};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::num::NonZeroU64;

/// Work limits for one document, so a hostile formula cannot hang the app.
const MAX_STEPS: usize = 1_000_000;
const MAX_FORMULA_CHAIN: usize = 64;
const MAX_DEPTH: usize = 96;
const MAX_FRACTION_DIGITS: u64 = 10_000;
const SIGNIFICANT_DIGITS: u64 = 64;

/// A formula problem: its diagnostic code and message.
#[derive(Debug, thiserror::Error)]
#[error("{message}")]
pub struct Fault {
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

fn bad_arguments(message: impl Into<String>) -> Fault {
    fault("formula-bad-arguments", message)
}

fn too_complex() -> Fault {
    syntax("Formula is too complex.")
}

/// Compute every formula in `input` (frontmatter data). Returns
/// `{data, diagnostics}`: the data with results in place of formulas, and a
/// problem for each formula that failed. Failed formulas keep their text.
pub fn compute(input: &Value) -> Value {
    let mut data = input.clone();
    let mut formulas = Vec::new();
    find_formulas(&mut data, "", &mut formulas);
    let mut evaluation = Evaluation {
        data: input.clone(),
        results: BTreeMap::new(),
        chain: Vec::new(),
        steps_left: MAX_STEPS,
    };
    let mut diagnostics = Vec::new();
    for pointer in formulas {
        match evaluation.cell(&pointer).and_then(|v| stored_number(&v)) {
            Ok(number) => {
                if let Some(slot) = data.pointer_mut(&pointer) {
                    *slot = Value::Number(number);
                }
            }
            Err(problem) => {
                let mut diagnostic = error(problem.code, &problem.message);
                diagnostic["path"] = json!(dotted(&pointer));
                diagnostics.push(diagnostic);
            }
        }
    }
    json!({"data": data, "diagnostics": diagnostics})
}

/// Collect the JSON pointer of every formula, in document order, and turn
/// escaped `\=` strings into plain text.
fn find_formulas(data: &mut Value, pointer: &str, found: &mut Vec<String>) {
    match data {
        Value::String(s) if s.starts_with("\\=") => {
            s.remove(0);
        }
        Value::String(s) if s.starts_with('=') => found.push(pointer.into()),
        Value::Array(items) => {
            for (i, item) in items.iter_mut().enumerate() {
                find_formulas(item, &format!("{pointer}/{i}"), found);
            }
        }
        Value::Object(fields) => {
            for (key, value) in fields {
                let escaped = key.replace('~', "~0").replace('/', "~1");
                find_formulas(value, &format!("{pointer}/{escaped}"), found);
            }
        }
        _ => {}
    }
}

/// The objects and lists around the field at `pointer`, outermost first.
/// A formula looks for names in its own item first, then outward.
fn containers(pointer: &str) -> Vec<String> {
    let ends = pointer
        .match_indices('/')
        .map(|(i, _)| i)
        .filter(|i| *i > 0);
    ends.map(|end| pointer[..end].to_owned()).collect()
}

/// A JSON pointer as the dotted field path used in messages.
fn dotted(pointer: &str) -> String {
    pointer
        .trim_start_matches('/')
        .replace('/', ".")
        .replace("~1", "/")
        .replace("~0", "~")
}

// The TypeScript core stores results as JavaScript numbers (64-bit floats).
// Do the same so printed results match: exact results up to 15 significant
// digits print unchanged, and 10 / 3 prints 3.3333333333333335 rather than
// the 64 digits of the internal division.
fn stored_number(value: &Decimal) -> Result<serde_json::Number, Fault> {
    let not_finite = || {
        fault(
            "formula-not-a-number",
            "Formula result is not a finite number.",
        )
    };
    let float: f64 = value.to_plain_string().parse().map_err(|_| not_finite())?;
    if !float.is_finite() {
        return Err(not_finite());
    }
    if float.fract() == 0.0 && float.abs() < 9_007_199_254_740_992.0 {
        return Ok((float as i64).into());
    }
    serde_json::Number::from_f64(float).ok_or_else(not_finite)
}

struct Evaluation {
    /// The original frontmatter data, with formulas as text.
    data: Value,
    /// Results of formulas computed so far, by JSON pointer.
    results: BTreeMap<String, Decimal>,
    /// The formulas being computed right now, to detect cycles.
    chain: Vec<String>,
    steps_left: usize,
}

impl Evaluation {
    /// The number at `pointer`: a number field, or a formula computed once.
    fn cell(&mut self, pointer: &str) -> Result<Decimal, Fault> {
        if let Some(result) = self.results.get(pointer) {
            return Ok(result.clone());
        }
        if let Some(start) = self.chain.iter().position(|p| p == pointer) {
            return Err(self.cycle(start, pointer));
        }
        let value = self
            .data
            .pointer(pointer)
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
                format!("Field \"{}\" is not a number.", dotted(pointer)),
            ));
        };
        if self.chain.len() >= MAX_FORMULA_CHAIN {
            return Err(too_complex());
        }
        let tree = expression::parse(source)?;
        self.chain.push(pointer.into());
        let result = self.eval(&tree, &mut containers(pointer), 0);
        self.chain.pop();
        let value = result?;
        self.results.insert(pointer.into(), value.clone());
        Ok(value)
    }

    fn cycle(&self, start: usize, pointer: &str) -> Fault {
        let mut fields: Vec<String> = self.chain[start..].iter().map(|p| dotted(p)).collect();
        fields.push(dotted(pointer));
        fault(
            "formula-cycle",
            format!("Circular reference: {}.", fields.join(" -> ")),
        )
    }

    /// The pointer of field `name`, looked up in the innermost `sum` item
    /// first, then outwards, then at the top level.
    fn resolve(&self, name: &str, scope: &[String]) -> Result<String, Fault> {
        let key = name.replace('.', "/");
        for root in scope.iter().rev().map(String::as_str).chain([""]) {
            let pointer = format!("{root}/{key}");
            if self.data.pointer(&pointer).is_some() {
                return Ok(pointer);
            }
        }
        Err(fault(
            "formula-unknown-field",
            format!("Unknown field \"{name}\"."),
        ))
    }

    /// `scope` holds the pointers of the `sum` items being visited.
    fn eval(
        &mut self,
        expr: &Expr,
        scope: &mut Vec<String>,
        depth: usize,
    ) -> Result<Decimal, Fault> {
        if depth + self.chain.len() > MAX_DEPTH || self.steps_left == 0 {
            return Err(too_complex());
        }
        self.steps_left -= 1;
        match expr {
            Expr::Number(n) => Ok(n.clone()),
            Expr::Field(name) => {
                let pointer = self.resolve(name, scope)?;
                self.cell(&pointer)
            }
            Expr::Op(op, a, b) => {
                // `a + b + c` nests to the left; the token limit bounds that.
                let left = self.eval(a, scope, depth)?;
                let right = self.eval(b, scope, depth + 1)?;
                arithmetic(*op, left, right)
            }
            Expr::Call(name, args) if name == "round" => self.round(args, scope, depth),
            Expr::Call(name, args) if name == "sum" => self.sum(args, scope, depth),
            Expr::Call(name, _) => Err(fault(
                "formula-unknown-function",
                format!("Unknown function \"{name}\"."),
            )),
        }
    }

    /// `round(value, places)`.
    fn round(
        &mut self,
        args: &[Expr],
        scope: &mut Vec<String>,
        depth: usize,
    ) -> Result<Decimal, Fault> {
        let [value, places] = args else {
            return Err(bad_arguments(
                "round expects two arguments: round(value, places).",
            ));
        };
        let value = self.eval(value, scope, depth + 1)?;
        let places = self.eval(places, scope, depth + 1)?;
        let whole_places = places
            .to_u32()
            .filter(|p| *p <= 1_000_000_000 && places == *p)
            .ok_or_else(|| {
                bad_arguments("The second argument to round must be a non-negative integer.")
            })?;
        Ok(numbers::round(&value, whole_places))
    }

    /// `sum(list, expression)`: the expression for every item of the list,
    /// with the item's fields in scope.
    fn sum(
        &mut self,
        args: &[Expr],
        scope: &mut Vec<String>,
        depth: usize,
    ) -> Result<Decimal, Fault> {
        let [list, item_expr] = args else {
            return Err(bad_arguments(
                "sum expects two arguments: sum(list, expression).",
            ));
        };
        let Expr::Field(list_name) = list else {
            return Err(bad_arguments(
                "The first argument to sum must be a field reference to an array.",
            ));
        };
        let pointer = self.resolve(list_name, scope)?;
        let items = self.list_length(&pointer, list_name)?;
        let mut total = Decimal::zero();
        for i in 0..items {
            let item = format!("{pointer}/{i}");
            let is_container = self
                .data
                .pointer(&item)
                .is_some_and(|v| v.is_object() || v.is_array());
            if !is_container {
                return Err(bad_arguments(format!(
                    "sum expects an array of objects, but \"{}\" is not an object.",
                    dotted(&item)
                )));
            }
            scope.push(item);
            total += self.eval(item_expr, scope, depth + 1)?;
            scope.pop();
        }
        Ok(total)
    }

    fn list_length(&self, pointer: &str, name: &str) -> Result<usize, Fault> {
        let value = self
            .data
            .pointer(pointer)
            .ok_or_else(|| bad_arguments("Missing list."))?;
        if let Some(items) = value.as_array() {
            return Ok(items.len());
        }
        let reason = if text(value).starts_with('=') {
            "a formula"
        } else {
            "not"
        };
        Err(bad_arguments(format!(
            "The first argument to sum must be an array, but \"{name}\" is {reason}."
        )))
    }
}

/// One operation, kept to 64 significant digits like decimal.js in the
/// TypeScript core.
fn arithmetic(op: char, left: Decimal, right: Decimal) -> Result<Decimal, Fault> {
    let value = match op {
        '+' => left + right,
        '-' => left - right,
        '*' => left * right,
        _ if right.is_zero() => {
            return Err(fault("formula-division-by-zero", "Division by zero."));
        }
        _ => left / right,
    };
    if value.fractional_digit_count().unsigned_abs() > MAX_FRACTION_DIGITS {
        return Err(too_complex());
    }
    let digits = NonZeroU64::new(SIGNIFICANT_DIGITS).unwrap_or(NonZeroU64::MIN);
    Ok(numbers::precision(value, digits))
}
