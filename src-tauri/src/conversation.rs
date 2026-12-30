//! Loads one conversation for display.

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::Path;

use serde::Serialize;
use serde_json::{Map, Value};

use crate::sessions;

/// Longest text shown for one message or tool result.
const MAX_CHARS: usize = 20_000;

#[derive(Serialize)]
pub struct Part {
    /// Messages in the shape of live events.
    pub events: Vec<Value>,
    /// Where the next part starts.
    pub end: u64,
}

/// A message of the user that the conversation can go back to.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct RewindPoint {
    pub uuid: String,
    /// The last message before it; none when the conversation begins with it.
    pub before: Option<String>,
    /// The whole text when `read` cuts it.
    pub long: Option<String>,
}

struct Prompt {
    uuid: String,
    long: Option<String>,
    row: usize,
    /// How many messages there were before it.
    events: usize,
}

struct Link {
    row: usize,
    parent: Option<String>,
    is_message: bool,
    is_boundary: bool,
}

/// Rows only get added to a stored conversation, also after the user went back
/// in it. The next prompt then follows an earlier row than the one above it.
/// Other rows do that too, such as the results of tools that ran side by side.
#[derive(Default)]
struct Branch {
    rows: usize,
    links: HashMap<String, Link>,
    /// Those that count, since the conversation was last summarised.
    prompts: Vec<Prompt>,
}

impl Branch {
    /// Takes the next row. When it leaves others behind, tells how many of the
    /// `events` before it still count.
    fn add(&mut self, row: &Value, events: usize) -> Option<usize> {
        self.rows += 1;
        let text = |name: &str| row.get(name).and_then(Value::as_str);
        let flag = |name: &str| row.get(name).and_then(Value::as_bool) == Some(true);
        let uuid = text("uuid")?;
        if flag("isSidechain") {
            return None;
        }
        let is_boundary = text("subtype") == Some("compact_boundary");
        if is_boundary {
            self.prompts.clear();
        }
        let mut left = None;
        if is_prompt(row) {
            let parent = text("parentUuid").and_then(|parent| self.links.get(parent));
            if let Some(parent) = parent {
                let kept = self.prompts.partition_point(|old| old.row <= parent.row);
                left = self.prompts.get(kept).map(|first| first.events);
                self.prompts.truncate(kept);
            }
            self.prompts.push(Prompt {
                uuid: uuid.to_owned(),
                long: long_text(row),
                row: self.rows,
                events: left.unwrap_or(events),
            });
        }
        self.links.entry(uuid.to_owned()).or_insert(Link {
            row: self.rows,
            parent: text("parentUuid").map(str::to_owned),
            is_message: matches!(text("type"), Some("user" | "assistant")),
            is_boundary,
        });
        left
    }

    /// None when what came before is not known.
    fn point(&self, prompt: &Prompt) -> Option<RewindPoint> {
        let Prompt { uuid, long, .. } = prompt;
        let mut link = self.links.get(uuid)?;
        // No chain is longer than there are rows.
        for _ in 0..self.links.len() {
            let Some(parent) = &link.parent else {
                return (!link.is_boundary).then(|| RewindPoint {
                    uuid: uuid.clone(),
                    before: None,
                    long: long.clone(),
                });
            };
            link = self.links.get(parent)?;
            if link.is_message {
                return Some(RewindPoint {
                    uuid: uuid.clone(),
                    before: Some(parent.clone()),
                    long: long.clone(),
                });
            }
        }
        None
    }
}

fn is_prompt(row: &Value) -> bool {
    let flag = |name: &str| row.get(name).and_then(Value::as_bool) == Some(true);
    if row.get("type").and_then(Value::as_str) != Some("user")
        || flag("isMeta")
        || flag("isCompactSummary")
    {
        return false;
    }
    match row.pointer("/message/content") {
        Some(Value::String(_)) => true,
        Some(Value::Array(blocks)) => !blocks
            .iter()
            .any(|block| block.get("type").and_then(Value::as_str) == Some("tool_result")),
        _ => false,
    }
}

