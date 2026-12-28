//! HTTP on the loopback interface, and who may use it. Every request must name
//! this server in `Host`, which stops DNS rebinding. API requests must also
//! come from this server's own page and carry the token. No CORS header is
//! ever sent, so other origins cannot read an answer.
use super::api;
use super::assets::Assets;
use super::core_api;
use super::handoff::Handoff;
use filekit::Folder;
use http_body_util::{BodyExt, Full, Limited};
use hyper::body::{Body, Bytes, Incoming};
use hyper::header::{self, HeaderMap, HeaderName, HeaderValue};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use std::convert::Infallible;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;
use tokio::net::TcpListener;

/// Everything comes from this server: no remote script, font, image or call.
const POLICY: &str = "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; \
style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; \
connect-src 'self' data: blob:; worker-src 'self' blob:; frame-src 'self' blob:; \
object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

pub type Answer = Response<Full<Bytes>>;

/// What one run of the server hands out.
pub struct Keys {
    /// The token in the printed address. It only buys the session token, once.
    pub bootstrap: String,
    /// The token of the API, given to the first page that asks with `bootstrap`.
    pub session: String,
    /// The folder's identity, see `identity`.
    pub folder: String,
}

/// The page that carries the bootstrap token, while it is of use.
pub type HandoffSlot = Arc<Mutex<Option<Handoff>>>;

pub struct Server {
    host: String,
    origin: String,
    /// The `Authorization` value of the unused bootstrap token.
    bootstrap: Mutex<Option<String>>,
    session: String,
    authorization: String,
    identity: String,
    folder: Folder,
    assets: Assets,
    handoff: HandoffSlot,
    core: Arc<core_api::Core>,
}

impl Server {
    pub fn new(
        port: u16,
        keys: Keys,
        folder: Folder,
        assets: Assets,
        handoff: HandoffSlot,
    ) -> Arc<Self> {
        let host = format!("127.0.0.1:{port}");
        Arc::new(Self {
            origin: format!("http://{host}"),
            bootstrap: Mutex::new(Some(format!("Bearer {}", keys.bootstrap))),
            authorization: format!("Bearer {}", keys.session),
            session: keys.session,
            identity: keys.folder,
            host,
            folder,
            assets,
            handoff,
            core: Arc::new(core_api::Core::new()),
        })
    }

