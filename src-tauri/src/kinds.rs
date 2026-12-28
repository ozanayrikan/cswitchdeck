//! Guesses what a project is written in from the files in its folder.

use std::fs;
use std::path::Path;

/// Python packages that make a project an AI project.
const AI_PACKAGES: [&str; 14] = [
    "torch",
    "transformers",
    "tensorflow",
    "keras",
    "vllm",
    "trl",
    "peft",
    "unsloth",
    "langchain",
    "llama-index",
    "openai",
    "anthropic",
    "sentence-transformers",
    "scikit-learn",
];

/// First match wins, so frameworks come before their language.
const MARKERS: [(&str, &str); 11] = [
    ("Cargo.toml", "rust"),
    ("go.mod", "go"),
    ("pubspec.yaml", "flutter"),
    ("Package.swift", "swift"),
    ("Gemfile", "ruby"),
    ("composer.json", "php"),
    ("build.gradle.kts", "kotlin"),
    ("build.gradle", "java"),
    ("pom.xml", "java"),
    ("CMakeLists.txt", "cpp"),
    ("Dockerfile", "docker"),
];

/// Looks in the folder itself, then in its direct subfolders.
pub fn detect(root: &Path) -> Option<&'static str> {
    if let Some(kind) = detect_in(root) {
        return Some(kind);
    }
    let mut children: Vec<_> = fs::read_dir(root)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.is_dir()
                && path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| !name.starts_with('.') && name != "node_modules")
        })
        .collect();
    children.sort();
    children.iter().find_map(|child| detect_in(child))
}

fn detect_in(dir: &Path) -> Option<&'static str> {
    let names: Vec<String> = fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .collect();
    let has = |name: &str| names.iter().any(|other| other == name);
    let has_extension = |extension: &str| names.iter().any(|name| name.ends_with(extension));

    if has("src-tauri") {
        return Some("rust");
    }
    if has("package.json") {
        let manifest = fs::read_to_string(dir.join("package.json")).unwrap_or_default();
        return Some(if manifest.contains("\"react\"") {
            "react"
        } else if has("tsconfig.json") {
            "typescript"
        } else {
            "javascript"
        });
    }
    let requirements: Vec<&String> = names
        .iter()
        .filter(|name| {
            *name == "pyproject.toml"
                || (name.starts_with("requirements") && name.ends_with(".txt"))
        })
        .collect();
    if !requirements.is_empty() || has_extension(".py") || has_extension(".ipynb") {
        let ai = requirements.iter().any(|name| {
            fs::read_to_string(dir.join(name)).is_ok_and(|text| mentions_ai_package(&text))
        });
        return Some(if ai { "ai" } else { "python" });
    }
    if has_extension(".csproj") || has_extension(".sln") {
        return Some("dotnet");
    }
    MARKERS
        .iter()
        .find(|(file, _)| has(file))
        .map(|(_, kind)| *kind)
}

fn mentions_ai_package(text: &str) -> bool {
    text.lines()
        .filter(|line| !line.trim_start().starts_with('#'))
        .flat_map(|line| line.split(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_')))
        .any(|word| AI_PACKAGES.contains(&word.to_lowercase().replace('_', "-").as_str()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kind(files: &[(&str, &str)]) -> Option<&'static str> {
        let root = tempfile::tempdir().unwrap();
        for (name, text) in files {
            let path = root.path().join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        detect(root.path())
    }

    #[test]
    fn recognises_languages_and_frameworks() {
        assert_eq!(kind(&[("main.py", "")]), Some("python"));
        assert_eq!(
            kind(&[("requirements.txt", "# torch\nflask")]),
            Some("python")
        );
        assert_eq!(
            kind(&[("pyproject.toml", "deps = [\"torch>=2\"]")]),
            Some("ai")
        );
        assert_eq!(
            kind(&[("package.json", "{}"), ("tsconfig.json", "")]),
            Some("typescript")
        );
        assert_eq!(
            kind(&[("package.json", r#"{"react":"19"}"#)]).unwrap(),
            "react"
        );
        assert_eq!(kind(&[("Dockerfile", ""), ("go.mod", "")]), Some("go"));
    }

    #[test]
    fn looks_one_level_down_and_admits_not_knowing() {
        assert_eq!(kind(&[("backend/main.py", "")]), Some("python"));
        assert_eq!(kind(&[("notes.txt", "")]), None);
        assert_eq!(detect(Path::new("/does/not/exist")), None);
    }
}
