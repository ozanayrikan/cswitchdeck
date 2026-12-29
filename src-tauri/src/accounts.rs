//! Account list and switching, delegated to the `cswap` CLI. CSwitchDeck never
//! reads or stores credentials itself.

use std::collections::HashMap;
use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::{environment, launch};

const TIMEOUT: Duration = Duration::from_secs(30);
/// Longer, because stopping a check could interrupt a switch.
const CHECK_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    pub pct: Option<f64>,
    pub resets_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub number: u32,
    pub label: String,
    pub email: String,
    /// Name that the user gave it.
    pub alias: Option<String>,
    pub plan: Option<String>,
    pub active: bool,
    pub disabled: bool,
    pub usage_status: String,
    /// Why the use could not be read just now, as `cswap` names it.
    pub usage_error: Option<String>,
    /// When the use was read, if that is not now but the last time it worked.
    pub usage_from: Option<String>,
    pub five_hour: Option<Window>,
    pub seven_day: Option<Window>,
}

#[derive(Deserialize)]
struct ListPayload {
    accounts: Option<Vec<Row>>,
    error: Option<serde_json::Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    number: u32,
    email: String,
    alias: Option<String>,
    active: bool,
    #[serde(default)]
    disabled: bool,
    usage_status: String,
    usage: Option<Usage>,
    usage_error: Option<String>,
    last_good_usage: Option<Usage>,
    last_good_fetched_at: Option<String>,
    plan: Option<Plan>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Usage {
    five_hour: Option<Window>,
    seven_day: Option<Window>,
}

#[derive(Deserialize)]
struct Plan {
    label: Option<String>,
}

pub fn parse_list(json: &str) -> Result<Vec<Account>, String> {
    let payload: ListPayload =
        serde_json::from_str(json).map_err(|e| format!("cswap çıktısı okunamadı: {e}"))?;
    if let Some(error) = payload.error {
        return Err(format!("cswap: {}", describe(&error)));
    }
    let rows = payload
        .accounts
        .ok_or("cswap çıktısında hesap listesi yok.")?;
    Ok(rows
        .into_iter()
        .map(|row| {
            // Use only grows until its window starts anew, so an earlier reading still tells much.
            let (usage, usage_from) = match row.usage {
                Some(usage) => (Some(usage), None),
                None => (row.last_good_usage, row.last_good_fetched_at),
            };
            let (five_hour, seven_day) = match usage {
                Some(usage) => (usage.five_hour, usage.seven_day),
                None => (None, None),
            };
            Account {
                number: row.number,
                label: row.alias.clone().unwrap_or_else(|| row.email.clone()),
                email: row.email,
                alias: row.alias,
                plan: row.plan.and_then(|plan| plan.label),
                active: row.active,
                disabled: row.disabled,
                usage_status: row.usage_status,
                usage_error: row.usage_error,
                usage_from,
                five_hour,
                seven_day,
            }
        })
        .collect())
}

pub fn describe(error: &serde_json::Value) -> String {
    match error.get("message").and_then(|m| m.as_str()) {
        Some(message) => message.to_owned(),
        None => error.to_string(),
    }
}

pub fn list() -> Result<Vec<Account>, String> {
    parse_list(&run(&["list", "--json"], TIMEOUT)?)
}

pub fn switch_to(number: u32) -> Result<(), String> {
    #[derive(Deserialize)]
    struct Switched {
        error: Option<serde_json::Value>,
    }
    let output = run(&["switch", &number.to_string(), "--json"], TIMEOUT)?;
    let result: Switched =
        serde_json::from_str(&output).map_err(|e| format!("cswap çıktısı okunamadı: {e}"))?;
    match result.error {
        Some(error) => Err(format!("cswap: {}", describe(&error))),
        None => Ok(()),
    }
}

/// Switches if the active account nears a limit; returns the events as lines.
pub fn check_limits() -> Result<String, String> {
    run(&["auto", "--once", "--json"], CHECK_TIMEOUT)
}

/// What can be done to an account without a question; signing in and removing
/// go through a terminal, where `cswap` asks for itself.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Change {
    /// Without a name it goes by its address again.
    Rename { name: Option<String> },
    /// Whether automatic switching may choose it.
    Rotation { on: bool },
}

