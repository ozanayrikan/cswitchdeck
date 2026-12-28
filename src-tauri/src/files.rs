//! Files that a conversation mentions: finding, previewing and opening them.

use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde::Serialize;

const TEXT_BYTES: u64 = 32 * 1024;
const TAIL_BYTES: u64 = 64 * 1024;
const IMAGE_BYTES: u64 = 20 * 1024 * 1024;
const IMAGES: [&str; 9] = [
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg", "avif",
];

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub path: PathBuf,
    pub size: u64,
    #[serde(flatten)]
    pub content: Content,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Content {
    Text {
        text: String,
        /// There is more in the file.
        cut: bool,
    },
    Image,
    Folder,
    Other,
}

/// Whether `name` leads to another computer or a device on Windows. Only asking
/// for such a file already sends the user's sign-in there.
fn is_remote(name: &str) -> bool {
    let mut start = name.chars();
    let mut slash = || matches!(start.next(), Some('/' | '\\'));
    slash() && (slash() || name[1..].starts_with("??"))
}

/// The file meant by `name`, seen from `folder`. A line number may follow.
pub fn locate(folder: &Path, name: &str) -> Option<PathBuf> {
    let candidate = |name: &str| {
        let own = Path::new(name).starts_with(folder);
        if !own && is_remote(name.strip_prefix("~/").unwrap_or(name)) {
            return None;
        }
        let path = match name.strip_prefix("~/") {
            Some(rest) => std::env::home_dir()?.join(rest),
            None => folder.join(name),
        };
        path.exists().then_some(path)
    };
    let mut name = name;
    loop {
        if let Some(path) = candidate(name) {
            return Some(path);
        }
        let (rest, line) = name.rsplit_once(':')?;
        if line.is_empty() || !line.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        name = rest;
    }
}

fn found(folder: &Path, name: &str) -> Result<PathBuf, String> {
    locate(folder, name).ok_or_else(|| format!("Dosya bulunamadı: {name}"))
}

