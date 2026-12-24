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

/// Render a Markdown body as an HTML fragment for the clipboard.
pub fn to_html(body: &str) -> String {
    let parsed = parse(body);
    let html = html::Html {
        tree: parsed.tree(),
    };
    html.render_blocks(parsed.children()).trim_end().to_owned()
}
