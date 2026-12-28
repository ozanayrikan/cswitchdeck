//! System notifications through the tool each desktop ships with.

use std::process::Command;

pub fn show(title: &str, body: &str) -> Result<(), String> {
    let Some(mut command) = command(title, body) else {
        return Ok(());
    };
    let output = command
        .output()
        .map_err(|e| format!("Bildirim gösterilemedi: {e}"))?;
    if output.status.success() {
        return Ok(());
    }
    let reason = String::from_utf8_lossy(&output.stderr);
    Err(format!("Bildirim gösterilemedi: {}", reason.trim()))
}

/// The texts are arguments, never part of a script. Windows has no such tool;
/// there the taskbar button flashes instead.
fn command(title: &str, body: &str) -> Option<Command> {
    if cfg!(target_os = "macos") {
        let mut command = Command::new("osascript");
        for line in [
            "on run argv",
            "display notification (item 2 of argv) with title (item 1 of argv)",
            "end run",
        ] {
            command.args(["-e", line]);
        }
        command.args(["--", title, body]);
        Some(command)
    } else if cfg!(windows) {
        None
    } else {
        let mut command = Command::new("notify-send");
        command.args(["--app-name=CSwitchDeck", "--", title, body]);
        Some(command)
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    #[test]
    fn texts_reach_the_script_as_plain_arguments() {
        let title = "-e \" & (do shell script \"false\")";
        let command = super::command(title, "b").unwrap();
        let mut echo = std::process::Command::new(command.get_program());
        // The same call, returning the texts instead of showing them.
        echo.args(command.get_args().map(|arg| {
            if arg.to_string_lossy().starts_with("display") {
                "return (item 1 of argv) & \"|\" & (item 2 of argv)".as_ref()
            } else {
                arg
            }
        }));
        let output = echo.output().unwrap();
        assert_eq!(
            String::from_utf8_lossy(&output.stdout).trim(),
            format!("{title}|b")
        );
    }
}
