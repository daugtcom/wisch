//! `wisch ui` as a running program: what it serves and whom it refuses.
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::time::{Duration, Instant};

struct Ui {
    child: Option<Child>,
    host: String,
    /// The token in the printed address.
    bootstrap: String,
    /// The API token it was traded for, and the folder's identity.
    token: String,
    folder: String,
    url: String,
    dir: Option<tempfile::TempDir>,
}

impl Ui {
    fn start(arguments: &[&str]) -> Self {
        Self::start_with(&[&["--no-open"], arguments].concat(), |_, _| ())
    }

    /// `configure` may change the program's input or environment.
    fn start_with(arguments: &[&str], configure: impl FnOnce(&Path, &mut Command)) -> Self {
        let mut ui = Self::launch(tempfile::tempdir().unwrap(), "docs", arguments, configure);
        let (status, answer) = ui.session(&ui.bootstrap);
        assert_eq!(status, 200, "{answer}");
        ui.token = field(&answer, "token");
        ui.folder = field(&answer, "folder");
        ui
    }

    /// Serve `dir/name` without trading the printed token.
    fn launch(
        dir: tempfile::TempDir,
        name: &str,
        arguments: &[&str],
        configure: impl FnOnce(&Path, &mut Command),
    ) -> Self {
        let workspace = dir.path().join(name);
        fs::create_dir_all(&workspace).unwrap();
        fs::write(workspace.join("letter one.md"), "# Hello\n").unwrap();
        fs::write(dir.path().join("secret"), "outside").unwrap();
        let web = dir.path().join("web");
        fs::create_dir_all(web.join("assets")).unwrap();
        fs::write(web.join("_shell.html"), "<p>shell</p>").unwrap();
        fs::write(web.join("assets/app.js"), "app()").unwrap();
        let mut command = Command::new(env!("CARGO_BIN_EXE_wisch"));
        command
            .args(["ui", "--assets"])
            .arg(&web)
            .args(arguments)
            .current_dir(&workspace)
            .env("HOME", dir.path())
            .env("XDG_STATE_HOME", dir.path().join("state"))
            .env("LOCALAPPDATA", dir.path().join("state"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        configure(dir.path(), &mut command);
        let mut child = command.spawn().unwrap();
        let mut url = String::new();
        BufReader::new(child.stdout.take().unwrap())
            .read_line(&mut url)
            .unwrap();
        let url = url.trim().to_owned();
        let (page, token) = url.split_once("#token=").unwrap();
        let host = page.strip_prefix("http://").unwrap();
        let host = host.split('/').next().unwrap().to_owned();
        Self {
            child: Some(child),
            host,
            bootstrap: token.into(),
            token: String::new(),
            folder: String::new(),
            url,
            dir: Some(dir),
        }
    }

    /// Stop the server and keep its folders for another run.
    fn stop(mut self) -> tempfile::TempDir {
        self.kill();
        self.dir.take().unwrap()
    }

    fn kill(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn child(&mut self) -> &mut Child {
        self.child.as_mut().unwrap()
    }

    fn path(&self) -> &Path {
        self.dir.as_ref().unwrap().path()
    }

    /// Ask for a session, as the page does when it loads.
    fn session(&self, token: &str) -> (u16, String) {
        let origin = format!("http://{}", self.host);
        let bearer = format!("Bearer {token}");
        let headers = [
            ("Host", self.host.as_str()),
            ("Origin", &origin),
            ("Authorization", &bearer),
        ];
        self.send("POST /api/session", &headers, "")
    }

    fn workspace(&self) -> std::path::PathBuf {
        self.path().join("docs")
    }

    fn send(&self, line: &str, headers: &[(&str, &str)], body: &str) -> (u16, String) {
        let mut stream = TcpStream::connect(&self.host).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(10)))
            .unwrap();
        let mut request = format!("{line} HTTP/1.1\r\nConnection: close\r\n");
        for (name, value) in headers {
            request.push_str(&format!("{name}: {value}\r\n"));
        }
        request.push_str(&format!("Content-Length: {}\r\n\r\n{body}", body.len()));
        stream.write_all(request.as_bytes()).unwrap();
        let mut answer = String::new();
        stream.read_to_string(&mut answer).unwrap();
        let status = answer[9..12].parse().unwrap();
        (status, answer)
    }

    /// An API call as the app's own page makes it.
    fn api(&self, call: &str, body: &str) -> (u16, String) {
        let origin = format!("http://{}", self.host);
        let bearer = format!("Bearer {}", self.token);
        let headers = [
            ("Host", self.host.as_str()),
            ("Origin", &origin),
            ("Authorization", &bearer),
        ];
        self.send(&format!("POST /api/{call}"), &headers, body)
    }

    fn wait(&mut self) -> ExitStatus {
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            if let Some(status) = self.child().try_wait().unwrap() {
                return status;
            }
            assert!(Instant::now() < deadline, "the server did not stop");
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

impl Drop for Ui {
    fn drop(&mut self) {
        self.kill();
    }
}

/// A string field of a flat JSON answer.
fn field(answer: &str, name: &str) -> String {
    let after = answer.split_once(&format!("\"{name}\":\"")).unwrap().1;
    after.split('"').next().unwrap().into()
}

fn exists(path: &Path) -> bool {
    path.symlink_metadata().is_ok()
}

#[test]
fn prints_a_loopback_address_with_a_fresh_token() {
    let first = Ui::start(&["letter one.md"]);
    let second = Ui::start(&[]);
    assert!(first.url.starts_with("http://127.0.0.1:"));
    assert!(first.url.contains("/edit?doc=letter+one.md#token="));
    assert!(second.url.contains("/edit#token="));
    assert_eq!(first.token.len(), 64);
    assert_ne!(first.token, second.token);
}

#[test]
fn serves_the_app_without_cross_origin_headers() {
    let ui = Ui::start(&[]);
    let host = [("Host", ui.host.as_str())];
    for path in ["/", "/edit?doc=a.md", "/settings"] {
        let (status, answer) = ui.send(&format!("GET {path}"), &host, "");
        assert_eq!(status, 200, "{answer}");
        assert!(answer.ends_with("<p>shell</p>"));
        assert!(answer.to_lowercase().contains("content-security-policy"));
        assert!(!answer.to_lowercase().contains("access-control-"));
    }
    assert!(
        ui.send("GET /assets/app.js", &host, "")
            .1
            .ends_with("app()")
    );
    for path in [
        "/assets/missing",
        "/../secret.txt",
        "/assets/../_shell.html",
    ] {
        let (status, answer) = ui.send(&format!("GET {path}"), &host, "");
        assert_eq!(status, 404, "{answer}");
    }
}

#[test]
fn refuses_foreign_hosts_origins_and_missing_tokens() {
    let ui = Ui::start(&[]);
    let host = ui.host.as_str();
    let origin = format!("http://{host}");
    let bearer = format!("Bearer {}", ui.token);
    let port = host.rsplit(':').next().unwrap();
    let localhost = format!("localhost:{port}");
    let rebound = format!("evil.example:{port}");
    let write = "POST /api/write?path=new.md";

    for foreign in [localhost.as_str(), &rebound, "127.0.0.1"] {
        let headers = [
            ("Host", foreign),
            ("Origin", &origin),
            ("Authorization", &bearer),
        ];
        assert_eq!(ui.send(write, &headers, "x").0, 403, "{foreign}");
        assert_eq!(ui.send("GET /", &[("Host", foreign)], "").0, 403);
    }
    assert_eq!(ui.send("GET /", &[], "").0, 403);
    let twice = [("Host", host), ("Host", "evil.example")];
    assert_eq!(ui.send("GET /", &twice, "").0, 403);

    for foreign in [
        "http://evil.example",
        "https://wisch.daugt.com",
        "null",
        &format!("{origin}/"),
    ] {
        let headers = [
            ("Host", host),
            ("Origin", foreign),
            ("Authorization", &bearer),
        ];
        assert_eq!(ui.send(write, &headers, "x").0, 403, "{foreign}");
    }
    let without_origin = [("Host", host), ("Authorization", bearer.as_str())];
    assert_eq!(ui.send(write, &without_origin, "x").0, 403);

    let without_token = [("Host", host), ("Origin", origin.as_str())];
    assert_eq!(ui.send(write, &without_token, "x").0, 401);
    for wrong in [
        "Bearer ",
        ui.token.as_str(),
        &format!("Bearer {}", "0".repeat(64)),
    ] {
        let headers = [
            ("Host", host),
            ("Origin", &origin),
            ("Authorization", wrong),
        ];
        assert_eq!(ui.send(write, &headers, "x").0, 401, "{wrong}");
    }

    let headers = [
        ("Host", host),
        ("Origin", origin.as_str()),
        ("Authorization", &bearer),
    ];
    for method in ["GET /api/list", "OPTIONS /api/list"] {
        let (status, answer) = ui.send(method, &headers, "");
        assert_eq!(status, 405);
        assert!(!answer.to_lowercase().contains("access-control-"));
    }
    assert!(!exists(&ui.workspace().join("new.md")));
}

#[test]
fn works_on_the_folder_and_never_outside_it() {
    let ui = Ui::start(&[]);
    let (status, answer) = ui.api("write?path=notes/a.md&absent=", "text");
    assert_eq!(status, 200, "{answer}");
    assert_eq!(
        fs::read_to_string(ui.workspace().join("notes/a.md")).unwrap(),
        "text"
    );
    assert!(ui.api("read?path=notes/a.md", "").1.ends_with("text"));
    assert!(
        ui.api("write?path=notes/a.md&absent=", "other")
            .1
            .contains("\"conflict\"")
    );

    for path in ["../secret", "%2E%2E%2Fsecret", "/etc/passwd", ""] {
        for operation in ["read", "write", "delete", "mkdir", "rmdir"] {
            let (status, answer) = ui.api(&format!("{operation}?path={path}"), "x");
            assert_eq!(status, 422, "{operation} {path}: {answer}");
            assert!(answer.contains("invalid-path"));
        }
    }
    assert_eq!(
        fs::read_to_string(ui.path().join("secret")).unwrap(),
        "outside"
    );
    assert_eq!(ui.api("unknown", "").0, 404);
}

#[cfg(unix)]
#[test]
fn does_not_follow_links_out_of_the_folder() {
    let ui = Ui::start(&[]);
    std::os::unix::fs::symlink(ui.path(), ui.workspace().join("up")).unwrap();
    std::os::unix::fs::symlink("../secret", ui.workspace().join("link.md")).unwrap();
    for path in ["up/secret", "link.md"] {
        let (status, answer) = ui.api(&format!("read?path={path}"), "");
        assert_eq!(status, 422, "{answer}");
        assert!(!answer.contains("outside"));
    }
    assert!(!ui.api("list", "").1.contains("link.md"));
}

#[test]
fn stops_when_its_input_ends() {
    let mut ui = Ui::start(&[]);
    drop(ui.child().stdin.take());
    assert!(ui.wait().success());
    assert!(TcpStream::connect(&ui.host).is_err());
}

#[cfg(unix)]
#[test]
fn stops_on_ctrl_c() {
    let mut ui = Ui::start(&[]);
    // A request first, so the server is surely waiting for signals.
    assert_eq!(ui.api("list", "").0, 200);
    let interrupt = Command::new("kill")
        .args(["-INT", &ui.child().id().to_string()])
        .status()
        .unwrap();
    assert!(interrupt.success());
    assert!(ui.wait().success());
    assert!(TcpStream::connect(&ui.host).is_err());
}

/// An `open` and `xdg-open` that note their argument and then take their time.
#[cfg(unix)]
fn stub_opener(dir: &Path, command: &mut Command) {
    use std::os::unix::fs::PermissionsExt;
    let bin = dir.join("bin");
    fs::create_dir_all(&bin).unwrap();
    for name in ["open", "xdg-open"] {
        let out = dir.display();
        let script = format!(
            "#!/bin/sh\nprintf %s \"$*\" > '{out}/args' && mv '{out}/args' '{out}/opened'\nexec sleep 30\n"
        );
        fs::write(bin.join(name), script).unwrap();
        fs::set_permissions(bin.join(name), fs::Permissions::from_mode(0o755)).unwrap();
    }
    let path = std::env::var("PATH").unwrap();
    command.env("PATH", format!("{}:{path}", bin.display()));
}

/// What the stub opener was given.
#[cfg(unix)]
fn opened(dir: &Path) -> String {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        if let Ok(argument) = fs::read_to_string(dir.join("opened")) {
            return argument;
        }
        assert!(Instant::now() < deadline, "the opener did not run");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// Opening a browser can take as long as the browser runs.
#[cfg(unix)]
#[test]
fn answers_while_the_browser_opener_runs() {
    let mut ui = Ui::start_with(&[], stub_opener);
    opened(ui.path());
    let host = [("Host", ui.host.as_str())];
    assert_eq!(ui.send("GET /", &host, "").0, 200);
    drop(ui.child().stdin.take());
    assert!(ui.wait().success());
}

/// Started from a desktop entry or with `</dev/null`, input has ended before
/// the server started: that is no request to stop.
#[cfg(unix)]
#[test]
fn keeps_serving_when_there_is_no_input() {
    let mut ui = Ui::start_with(&["--no-open"], |_, command| {
        command.stdin(Stdio::null());
    });
    std::thread::sleep(Duration::from_millis(500));
    assert!(
        ui.child().try_wait().unwrap().is_none(),
        "the server stopped"
    );
    assert_eq!(ui.send("GET /", &[("Host", ui.host.as_str())], "").0, 200);
}

#[test]
fn trades_the_printed_token_only_once() {
    let ui = Ui::launch(
        tempfile::tempdir().unwrap(),
        "docs",
        &["--no-open"],
        |_, _| (),
    );
    // The printed token is no API token.
    let origin = format!("http://{}", ui.host);
    let printed = format!("Bearer {}", ui.bootstrap);
    let headers = [
        ("Host", ui.host.as_str()),
        ("Origin", &origin),
        ("Authorization", &printed),
    ];
    assert_eq!(ui.send("POST /api/list", &headers, "").0, 401);
    assert_eq!(ui.session("wrong").0, 401);

    let (status, answer) = ui.session(&ui.bootstrap);
    assert_eq!(status, 200, "{answer}");
    let token = field(&answer, "token");
    assert_ne!(token, ui.bootstrap);
    // Replayed, such as from a process list.
    assert_eq!(ui.session(&ui.bootstrap).0, 401);
    assert_eq!(ui.send("POST /api/list", &headers, "").0, 401);
    // A reloading tab keeps its access.
    assert_eq!(ui.session(&token).0, 200);
}

#[test]
fn names_each_folder_the_same_across_runs() {
    let first = Ui::start(&[]);
    let a = first.folder.clone();
    let dir = first.stop();
    let other = Ui::launch(dir, "other", &["--no-open"], |_, _| ());
    let b = field(&other.session(&other.bootstrap).1, "folder");
    let dir = other.stop();
    let again = Ui::launch(dir, "docs", &["--no-open"], |_, _| ());
    assert_eq!(field(&again.session(&again.bootstrap).1, "folder"), a);
    assert_ne!(a, b);
    // Another folder put at the same path is another folder.
    let dir = again.stop();
    fs::rename(dir.path().join("docs"), dir.path().join("moved")).unwrap();
    let replaced = Ui::launch(dir, "docs", &["--no-open"], |_, _| ());
    let c = field(&replaced.session(&replaced.bootstrap).1, "folder");
    assert_ne!(c, a);
    let dir = replaced.stop();
    fs::remove_dir_all(dir.path().join("docs")).unwrap();
    let recreated = Ui::launch(dir, "docs", &["--no-open"], |_, _| ());
    let d = field(&recreated.session(&recreated.bootstrap).1, "folder");
    assert_ne!(d, c);
    assert_ne!(d, a);
}

#[test]
fn says_that_a_file_is_too_large() {
    let ui = Ui::start(&[]);
    let file = fs::File::create(ui.workspace().join("scan.pdf")).unwrap();
    file.set_len(64 * 1024 * 1024 + 1).unwrap();
    let (status, answer) = ui.api("read?path=scan.pdf", "");
    assert_eq!(status, 413, "{answer}");
    assert!(answer.contains("scan.pdf is larger than 64 MiB"));
}

/// Other users of this computer can read process arguments, so the token must
/// reach the browser through a file that only this user can read.
#[cfg(unix)]
#[test]
fn keeps_the_token_out_of_the_opener_arguments() {
    let mut ui = Ui::start_with(&[], stub_opener);
    let argument = opened(ui.path());
    assert!(!argument.contains(&ui.bootstrap), "{argument}");
    assert!(!argument.contains("token"), "{argument}");
    ui.kill();
}

#[cfg(unix)]
#[test]
fn hands_the_address_over_in_a_private_file_until_it_is_used() {
    use std::os::unix::fs::PermissionsExt;
    let ui = Ui::launch(tempfile::tempdir().unwrap(), "docs", &[], stub_opener);
    let argument = opened(ui.path());
    let file = std::path::PathBuf::from(
        argument
            .strip_prefix("file://")
            .expect("a file URL")
            .replace("%20", " "),
    );
    assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o600);
    assert!(!file.starts_with(ui.workspace()));
    assert!(fs::read_to_string(&file).unwrap().contains(&ui.url));
    assert_eq!(ui.session(&ui.bootstrap).0, 200);
    assert!(!exists(&file), "the used address is still on disk");

    // Unused, it goes when the server stops.
    let dir = ui.stop();
    fs::remove_file(dir.path().join("opened")).unwrap();
    let mut ui = Ui::launch(dir, "docs", &[], stub_opener);
    let argument = opened(ui.path());
    let file = std::path::PathBuf::from(argument[7..].replace("%20", " "));
    assert!(exists(&file));
    drop(ui.child().stdin.take());
    assert!(ui.wait().success());
    assert!(!exists(&file));
}
