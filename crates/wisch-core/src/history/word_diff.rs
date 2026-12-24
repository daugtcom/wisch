//! Word-level diff, ported from `diffWordsWithSpace` in jsdiff 9.0.0, which
//! the TypeScript core uses. The same chunks matter because "restore
//! selected changes" refers to chunks by their index.
//!
//! The text is split into newlines, runs of word characters, runs of other
//! whitespace and single other characters. Then Myers' algorithm finds the
//! shortest edit, preferring the same paths jsdiff takes.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Change {
    Equal,
    Added,
    Removed,
}

/// Each chunk is a run of tokens with the same change.
pub fn diff_words_with_space(old: &str, new: &str) -> Vec<(Change, String)> {
    let old_tokens = tokenize(old);
    let new_tokens = tokenize(new);
    Diff::new(&old_tokens, &new_tokens).run()
}

/// Word characters: ASCII letters, digits, `_`, the soft hyphen and Latin
/// letters with diacritics, like jsdiff's `extendedWordChars`.
fn is_word_char(c: char) -> bool {
    c.is_ascii_alphanumeric()
        || c == '_'
        || matches!(c,
            '\u{AD}'
            | '\u{C0}'..='\u{D6}'
            | '\u{D8}'..='\u{F6}'
            | '\u{F8}'..='\u{2C6}'
            | '\u{2C8}'..='\u{2D7}'
            | '\u{2DE}'..='\u{2FF}'
            | '\u{1E00}'..='\u{1EFF}')
}

/// JavaScript's `\s`.
fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{B}' | '\u{C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
    )
}

/// The regex `(\r?\n)|[word]+|[^\S\n\r]+|[^word]`, token by token.
fn tokenize(text: &str) -> Vec<&str> {
    let mut tokens = Vec::new();
    let mut rest = text;
    while let Some(first) = rest.chars().next() {
        let length = if rest.starts_with("\r\n") {
            2
        } else if first == '\n' {
            1
        } else if is_word_char(first) {
            run_length(rest, is_word_char)
        } else if is_js_space(first) && first != '\r' {
            run_length(rest, |c| is_js_space(c) && c != '\n' && c != '\r')
        } else {
            first.len_utf8()
        };
        tokens.push(&rest[..length]);
        rest = &rest[length..];
    }
    tokens
}

fn run_length(text: &str, matches: impl Fn(char) -> bool) -> usize {
    text.find(|c: char| !matches(c)).unwrap_or(text.len())
}

/// A run of tokens on the edit path, linked to the run before it.
#[derive(Clone, Copy)]
struct Component {
    count: usize,
    change: Change,
    previous: Option<usize>,
}

/// The furthest point reached on one diagonal of the edit graph.
#[derive(Clone, Copy)]
struct Path {
    /// Index of the last old token consumed; -1 before the first.
    old_pos: isize,
    last: Option<usize>,
}

struct Diff<'a> {
    old: &'a [&'a str],
    new: &'a [&'a str],
    components: Vec<Component>,
}

