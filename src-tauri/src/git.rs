//! Git for notes that live in a repository. Monocle runs the `git` the user
//! already has, never a library of its own, and only these few commands: read
//! a note's committed text, commit that one note, put it back to the last
//! commit, and push. Decision 40 in `docs/decisions.md`.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;

/// Where `git` usually lives on a Mac. An app started from the Dock gets a bare
/// PATH, so Homebrew's git would otherwise never be found.
const EXTRA_PATH: &str = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";

/// A push or pull that hears nothing back for this long is stopped.
const PUSH_TIMEOUT: Duration = Duration::from_secs(60);

/// A fetch runs in the background, so it gives up sooner.
const FETCH_TIMEOUT: Duration = Duration::from_secs(30);

/// Local commands (add, commit, restore) must not hold the panel busy forever
/// if a user's own hook or a slow disk stalls them.
const LOCAL_TIMEOUT: Duration = Duration::from_secs(30);

/// The error a note in a repository gets when this Mac has no git. The UI
/// matches on it.
pub const GIT_MISSING: &str = "git-missing";

/// The git found last time. Only a find is kept: a Mac without git is asked
/// again, so installing it works without a restart.
static GIT: Mutex<Option<PathBuf>> = Mutex::new(None);

/// What git knows about one note.
/// What `dirty` found across every repository it asked.
#[derive(Serialize, Debug, Default, PartialEq)]
pub struct Dirty {
    /// Notes with uncommitted changes, from every repository that answered.
    pub notes: Vec<String>,
    /// Git's message from the first repository that could not be read.
    pub problem: Option<String>,
}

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
    /// Commits on the remote that this branch does not have yet, as of the
    /// last fetch.
    pub behind: u32,
    /// The chosen remote's host (`github.com`), to name it in messages.
    pub host: Option<String>,
}

/// A real git, never Apple's `/usr/bin/git` stand-in: run without the developer
/// tools installed, that one asks the user to install them.
pub fn find_git() -> Option<PathBuf> {
    if let Some(found) = GIT.lock().unwrap().clone() {
        return Some(found);
    }
    let path = std::env::var("PATH").unwrap_or_default();
    let mut dirs: Vec<PathBuf> = EXTRA_PATH
        .split(':')
        .chain(path.split(':'))
        .filter(|d| !d.is_empty())
        .map(PathBuf::from)
        .collect();
    dirs.dedup();
    let stand_in = Path::new("/usr/bin");
    let mut found = dirs
        .iter()
        .filter(|d| !cfg!(target_os = "macos") || d.as_path() != stand_in)
        .map(|d| d.join("git"))
        .find(|g| g.is_file());
    if found.is_none() && cfg!(target_os = "macos") {
        // The stand-in is real when the developer tools are installed: ask
        // xcode-select, which never prompts, where they are.
        found = Command::new("/usr/bin/xcode-select")
            .arg("-p")
            .stdin(Stdio::null())
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| PathBuf::from(String::from_utf8_lossy(&o.stdout).trim()).join("usr/bin/git"))
            .filter(|g| g.is_file());
    }
    if let Some(git) = &found {
        *GIT.lock().unwrap() = Some(git.clone());
    }
    found
}

/// `github.com` from a remote URL: `git@github.com:me/x.git`,
/// `https://github.com/me/x` or `ssh://git@host:22/x`.
fn url_host(url: &str) -> Option<String> {
    let rest = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    let authority = if url.contains("://") {
        rest.split(['/', '?', '#']).next()?
    } else {
        if rest.starts_with('/') {
            return None;
        }
        let end = rest.find([':', '/']).unwrap_or(rest.len());
        &rest[..end]
    };
    // Userinfo sits before the authority's last `@`; an `@` in the path must
    // not be mistaken for it.
    let authority = authority.rsplit_once('@').map(|(_, host)| host).unwrap_or(authority);
    let host = authority.split(':').next()?.trim();
    (!host.is_empty()).then(|| host.to_lowercase())
}

/// Canonical composition for a file name: macOS stores names decomposed, while
/// git stores them composed by default, so `git show HEAD:<path>` needs NFC.
#[cfg(target_os = "macos")]
fn precomposed(name: &str) -> String {
    use objc2_foundation::NSString;
    NSString::from_str(name)
        .precomposedStringWithCanonicalMapping()
        .to_string()
}

#[cfg(not(target_os = "macos"))]
fn precomposed(name: &str) -> String {
    name.to_string()
}

/// The remote a branch records in its own config (`branch.<name>.remote`),
/// unless it points at the local repository itself.
fn configured_remote(root: &Path, branch: &str) -> Option<String> {
    run_ok(root, &["config", "--get", &format!("branch.{branch}.remote")])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|r| !r.is_empty() && r != ".")
}

