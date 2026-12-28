//! Moves to another account before a limit is reached, by asking
//! `cswap auto --once` every minute. `cswap` decides, with the user's own
//! thresholds, and its locks make this safe next to a `cswap auto` that runs
//! in a terminal.

use std::collections::BTreeSet;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::accounts;

const INTERVAL: Duration = Duration::from_secs(60);

/// Outcome of one check, as shown to the user.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    /// Number of the account that is active since this check.
    pub switched_to: Option<u32>,
    pub problem: Option<String>,
}

/// Starts switched off.
pub struct AutoSwitch(Sender<bool>);

impl AutoSwitch {
    pub fn start(
        check: impl FnMut() -> Result<String, String> + Send + 'static,
        report: impl FnMut(Report) + Send + 'static,
    ) -> Self {
        let (sender, receiver) = channel();
        std::thread::spawn(move || run(&receiver, INTERVAL, check, report));
        Self(sender)
    }

    pub fn set(&self, on: bool) -> Result<(), String> {
        self.0
            .send(on)
            .map_err(|_| "Otomatik geçiş durdu. CSwitchDeck'i yeniden aç.".into())
    }
}

/// Checks at once when switched on, then after every interval.
fn run(
    changes: &Receiver<bool>,
    interval: Duration,
    mut check: impl FnMut() -> Result<String, String>,
    mut report: impl FnMut(Report),
) {
    let mut on = false;
    let mut locked_out = BTreeSet::new();
    loop {
        let change = if on {
            changes.recv_timeout(interval)
        } else {
            changes.recv().map_err(RecvTimeoutError::from)
        };
        match change {
            // Every window repeats the setting when it opens.
            Ok(wanted) if wanted == on => continue,
            Ok(wanted) => on = wanted,
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        if on {
            report(match check() {
                Ok(output) => read(&output, &mut locked_out),
                Err(problem) => Report {
                    problem: Some(problem),
                    ..Report::default()
                },
            });
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "event", rename_all = "kebab-case")]
enum Event {
    #[serde(rename_all = "camelCase")]
    Switch {
        to: Option<AccountRef>,
    },
    AllExhausted,
    AccountQuarantined {
        number: String,
    },
    AccountUnquarantined {
        number: String,
    },
    Error {
        message: String,
    },
    /// `cswap` may add events; they are to be ignored.
    #[serde(other)]
    Other,
}

/// Printed instead of events when `cswap` could not begin.
#[derive(Deserialize)]
struct Failure {
    error: serde_json::Value,
}

#[derive(Deserialize)]
struct AccountRef {
    number: u32,
}

/// Reads the events of one check, one JSON object per line. `cswap` tells only
/// once that an account needs a new login, so `locked_out` keeps those.
fn read(output: &str, locked_out: &mut BTreeSet<String>) -> Report {
    let mut report = Report::default();
    for line in output.lines().filter(|line| !line.trim().is_empty()) {
        match serde_json::from_str(line) {
            Ok(Event::Switch { to }) => report.switched_to = to.map(|account| account.number),
            Ok(Event::AllExhausted) => {
                report.problem = Some("Bütün hesapların limiti dolu.".into());
            }
            Ok(Event::AccountQuarantined { number }) => {
                locked_out.insert(number);
            }
            Ok(Event::AccountUnquarantined { number }) => {
                locked_out.remove(&number);
            }
            Ok(Event::Error { message }) => report.problem = Some(format!("cswap: {message}")),
            Ok(Event::Other) => {}
            Err(e) => {
                report.problem = Some(match serde_json::from_str::<Failure>(line) {
                    Ok(failure) => format!("cswap: {}", accounts::describe(&failure.error)),
                    Err(_) => format!("cswap çıktısı okunamadı: {e}"),
                });
            }
        }
    }
    if report.problem.is_none() && !locked_out.is_empty() {
        let numbers: Vec<_> = locked_out.iter().map(String::as_str).collect();
        report.problem = Some(format!(
            "Yeniden giriş yapman gereken hesap: {}",
            numbers.join(", ")
        ));
    }
    report
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read_once(output: &str) -> Report {
        read(output, &mut BTreeSet::new())
    }

    #[test]
    fn asks_for_a_login_until_it_is_done() {
        let mut locked_out = BTreeSet::new();
        let lost = r#"{"event":"account-quarantined","number":"2","email":"b","reason":"x"}"#;
        assert!(read(lost, &mut locked_out).problem.is_some());
        let stay = r#"{"event":"no-switch","reason":"below-threshold"}"#;
        assert!(read(stay, &mut locked_out).problem.unwrap().contains('2'));
        let back = r#"{"event":"account-unquarantined","number":"2","email":"b"}"#;
        assert_eq!(read(back, &mut locked_out), Report::default());
    }

    #[test]
    fn tells_why_a_check_could_not_begin() {
        let output =
            r#"{"schemaVersion":1,"error":{"type":"ConfigError","message":"no accounts"}}"#;
        assert_eq!(read_once(output).problem.unwrap(), "cswap: no accounts");
    }

    #[test]
    fn reports_a_switch() {
        let output = r#"{"schemaVersion":1,"event":"poll","ts":"t","active":{"number":1,"email":"a@example.com"}}
{"schemaVersion":1,"event":"switch","ts":"t","trigger":"proactive","from":{"number":1,"email":"a@example.com"},"to":{"number":2,"email":"b@example.com"},"warnings":[],"dryRun":false}
"#;
        assert_eq!(
            read_once(output),
            Report {
                switched_to: Some(2),
                problem: None
            }
        );
    }

    #[test]
    fn staying_is_no_news_and_failures_are_told() {
        let stay = r#"{"event":"no-switch","reason":"below-threshold","detail":"7d 80% < 90%"}"#;
        assert_eq!(read_once(stay), Report::default());
        let full = r#"{"event":"all-exhausted","earliestResetAt":null}"#;
        assert!(read_once(full).problem.unwrap().contains("dolu"));
        let failed = r#"{"event":"error","message":"timeout","transient":true}"#;
        assert_eq!(read_once(failed).problem.unwrap(), "cswap: timeout");
        assert!(read_once("Traceback").problem.is_some());
    }

    #[test]
    fn checks_only_while_switched_on() {
        let (switch, changes) = channel();
        let (reports, seen) = channel();
        let worker = std::thread::spawn(move || {
            run(
                &changes,
                Duration::from_millis(20),
                || Err("no".into()),
                move |report| reports.send(report).unwrap(),
            );
        });
        assert!(seen.recv_timeout(Duration::from_millis(100)).is_err());
        switch.send(true).unwrap();
        for _ in 0..3 {
            let report = seen.recv_timeout(Duration::from_secs(5)).unwrap();
            assert_eq!(report.problem.as_deref(), Some("no"));
        }
        switch.send(false).unwrap();
        std::thread::sleep(Duration::from_millis(100));
        while seen.try_recv().is_ok() {}
        assert!(seen.recv_timeout(Duration::from_millis(100)).is_err());
        drop(switch);
        worker.join().unwrap();
    }
}