fn long_text(row: &Value) -> Option<String> {
    let text = match row.pointer("/message/content")? {
        Value::String(text) => text.clone(),
        Value::Array(blocks) => {
            let texts = blocks
                .iter()
                .filter_map(|block| block.get("text")?.as_str());
            texts.collect::<Vec<_>>().join("\n")
        }
        _ => return None,
    };
    (text.chars().count() > MAX_CHARS).then_some(text)
}

fn read_error(e: std::io::Error) -> String {
    format!("Sohbet okunamadı: {e}")
}

fn open(root: &Path, id: &str) -> Result<File, String> {
    let path = sessions::transcripts(root)
        .map_err(read_error)?
        .into_iter()
        .find(|path| sessions::id_of(path) == Some(id))
        .ok_or("Sohbet bulunamadı.")?;
    File::open(path).map_err(read_error)
}

/// The user's messages that can be gone back to, oldest first. Those from before
/// a summary are not among them: the model no longer has them as they were.
pub fn rewind_points(root: &Path, id: &str) -> Result<Vec<RewindPoint>, String> {
    let mut branch = Branch::default();
    for line in BufReader::with_capacity(256 * 1024, open(root, id)?).split(b'\n') {
        if let Ok(row) = serde_json::from_slice::<Value>(&line.map_err(read_error)?) {
            branch.add(&row, 0);
        }
    }
    let points = branch.prompts.iter();
    Ok(points.filter_map(|prompt| branch.point(prompt)).collect())
}

/// The messages from the byte `from` on; without it none, only where the end is.
/// What the user went back from is left out if it is in the same part.
pub fn read(root: &Path, id: &str, from: Option<u64>) -> Result<Part, String> {
    let mut file = open(root, id)?;
    let length = file.metadata().map_err(read_error)?.len();
    let mut end = from.unwrap_or(length).min(length);
    file.seek(SeekFrom::Start(end)).map_err(read_error)?;
    let mut reader = BufReader::with_capacity(256 * 1024, file);
    let mut events = Vec::new();
    let mut branch = Branch::default();
    let mut line = Vec::new();
    while reader.read_until(b'\n', &mut line).map_err(read_error)? > 0 {
        // The last line may still be being written; the next part has it whole.
        if line.last() != Some(&b'\n') {
            break;
        }
        end += line.len() as u64;
        if let Ok(row) = serde_json::from_slice::<Value>(&line) {
            if let Some(kept) = branch.add(&row, events.len()) {
                events.truncate(kept);
            }
            events.extend(message(row));
        }
        line.clear();
    }
    Ok(Part { events, end })
}

/// What a tool changed, without the whole files that are stored beside it.
fn changes(result: &mut Value) -> Value {
    let kept = ["type", "filePath", "structuredPatch", "bashEditDiff"];
    let fields = kept.into_iter().filter_map(|key| {
        let value = result.get_mut(key)?.take();
        Some((key.to_owned(), value))
    });
    let mut fields: Map<String, Value> = fields.collect();
    // The text itself is cut below, so its length is told apart.
    if let Some(text) = result.get("content").and_then(Value::as_str) {
        fields.insert("lines".into(), text.lines().count().into());
    }
    Value::Object(fields)
}

fn message(mut row: Value) -> Option<Value> {
    let kind = row.get("type")?.as_str()?;
    if kind == "system" && row.get("subtype")? == "turn_duration" {
        return Some(row);
    }
    let flag = |name: &str| row.get(name).and_then(Value::as_bool) == Some(true);
    if !matches!(kind, "user" | "assistant") || flag("isMeta") || flag("isSidechain") {
        return None;
    }
    let mut kept = Map::new();
    for key in [
        "type",
        "uuid",
        "timestamp",
        "isCompactSummary",
        "thinkingDurationMs",
    ] {
        if let Some(value) = row.get_mut(key) {
            kept.insert(key.into(), value.take());
        }
    }
    if let Some(decision) = row.get_mut("permissionDecision") {
        kept.insert("permissionDecision".into(), decision.take());
    }
    if let Some(result) = row
        .get_mut("toolUseResult")
        .filter(|value| value.is_object())
    {
        kept.insert("toolUseResult".into(), changes(result));
    }
    let message = row.get_mut("message")?;
    let mut content = message.get_mut("content")?.take();
    shorten(&mut content);
    let mut body = Map::from_iter([("content".to_owned(), content)]);
    for key in ["id", "model", "usage"] {
        if let Some(value) = message.get_mut(key) {
            body.insert(key.into(), value.take());
        }
    }
    kept.insert("message".into(), Value::Object(body));
    Some(Value::Object(kept))
}

