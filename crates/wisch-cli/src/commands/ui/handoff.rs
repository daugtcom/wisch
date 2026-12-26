//! How the address reaches the browser. Other users of a computer can read
//! process arguments, and could redeem a token seen there before the browser
//! does. So the opener is given a page that only this user can read, which
//! forwards to the address. It is removed once the token is used, or when the
//! server stops.
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

pub struct Handoff(PathBuf);

impl Handoff {
    /// Write the page in `dir`, the private state folder.
    pub fn write(dir: &Path, port: u16, address: &str) -> io::Result<Self> {
        let path = dir.join(format!("ui-{port}.html"));
        // Left by a run that was killed.
        match fs::remove_file(&path) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => (),
        }
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options.open(&path)?;
        let handoff = Self(path);
        // The address is percent-encoded, so it needs no HTML escaping.
        write!(
            file,
            "<!doctype html><meta charset=\"utf-8\"><title>Wisch</title>\
             <meta http-equiv=\"refresh\" content=\"0;url={address}\">\
             <p><a href=\"{address}\">Open Wisch</a></p>"
        )?;
        Ok(handoff)
    }

    /// The page as a `file:` address, which openers take without quoting.
    pub fn url(&self) -> String {
        file_url(&self.0.to_string_lossy())
    }
}

impl Drop for Handoff {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn file_url(path: &str) -> String {
    let path = if cfg!(windows) {
        format!("/{}", path.replace('\\', "/"))
    } else {
        path.to_owned()
    };
    let mut url = String::from("file://");
    for byte in path.bytes() {
        if byte.is_ascii_alphanumeric() || b"/:._-~".contains(&byte) {
            url.push(char::from(byte));
        } else {
            url.push_str(&format!("%{byte:02X}"));
        }
    }
    url
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_the_path() {
        let url = file_url("/a b/ü#?.html");
        assert!(url.ends_with("/a%20b/%C3%BC%23%3F.html"), "{url}");
    }

    #[test]
    fn replaces_a_left_over_page_and_removes_its_own() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ui-7.html");
        fs::write(&path, "old").unwrap();
        let handoff = Handoff::write(dir.path(), 7, "http://127.0.0.1:7/edit#token=x").unwrap();
        let page = fs::read_to_string(&path).unwrap();
        assert!(page.contains("url=http://127.0.0.1:7/edit#token=x\""));
        drop(handoff);
        assert!(!path.exists());
    }
}
