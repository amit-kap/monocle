//! Git for notes that live in a repository. Monocle runs the `git` the user
//! already has, never a library of its own, and only these few commands: read
//! a note's committed text, commit that one note, put it back to the last
//! commit, and push. Decision 40 in `docs/decisions.md`.

use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

use serde::Serialize;

/// Where `git` usually lives on a Mac. An app started from the Dock gets a bare
/// PATH, so Homebrew's git would otherwise never be found.
const EXTRA_PATH: &str = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";

/// A push that hears nothing back for this long is stopped.
const PUSH_TIMEOUT: Duration = Duration::from_secs(60);

/// What git knows about one note.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitNote {
    /// The repository's top folder.
    pub root: String,
    /// The note's text in the last commit, or None when it was never committed.
    pub head: Option<String>,
    /// The current branch, or None on a detached HEAD.
    pub branch: Option<String>,
    /// Whether the repository has a remote to push to.
    pub remote: bool,
    /// Commits on this branch that are not on the remote yet.
    pub ahead: u32,
}

/// The folder holding `.git` above `path`, if any. A `.git` file counts too:
/// that is a worktree or a submodule.
pub fn repo_root(path: &Path) -> Option<PathBuf> {
    let mut dir = if path.is_dir() { Some(path) } else { path.parent() };
    while let Some(d) = dir {
        if d.join(".git").exists() {
            return Some(d.to_path_buf());
        }
        dir = d.parent();
    }
    None
}

fn git(root: &Path) -> Command {
    let mut cmd = Command::new("git");
    let path = std::env::var("PATH").unwrap_or_default();
    cmd.current_dir(root)
        .env("PATH", format!("{EXTRA_PATH}:{path}"))
        // Never wait for a password or a passphrase: there is no terminal.
        .env("GIT_TERMINAL_PROMPT", "0")
        // Reading must not take locks an agent's git is waiting on.
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("LC_ALL", "C")
        .stdin(Stdio::null());
    if std::env::var_os("GIT_SSH_COMMAND").is_none() {
        cmd.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");
    }
    cmd
}

fn run(root: &Path, args: &[&str]) -> Result<Output, String> {
    git(root)
        .args(args)
        .output()
        .map_err(|e| format!("Couldn't run git: {e}"))
}

/// Run and return stdout, or git's own message as the error.
fn run_ok(root: &Path, args: &[&str]) -> Result<String, String> {
    let out = run(root, args)?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(message(&out))
    }
}

