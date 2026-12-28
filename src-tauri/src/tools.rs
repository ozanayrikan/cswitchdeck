//! The programs that CSwitchDeck runs: where they are and which version.

use std::process::Command;
use std::time::Duration;

use serde::Serialize;

use crate::{accounts, environment, launch};

const TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Serialize)]
pub struct Tool {
    name: &'static str,
    /// Missing when the program is not installed.
    path: Option<String>,
    version: Option<String>,
}

pub fn list() -> Result<Vec<Tool>, String> {
    let path = environment::search_path()?;
    Ok(["claude", "cswap"]
        .map(|name| {
            let Ok(program) = launch::find_program(name, &path) else {
                return Tool {
                    name,
                    path: None,
                    version: None,
                };
            };
            let mut command = Command::new(&program);
            command.arg("--version").env("PATH", &path);
            environment::hide_console(&mut command);
            let version = accounts::output_within(&mut command, TIMEOUT)
                .ok()
                .and_then(|output| version_in(&output.stdout));
            Tool {
                name,
                path: Some(program.display().to_string()),
                version,
            }
        })
        .into())
}

/// `2.1.358 (Claude Code)` and `cswap 1.5.0` both hold it as a word.
fn version_in(text: &str) -> Option<String> {
    text.split_whitespace()
        .find(|word| word.starts_with(|c: char| c.is_ascii_digit()))
        .map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::version_in;

    #[test]
    fn finds_the_version() {
        assert_eq!(
            version_in("2.1.358 (Claude Code)\n").as_deref(),
            Some("2.1.358")
        );
        assert_eq!(version_in("cswap 1.5.0").as_deref(), Some("1.5.0"));
        assert_eq!(version_in("error"), None);
    }
}
