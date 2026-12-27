//! `JsStorage` handed back to JavaScript as a `StorageProvider`, so that the
//! provider contract of the web app runs through both directions of the
//! adapter. Only in the build for the browser tests.
//!
//! Every export returns a promise that owns a clone of the storage: nothing
//! stays borrowed while it runs.
use crate::js_storage::JsStorage;
use filekit::{Entry, Error, Event, Expected, Result, Storage, Watch};
use js_sys::{Array, Object, Promise, Reflect, Uint8Array};
use std::cell::RefCell;
use std::rc::Rc;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::future_to_promise;

fn object(fields: &[(&str, JsValue)]) -> JsValue {
    let object = Object::new();
    for (name, value) in fields {
        // Setting a field of a new plain object cannot fail.
        let _ = Reflect::set(&object, &(*name).into(), value);
    }
    object.into()
}

/// A `StorageResult`. Errors a provider would throw reject the promise.
fn envelope(result: Result<JsValue>) -> std::result::Result<JsValue, JsValue> {
    let error = match result {
        Ok(value) => return Ok(object(&[("ok", true.into()), ("value", value)])),
        Err(error) => error,
    };
    let error = match error {
        Error::InvalidPath(path) => {
            object(&[("code", "invalid-path".into()), ("path", path.into())])
        }
        Error::NotFound(path) => object(&[("code", "not-found".into()), ("path", path.into())]),
        Error::Conflict { path, actual } => {
            conflict(path, actual.map_or(JsValue::NULL, Into::into))
        }
        Error::DirectoryNotEmpty(path) => conflict(path, JsValue::NULL),
        Error::PermissionLost => object(&[("code", "permission-lost".into())]),
        error => return Err(js_sys::Error::new(&error.to_string()).into()),
    };
    Ok(object(&[("ok", false.into()), ("error", error)]))
}

fn conflict(path: String, actual: JsValue) -> JsValue {
    object(&[
        ("code", "conflict".into()),
        ("path", path.into()),
        ("actualVersionTag", actual),
    ])
}

/// A panic, to test that the caller recovers.
#[wasm_bindgen]
pub fn trap() {
    panic!("trap requested by a test");
}

#[wasm_bindgen]
pub struct StorageBridge {
    storage: JsStorage,
}

#[wasm_bindgen]
impl StorageBridge {
    #[wasm_bindgen(constructor)]
    pub fn new(provider: Object) -> Self {
        Self {
            storage: JsStorage::new(provider),
        }
    }

    pub fn list(&self) -> Promise {
        let storage = self.storage.clone();
        future_to_promise(async move {
            envelope(storage.list().await.map(|entries| {
                entries
                    .into_iter()
                    .filter_map(|entry| match entry {
                        Entry::File { path, size, tag } => Some(object(&[
                            ("kind", "file".into()),
                            ("path", path.into()),
                            ("size", (size as f64).into()),
                            ("versionTag", tag.into()),
                        ])),
                        Entry::Directory { path } => Some(object(&[
                            ("kind", "directory".into()),
                            ("path", path.into()),
                        ])),
                        Entry::Skipped { .. } => None,
                    })
                    .collect::<Array>()
                    .into()
            }))
        })
    }

    pub fn read(&self, path: String) -> Promise {
        let storage = self.storage.clone();
        future_to_promise(async move {
            envelope(storage.read(&path).await.map(|file| {
                object(&[
                    ("bytes", Uint8Array::from(file.bytes.as_slice()).into()),
                    ("versionTag", file.tag.into()),
                ])
            }))
        })
    }

    /// `expected` is `undefined`, `null` or a tag, as in `StorageProvider`.
    pub fn write(&self, path: String, bytes: Vec<u8>, expected: JsValue) -> Promise {
        let storage = self.storage.clone();
        future_to_promise(async move {
            let tag = expected.as_string();
            let expected = match &tag {
                Some(tag) => Expected::Tag(tag),
                None if expected.is_null() => Expected::Absent,
                None => Expected::Any,
            };
            envelope(storage.write(&path, &bytes, expected).await.map(Into::into))
        })
    }

    pub fn delete(&self, path: String, expected: Option<String>) -> Promise {
        let storage = self.storage.clone();
        future_to_promise(async move {
            let result = storage.delete(&path, expected.as_deref()).await;
            envelope(result.map(|()| JsValue::UNDEFINED))
        })
    }

    pub fn mkdir(&self, path: String) -> Promise {
        let storage = self.storage.clone();
        future_to_promise(async move {
            envelope(storage.mkdir(&path).await.map(|()| JsValue::UNDEFINED))
        })
    }

    #[wasm_bindgen(js_name = deleteDirectory)]
    pub fn delete_directory(&self, path: String) -> Promise {
        let storage = self.storage.clone();
        future_to_promise(async move {
            let result = storage.delete_directory(&path).await;
            envelope(result.map(|()| JsValue::UNDEFINED))
        })
    }

    /// filekit's polling watch. Resolves to a `StorageResult<StorageWatch>`.
    pub fn watch(&self) -> Promise {
        let storage = self.storage.clone();
        future_to_promise(async move {
            envelope(storage.watch().await.map(|watch| {
                StorageWatch {
                    watch: Rc::new(RefCell::new(Some(watch))),
                }
                .into()
            }))
        })
    }
}

#[wasm_bindgen]
pub struct StorageWatch {
    /// Empty while a poll runs.
    watch: Rc<RefCell<Option<Watch<JsStorage>>>>,
}

#[wasm_bindgen]
impl StorageWatch {
    /// The changes since the last poll; none while another poll still runs.
    pub fn poll(&self) -> Promise {
        let slot = Rc::clone(&self.watch);
        future_to_promise(async move {
            let Some(mut watch) = slot.borrow_mut().take() else {
                return envelope(Ok(Array::new().into()));
            };
            let events = watch.poll().await;
            *slot.borrow_mut() = Some(watch);
            envelope(events.map(|events| events.into_iter().map(event).collect::<Array>().into()))
        })
    }
}

fn event(event: Event) -> JsValue {
    let (kind, path, tag) = match event {
        Event::Created { path, tag } => ("created", path, Some(tag)),
        Event::Changed { path, tag } => ("changed", path, Some(tag)),
        Event::Deleted { path } => ("deleted", path, None),
    };
    let mut fields = vec![("type", kind.into()), ("path", path.into())];
    if let Some(tag) = tag {
        fields.push(("versionTag", tag.into()));
    }
    object(&fields)
}
