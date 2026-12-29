//! Markdown to an HTML fragment for rich clipboard text. Mirrors
//! the retired TypeScript core: raw HTML is shown as text, unsafe links lose
//! their target, page breaks become rules and signatures simple blocks.
use super::tree::{Block, TextDirective, Tree};
use markdown::mdast::{self, AlignKind, Node};

const CELL_STYLE: &str = "border:1px solid #c8c8c8;padding:4px 8px;vertical-align:top";

pub fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn escape_attribute(text: &str) -> String {
    escape(text).replace('"', "&quot;").replace('\'', "&#39;")
}

/// The URL, unless it would run code.
fn safe_url(url: &str) -> Option<&str> {
    let trimmed = url.trim();
    let scheme = trimmed
        .split(':')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let unsafe_scheme =
        trimmed.contains(':') && ["javascript", "vbscript", "data"].contains(&scheme.as_str());
    (!trimmed.is_empty() && !unsafe_scheme).then_some(trimmed)
}

fn title(title: &Option<String>) -> String {
    match title.as_deref() {
        Some(t) if !t.is_empty() => format!(" title=\"{}\"", escape_attribute(t)),
        _ => String::new(),
    }
}

pub struct Html<'a> {
    pub tree: Tree<'a>,
}

impl<'a> Html<'a> {
    pub fn render_blocks(&self, nodes: &'a [Node]) -> String {
        let blocks = self.tree.group(nodes);
        self.render_block_list(&blocks)
    }

