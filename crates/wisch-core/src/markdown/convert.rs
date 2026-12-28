//! Markdown tree to Typst markup. Mirrors the retired TypeScript core
use super::directives::{self, Directive};
use super::line_map::{line_mark, mark_lines};
use super::tree::{Block, Tree};
use super::typst_escape::{escape_text, raw_block, raw_inline, string};
use crate::payment_qr;
use markdown::mdast::{self, AlignKind, Node};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

pub struct Converter<'a> {
    tree: Tree<'a>,
    pub diagnostics: Vec<Value>,
    labels: HashSet<String>,
    seen_labels: HashSet<String>,
    footnotes: HashMap<String, &'a mdast::FootnoteDefinition>,
    definitions: HashMap<String, &'a mdast::Definition>,
    active_footnotes: HashSet<String>,
    payment: payment_qr::Context,
    /// Whether the body contains a `::payment-qr` directive, valid or not.
    pub has_payment_qr: bool,
}

fn line_of(node: &Node) -> usize {
    node.position().map_or(1, |p| p.start.line)
}

/// Valid Typst label: starts with a letter, digit or `_`, then letters,
/// digits, `_`, `.`, `:` and `-`.
fn is_valid_label(label: &str) -> bool {
    let mut chars = label.chars();
    let first = chars
        .next()
        .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
    first && chars.all(|c| c.is_ascii_alphanumeric() || "_.:-".contains(c))
}

/// Split a trailing `{#id}` off a heading's last text child.
fn heading_label(children: &[Node]) -> (Option<String>, Vec<Node>) {
    let mut children = children.to_vec();
    let Some(Node::Text(last)) = children.last_mut() else {
        return (None, children);
    };
    let trimmed = last.value.trim_end();
    let Some(open) = trimmed.rfind("{#") else {
        return (None, children);
    };
    let id = &trimmed[open + 2..];
    let Some(id) = id.strip_suffix('}') else {
        return (None, children);
    };
    if id.is_empty() || id.contains(|c: char| c == '{' || c == '}' || c.is_whitespace()) {
        return (None, children);
    }
    let id = id.to_owned();
    let remaining = trimmed[..open].trim_end().to_owned();
    if remaining.is_empty() {
        children.pop();
    } else {
        last.value = remaining;
    }
    (Some(id), children)
}

fn walk<'a>(node: &'a Node, visit: &mut impl FnMut(&'a Node)) {
    visit(node);
    if let Some(children) = node.children() {
        for child in children {
            walk(child, visit);
        }
    }
}

impl<'a> Converter<'a> {
    pub fn new(root: &'a Node, tree: Tree<'a>, payment: payment_qr::Context) -> Self {
        let mut converter = Converter {
            tree,
            diagnostics: Vec::new(),
            labels: HashSet::new(),
            seen_labels: HashSet::new(),
            footnotes: HashMap::new(),
            definitions: HashMap::new(),
            active_footnotes: HashSet::new(),
            payment,
            has_payment_qr: false,
        };
        walk(root, &mut |node| match node {
            Node::Heading(heading) => {
                if let (Some(label), _) = heading_label(&heading.children) {
                    converter.labels.insert(label);
                }
            }
            Node::FootnoteDefinition(definition) => {
                converter
                    .footnotes
                    .entry(definition.identifier.clone())
                    .or_insert(definition);
            }
            Node::Definition(definition) => {
                converter
                    .definitions
                    .entry(definition.identifier.clone())
                    .or_insert(definition);
            }
            _ => {}
        });
        converter
    }

    fn report(&mut self, severity: &str, code: &str, message: &str, line: usize) {
        self.diagnostics
            .push(json!({"severity": severity, "code": code, "message": message, "line": line}));
    }

    fn restore(&self, text: &str) -> String {
        self.tree.restore(text)
    }

    // ----- Blocks -------------------------------------------------------

    pub fn render_blocks(&mut self, nodes: &'a [Node]) -> String {
        let blocks = self.tree.group(nodes);
        self.render_block_list(&blocks)
    }

