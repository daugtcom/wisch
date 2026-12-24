//! Markdown to Typst (docs/spec/markdown-and-variables.md). Mirrors
//! src/core/markdown: CommonMark with the GFM extensions and footnotes from
//! the `markdown` crate, plus the generic directive syntax.
mod convert;
mod directives;
mod html;
mod line_map;
mod tree;
mod typst_escape;

use markdown::ParseOptions;
use serde_json::{Map, Value, json};

fn parse_options() -> ParseOptions {
    ParseOptions::gfm()
}

struct Parsed {
    prepared: directives::Prepared,
    root: markdown::mdast::Node,
}

fn parse(body: &str) -> Parsed {
    let prepared = directives::prepare(body);
    // Parsing only fails for MDX syntax, which is turned off.
    let root = markdown::to_mdast(&prepared.markdown, &parse_options()).unwrap_or_else(|_| {
        markdown::mdast::Node::Root(markdown::mdast::Root {
            children: Vec::new(),
            position: None,
        })
    });
    Parsed { prepared, root }
}

impl Parsed {
    fn tree(&self) -> tree::Tree<'_> {
        tree::Tree {
            source: &self.prepared.markdown,
            directives: &self.prepared.directives,
        }
    }
    fn children(&self) -> &[markdown::mdast::Node] {
        self.root.children().map(Vec::as_slice).unwrap_or_default()
    }
}

/// Inline Markdown such as a directive label, parsed on its own.
fn parse_inline(text: &str) -> Vec<markdown::mdast::Node> {
    let Ok(root) = markdown::to_mdast(text, &parse_options()) else {
        return Vec::new();
    };
    match root.children().and_then(|c| c.first()) {
        Some(markdown::mdast::Node::Paragraph(paragraph)) => paragraph.children.clone(),
        _ => Vec::new(),
    }
}

/// Convert a Markdown body. Returns `{typst, diagnostics, lineMap}`.
pub fn to_typst(body: &str) -> Value {
    let parsed = parse(body);
    let mut converter = convert::Converter::new(&parsed.root, parsed.tree());
    let marked = converter.render_blocks(parsed.children());
    let (typst, lines) = line_map::extract(&marked);
    let line_map: Map<String, Value> = lines
        .into_iter()
        .map(|(k, v)| (k.to_string(), json!(v)))
        .collect();
    json!({"typst": typst, "diagnostics": converter.diagnostics, "lineMap": line_map})
}

/// Images in a body as (path as written, 1-based line), including
/// reference-style images whose definition exists, in document order.
pub fn images(body: &str) -> Vec<(String, usize)> {
    use markdown::mdast::Node;
    fn walk<'a>(node: &'a Node, visit: &mut dyn FnMut(&'a Node)) {
        visit(node);
        for child in node.children().map(Vec::as_slice).unwrap_or_default() {
            walk(child, visit);
        }
    }
    let parsed = parse(body);
    let mut definitions = std::collections::HashMap::new();
    walk(&parsed.root, &mut |node| {
        if let Node::Definition(d) = node {
            definitions
                .entry(d.identifier.clone())
                .or_insert(d.url.clone());
        }
    });
    let mut found = Vec::new();
    walk(&parsed.root, &mut |node| {
        let line = node.position().map_or(1, |p| p.start.line);
        match node {
            Node::Image(image) => found.push((image.url.clone(), line)),
            Node::ImageReference(reference) => {
                if let Some(url) = definitions.get(&reference.identifier) {
                    found.push((url.clone(), line));
                }
            }
            _ => {}
        }
    });
    found
}

/// Render a Markdown body as an HTML fragment for the clipboard.
pub fn to_html(body: &str) -> String {
    let parsed = parse(body);
    let html = html::Html {
        tree: parsed.tree(),
    };
    html.render_blocks(parsed.children()).trim_end().to_owned()
}