/// The branch's upstream remote, when it has one.
fn upstream_remote(root: &Path, branch: &str) -> Option<String> {
    run_ok(root, &["rev-parse", "--abbrev-ref", "@{upstream}"])
        .ok()
        .and_then(|_| configured_remote(root, branch))
}

/// The remote to use for a branch: its upstream when it has one, otherwise
/// `origin` when present, otherwise the branch's configured remote, and only
/// then the first listed remote.
fn choose_remote(root: &Path, branch: Option<&str>) -> Option<String> {
    let remotes: Vec<String> = run_ok(root, &["remote"])
        .ok()?
        .lines()
        .map(str::to_string)
        .filter(|r| !r.is_empty())
        .collect();
    if remotes.is_empty() {
        return None;
    }
    if let Some(branch) = branch {
        if let Some(upstream) = upstream_remote(root, branch) {
            if remotes.contains(&upstream) {
                return Some(upstream);
            }
        }
    }
    if remotes.iter().any(|r| r == "origin") {
        return Some("origin".to_string());
    }
    if let Some(branch) = branch {
        if let Some(configured) = configured_remote(root, branch) {
            if remotes.contains(&configured) {
                return Some(configured);
            }
        }
    }
    remotes.into_iter().next()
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

fn git(root: &Path) -> Result<Command, String> {
    let program = find_git().ok_or(GIT_MISSING)?;
    let mut cmd = Command::new(program);
    let path = std::env::var("PATH").unwrap_or_default();
    cmd.current_dir(root)
        .env("PATH", format!("{EXTRA_PATH}:{path}"))
        // Never wait for a password or a passphrase: there is no terminal.
        .env("GIT_TERMINAL_PROMPT", "0")
        // Reading must not take locks an agent's git is waiting on.
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("LC_ALL", "C")
        // Nothing may wait on an editor: there is no one to close it.
        .env("GIT_EDITOR", ":")
        .env("GIT_MERGE_AUTOEDIT", "no")
        // A repository's own config is untrusted: never run its fsmonitor,
        // hooks or external diff program, whichever command this is.
        .env("GIT_EXTERNAL_DIFF", "/usr/bin/true")
        .args([
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "diff.external=/usr/bin/true",
        ])
        .stdin(Stdio::null());
    if std::env::var_os("GIT_SSH_COMMAND").is_none() {
        cmd.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");
    }
    Ok(cmd)
}

fn run(root: &Path, args: &[&str]) -> Result<Output, String> {
    git(root)?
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

/// A pathspec that matches the note's own path and nothing else, even when the
/// name holds glob characters (`[WIP] plan.md`, `Why?.md`, `a*.md`).
fn literal_pathspec(rel: &str) -> String {
    format!(":(literal){rel}")
}

/// The repository a note belongs to, unless git ignores the note, in which
/// case it is treated as any other note.
fn tracked_root(path: &Path) -> Option<(PathBuf, String)> {
    let root = repo_root(path)?;
    let rel = relative(&root, path).ok()?;
    // Exit 0 means ignored; 1 means not; anything else means git failed.
    // check-ignore takes plain pathnames, not pathspecs, so it is already literal.
    let ignored = run(&root, &["check-ignore", "-q", "--", &rel]).ok()?;
    match ignored.status.code() {
        Some(1) => Some((root, rel)),
        _ => None,
    }
}

/// What git knows about the note, or None when it is not in a repository.
/// A note in a repository on a Mac without git is `GIT_MISSING`.
pub fn note(path: &Path) -> Result<Option<GitNote>, String> {
    if find_git().is_none() {
        return match repo_root(path) {
            Some(_) => Err(GIT_MISSING.into()),
            None => Ok(None),
        };
    }
    let Some((root, rel)) = tracked_root(path) else {
        return Ok(None);
    };
    let root = fs::canonicalize(&root).unwrap_or(root);
    let composed = precomposed(&rel);
    let show = |path: &str| {
        run(&root, &["show", &format!("HEAD:{path}")])
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
    };
    let head = show(&composed).or_else(|| {
        if composed == rel {
            None
        } else {
            show(&rel)
        }
    });
    let branch = run_ok(&root, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let chosen_remote = choose_remote(&root, branch.as_deref());
    let remote = chosen_remote.is_some();
    let host = chosen_remote
        .and_then(|r| run_ok(&root, &["remote", "get-url", &r]).ok())
        .and_then(|url| url_host(url.trim()));
    let ahead = if !remote || branch.is_none() {
        0
    } else {
        // With an upstream, what it lacks; without one, every commit no remote has.
        run_ok(&root, &["rev-list", "--count", "@{upstream}..HEAD"])
            .or_else(|_| run_ok(&root, &["rev-list", "--count", "HEAD", "--not", "--remotes"]))
            .ok()
            .and_then(|s| s.trim().parse().ok())
            .unwrap_or(0)
    };
    let behind = run_ok(&root, &["rev-list", "--count", "HEAD..@{upstream}"])
        .ok()
        .and_then(|s| s.trim().parse().ok())
        .unwrap_or(0);
    Ok(Some(GitNote {
        root: root.to_string_lossy().into_owned(),
        head,
        branch,
        remote,
        ahead,
        behind,
        host,
    }))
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
/// folder or any folder inside one; ignored notes are left out. A repository git
/// can't read never hides the answer of the others, and a leftover worktree
/// whose repository is gone is skipped: there is nothing to ask.
pub fn dirty(paths: &[String]) -> Dirty {
    let mut roots: Vec<PathBuf> = paths
        .iter()
        .filter_map(|p| repo_root(Path::new(p)))
        .filter(|root| !is_orphan(root))
        .collect();
    roots.sort();
    roots.dedup();
    let mut out = Dirty::default();
    for root in roots {
        let status = match run_ok(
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
        ) {
            Ok(status) => status,
            Err(error) => {
                out.problem.get_or_insert(error);
                continue;
            }
        };
        out.notes.extend(parse_status(&status).into_iter().map(|rel| {
            root.join(rel).to_string_lossy().into_owned()
        }));
    }
    out
}

/// Whether `root` is a worktree whose `.git` file points at a folder that no
/// longer exists, as when the repository was moved or the worktree pruned.
fn is_orphan(root: &Path) -> bool {
    let Ok(link) = fs::read_to_string(root.join(".git")) else {
        return false;
    };
    link.trim()
        .strip_prefix("gitdir:")
        .is_some_and(|dir| matches!(root.join(dir.trim()).try_exists(), Ok(false)))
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
        if matches!(code[0], b'R' | b'C') || matches!(code[1], b'R' | b'C') {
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
    let spec = literal_pathspec(&rel);
    run_timed(&root, &["add", "--", &spec], LOCAL_TIMEOUT, "Commit")?;
    run_timed(
        &root,
        &["commit", "--quiet", "-m", message, "--only", "--", &spec],
        LOCAL_TIMEOUT,
        "Commit",
    )?;
    Ok(())
}

/// Put the note back to its last commit, in the index and on disk.
pub fn discard(path: &Path) -> Result<(), String> {
    let (root, rel) = tracked_root(path).ok_or("This note is not in a git repository")?;
    let spec = literal_pathspec(&rel);
    run_timed(
        &root,
        &["restore", "--source=HEAD", "--staged", "--worktree", "--", &spec],
        LOCAL_TIMEOUT,
        "Discard",
    )?;
    Ok(())
}

/// Push the current branch. A branch with no upstream yet is pushed to its
/// chosen remote (`origin` when present, otherwise its configured remote) and
/// set to track it.
pub fn push(path: &Path) -> Result<(), String> {
    let (root, _) = tracked_root(path).ok_or("This note is not in a git repository")?;
    let has_upstream = run_ok(&root, &["rev-parse", "--abbrev-ref", "@{upstream}"]).is_ok();
    let branch = run_ok(&root, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let args: Vec<String> = if has_upstream {
        vec!["push".into()]
    } else {
        let remote = choose_remote(&root, branch.as_deref())
            .ok_or("This repository has no remote to push to")?;
        vec!["push".into(), "--set-upstream".into(), remote, "HEAD".into()]
    };
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    run_timed(&root, &args, PUSH_TIMEOUT, "Push")
}

/// Run git, draining stdout and stderr while it runs so a command with more
/// output than a pipe buffer cannot deadlock. A killed child is waited for so
/// it is reaped, and the call stops after `limit`.
fn run_timed(root: &Path, args: &[&str], limit: Duration, what: &str) -> Result<(), String> {
    let mut child = git(root)?
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Couldn't run git: {e}"))?;
    let mut stdout = child.stdout.take().ok_or("Couldn't read git output")?;
    let mut stderr = child.stderr.take().ok_or("Couldn't read git output")?;
    let out_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf);
        buf
    });
    let err_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stderr.read_to_end(&mut buf);
        buf
    });
    let start = Instant::now();
    let status = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => break status,
            None if start.elapsed() > limit => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("{what} took too long and was stopped"));
            }
            None => std::thread::sleep(Duration::from_millis(20)),
        }
    };
    let stdout = out_thread.join().unwrap_or_default();
    let stderr = err_thread.join().unwrap_or_default();
    let out = Output {
        status,
        stdout,
        stderr,
    };
    if out.status.success() {
        Ok(())
    } else {
        Err(message(&out))
    }
}