    fn render_block_list(&mut self, blocks: &[Block<'a>]) -> String {
        let parts: Vec<String> = blocks
            .iter()
            .map(|block| self.render_block(block))
            .filter(|part| !part.is_empty())
            .collect();
        parts.join("\n\n")
    }

    fn render_block(&mut self, block: &Block<'a>) -> String {
        let (rendered, line) = match block {
            Block::Markdown(node) => (self.render_node(node), line_of(node)),
            Block::Paragraph(children, line) => {
                let rendered = self.render_inline(children, true);
                (mark_lines(&rendered, *line), *line)
            }
            Block::Leaf(directive) => (self.render_leaf(directive), directive.line),
            Block::Container(directive, children) => {
                (self.render_container(directive, children), directive.line)
            }
        };
        if rendered.is_empty() {
            rendered
        } else {
            format!("{}{rendered}", line_mark(line))
        }
    }

    fn render_node(&mut self, node: &'a Node) -> String {
        match node {
            Node::Paragraph(paragraph) => {
                let rendered = self.render_inline(&paragraph.children, true);
                mark_lines(&rendered, line_of(node))
            }
            Node::Heading(heading) => self.render_heading(heading, line_of(node)),
            Node::Code(code) => {
                let value = self.restore(&code.value);
                mark_lines(
                    &raw_block(&value, code.lang.as_deref().unwrap_or("")),
                    line_of(node),
                )
            }
            Node::Blockquote(quote) => {
                let content = self.render_blocks(&quote.children);
                if content.is_empty() {
                    "#quote(block: true)[]".into()
                } else {
                    format!("#quote(block: true)[\n{content}\n]")
                }
            }
            Node::List(list) => self.render_list(list),
            Node::ThematicBreak(_) => "#line(length: 100%)".into(),
            Node::Table(table) => self.render_table(table),
            Node::Html(html) => {
                self.report_html(line_of(node));
                escape_text(&self.restore(&html.value), true)
            }
            Node::FootnoteDefinition(_) | Node::Definition(_) => String::new(),
            _ => match node.children() {
                Some(children) => self.render_blocks(children),
                None => escape_text(&self.restore(&node.to_string()), true),
            },
        }
    }

    fn report_html(&mut self, line: usize) {
        self.report(
            "warning",
            "raw-html",
            "Raw HTML is not rendered; shown as plain text.",
            line,
        );
    }

    fn render_heading(&mut self, heading: &mdast::Heading, line: usize) -> String {
        let (label, children) = heading_label(&heading.children);
        let text = self.render_inline(&children, true);
        let mut out = format!("{} {text}", "=".repeat(heading.depth.into()));
        if let Some(label) = label {
            if !is_valid_label(&label) {
                self.report(
                    "error",
                    "invalid-label",
                    &format!("Invalid heading label \"#{label}\"."),
                    line,
                );
            } else {
                if !self.seen_labels.insert(label.clone()) {
                    let message = format!("Duplicate heading label \"#{label}\".");
                    self.report("error", "duplicate-label", &message, line);
                }
                out.push_str(&format!(" <{label}>"));
            }
        }
        out
    }

    fn render_list(&mut self, list: &'a mdast::List) -> String {
        let start = list.start.unwrap_or(1);
        let mut items = Vec::new();
        for (index, item) in list.children.iter().enumerate() {
            let Node::ListItem(list_item) = item else {
                continue;
            };
            let marker = if !list.ordered {
                "- ".to_owned()
            } else if start == 1 {
                "+ ".to_owned()
            } else {
                format!("{}. ", u64::from(start) + index as u64)
            };
            let rendered = self.render_list_item(list_item, &marker);
            items.push(if rendered.is_empty() {
                rendered
            } else {
                format!("{}{rendered}", line_mark(line_of(item)))
            });
        }
        items.join("\n")
    }

    fn render_list_item(&mut self, item: &'a mdast::ListItem, marker: &str) -> String {
        let indent = " ".repeat(marker.len());
        let checkbox = match item.checked {
            Some(true) => "☑ ",
            Some(false) => "☐ ",
            None => "",
        };
        let Some((first, rest)) = item.children.split_first() else {
            return format!("{marker}{checkbox}").trim_end().to_owned();
        };
        let mut out = match first {
            Node::Paragraph(paragraph) if !self.tree.has_token(paragraph) => {
                format!(
                    "{marker}{checkbox}{}",
                    self.render_inline(&paragraph.children, false)
                )
            }
            _ => {
                let mut out = format!("{marker}{checkbox}").trim_end().to_owned();
                let rendered = self.render_blocks(std::slice::from_ref(first));
                if !rendered.is_empty() {
                    out.push_str(&format!("\n\n{}", indent_lines(&rendered, &indent)));
                }
                out
            }
        };
        for child in rest {
            let rendered = self.render_blocks(std::slice::from_ref(child));
            if rendered.is_empty() {
                continue;
            }
            let separator = if matches!(child, Node::List(_)) {
                "\n"
            } else {
                "\n\n"
            };
            out.push_str(separator);
            out.push_str(&indent_lines(&rendered, &indent));
        }
        out
    }

    fn render_table(&mut self, table: &'a mdast::Table) -> String {
        let first_row_cells = table
            .children
            .first()
            .and_then(Node::children)
            .map_or(0, Vec::len);
        let columns = if table.align.is_empty() {
            first_row_cells
        } else {
            table.align.len()
        };
        let align: Vec<&str> = (0..columns)
            .map(|index| match table.align.get(index) {
                Some(AlignKind::Right) => "right",
                Some(AlignKind::Center) => "center",
                _ => "left",
            })
            .collect();
        let mut parts = vec![
            format!("columns: {columns}"),
            format!("align: ({})", align.join(", ")),
        ];
        for (index, row) in table.children.iter().enumerate() {
            let cells = self.render_table_row(row);
            parts.push(if index == 0 {
                format!("table.header({cells})")
            } else {
                cells
            });
        }
        format!("#table({})", parts.join(", "))
    }

    fn render_table_row(&mut self, row: &'a Node) -> String {
        let cells: Vec<String> = row
            .children()
            .map(|cells| cells.iter().map(|cell| self.render_cell(cell)).collect())
            .unwrap_or_default();
        cells.join(", ")
    }

    fn render_cell(&mut self, cell: &'a Node) -> String {
        let children = cell.children().map(Vec::as_slice).unwrap_or_default();
        format!("[{}]", self.render_inline(children, false))
    }

    // ----- Directives ---------------------------------------------------

    fn render_leaf(&mut self, directive: &Directive) -> String {
        match directive.name.as_str() {
            "pagebreak" => "#pagebreak()".into(),
            "qr" => self.render_qr(directive),
            "payment-qr" => self.render_payment_qr(directive),
            "signature" => {
                let message = "Directive \"::signature\" is only valid inside \":::signatures\"; content kept as text.";
                self.report("warning", "unknown-directive", message, directive.line);
                self.render_label(directive)
            }
            name => {
                let message = format!("Unknown directive \"::{name}\"; content kept as text.");
                self.report("warning", "unknown-directive", &message, directive.line);
                self.render_label(directive)
            }
        }
    }

    /// A QR code directive. The matrix is generated on this machine and drawn
    /// as vector rectangles by `#wisch-qr`, which the pipeline provides.
    fn render_qr(&mut self, directive: &Directive) -> String {
        let attribute = |name: &str| {
            directive
                .attributes
                .get(name)
                .map(|value| directives::unescape_attribute(value))
        };
        let value = attribute("value").unwrap_or_default();
        if value.trim().is_empty() {
            let message = "Directive \"::qr\" requires a non-empty \"value\".";
            self.report("error", "qr-missing-value", message, directive.line);
            return escape_text("⟨qr: missing value⟩", false);
        }
        let size = match crate::qr::parse_size(attribute("size").as_deref()) {
            Ok(size) => size,
            Err(error) => {
                self.report(
                    "error",
                    "qr-invalid-size",
                    &format!("Directive \"::qr\": {error}"),
                    directive.line,
                );
                crate::qr::DEFAULT_SIZE_MM
            }
        };
        let matrix = match crate::qr::encode(&value) {
            Ok(matrix) => matrix,
            Err(error) => {
                let (code, marker) = match &error {
                    crate::qr::EncodeError::TooLong { .. } => {
                        ("qr-value-too-long", "⟨qr: value too long⟩")
                    }
                    _ => ("qr-invalid-value", "⟨qr: invalid value⟩"),
                };
                self.report(
                    "error",
                    code,
                    &format!("Directive \"::qr\": {error}"),
                    directive.line,
                );
                return escape_text(marker, false);
            }
        };
        let rows: Vec<String> = matrix
            .rows()
            .iter()
            .map(|row| crate::theme::string(row))
            .collect();
        let mut arguments = vec![
            format!("({})", rows.join(", ")),
            format!("width: {}", crate::qr::typst_length(size)),
        ];
        let label = attribute("label");
        if let Some(label) = label.as_deref().map(str::trim).filter(|l| !l.is_empty()) {
            arguments.push(format!("label: {}", crate::theme::string(label)));
        }
        if is_link(&value) {
            arguments.push(format!("address: {}", crate::theme::string(&value)));
        }
        format!("#wisch-qr({})", arguments.join(", "))
    }

    /// An EPC payment QR code ("Zahlen mit Code"). Account and defaults come
    /// from the document profile and data; `amount` and `reference` override
    /// them. The matrix is generated locally and drawn by `wisch-payment-qr`.
    fn render_payment_qr(&mut self, directive: &Directive) -> String {
        self.has_payment_qr = true;
        let attribute = |name: &str| {
            directive
                .attributes
                .get(name)
                .map(|value| directives::unescape_attribute(value))
        };
        let amount = attribute("amount");
        let reference = attribute("reference");
        let result = payment_qr::resolve(&self.payment, amount.as_deref(), reference.as_deref());
        for problem in &result.problems {
            self.report(
                problem.severity.as_str(),
                problem.code,
                &problem.message,
                directive.line,
            );
        }
        match result.code {
            Some(code) => payment_qr_typst(&code),
            None if result
                .problems
                .iter()
                .all(|p| p.severity != payment_qr::Severity::Error) =>
            {
                // An unsupported currency is a warning; no code is printed.
                String::new()
            }
            None => escape_text("⟨payment-qr: not generated⟩", false),
        }
    }

    /// The label of a directive, as inline Markdown.
    fn render_label(&mut self, directive: &Directive) -> String {
        let Some(label) = &directive.label else {
            return String::new();
        };
        let children = super::parse_inline(label);
        // The label tree is local, so the label's text positions do not
        // point into the document source.
        let mut nested = Converter {
            tree: Tree {
                source: label,
                directives: self.tree.directives,
                marks: self.tree.marks,
            },
            diagnostics: Vec::new(),
            labels: self.labels.clone(),
            seen_labels: HashSet::new(),
            footnotes: HashMap::new(),
            definitions: HashMap::new(),
            active_footnotes: HashSet::new(),
            payment: self.payment.clone(),
            has_payment_qr: false,
        };
        let rendered = nested.render_inline(&children, false);
        for mut diagnostic in nested.diagnostics {
            diagnostic["line"] = json!(directive.line);
            self.diagnostics.push(diagnostic);
        }
        rendered
    }

    fn render_container(&mut self, directive: &Directive, children: &[Block<'a>]) -> String {
        if directive.name == "signatures" {
            return self.render_signatures(children);
        }
        let message = format!(
            "Unknown directive \":::{}\"; content kept as text.",
            directive.name
        );
        self.report("warning", "unknown-directive", &message, directive.line);
        self.render_block_list(children)
    }

    fn render_signatures(&mut self, children: &[Block<'a>]) -> String {
        let mut signers = Vec::new();
        let mut extras = Vec::new();
        for child in children {
            match child {
                Block::Leaf(directive) if directive.name == "signature" => {
                    signers.push(signature(directive));
                }
                Block::Leaf(directive) | Block::Container(directive, _) => {
                    let message = format!(
                        "Unknown directive \"{}\"; content kept as text.",
                        directive.name
                    );
                    self.report("warning", "unknown-directive", &message, directive.line);
                    let content = match child {
                        Block::Container(_, nested) => self.render_block_list(nested),
                        _ => self.render_label(directive),
                    };
                    if !content.is_empty() {
                        extras.push(content);
                    }
                }
                _ => {
                    let rendered = self.render_block(child);
                    if !rendered.is_empty() {
                        extras.push(rendered);
                    }
                }
            }
        }
        let list = match signers.len() {
            0 => "()".to_owned(),
            1 => format!("({},)", signers[0]),
            _ => format!("({})", signers.join(", ")),
        };
        let mut parts = vec![format!("#wisch-signatures({list})")];
        parts.extend(extras);
        parts.join("\n\n")
    }

    // ----- Inline -------------------------------------------------------

    fn render_inline(&mut self, nodes: &[Node], at_line_start: bool) -> String {
        let mut found = Vec::new();
        let nodes = self.tree.resolve_text_directives(nodes, &mut found);
        for directive in found {
            let message = format!(
                "Unknown directive \":{}\"; content kept as text.",
                directive.name
            );
            self.report("warning", "unknown-directive", &message, directive.line);
        }
        let mut out = String::new();
        for node in &nodes {
            let line_start = if out.is_empty() {
                at_line_start
            } else {
                out.ends_with('\n')
            };
            let rendered = self.render_inline_node(node, line_start);
            out.push_str(&rendered);
        }
        out
    }

    fn render_inline_node(&mut self, node: &Node, line_start: bool) -> String {
        match node {
            Node::Text(text) => escape_text(&self.restore(&text.value), line_start),
            Node::Emphasis(emphasis) => {
                format!("_{}_", self.render_inline(&emphasis.children, false))
            }
            Node::Strong(strong) => format!("*{}*", self.render_inline(&strong.children, false)),
            Node::Delete(delete) => {
                format!("#strike[{}]", self.render_inline(&delete.children, false))
            }
            Node::InlineCode(code) => raw_inline(&self.restore(&code.value)),
            Node::Break(_) => "\\\n".into(),
            Node::Link(link) => self.render_link(&link.url, &link.children, line_of(node)),
            Node::LinkReference(reference) => match self.definitions.get(&reference.identifier) {
                Some(definition) => {
                    let url = definition.url.clone();
                    self.render_link(&url, &reference.children, line_of(node))
                }
                None => self.render_inline(&reference.children, line_start),
            },
            Node::Image(image) => render_image(&image.url),
            Node::ImageReference(reference) => match self.definitions.get(&reference.identifier) {
                Some(definition) => render_image(&definition.url),
                None => escape_text(&reference.alt, line_start),
            },
            Node::Html(html) => {
                self.report_html(line_of(node));
                escape_text(&self.restore(&html.value), line_start)
            }
            Node::FootnoteReference(reference) => self.render_footnote_reference(reference),
            _ => match node.children() {
                Some(children) => self.render_inline(children, line_start),
                None => escape_text(&self.restore(&node.to_string()), line_start),
            },
        }
    }

    fn render_link(&mut self, url: &str, children: &[Node], line: usize) -> String {
        if let Some(id) = url.strip_prefix('#') {
            let text = self.render_inline(children, false);
            if !self.labels.contains(id) {
                let message = format!("Reference \"#{id}\" does not match any heading label.");
                self.report("error", "broken-reference", &message, line);
                // Typst refuses unknown labels; a marker keeps the preview
                // rendering while the problem blocks export.
                return if text.is_empty() {
                    escape_text(&format!("⟨#{id}⟩"), false)
                } else {
                    text
                };
            }
            return if text.is_empty() {
                format!("@{id}")
            } else {
                format!("#link(<{id}>)[{text}]")
            };
        }
        let text = self.render_inline(children, false);
        let text = if text.is_empty() {
            escape_text(url, false)
        } else {
            text
        };
        format!("#link({})[{text}]", string(url))
    }

    fn render_footnote_reference(&mut self, reference: &mdast::FootnoteReference) -> String {
        let id = &reference.identifier;
        let Some(definition) = self.footnotes.get(id).copied() else {
            let label = reference.label.as_deref().unwrap_or(id);
            return escape_text(&format!("[^{label}]"), false);
        };
        if !self.active_footnotes.insert(id.clone()) {
            return String::new();
        }
        let content = match definition.children.as_slice() {
            [Node::Paragraph(paragraph)] => self.render_inline(&paragraph.children, false),
            children => {
                let blocks = self.render_blocks(children);
                if blocks.is_empty() {
                    blocks
                } else {
                    format!("\n{blocks}\n")
                }
            }
        };
        self.active_footnotes.remove(id);
        format!("#footnote[{content}]")
    }
}

fn indent_lines(text: &str, prefix: &str) -> String {
    let lines: Vec<String> = text
        .split('\n')
        .map(|line| {
            if line.is_empty() {
                String::new()
            } else {
                format!("{prefix}{line}")
            }
        })
        .collect();
    lines.join("\n")
}

fn render_image(path: &str) -> String {
    format!("#image({}, width: 100%)", string(path))
}

/// Whether a `::qr` value is a link whose address is printed below the code.
fn is_link(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    ["http://", "https://", "mailto:", "tel:"]
        .iter()
        .any(|prefix| lower.starts_with(prefix))
}

fn payment_qr_typst(code: &payment_qr::PaymentQr) -> String {
    let rows: Vec<String> = code.matrix.rows().iter().map(|row| string(row)).collect();
    let details: Vec<String> = code
        .details
        .iter()
        .map(|(label, value)| format!("({}, {},)", string(label), string(value)))
        .collect();
    format!(
        "#wisch-payment-qr((rows: ({}), title: {}, details: ({})))",
        rows.join(", "),
        string(&code.title),
        details.join(", ")
    )
}

fn signature(directive: &Directive) -> String {
    let fields: Vec<String> = ["party", "name", "role"]
        .iter()
        .map(|key| {
            let value = directive.attributes.get(*key);
            let rendered = value.map_or("none".to_owned(), |v| {
                string(&directives::unescape_attribute(v))
            });
            format!("{key}: {rendered}")
        })
        .collect();
    format!("({})", fields.join(", "))
}
