//! Pasted pictures, kept as temporary files so that a message can name them.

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

/// The page knows these files by their name, see `pictures.ts`.
pub fn save(temp: &Path, bytes: &[u8]) -> Result<PathBuf, String> {
    let extension = extension(bytes).ok_or("Bu görsel türü desteklenmiyor.")?;
    let failed = |e: std::io::Error| format!("Görsel kaydedilemedi: {e}");
    let folder = temp.join("shiftdeck");
    fs::create_dir_all(&folder).map_err(failed)?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH);
    let nanos = now.map_err(|e| e.to_string())?.as_nanos();
    let path = folder.join(format!("picture-{nanos}.{extension}"));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&path).map_err(failed)?;
    file.write_all(bytes).map_err(failed)?;
    Ok(path)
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
}
