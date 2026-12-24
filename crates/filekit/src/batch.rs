use crate::{Error, Expected, File, Result, Storage, Tag};

/// One conditional replacement. A missing base means create only.
pub struct Change {
    pub path: String,
    pub bytes: Vec<u8>,
    pub base: Option<Tag>,
}

impl Change {
    pub async fn write(&self, storage: &(impl Storage + ?Sized)) -> Result<Tag> {
        let expected = self.base.as_deref().map_or(Expected::Absent, Expected::Tag);
        storage.write(&self.path, &self.bytes, expected).await
    }
}

async fn current(store: &(impl Storage + ?Sized), path: &str) -> Result<Option<File>> {
    match store.read(path).await {
        Ok(file) => Ok(Some(file)),
        Err(Error::NotFound(_)) => Ok(None),
        Err(error) => Err(error),
    }
}

struct Undo<'a> {
    path: &'a str,
    before: Option<File>,
    written: Tag,
}

impl Undo<'_> {
    async fn restore(self, store: &(impl Storage + ?Sized)) -> Result<()> {
        match self.before {
            Some(file) => {
                store
                    .write(self.path, &file.bytes, Expected::Tag(&self.written))
                    .await?;
                Ok(())
            }
            None => store.delete(self.path, Some(&self.written)).await,
        }
    }
}

/// Put the commit point last. Never undo over another writer, and stop
/// undoing if a later file may still refer to an earlier one.
pub(super) async fn apply(
    store: &(impl Storage + ?Sized),
    path: &str,
    expected: Expected<'_>,
    changes: &[Change],
) -> Result<Option<Tag>> {
    let source = current(store, path).await?;
    expected.check(path, source.as_ref().map(|f| f.tag.as_str()))?;
    let Some((last, earlier)) = changes.split_last() else {
        return Ok(None);
    };
    let mut undo = Vec::new();
    let result = async {
        for change in earlier {
            let before = current(store, &change.path).await?;
            let written = change.write(store).await?;
            undo.push(Undo {
                path: &change.path,
                before,
                written,
            });
        }
        last.write(store).await
    }
    .await;
    match result {
        Ok(tag) => Ok(Some(tag)),
        Err(error) => {
            for step in undo.into_iter().rev() {
                let path = step.path;
                if let Err(failure) = step.restore(store).await {
                    return Err(std::io::Error::other(format!(
                        "{error}; earlier writes may remain: could not restore {path}: {failure}"
                    ))
                    .into());
                }
            }
            Err(error)
        }
    }
}
