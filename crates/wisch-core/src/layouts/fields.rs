//! Layout field declarations and document validation
//! (docs/spec/layout-fields.md). Mirrors the retired TypeScript core
//!
//! A layout declares its fields in a leading Typst comment block holding
//! YAML. Parsing never fails: an invalid declaration gives problems with file
//! line numbers and an empty declaration.
use serde_json::{Map, Value, json};

pub const FIELD_TYPES: [&str; 7] = [
    "string", "text", "number", "date", "boolean", "list", "object",
];
/// Optional layout capabilities that switch on core behaviour. `invoice`
/// enables the shared invoice calculation and checks (see invoice.rs).
pub const CAPABILITIES: [&str; 1] = ["invoice"];
const CODE: &str = "invalid-layout-fields";
/// The YAML starts on the second line of the `.typ` file.
const YAML_START_LINE: usize = 2;

fn empty_declaration() -> Value {
    json!({"fields": {}, "profile": {}})
}

fn problem(code: &str, message: &str, location: Value) -> Value {
    json!({"severity": "error", "code": code, "message": message, "source": "layout", "location": location})
}

fn result(declaration: Value, diagnostics: Vec<Value>) -> Value {
    json!({"declaration": declaration, "diagnostics": diagnostics})
}

// ----- Declaration block ------------------------------------------------

fn is_delimiter(line: &str) -> bool {
    line.trim()
        .strip_prefix("//")
        .is_some_and(|rest| rest.trim() == "---")
}

/// The YAML inside the leading `// ---` block: `Ok(None)` when there is no
/// block, `Err` with a message when it is not closed.
fn extract_block(source: &str) -> Result<Option<String>, &'static str> {
    let lines: Vec<&str> = source
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .collect();
    if !lines.first().is_some_and(|l| is_delimiter(l)) {
        return Ok(None);
    }
    let mut yaml = Vec::new();
    for line in &lines[1..] {
        if is_delimiter(line) {
            return Ok(Some(yaml.join("\n")));
        }
        let Some(comment) = line.trim_start().strip_prefix("//") else {
            return Err(
                "Layout field declaration opened with \"// ---\" has no closing \"// ---\" before the Typst code.",
            );
        };
        yaml.push(comment.strip_prefix(' ').unwrap_or(comment));
    }
    Err("Layout field declaration opened with \"// ---\" has no closing \"// ---\".")
}

// ----- Schema check -------------------------------------------------------

fn path_with(path: &[Value], part: &str) -> Vec<Value> {
    let mut next = path.to_vec();
    next.push(json!(part));
    next
}

/// Check one field spec: a type name or a mapping with `type`. Like the
/// TypeScript core's zod schema, a spec is either wrong as a whole (`Err`)
/// or only has unknown keys, whose paths are returned.
fn check_spec(spec: &Value, path: &[Value]) -> Result<Vec<Vec<Value>>, ()> {
    if let Some(name) = spec.as_str() {
        return if FIELD_TYPES.contains(&name) {
            Ok(Vec::new())
        } else {
            Err(())
        };
    }
    let Some(object) = spec.as_object() else {
        return Err(());
    };
    let type_ok = object
        .get("type")
        .and_then(Value::as_str)
        .is_some_and(|t| FIELD_TYPES.contains(&t));
    let optional = |key: &str, ok: fn(&Value) -> bool| object.get(key).is_none_or(ok);
    if !type_ok
        || !optional("required", Value::is_boolean)
        || !optional("label", Value::is_string)
        || !optional("help", Value::is_string)
    {
        return Err(());
    }
    let mut unknown = Vec::new();
    for key in ["of", "fields"] {
        if let Some(map) = object.get(key) {
            unknown.extend(check_spec_map(map, &path_with(path, key))?);
        }
    }
    let known = [
        "type", "required", "label", "help", "default", "of", "fields",
    ];
    for key in object.keys().filter(|k| !known.contains(&k.as_str())) {
        unknown.push(path_with(path, key));
    }
    Ok(unknown)
}

/// Check a mapping of field names to specs.
fn check_spec_map(map: &Value, path: &[Value]) -> Result<Vec<Vec<Value>>, ()> {
    let entries = map.as_object().ok_or(())?;
    let mut unknown = Vec::new();
    for (name, spec) in entries {
        unknown.extend(check_spec(spec, &path_with(path, name))?);
    }
    Ok(unknown)
}

