//! System notifications: on macOS those of the app itself, elsewhere through
//! the tool the desktop ships with.

use std::process::Command;

/// Which chat a notification is about, in one text that the system hands back.
#[derive(Debug, Clone, PartialEq)]
pub struct Target {
    pub window: String,
    pub chat: String,
}

#[cfg_attr(
    not(target_os = "macos"),
    allow(dead_code, reason = "clicks are only heard on macOS")
)]
impl Target {
    fn id(&self) -> String {
        format!("{} {}", self.window, self.chat)
    }

    /// Neither part has a space in it.
    pub fn from_id(id: &str) -> Option<Self> {
        let (window, chat) = id.split_once(' ')?;
        Some(Self {
            window: window.to_owned(),
            chat: chat.to_owned(),
        })
    }
}

#[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
pub fn show(target: &Target, title: &str, body: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    if crate::notification_center::is_available() {
        return crate::notification_center::show(&target.id(), title, body);
    }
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
/// there the taskbar button flashes instead. On macOS only a development
/// build comes here; a click on its notifications opens the script editor.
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
    use super::Target;

    #[test]
    fn a_target_survives_the_way_through_the_system() {
        let target = Target {
            window: "main".into(),
            chat: "7d0c-1".into(),
        };
        assert_eq!(Target::from_id(&target.id()), Some(target));
        assert_eq!(Target::from_id("other"), None);
        // Tests run outside a bundle, where the center must not be asked for.
        assert!(!crate::notification_center::is_available());
    }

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
