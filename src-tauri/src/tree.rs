//! The sidebar's tree, read natively in one pass on a few threads.
//!
//! Every folder is listed (empty ones too, so a folder made in Finder or in the
//! app shows straight away), but the only files are markdown. Each folder says
//! whether any note sits inside it at any depth, so the sidebar can dim the
//! ones that hold none.

use std::fs;
use std::io;
use std::path::Path;
use std::sync::{Condvar, Mutex, PoisonError};
use std::thread;

use serde::Serialize;

/// Folders that never hold the user's notes: system data, dependencies, build
/// output, caches. Skipped wherever they appear, hidden files on or off.
pub const SKIP_DIRS: &[&str] = &[
    "Library",
    "node_modules",
    ".git",
    ".Trash",
    "dist",
    "build",
    "target",
    ".next",
    ".cache",
    ".npm",
    ".cargo",
    ".rustup",
    ".pnpm-store",
    ".gradle",
    ".m2",
    ".venv",
    "venv",
    "__pycache__",
    "Pods",
    "DerivedData",
];

/// macOS packages look like folders but are single documents (an app, the
/// Photos library). Walking into them is slow and never finds notes.
const PACKAGE_EXTS: &[&str] = &[
    "app",
    "photoslibrary",
    "musiclibrary",
    "tvlibrary",
    "bundle",
    "framework",
    "xcodeproj",
    "xcworkspace",
    "xcassets",
    "pkg",
    "plugin",
    "kext",
];

/// Hidden folders that coding agents keep their markdown in. They show even
/// with hidden files off; every other dot-folder needs the toggle.
pub const AGENT_DIRS: &[&str] = &[
    ".claude",
    ".codex",
    ".cursor",
    ".github",
    ".agents",
    ".gemini",
    ".windsurf",
    ".continue",
    ".aider",
];

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    pub name: String,
    pub path: String,
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<Node>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub has_notes: Option<bool>,
    /// Folders: set when the folder is the top of a git repository.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repo: Option<bool>,
    /// Files: a symlink to a note. The watcher reports its target's path, not
    /// the link's, so the UI checks these itself when the window returns.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<bool>,
}

pub fn is_markdown(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown")
}

fn is_package(name: &str) -> bool {
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => {
            PACKAGE_EXTS.iter().any(|p| p.eq_ignore_ascii_case(ext))
        }
        _ => false,
    }
}

/// Whether a folder with this name is skipped entirely.
pub fn skip_dir(name: &str, show_hidden: bool) -> bool {
    if SKIP_DIRS.contains(&name) || is_package(name) {
        return true;
    }
    name.starts_with('.') && !show_hidden && !AGENT_DIRS.contains(&name)
}

fn join(dir: &str, name: &str) -> String {
    if dir.ends_with('/') {
        format!("{dir}{name}")
    } else {
        format!("{dir}/{name}")
    }
}

