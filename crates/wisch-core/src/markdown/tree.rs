//! The parsed Markdown tree with directives put back in: block directive
//! tokens become leaf and container blocks, and text directives are removed
//! from inline content. Shared by the Typst and HTML output.
use super::directives::{self, Directive, Kind};
use markdown::mdast::{self, Node};

/// A block after directive tokens have been turned back into directives.
pub enum Block<'a> {
    Markdown(&'a Node),
    /// A paragraph, or the part of one between directive lines.
    Paragraph(Vec<Node>, usize),
    Leaf(&'a Directive),
    Container(&'a Directive, Vec<Block<'a>>),
}

/// A paragraph piece while splitting at directive lines.
enum Piece<'a> {
    Block(Block<'a>),
    Token(&'a Directive),
}

/// A text directive that was removed, for a warning.
pub struct TextDirective {
    pub name: String,
    pub line: usize,
}

#[derive(Clone, Copy)]
pub struct Tree<'a> {
    /// The Markdown that was parsed, with directive tokens.
    pub source: &'a str,
    pub directives: &'a [Directive],
    pub marks: directives::Marks,
}

fn text(value: String) -> Node {
    Node::Text(mdast::Text {
        value,
        position: None,
    })
}

impl<'a> Tree<'a> {
    pub fn restore(&self, text: &str) -> String {
        directives::restore(text, self.directives, self.marks)
    }

    fn directive_at(&self, line: &str) -> Option<&'a Directive> {
        directives::token_index(line, self.marks).and_then(|i| self.directives.get(i))
    }

    pub fn has_token(&self, paragraph: &mdast::Paragraph) -> bool {
        paragraph.children.iter().any(|child| match child {
            Node::Text(text) => text
                .value
                .split('\n')
                .any(|l| self.directive_at(l).is_some()),
            _ => false,
        })
    }

    /// Turn directive tokens back into directives and nest containers.
    pub fn group(&self, nodes: &'a [Node]) -> Vec<Block<'a>> {
        let mut pieces = Vec::new();
        for node in nodes {
            match node {
                Node::Paragraph(paragraph) => self.split_paragraph(paragraph, &mut pieces),
                _ => pieces.push(Piece::Block(Block::Markdown(node))),
            }
        }
        let mut stack: Vec<(&'a Directive, Vec<Block<'a>>)> = Vec::new();
        let mut top = Vec::new();
        for piece in pieces {
            let block = match piece {
                Piece::Block(block) => block,
                Piece::Token(directive) => match directive.kind {
                    Kind::Leaf => Block::Leaf(directive),
                    Kind::Open(_) => {
                        stack.push((directive, Vec::new()));
                        continue;
                    }
                    Kind::Close(count) => match close(&mut stack, count) {
                        Some(block) => block,
                        None => {
                            Block::Paragraph(vec![text(directive.original.clone())], directive.line)
                        }
                    },
                },
            };
            match stack.last_mut() {
                Some((_, children)) => children.push(block),
                None => top.push(block),
            }
        }
        // An unclosed container runs to the end of its parent.
        while let Some((open, children)) = stack.pop() {
            let block = Block::Container(open, children);
            match stack.last_mut() {
                Some((_, parent)) => parent.push(block),
                None => top.push(block),
            }
        }
        top
    }

    /// Split a paragraph at lines that are directive tokens.
    fn split_paragraph(&self, paragraph: &'a mdast::Paragraph, pieces: &mut Vec<Piece<'a>>) {
        let first_line = paragraph.position.as_ref().map_or(1, |p| p.start.line);
        if !self.has_token(paragraph) {
            pieces.push(Piece::Block(Block::Paragraph(
                paragraph.children.clone(),
                first_line,
            )));
            return;
        }
        let mut current: Vec<Node> = Vec::new();
        let mut line = first_line;
        for child in &paragraph.children {
            let Node::Text(child_text) = child else {
                current.push(child.clone());
                continue;
            };
            let mut buffer = String::new();
            let mut after_token = false;
            for (index, part) in child_text.value.split('\n').enumerate() {
                if let Some(directive) = self.directive_at(part) {
                    if !buffer.is_empty() {
                        current.push(text(std::mem::take(&mut buffer)));
                    }
                    if !current.is_empty() {
                        pieces.push(Piece::Block(Block::Paragraph(
                            std::mem::take(&mut current),
                            line,
                        )));
                    }
                    pieces.push(Piece::Token(directive));
                    line = directive.line + 1;
                    after_token = true;
                    continue;
                }
                if index > 0 && !after_token {
                    buffer.push('\n');
                }
                after_token = false;
                buffer.push_str(part);
            }
            if !buffer.is_empty() {
                current.push(text(buffer));
            }
        }
        if !current.is_empty() {
            pieces.push(Piece::Block(Block::Paragraph(current, line)));
        }
    }

    /// Remove text directives `:name[label]{attributes}`, keeping the label
    /// content. The label may contain other inline nodes, so this works on
    /// the whole list of siblings. Removed directives go to `found`.
    pub fn resolve_text_directives(
        &self,
        nodes: &[Node],
        found: &mut Vec<TextDirective>,
    ) -> Vec<Node> {
        let mut out: Vec<Node> = Vec::with_capacity(nodes.len());
        // Bracket depth of each open label, innermost last.
        let mut open: Vec<i32> = Vec::new();
        for (position, node) in nodes.iter().enumerate() {
            let Node::Text(node_text) = node else {
                out.push(node.clone());
                continue;
            };
            let following = &nodes[position + 1..];
            let raw = node_text
                .position
                .as_ref()
                .map(|p| (p.start.offset, p.end.offset));
            let value = &node_text.value;
            let mut kept = String::with_capacity(value.len());
            let mut index = 0;
            while let Some(c) = value[index..].chars().next() {
                if let Some(depth) = open.last_mut() {
                    if c == '[' {
                        *depth += 1;
                    } else if c == ']' && *depth == 0 {
                        open.pop();
                        index += 1;
                        index += attributes_length(&value[index..]);
                        continue;
                    } else if c == ']' {
                        *depth -= 1;
                    }
                }
                if c == ':'
                    && let Some((name, label_start)) =
                        self.text_directive(value, index, raw, following)
                {
                    let line = node_text.position.as_ref().map_or(1, |p| p.start.line);
                    found.push(TextDirective { name, line });
                    open.push(0);
                    index = label_start;
                    continue;
                }
                kept.push(c);
                index += c.len_utf8();
            }
            if !kept.is_empty() {
                let position = node_text.position.clone();
                out.push(Node::Text(mdast::Text {
                    value: kept,
                    position,
                }));
            }
        }
        out
    }

    /// A text directive at byte `index` of a text value: its name and the
    /// byte index after `[`. Only directives whose label closes count, and
    /// only when the colon was written as such and not escaped.
    fn text_directive(
        &self,
        value: &str,
        index: usize,
        raw: Option<(usize, usize)>,
        following: &[Node],
    ) -> Option<(String, usize)> {
        let (name, label_start) = directives::text_directive(value, index)?;
        let written = format!(":{name}[");
        let unescaped = raw.is_some_and(|(start, end)| {
            let slice = self.source.get(start..end).unwrap_or_default();
            let escaped = |at: usize| self.source[..start + at].ends_with('\\');
            slice.match_indices(&written).any(|(at, _)| !escaped(at))
        });
        if !unescaped || !label_closes(&value[label_start - 1..], following) {
            return None;
        }
        Some((name, label_start))
    }
}

/// Close `count` open containers. Inner ones end up inside their parents;
/// the outermost one is returned.
fn close<'a>(stack: &mut Vec<(&'a Directive, Vec<Block<'a>>)>, count: usize) -> Option<Block<'a>> {
    let mut closed = None;
    for _ in 0..count {
        let (open, mut children) = stack.pop()?;
        if let Some(inner) = closed.take() {
            children.push(inner);
        }
        closed = Some(Block::Container(open, children));
    }
    closed
}

/// Whether the `[` at the start of `text` closes in this text or in one of
/// the following text siblings.
fn label_closes(text: &str, following: &[Node]) -> bool {
    let mut depth = 0;
    let later = following.iter().filter_map(|node| match node {
        Node::Text(t) => Some(t.value.as_str()),
        _ => None,
    });
    for part in std::iter::once(text).chain(later) {
        for c in part.chars() {
            match c {
                '[' => depth += 1,
                ']' => depth -= 1,
                _ => continue,
            }
            if depth == 0 {
                return true;
            }
        }
    }
    false
}

/// Length of a valid `{attributes}` group at the start of `text`, or 0.
fn attributes_length(text: &str) -> usize {
    match directives::parse_attributes(text) {
        Some((_, rest)) => text.len() - rest.len(),
        None => 0,
    }
}
