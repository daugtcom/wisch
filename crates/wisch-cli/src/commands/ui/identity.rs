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

pub fn of(root: &Path, id: &RootId) -> Option<String> {
    let created = id.created.filter(|_| id.file != 0)?;
    let mut hash = Hash::new();
    hash.add(root.as_os_str().as_encoded_bytes());
    // Elsewhere the device number can change with every restart.
    if cfg!(windows) {
        hash.add(&id.volume.to_le_bytes());
    }
    hash.add(&id.file.to_le_bytes());
    hash.add(&created.as_nanos().to_le_bytes());
    Some(format!("{:032x}", hash.0))
}

/// 128-bit FNV-1a: the same in every release, unlike the standard hasher.
struct Hash(u128);

impl Hash {
    fn new() -> Self {
        Self(0x6c62_272e_07bb_0142_62b8_2175_6295_c58d)
    }

    fn add(&mut self, part: &[u8]) {
        // The length keeps neighbouring parts apart.
        for byte in (part.len() as u64).to_le_bytes().iter().chain(part) {
            self.0 = (self.0 ^ u128::from(*byte)).wrapping_mul(0x0100_0000_0000_0000_0000_013b);
        }
    }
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