/// Files first, then folders, each A to Z ignoring case.
fn sort(nodes: &mut [Node]) {
    nodes.sort_by(|a, b| {
        (a.kind != "file")
            .cmp(&(b.kind != "file"))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
}

/// How many threads list folders at once, the calling one included.
const THREADS: usize = 4;

/// What one folder holds, before its subfolders have been read.
#[derive(Default)]
struct Listing {
    notes: Vec<Node>,
    /// The name and path of each subfolder to read.
    folders: Vec<(String, String)>,
    repo: bool,
}

/// Follows links, so a `.git` that points nowhere does not count.
fn is_repo(dir: &str) -> bool {
    Path::new(dir).join(".git").exists()
}

fn list(dir: &str, show_hidden: bool) -> io::Result<Listing> {
    let mut listing = Listing::default();
    for entry in fs::read_dir(dir)?.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        // Only a folder with such an entry is worth the extra look. Any case:
        // the usual macOS volume ignores it.
        if name.eq_ignore_ascii_case(".git") {
            listing.repo = is_repo(dir);
        }
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_dir() {
            if !skip_dir(&name, show_hidden) {
                let path = join(dir, &name);
                listing.folders.push((name, path));
            }
            continue;
        }
        // Folder links stay skipped (they can loop); a link to a markdown file
        // is a real note in this folder and is listed like any other file.
        let linked = kind.is_symlink();
        if !(kind.is_file() || linked) || !is_markdown(&name) {
            continue;
        }
        if name.starts_with('.') && !show_hidden {
            continue;
        }
        let path = join(dir, &name);
        let size = if linked {
            match fs::metadata(&path) {
                Ok(meta) if meta.is_file() => Some(meta.len()),
                _ => continue,
            }
        } else {
            entry.metadata().ok().map(|m| m.len())
        };
        listing.notes.push(Node {
            name,
            path,
            kind: "file",
            children: None,
            size,
            has_notes: None,
            repo: None,
            link: linked.then_some(true),
        });
    }
    Ok(listing)
}

/// A folder found by the walk. It always sits after its parent in the list.
struct Folder {
    parent: usize,
    name: String,
    path: String,
    nodes: Vec<Node>,
    repo: bool,
}

struct Walk {
    folders: Vec<Folder>,
    /// The first folder no thread has taken yet.
    next: usize,
    /// Folders being listed now, which may still add more.
    busy: usize,
    /// A thread panicked, so the others must stop waiting for its folder.
    failed: bool,
}

impl Walk {
    fn add(&mut self, id: usize, listing: Listing) {
        self.folders[id].nodes = listing.notes;
        self.folders[id].repo = listing.repo;
        let found = listing.folders.into_iter().map(|(name, path)| Folder {
            parent: id,
            name,
            path,
            nodes: Vec::new(),
            repo: false,
        });
        self.folders.extend(found);
    }
}

/// Lists every folder under the top one, whose listing is `top`, on
/// [`THREADS`] threads. A panic in `list` is passed on to the caller.
fn walk(top: Listing, list: impl Fn(&str) -> Listing + Sync) -> Vec<Folder> {
    let mut start = Walk {
        folders: vec![Folder {
            parent: 0,
            name: String::new(),
            path: String::new(),
            nodes: Vec::new(),
            repo: false,
        }],
        next: 1,
        busy: 0,
        failed: false,
    };
    start.add(0, top);
    // A folder with no subfolders (most rescans) needs no threads.
    if start.folders.len() == 1 {
        return start.folders;
    }

    let walk = Mutex::new(start);
    let changed = Condvar::new();
    let work = || {
        let _alarm = Alarm(&walk, &changed);
        let mut state = walk.lock().unwrap();
        while !state.failed {
            if state.next < state.folders.len() {
                let id = state.next;
                state.next += 1;
                state.busy += 1;
                let path = state.folders[id].path.clone();
                drop(state);
                let listing = list(&path);
                state = walk.lock().unwrap();
                let grew = !listing.folders.is_empty();
                state.add(id, listing);
                state.busy -= 1;
                if grew || state.busy == 0 {
                    changed.notify_all();
                }
            } else if state.busy == 0 {
                break;
            } else {
                state = changed.wait(state).unwrap();
            }
        }
    };
    thread::scope(|scope| {
        for _ in 1..THREADS {
            // If a thread cannot start, the rest do its share.
            let _ = thread::Builder::new().spawn_scoped(scope, work);
        }
        work();
    });
    walk.into_inner().unwrap().folders
}

/// Wakes the waiting threads if the one holding this panics.
struct Alarm<'a>(&'a Mutex<Walk>, &'a Condvar);

impl Drop for Alarm<'_> {
    fn drop(&mut self) {
        if thread::panicking() {
            let mut state = self.0.lock().unwrap_or_else(PoisonError::into_inner);
            state.failed = true;
            self.1.notify_all();
        }
    }
}

/// Turns the flat list into the tree. From the end, every folder's subfolders
/// are complete before the folder itself, so no recursion is needed.
fn assemble(mut folders: Vec<Folder>) -> Vec<Node> {
    while folders.len() > 1 {
        let Some(mut folder) = folders.pop() else { break };
        sort(&mut folder.nodes);
        let has_notes = folder
            .nodes
            .iter()
            .any(|c| c.kind == "file" || c.has_notes == Some(true));
        folders[folder.parent].nodes.push(Node {
            name: folder.name,
            path: folder.path,
            kind: "dir",
            children: Some(folder.nodes),
            size: None,
            has_notes: Some(has_notes),
            repo: folder.repo.then_some(true),
            link: None,
        });
    }
    let mut nodes = folders.pop().map(|top| top.nodes).unwrap_or_default();
    sort(&mut nodes);
    nodes
}