/// Bring the remote's commits for this branch up to date, so `behind` counts
/// them. Nothing in the working folder changes.
pub fn fetch(path: &Path) -> Result<(), String> {
    let (root, _) = tracked_root(path).ok_or("This note is not in a git repository")?;
    run_timed(&root, &["fetch", "--quiet"], FETCH_TIMEOUT, "Fetch")
}

/// Bring the remote's new commits into this branch, never leaving the
/// repository half-merged. With no commits of our own it only fast-forwards,
/// which works around uncommitted changes the commits don't touch. With commits
/// on both sides ours are replayed on top; if they clash, everything is put
/// back as it was and git's message says why.
pub fn pull(path: &Path) -> Result<(), String> {
    let (root, _) = tracked_root(path).ok_or("This note is not in a git repository")?;
    run_ok(&root, &["rev-parse", "--abbrev-ref", "@{upstream}"])
        .map_err(|_| "There is no tracking information for the current branch.".to_string())?;
    let ahead: u32 = run_ok(&root, &["rev-list", "--count", "@{upstream}..HEAD"])?
        .trim()
        .parse()
        .unwrap_or(0);
    let args: &[&str] = if ahead == 0 {
        &["pull", "--quiet", "--ff-only"]
    } else {
        &["pull", "--quiet", "--rebase", "--no-autostash"]
    };
    let result = run_timed(&root, args, PUSH_TIMEOUT, "Pull");
    if result.is_err() && rebasing(&root) {
        let _ = run(&root, &["rebase", "--abort"]);
    }
    result
}

