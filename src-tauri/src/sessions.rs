//! Reads the conversations Claude Code keeps under `projects/`. All accounts
//! share that directory, so this is the common session list.

use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use serde_json::Value;

const MAX_SESSIONS: usize = 300;
/// How far into a transcript to look for its working directory.
const HEAD_BYTES: u64 = 4 * 1024 * 1024;
/// Titles are rewritten as the conversation grows, so the latest is near the end.
const TAIL_BYTES: u64 = 256 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub cwd: String,
    /// `cwd`, or the repository a Claude worktree belongs to.
    pub project: String,
    pub title: Option<String>,
    pub modified_ms: u64,
    /// The folder was deleted, so the session cannot be resumed.
    pub missing: bool,
}

pub fn projects_dir() -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("CLAUDE_CONFIG_DIR") {
        return Ok(PathBuf::from(dir).join("projects"));
    }
    let home = std::env::home_dir().ok_or("Ev dizini bulunamadı.")?;
    Ok(home.join(".claude/projects"))
}

/// Every conversation file; an absent root has none.
pub fn transcripts(root: &Path) -> std::io::Result<Vec<PathBuf>> {
    if !root.exists() {
        return Ok(Vec::new());
    }
    let mut files = Vec::new();
    for project in fs::read_dir(root)?.flatten() {
        let project = project.path();
        if !project.is_dir() {
            continue;
        }
        let entries = match fs::read_dir(&project) {
            Ok(entries) => entries,
            // One unreadable folder must not hide all the others.
            Err(e) => {
                eprintln!("cswitchdeck: skipping {}: {e}", project.display());
                continue;
            }
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().is_some_and(|ext| ext == "jsonl") {
                files.push(path);
            }
        }
    }
    Ok(files)
}

pub fn id_of(path: &Path) -> Option<&str> {
    path.file_stem()?.to_str()
}

/// Newest first.
pub fn list(root: &Path) -> Result<Vec<Session>, String> {
    let paths = transcripts(root).map_err(|e| format!("Oturumlar okunamadı: {e}"))?;
    let mut files = Vec::new();
    for path in paths {
        match modified_ms(&path) {
            Ok(modified) => files.push((modified, path)),
            Err(e) => eprintln!("cswitchdeck: skipping {}: {e}", path.display()),
        }
    }
    files.sort_by_key(|(modified, _)| std::cmp::Reverse(*modified));
    files.truncate(MAX_SESSIONS);

    let mut sessions = Vec::new();
    for (modified_ms, path) in files {
        match read_session(&path, modified_ms) {
            Ok(Some(session)) => sessions.push(session),
            Ok(None) => {}
            Err(e) => eprintln!("cswitchdeck: skipping {}: {e}", path.display()),
        }
    }
    Ok(sessions)
}

/// A turn that wrote nothing for this long is taken as abandoned.
const SILENT_MS: u64 = 15 * 60 * 1000;

/// Ids of the conversations in which a turn is going on, wherever it runs.
pub fn working(root: &Path, now_ms: u64) -> Result<Vec<String>, String> {
    let paths = transcripts(root).map_err(|e| format!("Oturumlar okunamadı: {e}"))?;
    let mut ids = Vec::new();
    for path in paths {
        let recent = |modified: u64| now_ms.saturating_sub(modified) < SILENT_MS;
        match modified_ms(&path).and_then(|at| Ok(recent(at) && in_turn(&path)?)) {
            Ok(true) => ids.extend(id_of(&path).map(str::to_owned)),
            Ok(false) => {}
            Err(e) => eprintln!("cswitchdeck: skipping {}: {e}", path.display()),
        }
    }
    Ok(ids)
}

