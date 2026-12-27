//! The browser interface, built twice: with `typst` as the engine that runs in
//! a worker, and without it as the small module of the main thread.
use js_sys::Uint8Array;
use wasm_bindgen::prelude::*;

#[cfg(feature = "typst")]
mod engine;
#[cfg(feature = "storage-contract")]
mod storage_contract;

#[wasm_bindgen(js_name = workspaceIdentity)]
pub fn workspace_identity(parts: Vec<Uint8Array>) -> String {
    let bytes: Vec<_> = parts.iter().map(Uint8Array::to_vec).collect();
    let parts: Vec<_> = bytes.iter().map(Vec::as_slice).collect();
    crate::workspace_identity::workspace_identity(&parts)
}
