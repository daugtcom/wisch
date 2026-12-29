//! Layouts and their field declarations. Mirrors the retired TypeScript core
mod builtin;
mod fields;

pub use builtin::{IDS as BUILTIN_IDS, source as builtin_source};
pub use fields::{CAPABILITIES, FIELD_TYPES, has_capability, parse, validate};