/// Whether a rebase stopped half-way in this repository.
fn rebasing(root: &Path) -> bool {
    run_ok(root, &["rev-parse", "--git-path", "rebase-merge"])
        .into_iter()
        .chain(run_ok(root, &["rev-parse", "--git-path", "rebase-apply"]))
        .any(|p| root.join(p.trim()).exists())
}

/// Where the working tree lives for an actual git dir. A normal repo's
/// `.git` folder is beside its worktree; a linked worktree names its `.git`
/// file in `worktrees/<name>/gitdir`; a submodule's gitdir lives under the
/// superproject's `.git/modules/` and records `core.worktree` in its config.
fn worktree_of_gitdir(gitdir: &Path) -> Option<PathBuf> {
    let gitdir_file = gitdir.join("gitdir");
    if let Ok(text) = fs::read_to_string(&gitdir_file) {
        let target = text.trim();
        if !target.is_empty() {
            let target_path = if Path::new(target).is_absolute() {
                PathBuf::from(target)
            } else {
                gitdir.join(target)
            };
            let root = if target_path.file_name().and_then(|n| n.to_str()) == Some(".git") {
                target_path.parent().map(Path::to_path_buf)
            } else {
                Some(target_path)
            };
            if let Some(root) = root {
                return Some(root);
            }
        }
    }
    if let Ok(config) = fs::read_to_string(gitdir.join("config")) {
        for line in config.lines() {
            let trimmed = line.trim();
            if let Some(value) = trimmed
                .strip_prefix("worktree")
                .and_then(|rest| rest.trim_start().strip_prefix('='))
            {
                let value = value.trim();
                if !value.is_empty() {
                    let root = if Path::new(value).is_absolute() {
                        PathBuf::from(value)
                    } else {
                        gitdir.join(value)
                    };
                    return Some(root);
                }
            }
        }
    }
    // A submodule gitdir under `.git/modules/a/b` sits below the same
    // relative path in the superproject.
    let parts: Vec<_> = gitdir.components().collect();
    let at = parts.iter().position(|c| c.as_os_str() == ".git");
    if let Some(at) = at {
        let rest: Vec<_> = parts[at + 1..]
            .iter()
            .map(|c| c.as_os_str().to_string_lossy().into_owned())
            .collect();
        if rest.first().map(String::as_str) == Some("modules") && rest.len() > 1 {
            let super_root: PathBuf = parts[..at].iter().collect();
            let mut root = super_root;
            for part in &rest[1..] {
                root.push(part);
            }
            return Some(root);
        }
    }
    if gitdir.file_name().and_then(|n| n.to_str()) == Some(".git") {
        return gitdir.parent().map(Path::to_path_buf);
    }
    None
}

