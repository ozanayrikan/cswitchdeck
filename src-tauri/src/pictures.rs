//! Pasted pictures and dropped files, kept as temporary files so that a message can name them.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

fn extension(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0x89, b'P', b'N', b'G', ..] => Some("png"),
        [0xff, 0xd8, 0xff, ..] => Some("jpg"),
        [b'G', b'I', b'F', b'8', ..] => Some("gif"),
        [
            b'R',
            b'I',
            b'F',
            b'F',
            _,
            _,
            _,
            _,
            b'W',
            b'E',
            b'B',
            b'P',
            ..,
        ] => Some("webp"),
        _ => None,
    }
}

/// A new folder that only this user can enter, as others may write to `temp` too.
/// The page knows the inner one by its name, see `pictures.ts`.
fn private_folder(temp: &Path) -> std::io::Result<PathBuf> {
    let outer = temp.join(format!("cswitchdeck-{}", uuid::Uuid::new_v4()));
    let builder = fs::DirBuilder::new();
    #[cfg(unix)]
    let builder = {
        let mut builder = builder;
        std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
        builder
    };
    builder.create(&outer)?;
    let folder = outer.join("shiftdeck");
    builder.create(&folder)?;
    Ok(folder)
}

/// The page knows these files by their name, see `pictures.ts`.
pub fn save(temp: &Path, bytes: &[u8]) -> Result<PathBuf, String> {
    let extension = extension(bytes).ok_or("Bu görsel türü desteklenmiyor.")?;
    let failed = |e: std::io::Error| format!("Görsel kaydedilemedi: {e}");
    let folder = private_folder(temp).map_err(failed)?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH);
    let nanos = now.map_err(|e| e.to_string())?.as_nanos();
    let path = folder.join(format!("picture-{nanos}.{extension}"));
    write_new(&path, bytes).map_err(failed)?;
    Ok(path)
}

fn write_new(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)?.write_all(bytes)
}

/// Keeps a copy of a dropped file whose place is not known, under its own name.
/// `body` is that name, a zero byte and the content.
pub fn save_file(temp: &Path, body: &[u8]) -> Result<PathBuf, String> {
    let unreadable = "Dosya okunamadı.";
    let end = body.iter().position(|byte| *byte == 0).ok_or(unreadable)?;
    let name = std::str::from_utf8(&body[..end]).map_err(|_| unreadable)?;
    // Only a plain name, so that the file cannot land elsewhere.
    if name.contains(['/', '\\']) || Path::new(name).file_name() != Some(name.as_ref()) {
        return Err(unreadable.into());
    }
    // These would end the mention of the file in the message early.
    if name.contains(|c: char| c == '"' || c.is_control()) {
        return Err(unreadable.into());
    }
    let failed = |e: std::io::Error| format!("Dosya kaydedilemedi: {e}");
    let folder = private_folder(temp).map_err(failed)?;
    let path = folder.join(name);
    write_new(&path, &body[end + 1..]).map_err(failed)?;
    Ok(path)
}

/// Where the files are that are being dropped. The page itself is not told, and
/// Tauri's own handler would take the drags inside the page as well. Empty where
/// the system offers no such look.
#[cfg(target_os = "macos")]
pub fn dropped_paths() -> Vec<PathBuf> {
    use objc2_app_kit::{NSPasteboard, NSPasteboardNameDrag};
    // SAFETY: a constant of AppKit, which is loaded in this process.
    let name = unsafe { NSPasteboardNameDrag };
    paths_on(&NSPasteboard::pasteboardWithName(name))
}

#[cfg(not(target_os = "macos"))]
pub fn dropped_paths() -> Vec<PathBuf> {
    Vec::new()
}

#[cfg(target_os = "macos")]
fn paths_on(board: &objc2_app_kit::NSPasteboard) -> Vec<PathBuf> {
    use objc2::ClassType;
    use objc2_foundation::{NSArray, NSURL};
    let classes = NSArray::from_slice(&[NSURL::class()]);
    // SAFETY: NSURL can be read from a pasteboard, and there are no options.
    let found = unsafe { board.readObjectsForClasses_options(&classes, None) };
    found
        .iter()
        .flatten()
        .filter_map(|item| item.downcast::<NSURL>().ok())
        .filter(|url| url.isFileURL())
        // A reference to a file by its number becomes its path.
        .filter_map(|url| url.filePathURL()?.path())
        .map(|path| PathBuf::from(path.to_string()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_pictures_only() {
        let temp = tempfile::tempdir().unwrap();
        let png = b"\x89PNG\r\n";
        let path = save(temp.path(), png).unwrap();
        assert_eq!(path.extension().unwrap(), "png");
        assert_eq!(fs::read(&path).unwrap(), png);
        assert_ne!(save(temp.path(), png).unwrap(), path);
        assert!(save(temp.path(), b"#!/bin/sh").is_err());
    }

    #[test]
    fn keeps_a_dropped_file_under_its_name() {
        let temp = tempfile::tempdir().unwrap();
        let body = "satış 1.csv\0a\0b".as_bytes();
        let path = save_file(temp.path(), body).unwrap();
        assert_eq!(path.file_name().unwrap(), "satış 1.csv");
        assert_eq!(fs::read(&path).unwrap(), b"a\0b");
        assert_ne!(save_file(temp.path(), body).unwrap(), path);
        for body in [
            "../a\0", "/a\0", "a\\b\0", "..\0", "\0", "a", "a\"b\0", "a\nb\0",
        ] {
            assert!(save_file(temp.path(), body.as_bytes()).is_err(), "{body}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn keeps_files_where_other_users_cannot_reach_them() {
        use std::os::unix::fs::PermissionsExt;
        let temp = tempfile::tempdir().unwrap();
        // Made by someone else before.
        fs::create_dir(temp.path().join("shiftdeck")).unwrap();
        let picture = save(temp.path(), b"\x89PNG\r\n").unwrap();
        let file = save_file(temp.path(), b"a\0b").unwrap();
        for path in [picture, file] {
            let inner = path.strip_prefix(temp.path()).unwrap();
            let outer = temp.path().join(inner.components().next().unwrap());
            assert_ne!(outer, temp.path().join("shiftdeck"));
            let mode = fs::metadata(outer).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o700);
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reads_the_places_of_dragged_files() {
        use objc2::runtime::ProtocolObject;
        use objc2_app_kit::NSPasteboard;
        use objc2_foundation::{NSArray, NSString, NSURL};
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("satış 1.csv");
        fs::write(&path, "").unwrap();
        // One of its own, so that the user's clipboard stays as it is.
        let board = NSPasteboard::pasteboardWithUniqueName();
        let file = NSURL::fileURLWithPath(&NSString::from_str(path.to_str().unwrap()));
        let page = NSURL::URLWithString(&NSString::from_str("https://example.com/a")).unwrap();
        board.clearContents();
        assert!(board.writeObjects(&NSArray::from_retained_slice(&[
            ProtocolObject::from_retained(file),
            ProtocolObject::from_retained(page),
        ])));
        let found = paths_on(&board);
        assert_eq!(found.len(), 1);
        assert_eq!(
            found[0].canonicalize().unwrap(),
            path.canonicalize().unwrap()
        );
    }
}