/// Schema problems as (message, path) pairs, in the TypeScript order.
fn schema_problems(raw: &Map<String, Value>) -> Vec<(String, Vec<Value>)> {
    let mut problems = Vec::new();
    let union_message = format!(
        "Expected a field type ({}) or a mapping with \"type\".",
        FIELD_TYPES.join(", ")
    );
    for section in ["fields", "profile"] {
        let Some(map) = raw.get(section) else {
            continue;
        };
        let Some(entries) = map.as_object() else {
            let message = format!(
                "Invalid input: expected record, received {}",
                type_name(map)
            );
            problems.push((message, vec![json!(section)]));
            continue;
        };
        for (name, spec) in entries {
            let path = vec![json!(section), json!(name)];
            match check_spec(spec, &path) {
                Ok(unknown) => {
                    problems.extend(unknown.into_iter().map(|p| (unknown_message(&p), p)))
                }
                Err(()) => problems.push((union_message.clone(), path)),
            }
        }
    }
    if let Some(value) = raw.get("capabilities") {
        match value {
            Value::Array(items) => {
                for (index, item) in items.iter().enumerate() {
                    let path = vec![json!("capabilities"), json!(index)];
                    match item.as_str() {
                        Some(name) if CAPABILITIES.contains(&name) => {}
                        Some(name) => problems.push((
                            format!(
                                "Unknown layout capability \"{name}\". Supported capabilities: {}.",
                                CAPABILITIES.join(", ")
                            ),
                            path,
                        )),
                        None => problems.push((
                            format!(
                                "Invalid input: expected string, received {}",
                                type_name(item)
                            ),
                            path,
                        )),
                    }
                }
            }
            other => problems.push((
                format!(
                    "Invalid input: expected array, received {}",
                    type_name(other)
                ),
                vec![json!("capabilities")],
            )),
        }
    }
    for key in raw
        .keys()
        .filter(|k| !matches!(k.as_str(), "fields" | "profile" | "capabilities"))
    {
        let path = vec![json!(key)];
        problems.push((unknown_message(&path), path));
    }
    problems
}

fn unknown_message(path: &[Value]) -> String {
    let key = path.last().and_then(Value::as_str).unwrap_or_default();
    format!("Unknown property \"{key}\" in layout field declaration.")
}

fn type_name(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

// ----- Building the declaration ------------------------------------------

struct Builder {
    /// Semantic problems as (message, path to the YAML node).
    errors: Vec<(String, Vec<Value>)>,
}

impl Builder {
    fn error(&mut self, message: String, path: Vec<Value>) {
        self.errors.push((message, path));
    }

    /// Build the nested field map from dotted names such as `recipient.name`.
    fn field_map(&mut self, raw: &Map<String, Value>, base: &[Value]) -> Map<String, Value> {
        let mut result = Map::new();
        for (raw_name, spec) in raw {
            let spec_path = path_with(base, raw_name);
            let segments: Vec<&str> = raw_name.split('.').collect();
            if raw_name.trim().is_empty() || segments.iter().any(|s| s.trim().is_empty()) {
                let message = format!(
                    "Field name \"{raw_name}\" is not valid; use dot-separated names like \"recipient.name\"."
                );
                self.error(message, spec_path);
                continue;
            }
            let field = self.field(spec, &spec_path);
            let Some((leaf, parents)) = segments.split_last() else {
                continue;
            };
            match container_for(&mut result, parents) {
                Err(index) => {
                    let parent = segments[..=index].join(".");
                    let message = format!(
                        "Field \"{parent}\" is used as both a field and a parent of \"{raw_name}\"."
                    );
                    self.error(message, spec_path);
                }
                Ok(container) if container.contains_key(*leaf) => {
                    self.error(
                        format!("Field \"{raw_name}\" is declared more than once."),
                        spec_path,
                    );
                }
                Ok(container) => {
                    container.insert((*leaf).to_owned(), field);
                }
            }
        }
        result
    }

    fn field(&mut self, spec: &Value, spec_path: &[Value]) -> Value {
        let name = spec_path
            .last()
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        if let Some(kind) = spec.as_str() {
            return json!({"type": kind, "required": false});
        }
        let kind = spec["type"].as_str().unwrap_or("string");
        let mut field = Map::new();
        field.insert("type".into(), json!(kind));
        field.insert(
            "required".into(),
            json!(spec["required"].as_bool().unwrap_or(false)),
        );
        for key in ["label", "help"] {
            if let Some(value) = spec.get(key) {
                field.insert(key.into(), value.clone());
            }
        }
        let (of, fields) = (spec.get("of"), spec.get("fields"));
        let child = |key: &str| path_with(spec_path, key);
        match kind {
            "list" => {
                if fields.is_some() {
                    self.error(format!("List field \"{name}\" declares item fields with \"of\", not \"fields\"."), child("fields"));
                }
                match of.and_then(Value::as_object) {
                    None => self.error(
                        format!("List field \"{name}\" requires \"of\" with its item fields."),
                        spec_path.to_vec(),
                    ),
                    Some(map) => {
                        let built = self.field_map(map, &child("of"));
                        field.insert("of".into(), Value::Object(built));
                    }
                }
            }
            "object" => {
                if of.is_some() {
                    self.error(format!("Object field \"{name}\" declares nested fields with \"fields\", not \"of\"."), child("of"));
                }
                match fields.and_then(Value::as_object) {
                    None => self.error(
                        format!(
                            "Object field \"{name}\" requires \"fields\" with its nested fields."
                        ),
                        spec_path.to_vec(),
                    ),
                    Some(map) => {
                        let built = self.field_map(map, &child("fields"));
                        field.insert("fields".into(), Value::Object(built));
                    }
                }
            }
            _ => {
                if of.is_some() {
                    self.error(
                        format!("\"of\" is only allowed on list fields, not on \"{name}\"."),
                        child("of"),
                    );
                }
                if fields.is_some() {
                    self.error(
                        format!("\"fields\" is only allowed on object fields, not on \"{name}\"."),
                        child("fields"),
                    );
                }
            }
        }
        if let Some(default) = spec.get("default") {
            let field_value = Value::Object(field.clone());
            match default_problem(&field_value, default, &name) {
                Some(message) => {
                    let message = format!(
                        "Default value of field \"{name}\" does not match its type: {message}"
                    );
                    self.error(message, child("default"));
                }
                None => {
                    field.insert("default".into(), default.clone());
                }
            }
        }
        Value::Object(field)
    }
}

/// The container map for a dotted name's parents, creating implicit
/// objects. `Err(index)` when parent `index` is already a plain field.
fn container_for<'m>(
    map: &'m mut Map<String, Value>,
    parents: &[&str],
) -> Result<&'m mut Map<String, Value>, usize> {
    let mut container = map;
    for (index, segment) in parents.iter().enumerate() {
        let entry = container
            .entry((*segment).to_owned())
            .or_insert_with(|| json!({"type": "object", "required": false, "fields": {}}));
        let is_object = entry["type"] == "object";
        match entry.get_mut("fields").and_then(Value::as_object_mut) {
            Some(fields) if is_object => container = fields,
            _ => return Err(index),
        }
    }
    Ok(container)
}