    fn render_block_list(&self, blocks: &[Block<'a>]) -> String {
        blocks
            .iter()
            .map(|block| self.render_block(block))
            .collect()
    }

    fn render_block(&self, block: &Block<'a>) -> String {
        match block {
            Block::Markdown(node) => self.render_node(node),
            Block::Paragraph(children, _) => format!("<p>{}</p>\n", self.render_inline(children)),
            Block::Leaf(directive) => match directive.name.as_str() {
                "pagebreak" => "<hr>\n".into(),
                "qr" => {
                    let attribute = |name: &str| {
                        directive
                            .attributes
                            .get(name)
                            .map(|value| super::directives::unescape_attribute(value))
                            .unwrap_or_default()
                    };
                    let label = attribute("label");
                    let label = label.trim();
                    let value = attribute("value");
                    let value = value.trim();
                    if label.is_empty() && value.is_empty() {
                        String::new()
                    } else {
                        let mut out = String::from("<p>");
                        if !label.is_empty() {
                            out.push_str("<strong>");
                            out.push_str(&escape(label));
                            out.push_str("</strong>");
                            if !value.is_empty() {
                                out.push_str("<br>\n");
                            }
                        }
                        out.push_str(&escape(value));
                        out.push_str("</p>\n");
                        out
                    }
                }
                "payment-qr" => {
                    let attribute = |name: &str| {
                        directive
                            .attributes
                            .get(name)
                            .map(|value| super::directives::unescape_attribute(value))
                            .unwrap_or_default()
                    };
                    let mut out =
                        String::from("<div class=\"payment-qr\"><strong>Payment QR code</strong>");
                    for (label, key) in [("Amount", "amount"), ("Reference", "reference")] {
                        let value = attribute(key);
                        let value = value.trim();
                        if !value.is_empty() {
                            out.push_str("<br>\n");
                            out.push_str(label);
                            out.push_str(": ");
                            out.push_str(&escape(value));
                        }
                    }
                    out.push_str("</div>\n");
                    out
                }
                "signature" => {
                    let lines: String = ["name", "role", "party"]
                        .iter()
                        .filter_map(|key| directive.attributes.get(*key))
                        .filter(|value| !value.trim().is_empty())
                        .map(|value| format!("<div>{}</div>", escape(value)))
                        .collect();
                    let lines = if lines.is_empty() {
                        "&nbsp;".to_owned()
                    } else {
                        lines
                    };
                    format!("<div class=\"signature\">{lines}</div>\n")
                }
                _ => match &directive.label {
                    Some(label) => self.render_inline(&super::parse_inline(label)),
                    None => String::new(),
                },
            },
            Block::Container(directive, children) => {
                let content = self.render_block_list(children);
                if directive.name == "signatures" {
                    format!("<div class=\"signatures\">{content}</div>\n")
                } else {
                    content
                }
            }
        }
    }

    fn render_node(&self, node: &'a Node) -> String {
        match node {
            Node::Heading(heading) => {
                let depth = heading.depth.clamp(1, 6);
                format!(
                    "<h{depth}>{}</h{depth}>\n",
                    self.render_inline(&heading.children)
                )
            }
            Node::Paragraph(paragraph) => {
                format!("<p>{}</p>\n", self.render_inline(&paragraph.children))
            }
            Node::Blockquote(quote) => format!(
                "<blockquote>{}</blockquote>\n",
                self.render_blocks(&quote.children)
            ),
            Node::Code(code) => {
                let language = match code.lang.as_deref() {
                    Some(lang) if !lang.is_empty() => {
                        format!(" class=\"language-{}\"", escape_attribute(lang))
                    }
                    _ => String::new(),
                };
                format!(
                    "<pre><code{language}>{}</code></pre>\n",
                    escape(&self.tree.restore(&code.value))
                )
            }
            Node::ThematicBreak(_) => "<hr>\n".into(),
            Node::List(list) => self.render_list(list),
            Node::ListItem(item) => self.render_list_item(item),
            Node::Table(table) => self.render_table(table),
            Node::Html(html) => format!("<p>{}</p>\n", escape(&self.tree.restore(&html.value))),
            Node::Definition(_) | Node::Yaml(_) => String::new(),
            Node::FootnoteDefinition(definition) => {
                let id = escape_attribute(&definition.identifier);
                format!(
                    "<div id=\"fn-{id}\">{}</div>\n",
                    self.render_blocks(&definition.children)
                )
            }
            _ => match node.children() {
                Some(children) if !children.is_empty() => self.render_blocks(children),
                Some(_) => String::new(),
                None => format!("<p>{}</p>\n", escape(&self.tree.restore(&node.to_string()))),
            },
        }
    }

    fn render_list(&self, list: &'a mdast::List) -> String {
        let tag = if list.ordered { "ol" } else { "ul" };
        let start = match list.start {
            Some(start) if list.ordered && start != 1 => format!(" start=\"{start}\""),
            _ => String::new(),
        };
        let items: String = list
            .children
            .iter()
            .map(|item| match item {
                Node::ListItem(item) => self.render_list_item(item),
                other => self.render_node(other),
            })
            .collect();
        format!("<{tag}{start}>\n{items}</{tag}>\n")
    }

    fn render_list_item(&self, item: &'a mdast::ListItem) -> String {
        let checkbox = match item.checked {
            Some(true) => "<input type=\"checkbox\" disabled checked> ",
            Some(false) => "<input type=\"checkbox\" disabled> ",
            None => "",
        };
        format!(
            "<li>{checkbox}{}</li>\n",
            self.render_blocks(&item.children)
        )
    }

    fn render_table(&self, table: &'a mdast::Table) -> String {
        let Some((head, body)) = table.children.split_first() else {
            return String::new();
        };
        let head = format!(
            "<thead>\n{}</thead>\n",
            self.render_row(head, &table.align, "th")
        );
        let body = if body.is_empty() {
            String::new()
        } else {
            let rows: String = body
                .iter()
                .map(|row| self.render_row(row, &table.align, "td"))
                .collect();
            format!("<tbody>\n{rows}</tbody>\n")
        };
        format!("<table style=\"border-collapse:collapse\">\n{head}{body}</table>\n")
    }

    fn render_row(&self, row: &Node, align: &[AlignKind], tag: &str) -> String {
        let cells: String = row
            .children()
            .map(Vec::as_slice)
            .unwrap_or_default()
            .iter()
            .enumerate()
            .map(|(index, cell)| {
                let alignment = match align.get(index) {
                    Some(AlignKind::Left) => "text-align:left;",
                    Some(AlignKind::Right) => "text-align:right;",
                    Some(AlignKind::Center) => "text-align:center;",
                    _ => "",
                };
                let content =
                    self.render_inline(cell.children().map(Vec::as_slice).unwrap_or_default());
                format!("<{tag} style=\"{alignment}{CELL_STYLE}\">{content}</{tag}>")
            })
            .collect();
        format!("<tr>{cells}</tr>\n")
    }

    fn render_inline(&self, nodes: &[Node]) -> String {
        let mut found: Vec<TextDirective> = Vec::new();
        let nodes = self.tree.resolve_text_directives(nodes, &mut found);
        nodes
            .iter()
            .map(|node| self.render_inline_node(node))
            .collect()
    }

    fn render_inline_node(&self, node: &Node) -> String {
        match node {
            Node::Text(text) => escape(&self.tree.restore(&text.value)),
            Node::Emphasis(n) => format!("<em>{}</em>", self.render_inline(&n.children)),
            Node::Strong(n) => format!("<strong>{}</strong>", self.render_inline(&n.children)),
            Node::Delete(n) => format!("<del>{}</del>", self.render_inline(&n.children)),
            Node::InlineCode(code) => {
                format!("<code>{}</code>", escape(&self.tree.restore(&code.value)))
            }
            Node::Break(_) => "<br>\n".into(),
            Node::Link(link) => {
                let content = self.render_inline(&link.children);
                match safe_url(&link.url) {
                    Some(url) => format!(
                        "<a href=\"{}\"{}>{content}</a>",
                        escape_attribute(url),
                        title(&link.title)
                    ),
                    None => content,
                }
            }
            Node::Image(image) => match safe_url(&image.url) {
                Some(url) => format!(
                    "<img src=\"{}\" alt=\"{}\"{}>",
                    escape_attribute(url),
                    escape_attribute(&image.alt),
                    title(&image.title)
                ),
                None => escape(&image.alt),
            },
            Node::Html(html) => escape(&self.tree.restore(&html.value)),
            Node::FootnoteReference(reference) => {
                let id = &reference.identifier;
                let label = reference.label.as_deref().unwrap_or(id);
                format!(
                    "<sup><a href=\"#fn-{}\">[{}]</a></sup>",
                    escape_attribute(id),
                    escape(label)
                )
            }
            _ => match node.children() {
                Some(children) => self.render_inline(children),
                None => escape(&self.tree.restore(&node.to_string())),
            },
        }
    }
}