fn extension(path: &Path) -> String {
    path.extension()
        .map(|extension| extension.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

pub fn preview(folder: &Path, name: &str) -> Result<Preview, String> {
    let path = found(folder, name)?;
    let failed = |e: std::io::Error| format!("Dosya okunamadı: {e}");
    let metadata = fs::metadata(&path).map_err(failed)?;
    let size = metadata.len();
    let content = if metadata.is_dir() {
        Content::Folder
    } else if !metadata.is_file() {
        // Reading a pipe or a device could wait forever.
        Content::Other
    } else if IMAGES.contains(&extension(&path).as_str()) && size <= IMAGE_BYTES {
        Content::Image
    } else {
        let mut bytes = Vec::new();
        File::open(&path)
            .and_then(|file| file.take(TEXT_BYTES).read_to_end(&mut bytes))
            .map_err(failed)?;
        if bytes.contains(&0) {
            Content::Other
        } else {
            Content::Text {
                text: String::from_utf8_lossy(&bytes).into_owned(),
                cut: size > TEXT_BYTES,
            }
        }
    };
    Ok(Preview {
        path,
        size,
        content,
    })
}

pub fn read_image(folder: &Path, name: &str) -> Result<Vec<u8>, String> {
    let shown = preview(folder, name)?;
    if shown.content != Content::Image {
        return Err("Bu dosya görsel değil.".into());
    }
    fs::read(shown.path).map_err(|e| format!("Dosya okunamadı: {e}"))
}

/// Where a command that is still running writes. Claude Code tells the path only
/// for those in the background, but keeps the others in the same place; `None`
/// when that is not so.
pub fn task_output(temp: &Path, session: &str, task: &str) -> Option<PathBuf> {
    let plain = |id: &str| id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    if !plain(session) || !plain(task) {
        return None;
    }
    let folders = |dir: &Path| fs::read_dir(dir).into_iter().flatten().flatten();
    folders(temp)
        .filter(|entry| entry.file_name().to_string_lossy().starts_with("claude"))
        .flat_map(|entry| folders(&entry.path()))
        .map(|project| {
            let tasks = project.path().join(session).join("tasks");
            tasks.join(format!("{task}.output"))
        })
        .find(|path| path.is_file())
}

/// Whether `path` is where Claude Code keeps the output of its tasks. The path can
/// come from what a command printed, so it may name anything.
fn is_task_output(temp: &Path, path: &Path) -> bool {
    let Some(folder) = path.parent() else {
        return false;
    };
    if is_remote(&path.to_string_lossy())
        || extension(path) != "output"
        || folder.file_name() != Some("tasks".as_ref())
    {
        return false;
    }
    // The file itself may be a link to the record of a subagent.
    let (Ok(folder), Ok(temp)) = (folder.canonicalize(), temp.canonicalize()) else {
        return false;
    };
    folder.strip_prefix(temp).is_ok_and(|inner| {
        let first = inner.components().next();
        first.is_some_and(|name| name.as_os_str().to_string_lossy().starts_with("claude"))
    }) && path.is_file()
}

/// The end of a task's output, which may still be growing.
pub fn tail(temp: &Path, path: &Path) -> Result<String, String> {
    if !is_task_output(temp, path) {
        return Err(format!("Dosya bulunamadı: {}", path.display()));
    }
    let read = || -> std::io::Result<Vec<u8>> {
        let mut file = File::open(path)?;
        let size = file.metadata()?.len();
        file.seek(SeekFrom::Start(size.saturating_sub(TAIL_BYTES)))?;
        let mut bytes = Vec::new();
        file.take(TAIL_BYTES).read_to_end(&mut bytes)?;
        Ok(bytes)
    };
    match read() {
        Ok(bytes) => Ok(String::from_utf8_lossy(&bytes).into_owned()),
        Err(e) => Err(format!("Çıktı okunamadı: {e}")),
    }
}

#[derive(Debug, PartialEq, Clone, Copy)]
enum Opening {
    /// With the system's program for it.
    Usual,
    /// As text, whatever the system would do with it.
    Editor,
    /// Only shown in its folder.
    Reveal,
}

/// The name comes from a conversation, so opening it must never run anything.
/// Only kinds known to be documents go to the system's program for them.
fn opening(path: &Path) -> std::io::Result<Opening> {
    const DOCUMENTS: [&str; 41] = [
        "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg", "avif", "heic", "tif", "tiff",
        "pdf", "txt", "md", "log", "csv", "tsv", "json", "yaml", "yml", "toml", "html", "htm",
        "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf", "mp3", "wav",
        "m4a", "mp4", "mov", "webm", "mkv",
    ];
    /// Windows would run some of these.
    const CODE: [&str; 24] = [
        "ts", "tsx", "js", "jsx", "mjs", "cjs", "css", "scss", "rs", "go", "java", "kt", "swift",
        "c", "h", "cc", "cpp", "hpp", "cs", "vue", "svelte", "sql", "xml", "lock",
    ];
    let metadata = fs::metadata(path)?;
    let extension = extension(path);
    if metadata.is_dir() {
        // On macOS programs are folders with an extension.
        return Ok(if extension.is_empty() {
            Opening::Usual
        } else {
            Opening::Reveal
        });
    }
    if DOCUMENTS.contains(&extension.as_str())
        || (!cfg!(windows) && CODE.contains(&extension.as_str()))
    {
        return Ok(Opening::Usual);
    }
    if !metadata.is_file() || cfg!(target_os = "linux") {
        return Ok(Opening::Reveal);
    }
    let mut start = Vec::new();
    File::open(path)?.take(TEXT_BYTES).read_to_end(&mut start)?;
    Ok(if start.contains(&0) {
        Opening::Reveal
    } else {
        Opening::Editor
    })
}

fn run(program: &str, args: &[&std::ffi::OsStr]) -> std::io::Result<bool> {
    let status = std::process::Command::new(program).args(args).status()?;
    // Explorer reports failure even when it worked.
    Ok(status.success() || cfg!(windows))
}

pub fn open(folder: &Path, name: &str) -> Result<(), String> {
    let failed = |e: std::io::Error| format!("Dosya açılamadı: {e}");
    // Without links, whose own names would hide what they lead to.
    let path = found(folder, name)?.canonicalize().map_err(failed)?;
    let how = opening(&path).map_err(failed)?;
    let file = path.as_os_str();
    let opened = if cfg!(target_os = "macos") {
        match how {
            // Nothing may be set up for a kind of code; it is text all the same.
            Opening::Usual => run("open", &[file])
                .and_then(|done| Ok(done || run("open", &["-t".as_ref(), file])?)),
            Opening::Editor => run("open", &["-t".as_ref(), file]),
            Opening::Reveal => run("open", &["-R".as_ref(), file]),
        }
    } else if cfg!(windows) {
        // Explorer does not know the long form that `canonicalize` gives.
        let text = path.to_string_lossy();
        let file = std::ffi::OsStr::new(text.strip_prefix(r"\\?\").unwrap_or(&text));
        match how {
            Opening::Usual => run("explorer", &[file]),
            Opening::Editor => run("notepad", &[file]),
            Opening::Reveal => run("explorer", &["/select,".as_ref(), file]),
        }
    } else {
        match how {
            Opening::Usual => run("xdg-open", &[file]),
            _ => run("xdg-open", &[path.parent().unwrap_or(&path).as_os_str()]),
        }
    };
    if opened.map_err(failed)? {
        Ok(())
    } else {
        Err(format!("Dosya açılamadı: {}", path.display()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> tempfile::TempDir {
        let folder = tempfile::tempdir().unwrap();
        fs::create_dir(folder.path().join("src")).unwrap();
        fs::write(folder.path().join("src/a.rs"), "fn a() {}").unwrap();
        fs::write(folder.path().join("b.png"), [0, 1]).unwrap();
        fs::write(folder.path().join("c.bin"), [0, 1]).unwrap();
        folder
    }

    #[test]
    fn finds_files_with_or_without_a_line() {
        let folder = setup();
        let file = folder.path().join("src/a.rs");
        for name in ["src/a.rs", "src/a.rs:12", "src/a.rs:12:3"] {
            assert_eq!(locate(folder.path(), name).as_ref(), Some(&file));
        }
        assert_eq!(
            locate(Path::new("/"), file.to_str().unwrap()).as_ref(),
            Some(&file)
        );
        for name in ["src/b.rs", "src/a.rs:x", "src/a.rs:"] {
            assert_eq!(locate(folder.path(), name), None);
        }
    }

    #[test]
    fn previews_by_kind() {
        let folder = setup();
        let kind = |name| preview(folder.path(), name).unwrap().content;
        let text = "fn a() {}".to_owned();
        assert_eq!(kind("src/a.rs"), Content::Text { text, cut: false });
        assert_eq!(kind("b.png"), Content::Image);
        assert_eq!(kind("c.bin"), Content::Other);
        assert_eq!(kind("src"), Content::Folder);
        assert!(read_image(folder.path(), "src/a.rs").is_err());
    }

    #[test]
    fn reads_only_the_end_of_long_output() {
        let temp = tempfile::tempdir().unwrap();
        let tasks = temp.path().join("claude-501/-w/s-1/tasks");
        fs::create_dir_all(&tasks).unwrap();
        let file = tasks.join("b1.output");
        fs::write(&file, format!("{}son", "x".repeat(100_000))).unwrap();
        let text = tail(temp.path(), &file).unwrap();
        assert_eq!(text.len() as u64, TAIL_BYTES);
        assert!(text.ends_with("son"));
    }

    #[test]
    fn reads_no_output_from_other_places() {
        let temp = tempfile::tempdir().unwrap();
        let place = |folder: &str, name: &str| {
            let folder = temp.path().join(folder);
            fs::create_dir_all(&folder).unwrap();
            fs::write(folder.join(name), "a").unwrap();
            folder.join(name)
        };
        let read = |path: &Path| tail(temp.path(), path).is_ok();
        assert!(read(&place("claude-501/tasks", "a.output")));
        assert!(!read(&place("claude-501/tasks", "a.key")));
        assert!(!read(&place("claude-501", "a.output")));
        let other = place("other/tasks", "a.output");
        assert!(!read(&other));
        assert!(!read(
            &temp.path().join("claude-501/../other/tasks/a.output")
        ));
        assert!(tail(&temp.path().join("other"), &other).is_err());
    }

    #[test]
    fn asks_no_other_computer_for_files() {
        for name in [
            r"\??\UNC\host\a",
            r"\\host\a.png",
            "//host/a.png",
            r"\/host\a.png",
            r"\\?\UNC\host\a",
        ] {
            assert!(is_remote(name), "{name}");
        }
        for name in ["/a.png", "a//b.png", r"a\\b", "", "/"] {
            assert!(!is_remote(name), "{name}");
        }
        let folder = setup();
        let file = folder.path().join("b.png");
        // On Unix this would be the same file, and shows that it is not looked up.
        let twice = format!("/{}", file.display());
        if cfg!(unix) {
            assert_eq!(locate(Path::new("/w"), &twice), None);
            assert_eq!(locate(Path::new("/w"), &format!("~/{twice}")), None);
        }
    }

    #[test]
    fn finds_the_output_of_a_running_command() {
        let temp = tempfile::tempdir().unwrap();
        let tasks = temp.path().join("claude-501/-w/s-1/tasks");
        fs::create_dir_all(&tasks).unwrap();
        fs::write(tasks.join("b1.output"), "a").unwrap();
        let found = |session, task| task_output(temp.path(), session, task);
        assert_eq!(found("s-1", "b1"), Some(tasks.join("b1.output")));
        assert_eq!(found("s-1", "b2"), None);
        assert_eq!(found("../-w/s-1", "b1"), None);
    }

    #[test]
    fn opens_nothing_that_could_run() {
        let folder = setup();
        let how = |name: &str, content: &[u8]| {
            let path = folder.path().join(name);
            fs::write(&path, content).unwrap();
            opening(&path).unwrap()
        };
        assert_eq!(how("a.PNG", &[0]), Opening::Usual);
        assert_eq!(how("program", &[0xcf, 0]), Opening::Reveal);
        fs::create_dir(folder.path().join("X.app")).unwrap();
        assert_eq!(
            opening(&folder.path().join("X.app")).unwrap(),
            Opening::Reveal
        );
        assert_eq!(opening(&folder.path().join("src")).unwrap(), Opening::Usual);
        for name in ["kur.command", "a.py", "a.webloc", "a.hta"] {
            assert_ne!(how(name, b"text"), Opening::Usual);
        }
    }
}
