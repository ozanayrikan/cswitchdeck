//! Turns "open this session on that account" into a concrete command line.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

use serde::Deserialize;

/// Claude Code without its terminal interface: JSON lines both ways, with
/// permission questions sent to us.
const STREAM_ARGS: [&str; 17] = [
    "--print",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    // Tells when a message that waited in line is taken up.
    "--replay-user-messages",
    // Without it only the length of a thought is told, not what it is about.
    "--thinking-display",
    "summarized",
    "--permission-prompt-tool",
    "stdio",
    // The browser panel's tools; calls to them come to us as messages.
    "--mcp-config",
    r#"{"mcpServers":{"shiftdeck":{"type":"sdk","name":"shiftdeck"}}}"#,
    // The browser is the one in the panel.
    "--no-chrome",
    "--append-system-prompt",
    GUIDE,
];

const GUIDE: &str = "This conversation is shown in CSwitchDeck, a desktop app with a browser panel \
beside it. Whenever a web page has to be opened, read, tested or operated, use the \
mcp__shiftdeck__browser_* tools; do not use, suggest or mention browser extensions or other \
browsers for it. Write numbers to compare as a Markdown table with the names in the first column \
and units in the cells, without thousands separators; the app draws a chart from it. Show diagrams or interactive explanations \
with mcp__shiftdeck__show_page. When the user has to choose \
between a few answers, ask with AskUserQuestion, which shows them as buttons. Markdown tables, links and \
paths of files and images are shown as such and can be clicked.";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AccountMode {
    /// Plain `claude` on the default login, which `cswap auto` may rotate.
    Auto,
    /// `cswap run N`: the session stays on one account.
    Pinned { number: u32 },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SessionStart {
    New {
        id: String,
        worktree: bool,
        model: Option<String>,
    },
    Resume {
        id: String,
        /// Continue a conversation another account started, which sends its
        /// history with the current one. Only on the user's explicit choice.
        allow_account_switch: bool,
        /// Forgets what came after this message.
        up_to: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LaunchSpec {
    pub program: &'static str,
    pub args: Vec<String>,
}

pub fn build(mode: AccountMode, start: &SessionStart) -> LaunchSpec {
    let mut claude_args: Vec<String> = STREAM_ARGS.map(str::to_owned).into();
    match start {
        SessionStart::New {
            id,
            worktree,
            model,
        } => {
            claude_args.extend(["--session-id".to_owned(), id.clone()]);
            if *worktree {
                let short: String = id.chars().take(8).collect();
                claude_args.extend(["--worktree".to_owned(), format!("deck-{short}")]);
            }
            if let Some(model) = model {
                claude_args.extend(["--model".to_owned(), model.clone()]);
            }
        }
        SessionStart::Resume {
            id,
            allow_account_switch,
            up_to,
        } => {
            claude_args.extend(["--resume".to_owned(), id.clone()]);
            if let Some(uuid) = up_to {
                claude_args.extend(["--resume-session-at".to_owned(), uuid.clone()]);
            }
            if *allow_account_switch {
                claude_args.push("--allow-account-switch".to_owned());
            }
        }
    }

    match mode {
        AccountMode::Auto => LaunchSpec {
            program: "claude",
            args: claude_args,
        },
        AccountMode::Pinned { number } => {
            let mut args = vec!["run".to_owned(), number.to_string(), "--".to_owned()];
            args.append(&mut claude_args);
            LaunchSpec {
                program: "cswap",
                args,
            }
        }
    }
}

/// `path` followed by the usual per-user install locations it does not contain.
pub fn extend_path(path: &OsStr, home: &Path) -> OsString {
    let mut dirs: Vec<PathBuf> = std::env::split_paths(path).collect();
    for extra in [
        home.join(".local/bin"),
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ] {
        if !dirs.contains(&extra) {
            dirs.push(extra);
        }
    }
    // Every entry came from split_paths or is a constant without a separator,
    // except `home`; a home containing the separator cannot be on PATH at all.
    std::env::join_paths(dirs).unwrap_or_else(|_| path.to_owned())
}

pub fn find_program(name: &str, path: &OsStr) -> Result<PathBuf, String> {
    let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    std::env::split_paths(path)
        .map(|dir| dir.join(&file))
        .find(|candidate| candidate.is_file())
        .ok_or_else(|| format!("Kurulu değil ya da PATH içinde değil: {name}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn resume(allow_account_switch: bool) -> SessionStart {
        SessionStart::Resume {
            id: "abc".into(),
            allow_account_switch,
            up_to: None,
        }
    }

    #[test]
    fn going_back_names_the_last_message_that_stays() {
        let start = SessionStart::Resume {
            id: "abc".into(),
            allow_account_switch: false,
            up_to: Some("a1".into()),
        };
        let spec = build(AccountMode::Auto, &start);
        assert_eq!(
            spec.args[STREAM_ARGS.len()..],
            ["--resume", "abc", "--resume-session-at", "a1"]
        );
    }

    #[test]
    fn auto_mode_runs_plain_claude() {
        let spec = build(AccountMode::Auto, &resume(false));
        assert_eq!(spec.program, "claude");
        assert_eq!(spec.args[..STREAM_ARGS.len()], STREAM_ARGS);
        assert_eq!(spec.args[STREAM_ARGS.len()..], ["--resume", "abc"]);
    }

    #[test]
    fn switching_accounts_adds_the_explicit_flag() {
        let spec = build(AccountMode::Auto, &resume(true));
        assert_eq!(spec.args.last().unwrap(), "--allow-account-switch");
    }

    #[test]
    fn pinned_mode_forwards_claude_args_after_separator() {
        let start = SessionStart::New {
            id: "12345678-aaaa".into(),
            worktree: true,
            model: Some("opus".into()),
        };
        let spec = build(AccountMode::Pinned { number: 2 }, &start);
        assert_eq!(spec.program, "cswap");
        assert_eq!(spec.args[..3], ["run", "2", "--"]);
        assert_eq!(
            spec.args[3 + STREAM_ARGS.len()..],
            [
                "--session-id",
                "12345678-aaaa",
                "--worktree",
                "deck-12345678",
                "--model",
                "opus"
            ]
        );
    }

    #[test]
    fn extend_path_keeps_order_and_adds_no_duplicates() {
        let home = Path::new("/home/u");
        let once = extend_path(OsStr::new("/usr/bin"), home);
        assert_eq!(std::env::split_paths(&once).next(), Some("/usr/bin".into()));
        assert_eq!(extend_path(&once, home), once);
    }

    #[test]
    fn missing_program_is_reported_by_name() {
        let dir = tempfile::tempdir().unwrap();
        let error = find_program("claude", dir.path().as_os_str()).unwrap_err();
        assert!(error.contains("claude"));
    }
}