/// The contents of `dir`. An unreadable subfolder is listed as empty rather
/// than failing the whole scan; only the top folder's error is returned.
pub fn scan(dir: &str, show_hidden: bool) -> Result<Vec<Node>, String> {
    let top = list(dir, show_hidden).map_err(|e| e.to_string())?;
    let folders = walk(top, |path| {
        list(path, show_hidden).unwrap_or_else(|_| Listing {
            repo: is_repo(path),
            ..Listing::default()
        })
    });
    Ok(assemble(folders))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("monocle-tree-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn names(nodes: &[Node]) -> Vec<&str> {
        nodes.iter().map(|n| n.name.as_str()).collect()
    }

    #[test]
    fn lists_every_folder_but_only_markdown_files() {
        let dir = scratch("basic");
        fs::write(dir.join("b.md"), "x").unwrap();
        fs::write(dir.join("A.markdown"), "x").unwrap();
        fs::write(dir.join("photo.png"), "x").unwrap();
        fs::create_dir(dir.join("empty")).unwrap();
        fs::create_dir_all(dir.join("deep/er")).unwrap();
        fs::write(dir.join("deep/er/n.md"), "x").unwrap();
        fs::create_dir(dir.join("images")).unwrap();
        fs::write(dir.join("images/i.png"), "x").unwrap();

        let nodes = scan(dir.to_str().unwrap(), false).unwrap();
        assert_eq!(names(&nodes), vec!["A.markdown", "b.md", "deep", "empty", "images"]);
        let deep = &nodes[2];
        assert_eq!(deep.has_notes, Some(true));
        assert_eq!(nodes[3].has_notes, Some(false));
        assert_eq!(nodes[4].has_notes, Some(false));
        assert_eq!(nodes[4].children.as_ref().unwrap().len(), 0);
        assert_eq!(nodes[1].size, Some(1));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn hidden_folders_show_only_for_agents_unless_the_toggle_is_on() {
        let dir = scratch("hidden");
        fs::create_dir(dir.join(".claude")).unwrap();
        fs::write(dir.join(".claude/CLAUDE.md"), "x").unwrap();
        fs::create_dir(dir.join(".secret")).unwrap();
        fs::write(dir.join(".secret/s.md"), "x").unwrap();
        fs::write(dir.join(".hidden.md"), "x").unwrap();
        fs::create_dir(dir.join("node_modules")).unwrap();
        fs::write(dir.join("node_modules/r.md"), "x").unwrap();
        fs::create_dir(dir.join("Photos Library.photoslibrary")).unwrap();

        let root = dir.to_str().unwrap();
        assert_eq!(names(&scan(root, false).unwrap()), vec![".claude"]);
        assert_eq!(
            names(&scan(root, true).unwrap()),
            vec![".hidden.md", ".claude", ".secret"]
        );
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn lists_linked_notes_but_stays_out_of_folder_links() {
        use std::os::unix::fs::symlink;
        let dir = scratch("links");
        fs::write(dir.join("AGENTS.md"), "rules\n").unwrap();
        symlink(dir.join("AGENTS.md"), dir.join("CLAUDE.md")).unwrap();
        fs::write(dir.join("photo.png"), "x").unwrap();
        symlink(dir.join("photo.png"), dir.join("picture.md")).unwrap();
        fs::create_dir(dir.join("real")).unwrap();
        fs::write(dir.join("real/inside.md"), "x").unwrap();
        symlink(dir.join("real"), dir.join("loop")).unwrap();

        let nodes = scan(dir.to_str().unwrap(), false).unwrap();
        assert_eq!(names(&nodes), vec!["AGENTS.md", "CLAUDE.md", "picture.md", "real"]);
        assert_eq!(nodes[1].path, dir.join("CLAUDE.md").to_string_lossy());
        assert_eq!(nodes[1].size, Some(6));
        assert_eq!(nodes[1].link, Some(true));
        assert_eq!(nodes[0].link, None);
        assert!(nodes.iter().all(|n| n.name != "loop"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_missing_top_folder_is_an_error() {
        assert!(scan("/definitely/not/here", false).is_err());
    }

    /// The one-thread recursive scan this replaced, kept as the reference.
    fn reference(dir: &str, show_hidden: bool) -> Result<Vec<Node>, String> {
        let entries = fs::read_dir(Path::new(dir)).map_err(|e| e.to_string())?;
        let mut nodes = Vec::new();
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let Ok(kind) = entry.file_type() else { continue };
            let path = join(dir, &name);
            let linked = kind.is_symlink();
            let (is_dir, is_file, size) = if linked {
                match fs::metadata(&path) {
                    Ok(meta) if meta.is_file() && is_markdown(&name) => {
                        (false, true, Some(meta.len()))
                    }
                    _ => continue,
                }
            } else {
                (kind.is_dir(), kind.is_file(), entry.metadata().ok().map(|m| m.len()))
            };
            if is_dir {
                if skip_dir(&name, show_hidden) {
                    continue;
                }
                let children = reference(&path, show_hidden).unwrap_or_default();
                let repo = Path::new(&path).join(".git").exists().then_some(true);
                let has_notes = children
                    .iter()
                    .any(|c| c.kind == "file" || c.has_notes == Some(true));
                nodes.push(Node {
                    name,
                    path,
                    kind: "dir",
                    children: Some(children),
                    size: None,
                    has_notes: Some(has_notes),
                    repo,
                    link: None,
                });
            } else if is_file && is_markdown(&name) {
                if name.starts_with('.') && !show_hidden {
                    continue;
                }
                nodes.push(Node {
                    name,
                    path,
                    kind: "file",
                    children: None,
                    size,
                    has_notes: None,
                    repo: None,
                    link: linked.then_some(true),
                });
            }
        }
        sort(&mut nodes);
        Ok(nodes)
    }

    fn assert_same_as_reference(dir: &str) {
        for show_hidden in [false, true] {
            // `Debug` prints every field of every node.
            assert_eq!(
                format!("{:#?}", scan(dir, show_hidden)),
                format!("{:#?}", reference(dir, show_hidden)),
                "{dir}, hidden={show_hidden}"
            );
        }
    }

    fn find<'a>(nodes: &'a [Node], name: &str) -> &'a Node {
        nodes.iter().find(|n| n.name == name).unwrap()
    }

    /// Puts permissions back, so the scratch folder can be removed even when
    /// an assertion fails.
    struct Locked(Vec<std::path::PathBuf>);

    impl Locked {
        fn lock(&mut self, path: std::path::PathBuf, mode: u32) {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(mode)).unwrap();
            self.0.push(path);
        }
    }

    impl Drop for Locked {
        fn drop(&mut self) {
            use std::os::unix::fs::PermissionsExt;
            for path in &self.0 {
                let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o755));
            }
        }
    }

    #[test]
    fn a_varied_tree_matches_the_one_thread_scan() {
        use std::os::unix::fs::symlink;
        let dir = scratch("varied");
        let folder = |path: &str| fs::create_dir_all(dir.join(path)).unwrap();
        let file = |path: &str, text: &str| fs::write(dir.join(path), text).unwrap();
        let link = |to: &str, path: &str| symlink(to, dir.join(path)).unwrap();

        for path in [
            "a/b/c/d/e",
            "empty",
            "Zebra",
            "apple",
            "Éclair",
            "éclair 2",
            ".claude/skills",
            ".secret",
            "node_modules/pkg",
            "Tool.app/Contents",
            "Photos.PHOTOSLIBRARY",
            ".app",
            "folder.md",
            "cloned/.git",
            "worktree",
            "dangling",
            "linked-git",
            "upper/.GIT",
            "no-access/.git",
            "enter-only/.git",
            "list-only/.git",
            "list-only/sub",
        ] {
            folder(path);
        }
        for path in [
            "root.md",
            "Root.markdown",
            "Apple.md",
            "banana.MD",
            "Über.md",
            "über 2.md",
            "photo.png",
            ".hidden.md",
            "a/b/c/d/e/deep.md",
            "a/one.md",
            ".claude/skills/s.md",
            ".secret/s.md",
            "node_modules/pkg/readme.md",
            "Tool.app/Contents/n.md",
            "folder.md/inside.md",
            "no-access/n.md",
            "enter-only/n.md",
            "list-only/n.md",
        ] {
            file(path, path);
        }
        file("worktree/.git", "gitdir: /elsewhere\n");
        link("nowhere", "dangling/.git");
        link("../cloned/.git", "linked-git/.git");
        link("root.md", "alias.md");
        link("root.md", ".hidden-alias.md");
        link("photo.png", "picture.md");
        link("gone.md", "broken.md");
        link("a", "loop");
        link("a", "folder-link.md");
        link("root.md", "alias.txt");

        let mut locked = Locked(Vec::new());
        locked.lock(dir.join("no-access"), 0o000);
        locked.lock(dir.join("enter-only"), 0o100);
        locked.lock(dir.join("list-only"), 0o400);

        let root = dir.to_str().unwrap();
        assert_same_as_reference(root);
        assert_same_as_reference(&format!("{root}/"));

        // The tree really holds the cases above.
        let nodes = scan(root, false).unwrap();
        assert_eq!(find(&nodes, "cloned").repo, Some(true));
        assert_eq!(find(&nodes, "worktree").repo, Some(true));
        assert_eq!(find(&nodes, "linked-git").repo, Some(true));
        assert_eq!(find(&nodes, "dangling").repo, None);
        assert_eq!(find(&nodes, "no-access").children.as_ref().unwrap().len(), 0);
        assert_eq!(find(&nodes, "enter-only").repo, Some(true));
        let list_only = find(&nodes, "list-only").children.as_ref().unwrap();
        assert_eq!(find(list_only, "n.md").size, None);

        drop(locked);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn many_folders_match_the_one_thread_scan() {
        let dir = scratch("many");
        for a in 0..12 {
            for b in 0..12 {
                for c in 0..6 {
                    let leaf = dir.join(format!("a{a}/b{b}/c{c}"));
                    fs::create_dir_all(&leaf).unwrap();
                    if (a + b + c) % 5 == 0 {
                        fs::write(leaf.join("n.md"), "x").unwrap();
                    }
                }
            }
        }
        let mut chain = dir.clone();
        for _ in 0..100 {
            chain.push("d");
        }
        fs::create_dir_all(&chain).unwrap();
        fs::write(chain.join("bottom.md"), "x").unwrap();

        // Several rounds, since the threads finish in a different order each time.
        for _ in 0..5 {
            assert_same_as_reference(dir.to_str().unwrap());
        }
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_panic_on_one_thread_does_not_hang_the_others() {
        use std::sync::mpsc;
        use std::time::Duration;
        let (send, receive) = mpsc::channel::<()>();
        let walker = thread::spawn(move || {
            // Dropped when this thread ends, by return or by panic.
            let _send = send;
            let top = Listing {
                folders: vec![("bad".into(), "bad".into())],
                ..Listing::default()
            };
            walk(top, |_| {
                // Long enough for the other threads to be waiting.
                thread::sleep(Duration::from_millis(50));
                panic!("listing failed")
            });
        });
        assert_eq!(
            receive.recv_timeout(Duration::from_secs(10)),
            Err(mpsc::RecvTimeoutError::Disconnected),
            "the walk hung"
        );
        assert!(walker.join().is_err());
    }
}

/// `cargo test --release scan_home -- --ignored --nocapture`: how long the real
/// home folder takes, and how big the tree is.
#[cfg(test)]
mod bench {
    use super::*;

    fn count(nodes: &[Node]) -> (usize, usize, usize) {
        let (mut dirs, mut files, mut dim) = (0, 0, 0);
        for n in nodes {
            if n.kind == "file" {
                files += 1;
            } else {
                dirs += 1;
                if n.has_notes == Some(false) {
                    dim += 1;
                }
                let (d, f, m) = count(n.children.as_deref().unwrap_or(&[]));
                dirs += d;
                files += f;
                dim += m;
            }
        }
        (dirs, files, dim)
    }

    #[test]
    #[ignore]
    fn scan_home() {
        let home = std::env::var("HOME").unwrap();
        for hidden in [false, true] {
            let start = std::time::Instant::now();
            let nodes = scan(&home, hidden).unwrap();
            let (dirs, files, dim) = count(&nodes);
            println!(
                "hidden={hidden}: {dirs} folders ({dim} without notes), {files} notes in {:?}",
                start.elapsed()
            );
        }
    }
}