/// Cuts long texts and drops image data, which can be megabytes each.
fn shorten(value: &mut Value) {
    match value {
        Value::String(text) => {
            if let Some((end, _)) = text.char_indices().nth(MAX_CHARS) {
                text.truncate(end);
                text.push_str("\n… (kısaltıldı)");
            }
        }
        Value::Array(items) => items.iter_mut().for_each(shorten),
        Value::Object(fields) => {
            if fields.get("type").and_then(Value::as_str) == Some("image") {
                fields.remove("source");
            }
            fields.values_mut().for_each(shorten);
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stored(lines: &[&str]) -> tempfile::TempDir {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("-w");
        std::fs::create_dir(&dir).unwrap();
        std::fs::write(dir.join("s1.jsonl"), lines.join("\n") + "\n").unwrap();
        root
    }

    fn uuids(root: &Path) -> Vec<String> {
        let events = read(root, "s1", Some(0)).unwrap().events;
        let uuid = |event: &Value| event["uuid"].as_str().unwrap().to_owned();
        events.iter().map(uuid).collect()
    }

    fn point(uuid: &str, before: Option<&str>) -> RewindPoint {
        RewindPoint {
            uuid: uuid.into(),
            before: before.map(str::to_owned),
            long: None,
        }
    }

    const TWO_TURNS: [&str; 6] = [
        r#"{"type":"attachment","uuid":"x0","parentUuid":null}"#,
        r#"{"type":"user","uuid":"u1","parentUuid":"x0","message":{"content":"a"}}"#,
        r#"{"type":"assistant","uuid":"a1","parentUuid":"u1","message":{"content":[]}}"#,
        r#"{"type":"system","uuid":"d1","parentUuid":"a1"}"#,
        r#"{"type":"user","uuid":"u2","parentUuid":"d1","message":{"content":"b"}}"#,
        r#"{"type":"assistant","uuid":"a2","parentUuid":"u2","message":{"content":[]}}"#,
    ];

    #[test]
    fn leaves_out_what_the_user_went_back_from() {
        let mut lines = TWO_TURNS.to_vec();
        let root = stored(&lines);
        assert_eq!(uuids(root.path()), ["u1", "a1", "u2", "a2"]);
        assert_eq!(
            rewind_points(root.path(), "s1").unwrap(),
            [point("u1", None), point("u2", Some("a1"))]
        );

        lines.push(r#"{"type":"user","uuid":"u3","parentUuid":"a1","message":{"content":"c"}}"#);
        let root = stored(&lines);
        assert_eq!(uuids(root.path()), ["u1", "a1", "u3"]);
        assert_eq!(
            rewind_points(root.path(), "s1").unwrap(),
            [point("u1", None), point("u3", Some("a1"))]
        );
    }

    #[test]
    fn has_the_whole_text_of_a_long_message() {
        let long = "ş".repeat(MAX_CHARS + 1);
        let line = format!(r#"{{"type":"user","uuid":"u1","message":{{"content":"{long}"}}}}"#);
        let points = rewind_points(stored(&[&line]).path(), "s1").unwrap();
        assert_eq!(points[0].long.as_ref(), Some(&long));
    }

    #[test]
    fn keeps_the_steps_that_ran_side_by_side() {
        let mut lines = TWO_TURNS.to_vec();
        lines.extend([
            r#"{"type":"assistant","uuid":"a3","parentUuid":"a2","message":{"content":[]}}"#,
            r#"{"type":"user","uuid":"r1","parentUuid":"a2","message":{"content":[{"type":"tool_result"}]}}"#,
            r#"{"type":"user","uuid":"r2","parentUuid":"a3","message":{"content":[{"type":"tool_result"}]}}"#,
            r#"{"type":"user","uuid":"u3","parentUuid":"r1","message":{"content":"c"}}"#,
        ]);
        let all = ["u1", "a1", "u2", "a2", "a3", "r1", "r2", "u3"];
        assert_eq!(uuids(stored(&lines).path()), all);
    }

    #[test]
    fn goes_back_no_further_than_the_last_summary() {
        let mut lines = TWO_TURNS.to_vec();
        lines.extend([
            r#"{"type":"system","subtype":"compact_boundary","uuid":"c1","parentUuid":null}"#,
            r#"{"type":"user","isCompactSummary":true,"uuid":"s1","parentUuid":"c1","message":{"content":"z"}}"#,
            r#"{"type":"user","uuid":"u3","parentUuid":"s1","message":{"content":"c"}}"#,
            r#"{"type":"user","uuid":"u4","parentUuid":"gone","message":{"content":"d"}}"#,
        ]);
        let points = rewind_points(stored(&lines).path(), "s1").unwrap();
        assert_eq!(points, [point("u3", Some("s1"))]);
    }

    #[test]
    fn keeps_messages_and_shortens_them() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("-w");
        std::fs::create_dir(&dir).unwrap();
        let long = "ş".repeat(MAX_CHARS + 5);
        let lines = [
            r#"{"type":"mode"}"#.to_owned(),
            r#"{"type":"user","isMeta":true,"message":{"content":"x"}}"#.to_owned(),
            r#"{"type":"user","uuid":"u1","message":{"content":[{"type":"image","source":{"data":"AAAA"}}]}}"#.to_owned(),
            format!(r#"{{"type":"assistant","uuid":"u2","message":{{"content":[{{"type":"text","text":"{long}"}}]}}}}"#),
            r#"{"type":"user","uuid":"u4","toolUseResult":{"filePath":"/a","originalFile":"x","content":"a\nb\n","structuredPatch":[]},"message":{"content":[]}}"#.to_owned(),
            r#"{"type":"system","subtype":"turn_duration","isMeta":true,"durationMs":5}"#.to_owned(),
            r#"{"type":"assis"#.to_owned(),
        ];
        let file = dir.join("s1.jsonl");
        std::fs::write(&file, lines.join("\n")).unwrap();

        let part = read(root.path(), "s1", Some(0)).unwrap();
        let rows = part.events;
        assert_eq!(rows.len(), 4);
        assert_eq!(rows[2]["toolUseResult"]["filePath"], "/a");
        assert_eq!(rows[2]["toolUseResult"].get("originalFile"), None);
        assert_eq!(rows[2]["toolUseResult"]["lines"], 2);
        assert_eq!(rows[3]["durationMs"], 5);
        assert_eq!(rows[0]["uuid"], "u1");
        assert_eq!(rows[0]["message"]["content"][0].get("source"), None);
        let text = rows[1]["message"]["content"][0]["text"].as_str().unwrap();
        assert!(text.ends_with("(kısaltıldı)") && text.chars().count() < MAX_CHARS + 20);
        assert!(read(root.path(), "absent", Some(0)).is_err());

        // The rest of the line arrives, and one more.
        let mut whole = lines.join("\n");
        whole.push_str("tant\",\"uuid\":\"u3\",\"message\":{\"content\":\"a\"}}\n");
        std::fs::write(&file, &whole).unwrap();
        let next = read(root.path(), "s1", Some(part.end)).unwrap();
        assert_eq!(next.events.len(), 1);
        assert_eq!(next.events[0]["uuid"], "u3");
        assert_eq!(next.end, whole.len() as u64);
        let none = read(root.path(), "s1", None).unwrap();
        assert!(none.events.is_empty() && none.end == next.end);
    }
}