fn message(out: &Output) -> String {
    let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if !err.is_empty() {
        return err;
    }
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

/// The note's path inside the repository, with `/` separators.
fn relative(root: &Path, path: &Path) -> Result<String, String> {
    path.strip_prefix(root)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .map_err(|_| "The note is outside its repository".to_string())
}

/// The repository a note belongs to, unless git ignores the note, in which
/// case it is treated as any other note.
fn tracked_root(path: &Path) -> Option<(PathBuf, String)> {
    let root = repo_root(path)?;
    let rel = relative(&root, path).ok()?;
    // Exit 0 means ignored; 1 means not; anything else means git failed.
    let ignored = run(&root, &["check-ignore", "-q", "--", &rel]).ok()?;
    match ignored.status.code() {
        Some(1) => Some((root, rel)),
        _ => None,
    }
}

/// What git knows about the note, or None when it is not in a repository.
pub fn note(path: &Path) -> Option<GitNote> {
    let (root, rel) = tracked_root(path)?;
    let head = run(&root, &["show", &format!("HEAD:{rel}")])
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned());
    let branch = run_ok(&root, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let remote = run_ok(&root, &["remote"])
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    let ahead = if !remote {
        0
    } else {
        // With an upstream, what it lacks; without one, every commit no remote has.
        run_ok(&root, &["rev-list", "--count", "@{upstream}..HEAD"])
            .or_else(|_| run_ok(&root, &["rev-list", "--count", "HEAD", "--not", "--remotes"]))
            .ok()
            .and_then(|s| s.trim().parse().ok())
            .unwrap_or(0)
    };
    Some(GitNote {
        root: root.to_string_lossy().into_owned(),
        head,
        branch,
        remote,
        ahead,
    })
}

/// For each path, whether it is a note git tracks (in a repository, not ignored).
pub fn in_repo(paths: &[String]) -> Vec<bool> {
    paths
        .iter()
        .map(|p| tracked_root(Path::new(p)).is_some())
        .collect()
}

/// Every note with uncommitted changes (staged, unstaged or never committed)
/// in the repositories that hold `paths`. Each path may be a repository's top
/// folder or any folder inside one; ignored notes are left out.
pub fn dirty(paths: &[String]) -> Vec<String> {
    let mut roots: Vec<PathBuf> = paths
        .iter()
        .filter_map(|p| repo_root(Path::new(p)))
        .collect();
    roots.sort();
    roots.dedup();
    let mut out = Vec::new();
    for root in roots {
        let Ok(status) = run_ok(
            &root,
            &[
                "status",
                "--porcelain=v1",
                "-z",
                "--untracked-files=all",
                "--",
                ":(icase)*.md",
                ":(icase)*.markdown",
            ],
        ) else {
            continue;
        };
        out.extend(parse_status(&status).into_iter().map(|rel| {
            root.join(rel).to_string_lossy().into_owned()
        }));
    }
    out
}

/// The paths in `git status --porcelain=v1 -z` output. A rename or copy is
/// followed by its old path, which is skipped; a deleted note is left out.
fn parse_status(status: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut entries = status.split('\0').filter(|e| !e.is_empty());
    while let Some(entry) = entries.next() {
        if entry.len() < 4 {
            continue;
        }
        let (code, path) = entry.split_at(3);
        let code = code.as_bytes();
        if code[0] == b'R' || code[0] == b'C' {
            entries.next();
        }
        if code[0] == b'D' || code[1] == b'D' {
            continue;
        }
        out.push(path.to_string());
    }
    out
}

/// Commit this one note, whatever else is staged. Other staged files stay staged.
pub fn commit(path: &Path, message: &str) -> Result<(), String> {
    let message = message.trim();
    if message.is_empty() {
        return Err("Write a commit message first".into());
    }
    let (root, rel) = tracked_root(path).ok_or("This note is not in a git repository")?;
    run_ok(&root, &["add", "--", &rel])?;
    run_ok(&root, &["commit", "--quiet", "-m", message, "--only", "--", &rel])?;
    Ok(())
}

/// Put the note back to its last commit, in the index and on disk.
pub fn discard(path: &Path) -> Result<(), String> {
    let (root, rel) = tracked_root(path).ok_or("This note is not in a git repository")?;
    run_ok(
        &root,
        &["restore", "--source=HEAD", "--staged", "--worktree", "--", &rel],
    )?;
    Ok(())
}

/// Push the current branch. A branch with no upstream yet is pushed to the
/// first remote and set to track it.
pub fn push(path: &Path) -> Result<(), String> {
    let (root, _) = tracked_root(path).ok_or("This note is not in a git repository")?;
    let has_upstream = run_ok(&root, &["rev-parse", "--abbrev-ref", "@{upstream}"]).is_ok();
    let args: Vec<String> = if has_upstream {
        vec!["push".into()]
    } else {
        let remote = run_ok(&root, &["remote"])?
            .lines()
            .next()
            .map(str::to_string)
            .ok_or("This repository has no remote to push to")?;
        vec!["push".into(), "--set-upstream".into(), remote, "HEAD".into()]
    };
    let mut child = git(&root)
        .args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Couldn't run git: {e}"))?;
    let start = Instant::now();
    loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(_) => break,
            None if start.elapsed() > PUSH_TIMEOUT => {
                let _ = child.kill();
                return Err("Push took too long and was stopped".into());
            }
            None => std::thread::sleep(Duration::from_millis(100)),
        }
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(message(&out))
    }
}

