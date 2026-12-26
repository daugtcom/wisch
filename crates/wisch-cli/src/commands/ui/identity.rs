//! A name for a served folder, so that what a browser keeps for one folder,
//! such as unsaved drafts, is never offered for another on the same port.
//!
//! It is made of the folder's path, its native file number (on Windows with
//! the volume's serial number) and its creation time. A folder put at the same
//! path later has another number or time. Where the file system reports
//! neither, there is no name, and nothing is carried to a later run.
//!
//! Limit: on FAT and exFAT file numbers can be used again, and Windows may
//! give a folder recreated within seconds the old creation time.
use filekit::RootId;
use std::path::Path;
use wisch_core::workspace_identity::workspace_identity;

pub fn of(root: &Path, id: &RootId) -> Option<String> {
    let path = root.as_os_str().as_encoded_bytes();
    let created = id
        .created
        .filter(|_| id.file != 0)?
        .as_nanos()
        .to_le_bytes();
    let file = id.file.to_le_bytes();
    // Elsewhere the device number can change with every restart.
    Some(if cfg!(windows) {
        workspace_identity(&[path, &id.volume.to_le_bytes(), &file, &created])
    } else {
        workspace_identity(&[path, &file, &created])
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    const ID: RootId = RootId {
        volume: 1,
        file: 2,
        created: Some(Duration::from_secs(3)),
    };

    #[test]
    fn preserves_the_persisted_identity_format() {
        let expected = if cfg!(windows) {
            "725a493366fe21ddd985d515bb8229a1"
        } else {
            "9a3b212dd0d8ecc4ff6ada94ad8624c8"
        };
        assert_eq!(of(Path::new("docs"), &ID).as_deref(), Some(expected));
    }

    #[test]
    fn depends_on_path_number_and_creation() {
        let name = |path: &str, id: RootId| of(Path::new(path), &id).unwrap();
        let first = name("docs", ID);
        assert_eq!(first, name("docs", ID));
        assert_ne!(first, name("other", ID));
        assert_ne!(first, name("docs", RootId { file: 4, ..ID }));
        let created = Some(Duration::from_secs(4));
        assert_ne!(first, name("docs", RootId { created, ..ID }));
        let volume = name("docs", RootId { volume: 9, ..ID });
        assert_eq!(first != volume, cfg!(windows));
    }

    #[test]
    fn is_missing_where_folders_cannot_be_told_apart() {
        let path = Path::new("docs");
        assert_eq!(of(path, &RootId { file: 0, ..ID }), None);
        assert_eq!(
            of(
                path,
                &RootId {
                    created: None,
                    ..ID
                }
            ),
            None
        );
    }
}
