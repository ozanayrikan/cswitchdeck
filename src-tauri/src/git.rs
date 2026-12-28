//! Which branch a folder is on, read from Git's own files.

use std::fs;
use std::path::Path;

/// The branch, or the start of the commit when no branch is checked out.
/// `None` outside a repository.
pub fn branch(folder: &Path) -> Option<String> {
    let dot_git = folder
        .ancestors()
        .map(|dir| dir.join(".git"))
        .find(|path| path.exists())?;
    let git_dir = if dot_git.is_file() {
        // A worktree names its own directory there.
        let text = fs::read_to_string(&dot_git).ok()?;
        dot_git.parent()?.join(text.strip_prefix("gitdir:")?.trim())
    } else {
        dot_git
    };
    let head = fs::read_to_string(git_dir.join("HEAD")).ok()?;
    let head = head.trim();
    Some(
        head.strip_prefix("ref: refs/heads/")
            .map_or_else(|| head.chars().take(8).collect(), str::to_owned),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_branch_of_repositories_and_worktrees() {
        let root = tempfile::tempdir().unwrap();
        let repo = root.path().join("repo");
        let tree = root.path().join("tree");
        fs::create_dir_all(repo.join(".git/worktrees/t")).unwrap();
        fs::create_dir_all(repo.join("src/deep")).unwrap();
        fs::create_dir(&tree).unwrap();
        fs::write(repo.join(".git/HEAD"), "ref: refs/heads/is/yeni\n").unwrap();
        fs::write(repo.join(".git/worktrees/t/HEAD"), "0123456789abcdef\n").unwrap();
        fs::write(tree.join(".git"), "gitdir: ../repo/.git/worktrees/t\n").unwrap();
        assert_eq!(branch(&repo.join("src/deep")).as_deref(), Some("is/yeni"));
        assert_eq!(branch(&tree).as_deref(), Some("01234567"));
    }
}