/// Whether the last message leaves something to be done: a question or a tool.
fn in_turn(path: &Path) -> std::io::Result<bool> {
    let mut file = File::open(path)?;
    let length = file.metadata()?.len();
    let mut window = TAIL_BYTES;
    loop {
        file.seek(SeekFrom::Start(length.saturating_sub(window)))?;
        let mut tail = Vec::new();
        file.by_ref().read_to_end(&mut tail)?;
        let rows = tail.rsplit(|byte| *byte == b'\n');
        let answer = rows
            .filter_map(|line| serde_json::from_slice::<Value>(line).ok())
            .find_map(|row| leaves_work(&row));
        // One row, such as a picture, can be larger than the window.
        match answer {
            Some(answer) => return Ok(answer),
            None if window >= length => return Ok(false),
            None => window *= 8,
        }
    }
}

/// `None` for rows that are not messages.
fn leaves_work(row: &Value) -> Option<bool> {
    let flag = |name: &str| row.get(name).and_then(Value::as_bool) == Some(true);
    if flag("isMeta") || flag("isSidechain") {
        return None;
    }
    let message = &row["message"];
    match row.get("type")?.as_str()? {
        "assistant" => {
            let reason = message["stop_reason"].as_str();
            Some(matches!(reason, None | Some("tool_use" | "pause_turn")))
        }
        "user" => {
            let content = &message["content"];
            let text = content.as_str().or_else(|| content[0]["text"].as_str());
            // Neither commands of the program itself nor a stop get an answer.
            let ends = [
                "<command-name>",
                "<local-command",
                "<bash-",
                "[Request interrupted",
            ];
            Some(!text.is_some_and(|text| ends.iter().any(|end| text.starts_with(end))))
        }
        _ => None,
    }
}

fn modified_ms(path: &Path) -> std::io::Result<u64> {
    let modified = fs::metadata(path)?.modified()?;
    let since_epoch = modified.duration_since(UNIX_EPOCH).unwrap_or_default();
    Ok(since_epoch.as_millis().try_into().unwrap_or(u64::MAX))
}

/// `None` for a transcript that never recorded a working directory: there is
/// nothing to resume in it.
fn read_session(path: &Path, modified_ms: u64) -> std::io::Result<Option<Session>> {
    let Some(id) = id_of(path) else {
        return Ok(None);
    };
    let Some(cwd) = find_cwd(path)? else {
        return Ok(None);
    };
    Ok(Some(Session {
        id: id.to_owned(),
        project: project_of(&cwd).to_owned(),
        missing: !Path::new(&cwd).is_dir(),
        cwd,
        title: find_title(path)?,
        modified_ms,
    }))
}

fn find_cwd(path: &Path) -> std::io::Result<Option<String>> {
    let mut reader = BufReader::new(File::open(path)?.take(HEAD_BYTES));
    let mut line = Vec::new();
    while reader.read_until(b'\n', &mut line)? > 0 {
        // A line cut off by HEAD_BYTES or still being written does not parse.
        if let Ok(row) = serde_json::from_slice::<Value>(&line)
            && let Some(cwd) = row.get("cwd").and_then(Value::as_str)
        {
            return Ok(Some(cwd.to_owned()));
        }
        line.clear();
    }
    Ok(None)
}

pub fn find_title(path: &Path) -> std::io::Result<Option<String>> {
    let mut file = File::open(path)?;
    let length = file.metadata()?.len();
    file.seek(SeekFrom::Start(length.saturating_sub(TAIL_BYTES)))?;
    let mut tail = Vec::new();
    file.read_to_end(&mut tail)?;

    let (mut custom, mut generated, mut prompt) = (None, None, None);
    for line in tail.split(|byte| *byte == b'\n') {
        // The first line is usually cut by the seek and does not parse.
        let Ok(row) = serde_json::from_slice::<Value>(line) else {
            continue;
        };
        let text = |key: &str| row.get(key).and_then(Value::as_str).map(str::to_owned);
        match row.get("type").and_then(Value::as_str) {
            Some("custom-title") => custom = text("customTitle").or(custom),
            Some("ai-title") => generated = text("aiTitle").or(generated),
            Some("last-prompt") => prompt = text("lastPrompt").or(prompt),
            _ => {}
        }
    }
    Ok(custom.or(generated).or(prompt))
}

