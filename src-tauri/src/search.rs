//! Full-text search over what was said in every conversation. Transcripts are
//! mostly tool output, so only the messages are kept in memory, and a grown
//! file is read from where the last search stopped.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use serde::{Deserialize, Serialize};

use crate::sessions;

const MAX_HITS: usize = 200;
const CONTEXT_CHARS: usize = 500;
const WORKERS: usize = 4;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    User,
    Assistant,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub id: String,
    pub uuid: Option<String>,
    pub cwd: String,
    pub project: String,
    pub title: Option<String>,
    pub role: Role,
    pub timestamp: String,
    pub before: String,
    pub matched: String,
    pub after: String,
}

struct Message {
    uuid: Option<String>,
    role: Role,
    timestamp: String,
    text: String,
    /// `text` folded for comparison, with the same number of characters.
    folded: String,
}

#[derive(Default)]
struct Transcript {
    /// End of the last complete line that was read.
    offset: u64,
    cwd: Option<String>,
    messages: Vec<Message>,
}

#[derive(Default)]
pub struct Index(Mutex<HashMap<PathBuf, Transcript>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    #[serde(rename = "type")]
    kind: Option<String>,
    cwd: Option<String>,
    uuid: Option<String>,
    timestamp: Option<String>,
    #[serde(default)]
    is_meta: Option<bool>,
    #[serde(default)]
    is_sidechain: Option<bool>,
    #[serde(default)]
    is_compact_summary: Option<bool>,
    message: Option<Body>,
}

#[derive(Deserialize)]
struct Body {
    content: Option<Content>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Content {
    Text(String),
    Blocks(Vec<Block>),
}

#[derive(Deserialize)]
struct Block {
    #[serde(rename = "type")]
    kind: String,
    text: Option<String>,
}

/// One character for each character, so that positions carry over. Dotted and
/// dotless i are treated alike: "IŞIK", "ışık" and "isik" typed on either
/// keyboard layout differ only in letters the user can see.
fn fold(text: &str) -> String {
    text.chars()
        .map(|c| match c {
            'I' | 'İ' | 'ı' => 'i',
            _ => c.to_lowercase().next().unwrap_or(c),
        })
        .collect()
}

/// Drops what Claude Code adds to messages for the model only.
fn without_reminders(mut text: String) -> String {
    const START: &str = "<system-reminder>";
    const END: &str = "</system-reminder>";
    while let Some(start) = text.find(START) {
        let Some(length) = text[start..].find(END) else {
            break;
        };
        text.replace_range(start..start + length + END.len(), "");
    }
    text
}

impl Transcript {
    fn update(&mut self, path: &Path) -> std::io::Result<()> {
        let mut file = File::open(path)?;
        let length = file.metadata()?.len();
        if length < self.offset {
            *self = Self::default();
        }
        if length == self.offset {
            return Ok(());
        }
        file.seek(SeekFrom::Start(self.offset))?;
        let mut reader = BufReader::with_capacity(256 * 1024, file);
        let mut line = Vec::new();
        loop {
            line.clear();
            let read = reader.read_until(b'\n', &mut line)?;
            // A line without its end is still being written; read it next time.
            if read == 0 || line.last() != Some(&b'\n') {
                return Ok(());
            }
            self.offset += read as u64;
            // Rows of other shapes are not messages.
            if let Ok(row) = serde_json::from_slice::<Row>(&line) {
                self.add(row);
            }
        }
    }

