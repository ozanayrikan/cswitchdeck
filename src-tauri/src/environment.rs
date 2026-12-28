//! PATH as the user's shell sees it. Apps opened from Finder or a desktop
//! launcher get a minimal PATH without `claude`, `cswap` or `node`.

use std::ffi::OsString;
use std::sync::OnceLock;

use crate::launch;

/// Set by a Claude Code session for its children; inherited, they would make
/// our sessions look nested.
pub const NESTED_SESSION_VARS: [&str; 5] = [
    "CLAUDECODE",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_SSE_PORT",
];

/// Keeps a console window from flashing up for each command on Windows.
pub fn hide_console(command: &mut std::process::Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = command;
}

pub fn search_path() -> Result<OsString, String> {
    static PATH: OnceLock<OsString> = OnceLock::new();
    if let Some(path) = PATH.get() {
        return Ok(path.clone());
    }
    let home = std::env::home_dir().ok_or("Ev dizini bulunamadı.")?;
    let inherited = std::env::var_os("PATH").unwrap_or_default();
    match shell_path() {
        Ok(path) => Ok(PATH
            .get_or_init(|| launch::extend_path(&path, &home))
            .clone()),
        // Not remembered: a shell that was slow once may answer next time.
        Err(reason) => {
            eprintln!("cswitchdeck: using the inherited PATH: {reason}");
            Ok(launch::extend_path(&inherited, &home))
        }
    }
}

#[cfg(unix)]
fn shell_path() -> Result<OsString, String> {
    use std::process::{Command, Stdio};
    use std::sync::mpsc;
    use std::time::Duration;

    const MARK: &str = "__CSWITCHDECK_PATH__";
    let shell = std::env::var_os("SHELL").ok_or("SHELL is not set")?;
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let output = Command::new(shell)
            .args([
                "-ilc",
                &format!("printf '{MARK}%s{MARK}' \"$(printenv PATH)\""),
            ])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output();
        // The receiver is gone only after the timeout below was reported.
        let _ = sender.send(output);
    });
    let output = receiver
        .recv_timeout(Duration::from_secs(5))
        .map_err(|_| "the login shell did not answer in time")?
        .map_err(|e| format!("the login shell did not start: {e}"))?;
    let text = String::from_utf8_lossy(&output.stdout);
    match text.split(MARK).nth(1) {
        Some(path) if !path.is_empty() => Ok(path.into()),
        _ => Err("the login shell printed no PATH".into()),
    }
}

#[cfg(not(unix))]
fn shell_path() -> Result<OsString, String> {
    std::env::var_os("PATH").ok_or_else(|| "PATH is not set".into())
}