pub fn project_of(cwd: &str) -> &str {
    ["/.claude/worktrees/", "\\.claude\\worktrees\\"]
        .iter()
        .find_map(|marker| cwd.split_once(marker))
        .map_or(cwd, |(project, _)| project)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(root: &Path, id: &str, lines: &[&str]) {
        let dir = root.join("-work-app");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(format!("{id}.jsonl")), lines.join("\n")).unwrap();
    }

    #[test]
    fn tells_in_which_conversations_a_turn_goes_on() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("-w");
        fs::create_dir(&dir).unwrap();
        let assistant = |reason: &str| {
            format!(r#"{{"type":"assistant","message":{{"stop_reason":"{reason}","content":[]}}}}"#)
        };
        let user = |content: &str| {
            format!(
                r#"{{"type":"user","message":{{"content":[{{"type":"text","text":"{content}"}}]}}}}"#
            )
        };
        for (id, last) in [
            ("tool", assistant("tool_use")),
            ("asked", user("selam")),
            ("done", assistant("end_turn")),
            ("shell", user("<bash-stdout>a</bash-stdout>")),
            ("large", user(&"x".repeat(600_000))),
            ("stopped", user("[Request interrupted by user]")),
        ] {
            let lines = format!("{}\n{last}\n{{\"type\":\"mode\"}}\n", user("önce"));
            fs::write(dir.join(format!("{id}.jsonl")), lines).unwrap();
        }
        let now = modified_ms(&dir.join("done.jsonl")).unwrap();
        let mut ids = working(root.path(), now).unwrap();
        ids.sort();
        assert_eq!(ids, ["asked", "large", "tool"]);
        assert!(
            working(root.path(), now + SILENT_MS * 2)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn reads_cwd_and_latest_title() {
        let root = tempfile::tempdir().unwrap();
        write(
            root.path(),
            "s1",
            &[
                r#"{"type":"mode"}"#,
                r#"{"type":"user","cwd":"/work/app"}"#,
                r#"{"type":"ai-title","aiTitle":"Old"}"#,
                r#"{"type":"ai-title","aiTitle":"New"}"#,
                r#"{"type":"last-prompt","lastPrompt":"hi"}"#,
                r#"{"type":"assis"#,
            ],
        );
        let sessions = list(root.path()).unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].id, "s1");
        assert_eq!(sessions[0].cwd, "/work/app");
        assert_eq!(sessions[0].title.as_deref(), Some("New"));
    }

    #[test]
    fn finds_title_after_a_long_transcript() {
        let root = tempfile::tempdir().unwrap();
        let filler = format!(
            r#"{{"type":"x","v":"{}"}}"#,
            "a".repeat(TAIL_BYTES as usize)
        );
        write(
            root.path(),
            "s1",
            &[
                r#"{"cwd":"/work/app"}"#,
                &filler,
                r#"{"type":"ai-title","aiTitle":"End"}"#,
            ],
        );
        let sessions = list(root.path()).unwrap();
        assert_eq!(sessions[0].title.as_deref(), Some("End"));
    }

    #[test]
    fn skips_transcripts_without_a_directory_and_missing_root() {
        let root = tempfile::tempdir().unwrap();
        write(root.path(), "s1", &[r#"{"type":"mode"}"#]);
        assert_eq!(list(root.path()).unwrap(), []);
        assert_eq!(list(&root.path().join("absent")).unwrap(), []);
    }

    #[test]
    fn a_dangling_transcript_does_not_hide_the_others() {
        let root = tempfile::tempdir().unwrap();
        write(root.path(), "s1", &[r#"{"cwd":"/work/app"}"#]);
        #[cfg(unix)]
        std::os::unix::fs::symlink("/absent", root.path().join("-work-app/s2.jsonl")).unwrap();
        let sessions = list(root.path()).unwrap();
        assert_eq!(sessions.len(), 1);
        assert!(sessions[0].missing);
    }

    #[test]
    fn worktrees_belong_to_their_repository() {
        assert_eq!(
            project_of("/work/app/.claude/worktrees/deck-1"),
            "/work/app"
        );
        assert_eq!(project_of("/work/app"), "/work/app");
    }
}
