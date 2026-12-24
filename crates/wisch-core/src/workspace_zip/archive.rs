//! A small ZIP reader and writer: stored and deflated entries, no ZIP64 or
//! encryption. `flate2` and `crc32fast` are already part of the build
//! through Typst; the `zip` crate would add several more dependencies to
//! the browser download.
//!
//! Every length and offset read from an archive is checked, and an entry
//! never inflates beyond the size its header declares, so a malformed or
//! hostile archive gives an error instead of a panic or a memory blowup.
use flate2::Compression;
use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;
use std::io::{Read, Write};

const LOCAL_HEADER: u32 = 0x0403_4b50;
const CENTRAL_HEADER: u32 = 0x0201_4b50;
const END_OF_DIRECTORY: u32 = 0x0605_4b50;
const STORED: u16 = 0;
const DEFLATED: u16 = 8;
/// Bit 11: the name is UTF-8.
const UTF8_NAME: u16 = 0x0800;
/// 1980-01-01 00:00 in MS-DOS format, so the same files give the same ZIP.
const DOS_DATE: u16 = (1 << 5) | 1;
/// Version 2.0: deflate.
const VERSION: u16 = 20;

#[derive(Debug, PartialEq, thiserror::Error)]
#[error("{0}")]
pub struct ArchiveError(pub String);

fn malformed(what: &str) -> ArchiveError {
    ArchiveError(format!("Malformed ZIP archive: {what}."))
}

/// One file in an archive.
pub struct Item {
    pub name: String,
    pub bytes: Vec<u8>,
}

/// Write files into a ZIP archive, deflated.
pub fn write(items: &[Item]) -> Result<Vec<u8>, ArchiveError> {
    let mut out = Vec::new();
    let mut directory = Vec::new();
    for item in items {
        if item.name.len() > u16::MAX as usize {
            return Err(ArchiveError(format!(
                "Cannot write ZIP: name too long: {}.",
                item.name
            )));
        }
        let compressed = deflate(&item.bytes)?;
        let offset = small(out.len(), "archive too large")?;
        let header = Header {
            name: item.name.as_bytes(),
            crc: crc32fast::hash(&item.bytes),
            compressed: small(compressed.len(), "file too large")?,
            size: small(item.bytes.len(), "file too large")?,
        };
        header.write_local(&mut out);
        out.extend_from_slice(&compressed);
        header.write_central(&mut directory, offset);
    }
    let directory_offset = small(out.len(), "archive too large")?;
    let count: u16 = items
        .len()
        .try_into()
        .map_err(|_| ArchiveError("Too many files for a ZIP archive.".into()))?;
    let directory_size = small(directory.len(), "archive too large")?;
    out.extend_from_slice(&directory);
    put32(&mut out, END_OF_DIRECTORY);
    put16(&mut out, 0); // this disk
    put16(&mut out, 0); // disk with the directory
    put16(&mut out, count);
    put16(&mut out, count);
    put32(&mut out, directory_size);
    put32(&mut out, directory_offset);
    put16(&mut out, 0); // comment length
    Ok(out)
}

fn small(value: usize, what: &str) -> Result<u32, ArchiveError> {
    u32::try_from(value).map_err(|_| ArchiveError(format!("Cannot write ZIP: {what}.")))
}

fn deflate(bytes: &[u8]) -> Result<Vec<u8>, ArchiveError> {
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::new(6));
    encoder
        .write_all(bytes)
        .map_err(|e| ArchiveError(e.to_string()))?;
    encoder.finish().map_err(|e| ArchiveError(e.to_string()))
}

struct Header<'a> {
    name: &'a [u8],
    crc: u32,
    compressed: u32,
    size: u32,
}

impl Header<'_> {
    fn flags(&self) -> u16 {
        if self.name.is_ascii() { 0 } else { UTF8_NAME }
    }

    fn write_shared(&self, out: &mut Vec<u8>) {
        put16(out, VERSION); // version needed
        put16(out, self.flags());
        put16(out, DEFLATED);
        put16(out, 0); // time
        put16(out, DOS_DATE);
        put32(out, self.crc);
        put32(out, self.compressed);
        put32(out, self.size);
        put16(out, self.name.len() as u16);
        put16(out, 0); // extra field length
    }

    fn write_local(&self, out: &mut Vec<u8>) {
        put32(out, LOCAL_HEADER);
        self.write_shared(out);
        out.extend_from_slice(self.name);
    }

    fn write_central(&self, out: &mut Vec<u8>, offset: u32) {
        put32(out, CENTRAL_HEADER);
        put16(out, VERSION); // version made by
        self.write_shared(out);
        put16(out, 0); // comment length
        put16(out, 0); // disk number
        put16(out, 0); // internal attributes
        put32(out, 0); // external attributes
        put32(out, offset);
        out.extend_from_slice(self.name);
    }
}

fn put16(out: &mut Vec<u8>, value: u16) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn put32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// Bounds-checked little-endian reads at `base + offset`. Sums saturate,
/// so offsets from a hostile archive cannot overflow on 32-bit wasm.
struct Bytes<'a>(&'a [u8]);

impl<'a> Bytes<'a> {
    fn slice(&self, base: usize, offset: usize, length: usize) -> Result<&'a [u8], ArchiveError> {
        let start = base.saturating_add(offset);
        let end = start.saturating_add(length);
        self.0.get(start..end).ok_or_else(|| malformed("truncated"))
    }

    fn u16_at(&self, base: usize, offset: usize) -> Result<u16, ArchiveError> {
        let slice = self.slice(base, offset, 2)?;
        Ok(u16::from_le_bytes([slice[0], slice[1]]))
    }

    fn u32_at(&self, base: usize, offset: usize) -> Result<u32, ArchiveError> {
        let slice = self.slice(base, offset, 4)?;
        Ok(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
    }
}