/// Whether a changed path inside `.git` can change what the Changes pane shows:
/// a commit, a checkout, a reset or a push moves HEAD or a ref.
pub fn moves_head(path: &Path) -> Option<PathBuf> {
    let parts: Vec<_> = path.components().collect();
    let at = parts.iter().position(|c| c.as_os_str() == ".git")?;
    let inside: Vec<_> = parts[at + 1..]
        .iter()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect();
    let first = inside.first()?;
    let relevant = matches!(first.as_ref(), "HEAD" | "packed-refs" | "refs");
    if !relevant {
        return None;
    }
    let root: PathBuf = parts[..at].iter().collect();
    Some(root)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("monocle-git-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        // macOS hands out /var/..., which is a link to /private/var/...
        dir.canonicalize().unwrap()
    }

    fn repo(name: &str) -> PathBuf {
        let dir = scratch(name);
        for args in [
            vec!["init", "-q", "-b", "main"],
            vec!["config", "user.name", "Test"],
            vec!["config", "user.email", "test@example.com"],
            vec!["config", "commit.gpgsign", "false"],
        ] {
            run_ok(&dir, &args).unwrap();
        }
        dir
    }

    #[test]
    fn a_note_outside_a_repository_has_no_git() {
        let dir = scratch("plain");
        let note_path = dir.join("a.md");
        fs::write(&note_path, "x").unwrap();
        assert_eq!(note(&note_path), None);
        assert_eq!(in_repo(&[note_path.to_string_lossy().into()]), vec![false]);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_ignored_note_is_treated_as_a_plain_note() {
        let dir = repo("ignored");
        fs::write(dir.join(".gitignore"), "drafts/\n").unwrap();
        fs::create_dir_all(dir.join("drafts")).unwrap();
        let note_path = dir.join("drafts/a.md");
        fs::write(&note_path, "x").unwrap();
        assert_eq!(note(&note_path), None);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn commits_only_the_note_and_reads_it_back_as_head() {
        let dir = repo("commit");
        let a = dir.join("a.md");
        let b = dir.join("b.md");
        fs::write(&a, "one\n").unwrap();
        fs::write(&b, "other\n").unwrap();

        let fresh = note(&a).unwrap();
        assert_eq!(fresh.head, None);
        assert_eq!(fresh.root, dir.to_string_lossy());
        assert!(!fresh.remote);

        commit(&a, "Add a").unwrap();
        assert_eq!(note(&a).unwrap().head.as_deref(), Some("one\n"));
        assert_eq!(note(&a).unwrap().branch.as_deref(), Some("main"));
        // b was never committed or staged by committing a.
        assert_eq!(note(&b).unwrap().head, None);
        let status = run_ok(&dir, &["status", "--porcelain"]).unwrap();
        assert!(status.contains("?? b.md"), "{status}");

        assert!(commit(&a, "  ").is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn discard_puts_the_note_back_to_its_last_commit() {
        let dir = repo("discard");
        let a = dir.join("a.md");
        fs::write(&a, "kept\n").unwrap();
        commit(&a, "Add a").unwrap();
        fs::write(&a, "agent edit\n").unwrap();
        run_ok(&dir, &["add", "a.md"]).unwrap();
        discard(&a).unwrap();
        assert_eq!(fs::read_to_string(&a).unwrap(), "kept\n");
        assert_eq!(run_ok(&dir, &["status", "--porcelain"]).unwrap(), "");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn counts_commits_ahead_and_pushes_them() {
        let remote = scratch("remote");
        run_ok(&remote, &["init", "-q", "--bare", "-b", "main"]).unwrap();
        let dir = repo("push");
        run_ok(&dir, &["remote", "add", "origin", &remote.to_string_lossy()]).unwrap();
        let a = dir.join("a.md");
        fs::write(&a, "one\n").unwrap();
        commit(&a, "Add a").unwrap();

        let before = note(&a).unwrap();
        assert!(before.remote);
        assert_eq!(before.ahead, 1);

        push(&a).unwrap();
        assert_eq!(note(&a).unwrap().ahead, 0);

        fs::write(&a, "two\n").unwrap();
        commit(&a, "Edit a").unwrap();
        assert_eq!(note(&a).unwrap().ahead, 1);
        push(&a).unwrap();
        assert_eq!(note(&a).unwrap().ahead, 0);

        fs::remove_dir_all(&dir).unwrap();
        fs::remove_dir_all(&remote).unwrap();
    }

    #[test]
    fn lists_uncommitted_notes_only() {
        let dir = repo("dirty");
        fs::create_dir_all(dir.join("docs")).unwrap();
        fs::write(dir.join(".gitignore"), "skip.md\n").unwrap();
        for (name, text) in [("a.md", "a\n"), ("docs/b.md", "b\n"), ("code.rs", "x\n")] {
            fs::write(dir.join(name), text).unwrap();
        }
        run_ok(&dir, &["add", "."]).unwrap();
        run_ok(&dir, &["commit", "-q", "-m", "init"]).unwrap();
        let place = dir.join("docs").to_string_lossy().into_owned();
        assert!(dirty(&[place.clone()]).is_empty());

        fs::write(dir.join("docs/b.md"), "edited\n").unwrap();
        fs::write(dir.join("New Note.MD"), "new\n").unwrap();
        fs::write(dir.join("skip.md"), "ignored\n").unwrap();
        fs::write(dir.join("code.rs"), "changed\n").unwrap();
        let mut found = dirty(&[place, dir.to_string_lossy().into_owned()]);
        found.sort();
        let root = dir.to_string_lossy();
        assert_eq!(found, vec![format!("{root}/New Note.MD"), format!("{root}/docs/b.md")]);

        commit(&dir.join("docs/b.md"), "Edit b").unwrap();
        assert_eq!(dirty(&[root.to_string()]), vec![format!("{root}/New Note.MD")]);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn parses_renames_and_skips_deleted_notes() {
        let status = "R  new.md\0old.md\0 M a b.md\0 D gone.md\0?? x.md\0";
        assert_eq!(parse_status(status), vec!["new.md", "a b.md", "x.md"]);
    }

    #[test]
    fn spots_head_and_ref_moves_inside_dot_git() {
        let root = Some(PathBuf::from("/p/repo"));
        assert_eq!(moves_head(Path::new("/p/repo/.git/HEAD")), root);
        assert_eq!(moves_head(Path::new("/p/repo/.git/refs/heads/main")), root);
        assert_eq!(moves_head(Path::new("/p/repo/.git/packed-refs")), root);
        assert_eq!(moves_head(Path::new("/p/repo/.git/objects/ab/cdef")), None);
        assert_eq!(moves_head(Path::new("/p/repo/.git/index")), None);
        assert_eq!(moves_head(Path::new("/p/repo/notes/a.md")), None);
    }
}