pub fn change(number: u32, change: Change) -> Result<(), String> {
    let number = number.to_string();
    match change {
        Change::Rename { name: None } => act(&["alias", &number, "--unset"]),
        Change::Rename { name: Some(name) } => {
            let name = name.trim();
            // It would be taken for an option.
            if name.is_empty() || name.starts_with('-') {
                return Err("Bu ad kullanılamaz.".into());
            }
            act(&["alias", &number, name])
        }
        Change::Rotation { on: true } => act(&["enable", &number]),
        Change::Rotation { on: false } => act(&["disable", &number]),
    }
}

const RULES: [&str; 3] = [
    "autoswitch.threshold",
    "autoswitch.weeklyThreshold",
    "autoswitch.strategy",
];

/// When and how `cswap` switches, by key.
pub fn rules() -> Result<HashMap<String, serde_json::Value>, String> {
    read_rules(&run(&["config", "--json"], TIMEOUT)?)
}

fn read_rules(json: &str) -> Result<HashMap<String, serde_json::Value>, String> {
    #[derive(Deserialize)]
    struct Payload {
        settings: Vec<Setting>,
    }
    #[derive(Deserialize)]
    struct Setting {
        key: String,
        value: serde_json::Value,
    }
    let payload: Payload =
        serde_json::from_str(json).map_err(|e| format!("cswap çıktısı okunamadı: {e}"))?;
    Ok(payload
        .settings
        .into_iter()
        .filter(|setting| RULES.contains(&setting.key.as_str()))
        .map(|setting| (setting.key, setting.value))
        .collect())
}

/// Without a value, the one that `cswap` comes with applies again.
pub fn set_rule(key: &str, value: Option<&str>) -> Result<(), String> {
    if !RULES.contains(&key) {
        return Err(format!("Bilinmeyen ayar: {key}"));
    }
    match value {
        Some(value) => act(&["config", "set", key, value]),
        None => act(&["config", "unset", key]),
    }
}

/// Runs a command that answers in words; what it says matters when it fails.
fn act(args: &[&str]) -> Result<(), String> {
    let output = output(args, TIMEOUT)?;
    if output.success {
        return Ok(());
    }
    let said = if output.stderr.trim().is_empty() {
        output.stdout
    } else {
        output.stderr
    };
    Err(format!("cswap: {}", said.trim()))
}

/// Stdout of a `--json` call. Handled errors also arrive there as JSON, so
/// only a failure without output is an error at this level.
fn run(args: &[&str], timeout: Duration) -> Result<String, String> {
    let Output { stdout, stderr, .. } = output(args, timeout)?;
    if stdout.trim().is_empty() {
        return Err(format!("cswap: {}", stderr.trim()));
    }
    Ok(stdout)
}

fn output(args: &[&str], timeout: Duration) -> Result<Output, String> {
    let path = environment::search_path()?;
    let mut command = Command::new(launch::find_program("cswap", &path)?);
    command.args(args).env("PATH", &path);
    environment::hide_console(&mut command);
    output_within(&mut command, timeout)
}

pub struct Output {
    pub stdout: String,
    pub stderr: String,
    pub success: bool,
}

