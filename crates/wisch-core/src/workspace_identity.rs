//! Stable names for workspaces, built from identity inputs supplied by the
//! storage platform. Callers must establish that their inputs distinguish
//! different workspaces before using the name for recovery.

/// 128-bit FNV-1a, with each part prefixed by its little-endian u64 length.
/// Keep the encoding stable so a release does not strand existing drafts.
pub fn workspace_identity(parts: &[&[u8]]) -> String {
    let mut hash = 0x6c62_272e_07bb_0142_62b8_2175_6295_c58du128;
    for &part in parts {
        for byte in (part.len() as u64).to_le_bytes().iter().chain(part) {
            hash = (hash ^ u128::from(*byte)).wrapping_mul(0x0100_0000_0000_0000_0000_013b);
        }
    }
    format!("{hash:032x}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_part_boundaries() {
        assert_ne!(
            workspace_identity(&[b"ab", b"c"]),
            workspace_identity(&[b"a", b"bc"])
        );
    }
}
