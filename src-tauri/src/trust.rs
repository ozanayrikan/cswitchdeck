//! Whether the user has accepted Claude Code's trust question for a folder.
//! Without a terminal Claude Code does not ask it, so the app has to.

use std::path::{Path, PathBuf};

use serde_json::Value;

pub fn is_trusted(folder: &Path) -> Result<bool, String> {
    let config = config_path()?;
    if !config.exists() {
        return Ok(false);
    }
    let text = std::fs::read_to_string(&config)
        .map_err(|e| format!("Claude Code ayarları okunamadı: {e}"))?;
    let config: Value =
        serde_json::from_str(&text).map_err(|e| format!("Claude Code ayarları okunamadı: {e}"))?;
    Ok(accepted(&config, folder))
}

fn config_path() -> Result<PathBuf, String> {
    match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(dir) => Ok(PathBuf::from(dir).join(".claude.json")),
        None => Ok(std::env::home_dir()
            .ok_or("Ev dizini bulunamadı.")?
            .join(".claude.json")),
    }
}

/// Trust in a folder covers the folders inside it.
fn accepted(config: &Value, folder: &Path) -> bool {
    let Some(projects) = config.get("projects") else {
        return false;
    };
    folder.ancestors().any(|folder| {
        folder
            .to_str()
            .and_then(|folder| projects.get(folder))
            .and_then(|project| project.get("hasTrustDialogAccepted"))
            .and_then(Value::as_bool)
            == Some(true)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trust_covers_subfolders_only() {
        let config = serde_json::json!({"projects": {
            "/w/a": {"hasTrustDialogAccepted": true},
            "/w/b": {"hasTrustDialogAccepted": false},
        }});
        assert!(accepted(&config, Path::new("/w/a")));
        assert!(accepted(&config, Path::new("/w/a/sub")));
        assert!(!accepted(&config, Path::new("/w/b")));
        assert!(!accepted(&config, Path::new("/w")));
        assert!(!accepted(&Value::Null, Path::new("/w/a")));
    }
}