/// Read every file entry, in directory order. Directory entries are
/// returned too, with names ending in `/`.
pub fn read(archive: &[u8]) -> Result<Vec<Item>, ArchiveError> {
    let bytes = Bytes(archive);
    let end = find_end_of_directory(archive)?;
    let count = bytes.u16_at(end, 10)? as usize;
    let mut at = bytes.u32_at(end, 16)? as usize;
    let mut items = Vec::with_capacity(count);
    for _ in 0..count {
        if bytes.u32_at(at, 0)? != CENTRAL_HEADER {
            return Err(malformed("bad directory entry"));
        }
        let flags = bytes.u16_at(at, 8)?;
        let method = bytes.u16_at(at, 10)?;
        let crc = bytes.u32_at(at, 16)?;
        let compressed = bytes.u32_at(at, 20)? as usize;
        let size = bytes.u32_at(at, 24)? as usize;
        let name_length = bytes.u16_at(at, 28)? as usize;
        let extra_length = bytes.u16_at(at, 30)? as usize;
        let comment_length = bytes.u16_at(at, 32)? as usize;
        let local = bytes.u32_at(at, 42)? as usize;
        let name = decode_name(bytes.slice(at, 46, name_length)?, flags);
        if flags & 1 != 0 {
            return Err(ArchiveError(format!(
                "Encrypted ZIP entries are not supported: {name}."
            )));
        }
        let data = entry_data(&bytes, local, compressed)?;
        let content = match method {
            STORED if data.len() == size => data.to_vec(),
            DEFLATED => inflate(data, size)?,
            STORED => return Err(malformed("stored size mismatch")),
            _ => {
                return Err(ArchiveError(format!(
                    "Unsupported ZIP compression in {name}."
                )));
            }
        };
        if crc32fast::hash(&content) != crc {
            return Err(ArchiveError(format!("ZIP entry {name} is corrupt.")));
        }
        items.push(Item {
            name,
            bytes: content,
        });
        at = at.saturating_add(46 + name_length + extra_length + comment_length);
    }
    Ok(items)
}

/// The end-of-directory record, searched from the end past a comment.
fn find_end_of_directory(archive: &[u8]) -> Result<usize, ArchiveError> {
    let earliest = archive.len().saturating_sub(22 + 65_535);
    let latest = archive
        .len()
        .checked_sub(22)
        .ok_or_else(|| malformed("too short"))?;
    (earliest..=latest)
        .rev()
        .find(|&at| archive[at..at + 4] == END_OF_DIRECTORY.to_le_bytes())
        .ok_or_else(|| malformed("no end of central directory"))
}

/// The compressed bytes after a local header.
fn entry_data<'a>(
    bytes: &Bytes<'a>,
    local: usize,
    compressed: usize,
) -> Result<&'a [u8], ArchiveError> {
    if bytes.u32_at(local, 0)? != LOCAL_HEADER {
        return Err(malformed("bad local header"));
    }
    let name_length = bytes.u16_at(local, 26)? as usize;
    let extra_length = bytes.u16_at(local, 28)? as usize;
    bytes.slice(local, 30 + name_length + extra_length, compressed)
}

/// Inflate, stopping at the declared size so a ZIP bomb cannot exhaust
/// memory.
fn inflate(data: &[u8], size: usize) -> Result<Vec<u8>, ArchiveError> {
    let mut out = Vec::new();
    let mut decoder = DeflateDecoder::new(data).take(size as u64 + 1);
    decoder
        .read_to_end(&mut out)
        .map_err(|_| malformed("bad deflate data"))?;
    if out.len() != size {
        return Err(malformed("size mismatch"));
    }
    Ok(out)
}

/// UTF-8 when flagged, else Latin-1, like fflate.
fn decode_name(raw: &[u8], flags: u16) -> String {
    if flags & UTF8_NAME != 0 {
        String::from_utf8_lossy(raw).into_owned()
    } else {
        raw.iter().map(|&b| b as char).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_files() {
        let items = vec![
            Item {
                name: "a.md".into(),
                bytes: b"# Hello\n".to_vec(),
            },
            Item {
                name: "Grüße/ü.bin".into(),
                bytes: (0..=255).collect(),
            },
            Item {
                name: "empty".into(),
                bytes: Vec::new(),
            },
        ];
        let archive = write(&items).expect("write");
        let read_back = read(&archive).expect("read");
        assert_eq!(read_back.len(), 3);
        for (a, b) in items.iter().zip(&read_back) {
            assert_eq!((a.name.as_str(), &a.bytes), (b.name.as_str(), &b.bytes));
        }
    }

    #[test]
    fn rejects_garbage_without_panicking() {
        assert!(read(b"").is_err());
        assert!(read(b"not a zip archive at all, just text").is_err());
        let archive = write(&[Item {
            name: "a".into(),
            bytes: vec![7; 1000],
        }])
        .expect("write");
        for cut in [10, 40, archive.len() - 30, archive.len() - 1] {
            let mut truncated = archive.clone();
            truncated.truncate(cut);
            assert!(read(&truncated).is_err(), "cut at {cut}");
        }
        let mut flipped = archive.clone();
        flipped[35] ^= 0xff;
        assert!(read(&flipped).is_err());
    }
}
