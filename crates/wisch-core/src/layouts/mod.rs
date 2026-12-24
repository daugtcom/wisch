//! Layouts and their field declarations. Mirrors src/core/layouts.
mod builtin;
mod fields;

pub use builtin::{IDS as BUILTIN_IDS, source as builtin_source};
pub use fields::{FIELD_TYPES, parse, validate};