fn default_problem(field: &Value, default: &Value, name: &str) -> Option<String> {
    let mut problems = Vec::new();
    if is_missing(Some(default)) {
        if field["required"] == true {
            return Some(format!(
                "Default value for required field \"{name}\" must not be blank."
            ));
        }
        return None;
    }
    check_value(field, default, "default", &mut problems);
    problems.first().map(|p| p.message.clone())
}

// ----- Validation ---------------------------------------------------------

struct Problem {
    code: &'static str,
    message: String,
    path: String,
}

fn is_missing(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => true,
        Some(Value::String(s)) => s.trim().is_empty(),
        _ => false,
    }
}

/// A string that still starts with `=` is a formula that failed; the
/// formula problem is enough.
fn is_failed_formula(value: &Value) -> bool {
    value.as_str().is_some_and(|s| s.starts_with('='))
}

fn expected_type(kind: &str) -> &'static str {
    match kind {
        "string" => "a string",
        "text" => "text (a string)",
        "number" => "a number",
        "date" => "a valid ISO date (YYYY-MM-DD)",
        "boolean" => "a boolean",
        "list" => "a list",
        _ => "an object",
    }
}

fn wrong_type(path: &str, description: &str) -> Problem {
    Problem {
        code: "wrong-field-type",
        message: format!("Field \"{path}\" must be {description}."),
        path: path.into(),
    }
}

fn check_value(field: &Value, value: &Value, path: &str, problems: &mut Vec<Problem>) {
    let kind = field["type"].as_str().unwrap_or_default();
    let ok = match kind {
        "string" | "text" => value.is_string(),
        "number" => value.is_number(),
        "date" => value.as_str().is_some_and(numbers::valid_date),
        "boolean" => value.is_boolean(),
        "object" => value.is_object(),
        "list" => value.is_array(),
        _ => true,
    };
    if !ok {
        problems.push(wrong_type(path, expected_type(kind)));
        return;
    }
    if kind == "object" {
        check_map(&field["fields"], value, path, problems);
    }
    if let ("list", Some(items)) = (kind, value.as_array()) {
        for (index, item) in items.iter().enumerate() {
            let item_path = format!("{path}.{index}");
            if is_failed_formula(item) {
                continue;
            }
            if !item.is_object() {
                problems.push(wrong_type(&item_path, "an object"));
                continue;
            }
            check_map(&field["of"], item, &item_path, problems);
        }
    }
}