    fn add(&mut self, row: Row) {
        if self.cwd.is_none() {
            self.cwd = row.cwd;
        }
        let role = match row.kind.as_deref() {
            Some("user") => Role::User,
            Some("assistant") => Role::Assistant,
            _ => return,
        };
        // Left out for the same reasons as in the chat view.
        if [row.is_meta, row.is_sidechain, row.is_compact_summary].contains(&Some(true)) {
            return;
        }
        let text = match row.message.and_then(|message| message.content) {
            Some(Content::Text(text)) => text,
            Some(Content::Blocks(blocks)) => blocks
                .into_iter()
                .filter(|block| block.kind == "text")
                .filter_map(|block| block.text)
                .collect::<Vec<_>>()
                .join("\n"),
            None => return,
        };
        let text = without_reminders(text);
        if !text.trim().is_empty() && !text.starts_with("<task-notification>") {
            self.messages.push(Message {
                uuid: row.uuid,
                role,
                timestamp: row.timestamp.unwrap_or_default(),
                folded: fold(&text),
                text,
            });
        }
    }
}

/// Where to search: everywhere, unless a project is given.
#[derive(Default)]
pub struct Scope {
    pub projects: Vec<String>,
    /// Conversations searched besides those of the projects.
    pub sessions: Vec<String>,
}

impl Scope {
    fn covers(&self, path: &Path, cwd: &str) -> bool {
        let project = sessions::project_of(cwd);
        self.projects.is_empty()
            || self.projects.iter().any(|p| p == project)
            || sessions::id_of(path).is_some_and(|id| self.sessions.iter().any(|s| s == id))
    }
}

impl Index {
    /// Newest messages first, one hit for each message.
    pub fn search(&self, root: &Path, query: &str, scope: &Scope) -> Result<Vec<Hit>, String> {
        let needle = fold(query.trim());
        if needle.is_empty() {
            return Ok(Vec::new());
        }
        // An update that panicked lost its transcripts; they are read again.
        let mut transcripts = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        refresh(&mut transcripts, root)?;

        let mut found = Vec::new();
        for (path, transcript) in transcripts.iter() {
            let Some(cwd) = transcript.cwd.as_deref() else {
                continue;
            };
            if !scope.covers(path, cwd) {
                continue;
            }
            for message in &transcript.messages {
                if let Some(position) = message.folded.find(&needle) {
                    found.push((path, cwd, message, position));
                }
            }
        }
        found.sort_by(|a, b| b.2.timestamp.cmp(&a.2.timestamp));
        found.truncate(MAX_HITS);

        let mut titles: HashMap<&Path, Option<String>> = HashMap::new();
        let mut hits = Vec::new();
        for (path, cwd, message, position) in found {
            let title = match titles.get(path.as_path()) {
                Some(title) => title.clone(),
                None => {
                    let title =
                        sessions::find_title(path).map_err(|e| format!("Sohbet okunamadı: {e}"))?;
                    titles.insert(path, title.clone());
                    title
                }
            };
            let start = message.folded[..position].chars().count();
            let length = needle.chars().count();
            let skipped = start.saturating_sub(CONTEXT_CHARS);
            let mut chars = message.text.chars().skip(skipped);
            hits.push(Hit {
                id: sessions::id_of(path).unwrap_or_default().to_owned(),
                uuid: message.uuid.clone(),
                cwd: cwd.to_owned(),
                project: sessions::project_of(cwd).to_owned(),
                title,
                role: message.role,
                timestamp: message.timestamp.clone(),
                before: chars.by_ref().take(start - skipped).collect(),
                matched: chars.by_ref().take(length).collect(),
                after: chars.take(CONTEXT_CHARS).collect(),
            });
        }
        Ok(hits)
    }
}

fn refresh(transcripts: &mut HashMap<PathBuf, Transcript>, root: &Path) -> Result<(), String> {
    let files = sessions::transcripts(root).map_err(|e| format!("Sohbetler listelenemedi: {e}"))?;
    let mut previous = std::mem::take(transcripts);
    let mut stale = Vec::new();
    for path in files {
        let transcript = previous.remove(&path).unwrap_or_default();
        match fs::metadata(&path) {
            Ok(metadata) if metadata.len() == transcript.offset => {
                transcripts.insert(path, transcript);
            }
            // A file that vanished meanwhile is reported by the update.
            _ => stale.push((path, transcript)),
        }
    }

    let queue = Mutex::new(stale);
    let updated: Vec<_> = std::thread::scope(|scope| {
        let workers: Vec<_> = (0..WORKERS)
            .map(|_| {
                scope.spawn(|| {
                    let mut done = Vec::new();
                    loop {
                        let next = queue.lock().unwrap_or_else(PoisonError::into_inner).pop();
                        let Some((path, mut transcript)) = next else {
                            return done;
                        };
                        match transcript.update(&path) {
                            Ok(()) => done.push((path, transcript)),
                            Err(e) => {
                                eprintln!("cswitchdeck: not searching {}: {e}", path.display());
                            }
                        }
                    }
                })
            })
            .collect();
        workers
            .into_iter()
            .map(|worker| worker.join().map_err(|_| "Arama dizini oluşturulamadı."))
            .collect::<Result<Vec<_>, _>>()
    })?;
    transcripts.extend(updated.into_iter().flatten());
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use super::*;

    const HEAD: &str = r#"{"type":"user","cwd":"/w/app","timestamp":"2026-01-01T00:00:01Z","message":{"content":"Önce IŞIK ayarını düzelt"}}
{"type":"assistant","timestamp":"2026-01-01T00:00:02Z","message":{"content":[{"type":"thinking","thinking":"gizli"},{"type":"text","text":"Işık tamam"}]}}
{"type":"user","timestamp":"2026-01-01T00:00:03Z","message":{"content":[{"type":"tool_result","content":"ışık çıktısı"}]}}
{"type":"user","isMeta":true,"message":{"content":"ışık meta"}}
"#;

    fn setup() -> (tempfile::TempDir, PathBuf) {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("-w-app");
        fs::create_dir(&dir).unwrap();
        let file = dir.join("s1.jsonl");
        fs::write(&file, HEAD).unwrap();
        (root, file)
    }

    #[test]
    fn finds_messages_newest_first_and_ignores_tool_output() {
        let (root, _) = setup();
        let hits = Index::default()
            .search(root.path(), "ışık", &Scope::default())
            .unwrap();
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].role, Role::Assistant);
        assert_eq!(hits[1].before, "Önce ");
        assert_eq!(hits[1].matched, "IŞIK");
        assert_eq!(hits[1].after, " ayarını düzelt");
        assert_eq!(
            (hits[1].id.as_str(), hits[1].cwd.as_str()),
            ("s1", "/w/app")
        );
    }

    #[test]
    fn limits_to_a_project() {
        let (root, _) = setup();
        let index = Index::default();
        let count = |project: &str, session: Option<&str>| {
            let scope = Scope {
                projects: vec![project.to_owned()],
                sessions: session.into_iter().map(str::to_owned).collect(),
            };
            index.search(root.path(), "ışık", &scope).unwrap().len()
        };
        assert_eq!((count("/w/app", None), count("/w/other", None)), (2, 0));
        assert_eq!(count("/w/other", Some("s1")), 2);
    }

    #[test]
    fn picks_up_lines_once_they_are_complete() {
        let (root, file) = setup();
        let index = Index::default();
        let count = || {
            index
                .search(root.path(), "yeni", &Scope::default())
                .unwrap()
                .len()
        };
        assert_eq!(count(), 0);
        let mut file = fs::OpenOptions::new().append(true).open(file).unwrap();
        file.write_all(br#"{"type":"user","message":{"content":"ye"#)
            .unwrap();
        assert_eq!(count(), 0);
        file.write_all(b"ni mesaj\"}}\n").unwrap();
        assert_eq!(count(), 1);
        assert_eq!(
            index
                .search(root.path(), "ışık", &Scope::default())
                .unwrap()
                .len(),
            2
        );
    }

    #[test]
    fn forgets_deleted_conversations() {
        let (root, file) = setup();
        let index = Index::default();
        assert_eq!(
            index
                .search(root.path(), "ışık", &Scope::default())
                .unwrap()
                .len(),
            2
        );
        fs::remove_file(file).unwrap();
        assert_eq!(
            index
                .search(root.path(), "ışık", &Scope::default())
                .unwrap(),
            []
        );
    }

    /// Timing on the real history: `cargo test real_history -- --ignored --nocapture`
    #[test]
    #[ignore = "reads the developer's own conversations"]
    fn real_history() {
        let index = Index::default();
        let root = sessions::projects_dir().unwrap();
        for _ in 0..2 {
            let start = std::time::Instant::now();
            let hits = index
                .search(&root, "tauri", &Scope::default())
                .unwrap()
                .len();
            println!("{hits} hits in {:?}", start.elapsed());
        }
    }

    #[test]
    fn leaves_out_text_the_chat_does_not_show() {
        let mut transcript = Transcript::default();
        for (summary, text) in [
            (false, "a<system-reminder>gizli</system-reminder>b"),
            (false, "<task-notification>gizli</task-notification>"),
            (true, "gizli"),
        ] {
            let row = serde_json::json!({
                "type": "user", "isCompactSummary": summary, "message": {"content": text},
            });
            transcript.add(serde_json::from_value(row).unwrap());
        }
        let texts: Vec<_> = transcript.messages.iter().map(|m| &m.text).collect();
        assert_eq!(texts, ["ab"]);
    }
}