impl<'a> Diff<'a> {
    fn new(old: &'a [&'a str], new: &'a [&'a str]) -> Self {
        Self {
            old,
            new,
            components: Vec::new(),
        }
    }

    fn run(mut self) -> Vec<(Change, String)> {
        let old_len = self.old.len() as isize;
        let new_len = self.new.len() as isize;
        let max_edit = (old_len + new_len) as usize;
        // Diagonal k is stored at k + offset.
        let offset = max_edit as isize + 1;
        let mut best: Vec<Option<Path>> = vec![None; 2 * max_edit + 3];
        let mut seed = Path {
            old_pos: -1,
            last: None,
        };
        let new_pos = self.extract_common(&mut seed, 0);
        if seed.old_pos + 1 >= old_len && new_pos + 1 >= new_len {
            return self.build(seed.last);
        }
        best[offset as usize] = Some(seed);

        // Once a path reaches the right or bottom edge, diagonals beyond it
        // cannot lead to a shorter edit, as in jsdiff.
        let mut min_diagonal = isize::MIN;
        let mut max_diagonal = isize::MAX;
        for edit in 1..=max_edit as isize {
            let mut diagonal = min_diagonal.max(-edit);
            while diagonal <= max_diagonal.min(edit) {
                let slot = |d: isize| (d + offset) as usize;
                let remove_path = best[slot(diagonal - 1)].take();
                let add_path = best[slot(diagonal + 1)];
                let can_add = add_path.is_some_and(|p| {
                    let new_pos = p.old_pos - diagonal;
                    0 <= new_pos && new_pos < new_len
                });
                let can_remove = remove_path.is_some_and(|p| p.old_pos + 1 < old_len);
                // Branch from the path that got furthest in the old text.
                let remove_is_behind = remove_path
                    .zip(add_path)
                    .is_some_and(|(remove, add)| remove.old_pos < add.old_pos);
                let take_add = !can_remove || (can_add && remove_is_behind);
                let step = match (take_add, add_path, remove_path) {
                    _ if !can_add && !can_remove => None,
                    (true, Some(add), _) => Some(self.add_to_path(add, Change::Added, 0)),
                    (false, _, Some(remove)) => Some(self.add_to_path(remove, Change::Removed, 1)),
                    _ => None,
                };
                let Some(mut path) = step else {
                    // A dead end: neither an insertion nor a removal fits.
                    best[slot(diagonal)] = None;
                    diagonal += 2;
                    continue;
                };
                let new_pos = self.extract_common(&mut path, diagonal);
                if path.old_pos + 1 >= old_len && new_pos + 1 >= new_len {
                    return self.build(path.last);
                }
                best[slot(diagonal)] = Some(path);
                if path.old_pos + 1 >= old_len {
                    max_diagonal = max_diagonal.min(diagonal - 1);
                }
                if new_pos + 1 >= new_len {
                    min_diagonal = min_diagonal.max(diagonal + 1);
                }
                diagonal += 2;
            }
        }
        // Unreachable: an edit of max_edit steps always reaches the end.
        self.build(None)
    }

    fn add_to_path(&mut self, path: Path, change: Change, old_step: isize) -> Path {
        let last = path.last.map(|i| self.components[i]);
        let component = match last {
            Some(last) if last.change == change => Component {
                count: last.count + 1,
                change,
                previous: last.previous,
            },
            _ => Component {
                count: 1,
                change,
                previous: path.last,
            },
        };
        self.components.push(component);
        Path {
            old_pos: path.old_pos + old_step,
            last: Some(self.components.len() - 1),
        }
    }

    /// Follow equal tokens along the diagonal; returns the new position.
    fn extract_common(&mut self, path: &mut Path, diagonal: isize) -> isize {
        let mut old_pos = path.old_pos;
        let mut new_pos = old_pos - diagonal;
        let mut common = 0;
        while new_pos + 1 < self.new.len() as isize
            && old_pos + 1 < self.old.len() as isize
            && self.old[(old_pos + 1) as usize] == self.new[(new_pos + 1) as usize]
        {
            new_pos += 1;
            old_pos += 1;
            common += 1;
        }
        if common > 0 {
            self.components.push(Component {
                count: common,
                change: Change::Equal,
                previous: path.last,
            });
            path.last = Some(self.components.len() - 1);
        }
        path.old_pos = old_pos;
        new_pos
    }

    fn build(&self, last: Option<usize>) -> Vec<(Change, String)> {
        let mut chain = Vec::new();
        let mut next = last;
        while let Some(i) = next {
            chain.push(self.components[i]);
            next = self.components[i].previous;
        }
        chain.reverse();
        let (mut old_pos, mut new_pos) = (0, 0);
        let mut chunks = Vec::new();
        for component in chain {
            let tokens = if component.change == Change::Removed {
                let tokens = &self.old[old_pos..old_pos + component.count];
                old_pos += component.count;
                tokens
            } else {
                let tokens = &self.new[new_pos..new_pos + component.count];
                new_pos += component.count;
                if component.change == Change::Equal {
                    old_pos += component.count;
                }
                tokens
            };
            chunks.push((component.change, tokens.concat()));
        }
        chunks
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_like_jsdiff() {
        assert_eq!(
            tokenize("Héllo  wörld,\r\nok\r x"),
            ["Héllo", "  ", "wörld", ",", "\r\n", "ok", "\r", " ", "x"]
        );
    }

    #[test]
    fn diffs_words() {
        let chunks = diff_words_with_space("Hello world\n", "Hello there world\n");
        assert_eq!(
            chunks,
            [
                (Change::Equal, "Hello ".to_owned()),
                (Change::Added, "there ".to_owned()),
                (Change::Equal, "world\n".to_owned()),
            ]
        );
        assert!(diff_words_with_space("", "").is_empty());
        assert_eq!(
            diff_words_with_space("a", "a"),
            [(Change::Equal, "a".to_owned())]
        );
    }
}
