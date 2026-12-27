//! [`Storage`] over the browser's `StorageProvider`
//! (src/core/storage/provider.ts), so that the core can work on the same
//! workspaces as the web app.
//!
//! No method takes `&mut self` and nothing is borrowed across an `.await`:
//! calls may overlap, and the provider may call back into the module while one
//! of them runs. Exports built on this must keep it that way, by cloning their
//! handle into the future instead of holding `&mut self`, or wasm-bindgen
//! throws "recursive use of an object".
//!
//! `commit` is the trait's default: each write is conditional on its version
//! tag, but the group is not atomic.
use filekit::{Entry, Error, Expected, File, Result, Storage, Tag};
use js_sys::{Array, Function, Object, Promise, Reflect, Uint8Array};
use std::io;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;

/// A JavaScript `StorageProvider`. Clones share the provider.
#[derive(Clone)]
pub struct JsStorage {
    provider: Object,
}

impl JsStorage {
    pub fn new(provider: Object) -> Self {
        Self { provider }
    }

    /// Call a provider method and unwrap its `StorageResult`. `path` names the
    /// file in errors the provider throws instead of returning.
    async fn call(&self, method: &str, path: &str, args: &[JsValue]) -> Result<JsValue> {
        let function = self.method(method).ok_or_else(|| unsupported(method))?;
        let args: Array = args.iter().collect();
        let promise = function
            .apply(&self.provider, &args)
            .map_err(|error| thrown(&error, path))?;
        let result = JsFuture::from(Promise::resolve(&promise))
            .await
            .map_err(|error| thrown(&error, path))?;
        match field(&result, "ok").as_bool() {
            Some(true) => Ok(field(&result, "value")),
            Some(false) => Err(returned(&field(&result, "error"))),
            None => Err(malformed(method)),
        }
    }

    fn method(&self, name: &str) -> Option<Function> {
        field(&self.provider, name).dyn_into().ok()
    }
}

fn field(value: &JsValue, name: &str) -> JsValue {
    // Reading a field of `null` or `undefined` throws; both have no fields.
    Reflect::get(value, &JsValue::from_str(name)).unwrap_or(JsValue::UNDEFINED)
}

fn text(value: &JsValue, name: &str) -> Option<String> {
    field(value, name).as_string()
}

fn malformed(method: &str) -> Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        format!("the storage provider returned a malformed result for {method}"),
    )
    .into()
}

fn unsupported(method: &str) -> Error {
    io::Error::new(
        io::ErrorKind::Unsupported,
        format!("the storage provider does not support {method}"),
    )
    .into()
}

/// An exception, such as a `DOMException`. Providers report the expected
/// failures as results, so only a vanished file and missing access have their
/// own errors here; the rest keep their name and message.
fn thrown(error: &JsValue, path: &str) -> Error {
    let name = text(error, "name").unwrap_or_default();
    match name.as_str() {
        "NotFoundError" => Error::NotFound(path.into()),
        "NotAllowedError" | "SecurityError" => Error::PermissionDenied,
        _ => {
            let message = text(error, "message").unwrap_or_else(|| format!("{error:?}"));
            io::Error::other(format!("{name}: {message}")).into()
        }
    }
}

/// A `StorageError`. `target-exists` and `missing-template` come from
/// operations above the provider and have no filekit counterpart.
fn returned(error: &JsValue) -> Error {
    let code = text(error, "code").unwrap_or_default();
    let path = text(error, "path").unwrap_or_default();
    match code.as_str() {
        "invalid-path" => Error::InvalidPath(path),
        "not-found" => Error::NotFound(path),
        "conflict" => Error::Conflict {
            path,
            actual: text(error, "actualVersionTag"),
        },
        "permission-lost" => Error::PermissionLost,
        _ => io::Error::other(format!("storage error {code}: {path}")).into(),
    }
}

fn entry(value: &JsValue) -> Option<Entry> {
    let path = text(value, "path")?;
    match text(value, "kind")?.as_str() {
        "directory" => Some(Entry::Directory { path }),
        "file" => Some(Entry::File {
            path,
            size: field(value, "size").as_f64()? as u64,
            tag: text(value, "versionTag")?,
        }),
        _ => None,
    }
}

impl Storage for JsStorage {
    async fn list(&self) -> Result<Vec<Entry>> {
        let value = self.call("list", "", &[]).await?;
        let entries = value.dyn_into::<Array>().map_err(|_| malformed("list"))?;
        entries
            .iter()
            .map(|value| entry(&value).ok_or_else(|| malformed("list")))
            .collect()
    }

    async fn read(&self, path: &str) -> Result<File> {
        let value = self.call("read", path, &[path.into()]).await?;
        let bytes = field(&value, "bytes")
            .dyn_into::<Uint8Array>()
            .map_err(|_| malformed("read"))?;
        Ok(File {
            bytes: bytes.to_vec(),
            tag: text(&value, "versionTag").ok_or_else(|| malformed("read"))?,
        })
    }

    async fn write(&self, path: &str, bytes: &[u8], expected: Expected<'_>) -> Result<Tag> {
        // As in TypeScript: omitted writes always, `null` only creates.
        let expected = match expected {
            Expected::Any => JsValue::UNDEFINED,
            Expected::Absent => JsValue::NULL,
            Expected::Tag(tag) => tag.into(),
        };
        // A copy: the provider may keep it, and the module's memory moves.
        let bytes = Uint8Array::from(bytes);
        let value = self
            .call("write", path, &[path.into(), bytes.into(), expected])
            .await?;
        value.as_string().ok_or_else(|| malformed("write"))
    }

    async fn delete(&self, path: &str, expected: Option<&str>) -> Result<()> {
        let expected = expected.map_or(JsValue::UNDEFINED, JsValue::from_str);
        self.call("delete", path, &[path.into(), expected]).await?;
        Ok(())
    }

    async fn mkdir(&self, path: &str) -> Result<()> {
        self.call("mkdir", path, &[path.into()]).await?;
        Ok(())
    }

    async fn delete_directory(&self, path: &str) -> Result<()> {
        match self.call("deleteDirectory", path, &[path.into()]).await {
            // How providers say that the directory still has entries.
            Err(Error::Conflict { path, .. }) => Err(Error::DirectoryNotEmpty(path)),
            result => result.map(drop),
        }
    }
}