pub fn output_within(command: &mut Command, timeout: Duration) -> Result<Output, String> {
    fn collect(mut pipe: impl Read + Send + 'static) -> std::thread::JoinHandle<Vec<u8>> {
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            if let Err(e) = pipe.read_to_end(&mut bytes) {
                eprintln!("cswitchdeck: reading cswap output: {e}");
            }
            bytes
        })
    }
    let run_error = |e: std::io::Error| format!("cswap çalıştırılamadı: {e}");
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(run_error)?;
    let stdout = child.stdout.take().map(collect);
    let stderr = child.stderr.take().map(collect);
    let deadline = Instant::now() + timeout;
    let status = loop {
        if let Some(status) = child.try_wait().map_err(run_error)? {
            break status;
        }
        if Instant::now() > deadline {
            child.kill().map_err(run_error)?;
            child.wait().map_err(run_error)?;
            return Err("cswap zamanında yanıt vermedi.".into());
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    let text = |reader: Option<std::thread::JoinHandle<Vec<u8>>>| {
        let bytes = reader.and_then(|reader| reader.join().ok());
        String::from_utf8_lossy(&bytes.unwrap_or_default()).into_owned()
    };
    Ok(Output {
        stdout: text(stdout),
        stderr: text(stderr),
        success: status.success(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_usage_plan_and_alias() {
        let accounts = parse_list(
            r#"{"schemaVersion":1,"accounts":[
              {"number":1,"email":"a@example.com","active":false,"usageStatus":"ok",
               "usage":{"fiveHour":{"pct":100.0,"resetsAt":"2026-01-01T00:00:00Z"},
                        "sevenDay":{"pct":null,"resetsAt":null}},
               "plan":{"label":"Pro"}},
              {"number":2,"email":"b@example.com","alias":"work","active":true,
               "usageStatus":"unavailable","usage":null,"disabled":true}]}"#,
        )
        .unwrap();
        assert_eq!(accounts[0].five_hour.as_ref().unwrap().pct, Some(100.0));
        assert_eq!(accounts[0].seven_day.as_ref().unwrap().pct, None);
        assert_eq!(accounts[0].plan.as_deref(), Some("Pro"));
        assert_eq!(accounts[1].label, "work");
        assert_eq!(accounts[1].email, "b@example.com");
        assert_eq!(accounts[0].alias, None);
        assert!(accounts[1].active && accounts[1].disabled);
        assert_eq!(accounts[1].five_hour, None);
    }

    #[test]
    fn falls_back_to_the_last_reading_and_says_so() {
        let accounts = parse_list(
            r#"{"accounts":[{"number":1,"email":"a@example.com","active":true,
               "usageStatus":"unavailable","usage":null,"usageError":"tls-cert",
               "lastGoodUsage":{"fiveHour":{"pct":15.0,"resetsAt":null},"sevenDay":null},
               "lastGoodFetchedAt":"2026-01-01T00:00:00Z"}]}"#,
        )
        .unwrap();
        assert_eq!(accounts[0].five_hour.as_ref().unwrap().pct, Some(15.0));
        assert_eq!(
            accounts[0].usage_from.as_deref(),
            Some("2026-01-01T00:00:00Z")
        );
        assert_eq!(accounts[0].usage_error.as_deref(), Some("tls-cert"));
    }

    #[cfg(unix)]
    #[test]
    fn gives_up_on_a_hanging_command() {
        let start = Instant::now();
        let mut command = Command::new("/bin/sleep");
        let result = output_within(command.arg("20"), Duration::from_millis(100));
        assert!(result.is_err());
        assert!(start.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn reads_only_the_rules_of_switching() {
        let rules = read_rules(
            r#"{"settings":[{"key":"autoswitch.threshold","value":90.0},
                {"key":"autoswitch.weeklyThreshold","value":null},{"key":"ui.theme","value":"auto"}]}"#,
        )
        .unwrap();
        assert_eq!(rules.len(), 2);
        assert_eq!(rules["autoswitch.threshold"], 90.0);
        assert!(set_rule("ui.theme", Some("dark")).is_err());
    }

    #[test]
    fn refuses_names_that_are_options() {
        for name in ["", " ", "--unset"] {
            let name = Some(name.to_owned());
            assert!(change(1, Change::Rename { name }).is_err());
        }
    }

    #[test]
    fn surfaces_cswap_errors() {
        let error =
            parse_list(r#"{"schemaVersion":1,"error":{"message":"no accounts"}}"#).unwrap_err();
        assert_eq!(error, "cswap: no accounts");
    }
}
