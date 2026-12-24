use super::{Entry, Error, Expected, File, Result, Storage, Tag, normalize};
use std::cell::{RefCell, RefMut};
use std::collections::BTreeMap;
use std::rc::Rc;

/// Clone to open another connection to the same files.
#[derive(Default, Clone)]
pub struct Memory(Rc<RefCell<State>>);

#[derive(Default)]
struct State {
    // A present key without file data is a directory.
    nodes: BTreeMap<String, Option<File>>,
    revision: u128,
    revoked: bool,
}

fn parents(path: &str) -> impl Iterator<Item = &str> {
    path.match_indices('/').map(|(i, _)| &path[..i])
}

impl State {
    fn resolve(&self, input: &str, directory: bool) -> Result<String> {
        let path = normalize(input)?;
        if parents(&path).any(|p| matches!(self.nodes.get(p), Some(Some(_))))
            || self
                .nodes
                .get(&path)
                .is_some_and(|node| node.is_none() != directory)
        {
            return Err(Error::InvalidPath(input.into()));
        }
        Ok(path)
    }

    fn file(&self, path: &str) -> Option<&File> {
        self.nodes.get(path)?.as_ref()
    }
    fn create_parents(&mut self, path: &str) {
        for parent in parents(path) {
            self.nodes.entry(parent.into()).or_default();
        }
    }
}

impl Memory {
    pub fn revoke_access(&self) {
        self.0.borrow_mut().revoked = true;
    }
    fn state(&self) -> Result<RefMut<'_, State>> {
        let state = self.0.borrow_mut();
        if state.revoked {
            Err(Error::PermissionLost)
        } else {
            Ok(state)
        }
    }
}

impl Storage for Memory {
    async fn list(&self) -> Result<Vec<Entry>> {
        Ok(self
            .state()?
            .nodes
            .iter()
            .map(|(path, node)| match node {
                Some(file) => Entry::File {
                    path: path.clone(),
                    size: file.bytes.len() as u64,
                    tag: file.tag.clone(),
                },
                None => Entry::Directory { path: path.clone() },
            })
            .collect())
    }

    async fn read(&self, input: &str) -> Result<File> {
        let state = self.state()?;
        let path = state.resolve(input, false)?;
        state
            .file(&path)
            .cloned()
            .ok_or_else(|| Error::NotFound(input.into()))
    }

    async fn write(&self, input: &str, bytes: &[u8], expected: Expected<'_>) -> Result<Tag> {
        let mut state = self.state()?;
        let path = state.resolve(input, false)?;
        super::check_creation(input, &path)?;
        expected.check(&path, state.file(&path).map(|file| file.tag.as_str()))?;
        state.create_parents(&path);
        state.revision += 1;
        let tag = state.revision.to_string();
        state.nodes.insert(
            path,
            Some(File {
                bytes: bytes.to_vec(),
                tag: tag.clone(),
            }),
        );
        Ok(tag)
    }

    async fn delete(&self, input: &str, expected: Option<&str>) -> Result<()> {
        let mut state = self.state()?;
        let path = state.resolve(input, false)?;
        if let Some(tag) = expected {
            Expected::Tag(tag).check(&path, state.file(&path).map(|file| file.tag.as_str()))?;
        }
        state
            .nodes
            .remove(&path)
            .ok_or_else(|| Error::NotFound(input.into()))?;
        Ok(())
    }

    async fn mkdir(&self, input: &str) -> Result<()> {
        let mut state = self.state()?;
        let path = state.resolve(input, true)?;
        super::check_creation(input, &path)?;
        state.create_parents(&path);
        state.nodes.insert(path, None);
        Ok(())
    }

    async fn delete_directory(&self, input: &str) -> Result<()> {
        let mut state = self.state()?;
        let path = state.resolve(input, true)?;
        let prefix = format!("{path}/");
        if state.nodes.keys().any(|key| key.starts_with(&prefix)) {
            return Err(Error::DirectoryNotEmpty(input.into()));
        }
        state
            .nodes
            .remove(&path)
            .ok_or_else(|| Error::NotFound(input.into()))?;
        Ok(())
    }
}