    /// Serve connections until the caller drops this future.
    pub async fn accept(self: Arc<Self>, listener: TcpListener) {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                // Such as too many open files: wait instead of spinning.
                tokio::time::sleep(Duration::from_millis(100)).await;
                continue;
            };
            let server = self.clone();
            tokio::spawn(async move {
                let service = service_fn(move |request| {
                    let server = server.clone();
                    async move { Ok::<_, Infallible>(server.answer(request).await) }
                });
                // A broken connection concerns only its own client.
                let _ = http1::Builder::new()
                    .timer(TokioTimer::new())
                    .header_read_timeout(Duration::from_secs(30))
                    .serve_connection(TokioIo::new(stream), service)
                    .await;
            });
        }
    }

    async fn answer(&self, request: Request<Incoming>) -> Answer {
        if !only(request.headers(), header::HOST, &self.host) {
            return status(StatusCode::FORBIDDEN);
        }
        if !request.uri().path().starts_with("/api/") {
            return self.page(request.method(), request.uri().path());
        }
        let given = match self.page_token(request.method(), request.headers()) {
            Ok(given) => given,
            Err(refused) => return status(refused),
        };
        if request.uri().path() == "/api/session" {
            return self.start_session(given);
        }
        if !same(given, self.authorization.as_bytes()) {
            return status(StatusCode::UNAUTHORIZED);
        }
        let (parts, body) = request.into_parts();
        let path = parts.uri.path();
        let core_request = path.starts_with("/api/core/") || path == "/api/engine/run";
        let too_large = || {
            if core_request {
                core_api::too_large()
            } else {
                api::too_large("The file")
            }
        };
        if body.size_hint().lower() > api::MAX_FILE as u64 {
            return too_large();
        }
        let Ok(body) = Limited::new(body, api::MAX_FILE).collect().await else {
            return too_large();
        };
        if path.starts_with("/api/core/") {
            return core_api::answer(self.core.clone(), path, body.to_bytes()).await;
        }
        if path == "/api/engine/run" {
            return core_api::engine_run(self.core.clone(), body.to_bytes()).await;
        }
        api::answer(
            self.folder.clone(),
            path,
            parts.uri.query().unwrap_or_default(),
            body.to_bytes(),
        )
        .await
    }

    /// Every operation is a POST, so browsers always send `Origin` with it.
    /// Returns the `Authorization` value, empty without one.
    fn page_token<'a>(
        &self,
        method: &Method,
        headers: &'a HeaderMap,
    ) -> Result<&'a [u8], StatusCode> {
        if method != Method::POST {
            return Err(StatusCode::METHOD_NOT_ALLOWED);
        }
        if !only(headers, header::ORIGIN, &self.origin) {
            return Err(StatusCode::FORBIDDEN);
        }
        Ok(headers
            .get(header::AUTHORIZATION)
            .map_or(&[], HeaderValue::as_bytes))
    }

    /// Trades the unused bootstrap token for the session token, or confirms
    /// a session token a tab already has. Both learn which folder this is.
    fn start_session(&self, given: &[u8]) -> Answer {
        if !same(given, self.authorization.as_bytes()) {
            let mut bootstrap = self
                .bootstrap
                .lock()
                .unwrap_or_else(PoisonError::into_inner);
            if !bootstrap
                .as_deref()
                .is_some_and(|expected| same(given, expected.as_bytes()))
            {
                return status(StatusCode::UNAUTHORIZED);
            }
            *bootstrap = None;
            self.handoff
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .take();
        }
        let session = serde_json::json!({"token": self.session, "folder": self.identity});
        reply(
            StatusCode::OK,
            "application/json",
            session.to_string().into(),
        )
    }

    fn page(&self, method: &Method, path: &str) -> Answer {
        if method != Method::GET && method != Method::HEAD {
            return status(StatusCode::METHOD_NOT_ALLOWED);
        }
        let Some(asset) = self.assets.get(path) else {
            return status(StatusCode::NOT_FOUND);
        };
        let bytes = match &asset.bytes {
            std::borrow::Cow::Borrowed(bytes) => Bytes::from_static(bytes),
            std::borrow::Cow::Owned(bytes) => Bytes::copy_from_slice(bytes),
        };
        let mut answer = reply(StatusCode::OK, asset.content_type, bytes);
        let headers = answer.headers_mut();
        headers.insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(POLICY),
        );
        if asset.gzipped {
            headers.insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
        }
        answer
    }
}

/// The header is there exactly once, with exactly this value.
fn only(headers: &HeaderMap, name: HeaderName, expected: &str) -> bool {
    let mut values = headers.get_all(name).iter();
    values
        .next()
        .is_some_and(|v| v.as_bytes() == expected.as_bytes())
        && values.next().is_none()
}

/// Compare without stopping at the first difference.
fn same(given: &[u8], expected: &[u8]) -> bool {
    given.len() == expected.len()
        && given
            .iter()
            .zip(expected)
            .fold(0, |difference, (a, b)| difference | (a ^ b))
            == 0
}

pub fn reply(status: StatusCode, content_type: &'static str, body: Bytes) -> Answer {
    let mut answer = Response::new(Full::new(body));
    *answer.status_mut() = status;
    let headers = answer.headers_mut();
    for (name, value) in [
        (header::CONTENT_TYPE, content_type),
        (header::CACHE_CONTROL, "no-store"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::REFERRER_POLICY, "same-origin"),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    answer
}

pub fn status(status: StatusCode) -> Answer {
    reply(status, "text/plain; charset=utf-8", Bytes::new())
}