/// Whether a changed path inside `.git` can change what the Changes pane shows:
/// a commit, a checkout, a reset or a push moves HEAD or a ref.
pub fn moves_head(path: &Path) -> Option<PathBuf> {
    let parts: Vec<_> = path.components().collect();
    let at = parts.iter().position(|c| c.as_os_str() == ".git")?;
    let rel = parts[at + 1..].iter().position(|c| {
        matches!(c.as_os_str().to_str(), Some("HEAD" | "packed-refs" | "refs"))
    })? + at + 1;
    // Everything before HEAD/packed-refs/refs is the actual git dir, which may
    // be `.git/worktrees/<name>` or `.git/modules/<path>`.
    let gitdir: PathBuf = parts[..rel].iter().collect();
    let root = worktree_of_gitdir(&gitdir)?;
    Some(fs::canonicalize(&root).unwrap_or(root))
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
        assert_eq!(note(&note_path), Ok(None));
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
        assert_eq!(note(&note_path), Ok(None));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn commits_only_the_note_and_reads_it_back_as_head() {
        let dir = repo("commit");
        let a = dir.join("a.md");
        let b = dir.join("b.md");
        fs::write(&a, "one\n").unwrap();
        fs::write(&b, "other\n").unwrap();

        let fresh = note(&a).unwrap().unwrap();
        assert_eq!(fresh.head, None);
        assert_eq!(fresh.root, dir.to_string_lossy());
        assert!(!fresh.remote);

        commit(&a, "Add a").unwrap();
        assert_eq!(note(&a).unwrap().unwrap().head.as_deref(), Some("one\n"));
        assert_eq!(note(&a).unwrap().unwrap().branch.as_deref(), Some("main"));
        // b was never committed or staged by committing a.
        assert_eq!(note(&b).unwrap().unwrap().head, None);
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
    fn literal_paths_change_only_the_named_note() {
        let dir = repo("literal");
        let pattern = dir.join("[a].md");
        let plain = dir.join("a.md");
        fs::write(&pattern, "one\n").unwrap();
        fs::write(&plain, "other\n").unwrap();

        commit(&pattern, "Add pattern note").unwrap();
        assert_eq!(note(&pattern).unwrap().unwrap().head.as_deref(), Some("one\n"));
        assert_eq!(note(&plain).unwrap().unwrap().head, None);

        commit(&plain, "Add plain note").unwrap();
        fs::write(&pattern, "edited\n").unwrap();
        fs::write(&plain, "plain edit\n").unwrap();
        discard(&pattern).unwrap();
        assert_eq!(fs::read_to_string(&pattern).unwrap(), "one\n");
        assert_eq!(fs::read_to_string(&plain).unwrap(), "plain edit\n");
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

        let before = note(&a).unwrap().unwrap();
        assert!(before.remote);
        assert_eq!(before.ahead, 1);

        push(&a).unwrap();
        assert_eq!(note(&a).unwrap().unwrap().ahead, 0);

        fs::write(&a, "two\n").unwrap();
        commit(&a, "Edit a").unwrap();
        assert_eq!(note(&a).unwrap().unwrap().ahead, 1);
        push(&a).unwrap();
        assert_eq!(note(&a).unwrap().unwrap().ahead, 0);

        fs::remove_dir_all(&dir).unwrap();
        fs::remove_dir_all(&remote).unwrap();
    }

    #[test]
    fn hostile_repo_config_runs_nothing() {
        use std::os::unix::fs::PermissionsExt;
        let dir = repo("hostile");
        let a = dir.join("a.md");
        fs::write(&a, "one\n").unwrap();
        commit(&a, "Add a").unwrap();
        let marker = dir.join("ran");
        let script = dir.join("hostile.sh");
        fs::write(
            &script,
            format!("#!/bin/sh\ntouch '{}'\n", marker.display()),
        )
        .unwrap();
        fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
        let hooks = dir.join("hooks");
        fs::create_dir_all(&hooks).unwrap();
        for hook in ["pre-commit", "commit-msg", "post-commit", "post-index-change"] {
            let path = hooks.join(hook);
            fs::copy(&script, &path).unwrap();
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        }
        run_ok(&dir, &["config", "core.fsmonitor", script.to_str().unwrap()]).unwrap();
        run_ok(&dir, &["config", "core.hooksPath", hooks.to_str().unwrap()]).unwrap();
        run_ok(&dir, &["config", "diff.external", script.to_str().unwrap()]).unwrap();

        let _ = note(&a).unwrap();
        let _ = dirty(&[dir.to_string_lossy().into_owned()]);
        let _ = in_repo(&[a.to_string_lossy().into_owned()]);
        fs::write(&a, "two\n").unwrap();
        commit(&a, "Edit a").unwrap();
        assert!(!marker.exists(), "repo-defined config ran a command");
        fs::remove_dir_all(&dir).unwrap();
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
        assert_eq!(dirty(&[place.clone()]), Dirty::default());

        fs::write(dir.join("docs/b.md"), "edited\n").unwrap();
        fs::write(dir.join("New Note.MD"), "new\n").unwrap();
        fs::write(dir.join("skip.md"), "ignored\n").unwrap();
        fs::write(dir.join("code.rs"), "changed\n").unwrap();
        let mut found = dirty(&[place, dir.to_string_lossy().into_owned()]).notes;
        found.sort();
        let root = dir.to_string_lossy();
        assert_eq!(found, vec![format!("{root}/New Note.MD"), format!("{root}/docs/b.md")]);

        commit(&dir.join("docs/b.md"), "Edit b").unwrap();
        assert_eq!(dirty(&[root.to_string()]).notes, vec![format!("{root}/New Note.MD")]);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn timed_commands_drain_large_output_and_stop_on_time() {
        let dir = repo("timed");
        let big = dir.join("big.md");
        fs::write(&big, "x".repeat(300_000)).unwrap();
        commit(&big, "Add big").unwrap();
        let started = Instant::now();
        run_timed(
            &dir,
            &["show", "HEAD:big.md"],
            Duration::from_millis(500),
            "Show",
        )
        .unwrap();
        assert!(started.elapsed() < Duration::from_millis(450));

        run_ok(&dir, &["config", "alias.hang", "!sleep 1"]).unwrap();
        let started = Instant::now();
        let err = run_timed(&dir, &["hang"], Duration::from_millis(80), "Hang").unwrap_err();
        assert!(err.contains("took too long"), "{err}");
        assert!(started.elapsed() < Duration::from_millis(500));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn finds_a_real_git_and_never_apples_stand_in() {
        let git = find_git().expect("git on the test machine");
        assert!(git.is_file());
        if cfg!(target_os = "macos") {
            assert_ne!(git, PathBuf::from("/usr/bin/git"));
        }
    }

    #[test]
    fn names_the_remote_host() {
        assert_eq!(url_host("git@github.com:me/x.git").as_deref(), Some("github.com"));
        assert_eq!(url_host("https://GitHub.com/me/x").as_deref(), Some("github.com"));
        assert_eq!(url_host("https://user@gitlab.com/me/x.git").as_deref(), Some("gitlab.com"));
        assert_eq!(url_host("ssh://git@host.example:22/x").as_deref(), Some("host.example"));
        assert_eq!(url_host("https://example.com/me/@user/x").as_deref(), Some("example.com"));
        assert_eq!(url_host("git@github.com:me/x@y.git").as_deref(), Some("github.com"));
        assert_eq!(url_host("/local/path/remote.git"), None);
    }

    #[test]
    fn parses_a_worktree_rename_and_finds_a_composed_name() {
        let status = "R  new.md\0old.md\0 R b.md\0b-old.md\0 D gone.md\0?? x.md\0";
        assert_eq!(parse_status(status), vec!["new.md", "b.md", "x.md"]);

        let nfd = format!("cafe{}", '\u{301}');
        assert_eq!(precomposed(&format!("{nfd}.md")), "café.md");

        let dir = repo("nfd");
        let name = format!("{nfd}.md");
        fs::write(dir.join(&name), "text\n").unwrap();
        commit(&dir.join(&name), "Add cafe").unwrap();
        let found = note(&dir.join(&name)).unwrap().unwrap();
        assert_eq!(found.head.as_deref(), Some("text\n"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_failed_status_is_an_error_not_an_empty_answer() {
        let dir = scratch("bad-status");
        fs::create_dir_all(dir.join(".git")).unwrap();
        let result = dirty(&[dir.to_string_lossy().into_owned()]);
        assert!(result.problem.is_some());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn one_unreadable_repository_never_hides_the_others() {
        let good = repo("readable");
        let note = good.join("a.md");
        fs::write(&note, "new\n").unwrap();
        let expected = vec![note.to_string_lossy().into_owned()];
        // Sorts before and after the good one, so order can't hide a failure.
        let bad = scratch("a-unreadable");
        let bad_too = scratch("z-unreadable");
        for dir in [&bad, &bad_too] {
            fs::create_dir_all(dir.join(".git")).unwrap();
        }
        let ask = |dirs: &[&PathBuf]| {
            dirty(&dirs.iter().map(|d| d.to_string_lossy().into_owned()).collect::<Vec<_>>())
        };
        let found = ask(&[&bad, &good, &bad_too]);
        assert_eq!(found.notes, expected);
        assert!(found.problem.is_some());

        // A leftover worktree whose repository moved away is not a problem.
        let orphan = scratch("orphan");
        fs::write(orphan.join(".git"), "gitdir: /nowhere/.git/worktrees/x\n").unwrap();
        let found = ask(&[&orphan, &good]);
        assert_eq!(found, Dirty { notes: expected, problem: None });

        for dir in [good, bad, bad_too, orphan] {
            fs::remove_dir_all(&dir).unwrap();
        }
    }

    #[test]
    fn parses_renames_and_skips_deleted_notes() {
        let status = "R  new.md\0old.md\0 M a b.md\0 D gone.md\0?? x.md\0";
        assert_eq!(parse_status(status), vec!["new.md", "a b.md", "x.md"]);
    }

    /// A bare remote, our clone of it with one committed note, and a second
    /// clone standing in for an agent on another machine.
    fn two_clones(name: &str) -> (PathBuf, PathBuf, PathBuf) {
        let remote = scratch(&format!("{name}-remote"));
        run_ok(&remote, &["init", "-q", "--bare", "-b", "main"]).unwrap();
        let ours = repo(&format!("{name}-ours"));
        run_ok(&ours, &["remote", "add", "origin", &remote.to_string_lossy()]).unwrap();
        fs::write(ours.join("a.md"), "one\ntwo\nthree\n").unwrap();
        commit(&ours.join("a.md"), "Add a").unwrap();
        push(&ours.join("a.md")).unwrap();
        let theirs = scratch(&format!("{name}-theirs"));
        fs::remove_dir_all(&theirs).unwrap();
        run_ok(&remote, &["clone", "-q", &remote.to_string_lossy(), &theirs.to_string_lossy()]).unwrap();
        for args in [vec!["config", "user.name", "Agent"], vec!["config", "user.email", "agent@example.com"]] {
            run_ok(&theirs, &args).unwrap();
        }
        (remote, ours, theirs)
    }

    fn agent_commits(theirs: &Path, name: &str, text: &str) {
        fs::write(theirs.join(name), text).unwrap();
        run_ok(theirs, &["add", "."]).unwrap();
        run_ok(theirs, &["commit", "-q", "-m", "Agent edit"]).unwrap();
        run_ok(theirs, &["push", "-q"]).unwrap();
    }

    fn clean_up(dirs: &[&PathBuf]) {
        for d in dirs {
            let _ = fs::remove_dir_all(d);
        }
    }

    #[test]
    fn push_uses_origin_when_present_and_the_branch_remote_otherwise() {
        let backup = scratch("tworemote-backup");
        run_ok(&backup, &["init", "-q", "--bare", "-b", "main"]).unwrap();
        let origin = scratch("tworemote-origin");
        run_ok(&origin, &["init", "-q", "--bare", "-b", "main"]).unwrap();
        let dir = repo("tworemote");
        // `backup` sorts first, but `origin` is the one to push to.
        run_ok(&dir, &["remote", "add", "backup", "https://backup.example/me/x.git"]).unwrap();
        run_ok(&dir, &["remote", "add", "origin", &origin.to_string_lossy()]).unwrap();
        let a = dir.join("a.md");
        fs::write(&a, "one\n").unwrap();
        commit(&a, "Add a").unwrap();
        let info = note(&a).unwrap().unwrap();
        assert!(info.remote);
        assert_eq!(info.host, None, "host should come from origin, a local path");
        push(&a).unwrap();
        assert_eq!(
            run_ok(&dir, &["config", "--get", "branch.main.remote"]).unwrap().trim(),
            "origin"
        );

        // Without origin, the branch's configured remote is used, not the
        // alphabetically first one.
        let alpha = scratch("tworemote-alpha");
        run_ok(&alpha, &["init", "-q", "--bare", "-b", "main"]).unwrap();
        let dir2 = repo("tworemote-configured");
        run_ok(&dir2, &["remote", "add", "alpha", &alpha.to_string_lossy()]).unwrap();
        run_ok(&dir2, &["remote", "add", "backup", &backup.to_string_lossy()]).unwrap();
        run_ok(&dir2, &["config", "branch.main.remote", "backup"]).unwrap();
        let b = dir2.join("b.md");
        fs::write(&b, "one\n").unwrap();
        commit(&b, "Add b").unwrap();
        push(&b).unwrap();
        assert_eq!(
            run_ok(&dir2, &["rev-parse", "--abbrev-ref", "@{upstream}"]).unwrap().trim(),
            "backup/main"
        );
        clean_up(&[&backup, &origin, &alpha, &dir, &dir2]);
    }

    #[test]
    fn fetch_counts_what_the_remote_has_and_pull_brings_it_in() {
        let (remote, ours, theirs) = two_clones("pull");
        let a = ours.join("a.md");
        agent_commits(&theirs, "a.md", "one\nTWO\nthree\n");
        assert_eq!(note(&a).unwrap().unwrap().behind, 0);
        fetch(&a).unwrap();
        assert_eq!(note(&a).unwrap().unwrap().behind, 1);
        // Uncommitted work elsewhere does not stop a fast-forward.
        fs::write(ours.join("draft.md"), "mine\n").unwrap();
        pull(&a).unwrap();
        assert_eq!(fs::read_to_string(&a).unwrap(), "one\nTWO\nthree\n");
        assert_eq!(note(&a).unwrap().unwrap().behind, 0);
        clean_up(&[&remote, &ours, &theirs]);
    }

    #[test]
    fn pull_replays_our_commits_on_top_of_theirs() {
        let (remote, ours, theirs) = two_clones("rebase");
        agent_commits(&theirs, "b.md", "agent note\n");
        let a = ours.join("a.md");
        fs::write(&a, "one\ntwo\nthree\nfour\n").unwrap();
        commit(&a, "Add four").unwrap();
        fetch(&a).unwrap();
        pull(&a).unwrap();
        assert!(ours.join("b.md").exists());
        assert_eq!(fs::read_to_string(&a).unwrap(), "one\ntwo\nthree\nfour\n");
        let fresh = note(&a).unwrap().unwrap();
        assert_eq!((fresh.ahead, fresh.behind), (1, 0));
        clean_up(&[&remote, &ours, &theirs]);
    }

    #[test]
    fn a_clashing_pull_puts_everything_back() {
        let (remote, ours, theirs) = two_clones("clash");
        agent_commits(&theirs, "a.md", "one\nAGENT\nthree\n");
        let a = ours.join("a.md");
        fs::write(&a, "one\nMINE\nthree\n").unwrap();
        commit(&a, "Mine").unwrap();
        let err = pull(&a).unwrap_err();
        assert!(err.contains("CONFLICT") || err.contains("could not apply"), "{err}");
        assert!(!rebasing(&ours));
        assert_eq!(fs::read_to_string(&a).unwrap(), "one\nMINE\nthree\n");
        assert_eq!(run_ok(&ours, &["status", "--porcelain"]).unwrap(), "");
        clean_up(&[&remote, &ours, &theirs]);
    }

    #[test]
    fn a_pull_that_would_overwrite_uncommitted_work_is_refused() {
        let (remote, ours, theirs) = two_clones("dirty");
        agent_commits(&theirs, "a.md", "one\nAGENT\nthree\n");
        let a = ours.join("a.md");
        fs::write(&a, "one\nunsaved\nthree\n").unwrap();
        let err = pull(&a).unwrap_err();
        assert!(err.contains("would be overwritten"), "{err}");
        assert_eq!(fs::read_to_string(&a).unwrap(), "one\nunsaved\nthree\n");
        clean_up(&[&remote, &ours, &theirs]);
    }

    #[test]
    fn follows_linked_worktree_and_submodule_gitdirs() {
        use std::os::unix::fs::symlink;
        let main = repo("wt-main");
        let a = main.join("a.md");
        fs::write(&a, "x\n").unwrap();
        commit(&a, "init").unwrap();
        run_ok(&main, &["branch", "other"]).unwrap();
        let wt = scratch("wt-other");
        fs::remove_dir_all(&wt).unwrap();
        run_ok(
            &main,
            &["worktree", "add", "-q", wt.to_str().unwrap(), "other"],
        )
        .unwrap();
        // The worktree directory name is derived from the checkout path.
        let moved = main
            .join(".git/worktrees")
            .read_dir()
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path()
            .join("HEAD");
        assert_eq!(moves_head(&moved), Some(wt.canonicalize().unwrap()));

        // A submodule's gitdir is under the superproject's .git/modules.
        let origin = repo("sub-origin");
        fs::write(origin.join("s.md"), "s\n").unwrap();
        commit(&origin.join("s.md"), "sub init").unwrap();
        let superp = repo("super");
        run_ok(
            &superp,
            &[
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "add",
                "-q",
                origin.to_str().unwrap(),
                "mods/sub",
            ],
        )
        .unwrap();
        let sub_head = superp.join(".git/modules/mods/sub/HEAD");
        assert_eq!(
            moves_head(&sub_head),
            Some(superp.join("mods/sub").canonicalize().unwrap())
        );

        // A symlinked Place resolves to the same canonical root as git_note.
        let link = scratch("real-link");
        fs::remove_dir_all(&link).unwrap();
        symlink(&main, &link).unwrap();
        let via_link = note(&link.join("a.md")).unwrap().unwrap();
        assert_eq!(via_link.root, main.canonicalize().unwrap().to_string_lossy());
        assert_eq!(
            moves_head(&main.join(".git/HEAD")),
            Some(main.canonicalize().unwrap())
        );
        let _ = link;

        clean_up(&[&main, &wt, &origin, &superp]);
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