fn check_map(fields: &Value, data: &Value, prefix: &str, problems: &mut Vec<Problem>) {
    let Some(fields) = fields.as_object() else {
        return;
    };
    for (name, field) in fields {
        let path = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}.{name}")
        };
        let value = data.get(name);
        if is_missing(value) {
            // A declared default supplies the value.
            if field.get("default").is_some() {
                continue;
            }
            let required = field["required"] == true;
            if field["type"] == "object" && !required {
                // A missing optional object can still have required fields.
                check_map(&field["fields"], &json!({}), &path, problems);
                continue;
            }
            if required {
                let message = format!("Required field \"{path}\" is missing.");
                problems.push(Problem {
                    code: "missing-required-field",
                    message,
                    path,
                });
            }
            continue;
        }
        let Some(value) = value else { continue };
        if is_failed_formula(value) {
            continue;
        }
        check_value(field, value, &path, problems);
    }
}

// ----- Public functions -------------------------------------------------

/// Parse the declaration block of a layout. Returns `{declaration,
/// diagnostics}`.
pub fn parse(source: &str) -> Value {
    let yaml = match extract_block(source) {
        Err(message) => {
            return result(
                empty_declaration(),
                vec![problem(CODE, message, json!({"line": 1}))],
            );
        }
        Ok(None) => return result(empty_declaration(), Vec::new()),
        Ok(Some(yaml)) if yaml.trim().is_empty() => return result(empty_declaration(), Vec::new()),
        Ok(Some(yaml)) => yaml,
    };
    let at =
        |path: &[Value]| json!({"line": YAML_START_LINE + frontmatter::line_of(&yaml, path) - 1});
    let raw = match frontmatter::mapping(&yaml) {
        Ok(raw) => raw,
        Err(frontmatter::Error::NotMapping) => {
            let message =
                "Layout field declaration must be a mapping with \"fields\" and/or \"profile\".";
            return result(empty_declaration(), vec![problem(CODE, message, at(&[]))]);
        }
        Err(error) => {
            let (message, line) = crate::document::syntax(&yaml, error);
            let location = json!({"line": YAML_START_LINE + line - 1});
            return result(empty_declaration(), vec![problem(CODE, &message, location)]);
        }
    };
    let raw = raw.as_object().cloned().unwrap_or_default();
    let schema = schema_problems(&raw);
    if !schema.is_empty() {
        let diagnostics = schema
            .iter()
            .map(|(message, path)| problem(CODE, message, at(path)))
            .collect();
        return result(empty_declaration(), diagnostics);
    }
    let mut builder = Builder { errors: Vec::new() };
    let empty = Map::new();
    let section = |key: &str| {
        raw.get(key)
            .and_then(Value::as_object)
            .unwrap_or(&empty)
            .clone()
    };
    let fields = builder.field_map(&section("fields"), &[json!("fields")]);
    let profile = builder.field_map(&section("profile"), &[json!("profile")]);
    if !builder.errors.is_empty() {
        let diagnostics = builder
            .errors
            .iter()
            .map(|(message, path)| problem(CODE, message, at(path)))
            .collect();
        return result(empty_declaration(), diagnostics);
    }
    let capabilities: Vec<Value> = raw
        .get("capabilities")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut declaration = Map::new();
    // Keep empty capabilities out so old declarations and recorded fixtures
    // keep their exact `{fields, profile}` shape.
    if !capabilities.is_empty() {
        declaration.insert("capabilities".into(), Value::Array(capabilities));
    }
    declaration.insert("fields".into(), Value::Object(fields));
    declaration.insert("profile".into(), Value::Object(profile));
    result(Value::Object(declaration), Vec::new())
}

/// Whether a layout declaration opted into a capability by name.
pub fn has_capability(declaration: &Value, capability: &str) -> bool {
    declaration
        .get("capabilities")
        .and_then(Value::as_array)
        .is_some_and(|list| list.iter().any(|item| item.as_str() == Some(capability)))
}

/// Check document data and the selected profile against a declaration.
/// Formulas must already be computed.
pub fn validate(declaration: &Value, data: &Value, profile: &Value) -> Value {
    let mut problems = Vec::new();
    check_map(&declaration["fields"], data, "", &mut problems);
    let profile = if profile.is_object() {
        profile.clone()
    } else {
        json!({})
    };
    check_map(&declaration["profile"], &profile, "profile", &mut problems);
    let diagnostics: Vec<Value> = problems
        .into_iter()
        .map(|p| problem(p.code, &p.message, json!({"field": p.path})))
        .collect();
    Value::Array(diagnostics)
}
