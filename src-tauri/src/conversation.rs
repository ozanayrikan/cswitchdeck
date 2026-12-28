//! Loads one conversation for display.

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

/// The messages from the byte `from` on; without it none, only where the end is.
pub fn read(root: &Path, id: &str, from: Option<u64>) -> Result<Part, String> {
    let read_error = |e: std::io::Error| format!("Sohbet okunamadı: {e}");
    let path = sessions::transcripts(root)
        .map_err(read_error)?
        .into_iter()
        .find(|path| sessions::id_of(path) == Some(id))
        .ok_or("Sohbet bulunamadı.")?;
    let mut file = File::open(path).map_err(read_error)?;
    let length = file.metadata().map_err(read_error)?.len();
    let mut end = from.unwrap_or(length).min(length);
    file.seek(SeekFrom::Start(end)).map_err(read_error)?;
    let mut reader = BufReader::with_capacity(256 * 1024, file);
    let mut events = Vec::new();
    let mut line = Vec::new();
    while reader.read_until(b'\n', &mut line).map_err(read_error)? > 0 {
        // The last line may still be being written; the next part has it whole.
        if line.last() != Some(&b'\n') {
            break;
        }
        end += line.len() as u64;
        if let Ok(row) = serde_json::from_slice::<Value>(&line) {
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
