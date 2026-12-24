//! Workspace files handed over on request. A caller without synchronous file
//! access, such as the browser, cannot answer reads during analysis. It runs
//! the analysis, supplies what was asked for and runs it again, so only files
//! that are really read ever reach the engine.
use crate::assets::{ReadError, Workspace};
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Default)]
pub struct Requested {
    /// `None` means the caller looked and the file does not exist.
    files: BTreeMap<String, Option<Vec<u8>>>,
    read: RefCell<BTreeSet<String>>,
}

impl Requested {
    pub fn new(files: BTreeMap<String, Option<Vec<u8>>>) -> Self {
        Self {
            files,
            read: RefCell::default(),
        }
    }

    /// Every path read so far.
    pub fn read_paths(&self) -> Vec<String> {
        self.read.borrow().iter().cloned().collect()
    }

    /// Paths read but not supplied yet. While there are any, the analysis
    /// saw them as missing and must run again.
    pub fn missing(&self) -> Vec<String> {
        let read = self.read.borrow();
        let unknown = read.iter().filter(|path| !self.files.contains_key(*path));
        unknown.cloned().collect()
    }
}

impl Workspace for Requested {
    fn read(&self, path: &str) -> Result<Vec<u8>, ReadError> {
        self.read.borrow_mut().insert(path.to_owned());
        let file = self.files.get(path).and_then(Option::as_ref);
        file.cloned().ok_or(ReadError::NotFound)
    }
}
