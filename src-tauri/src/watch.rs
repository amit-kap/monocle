use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use notify::event::{CreateKind, ModifyKind, RemoveKind};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{Emitter, Manager, Runtime};

use crate::files::{identity, still_ours, Identity, Stamp};
use crate::{git, tree};

/// Quiet time before a batch of watcher events is emitted, and the longest a
/// steady stream may delay it.
const WATCH_QUIET: Duration = Duration::from_millis(300);
const WATCH_MAX_WAIT: Duration = Duration::from_millis(1000);

/// The running watcher, and what it knows about each Place it watches.
pub(crate) struct WatchHandle {
    /// Kept alive: dropping it stops the watch and ends its thread.
    _watcher: RecommendedWatcher,
    pub(crate) shared: Arc<Mutex<WatchShared>>,
}

#[derive(Default)]
pub(crate) struct WatchState(pub(crate) Arc<Mutex<Option<WatchHandle>>>);

/// What the watcher knows about one Place.
#[derive(Clone, Debug)]
pub(crate) struct RootWatch {
    root: String,
    /// Device and inode of the folder when the watch started.
    identity: Option<Identity>,
    /// The watch was established.
    watched: bool,
    /// The path is its own real path. Events carry real paths, so a Place
    /// spelled through a link or in another case would never match them.
    canonical: bool,
    /// Events were lost (the OS said to rescan); the next rescan clears it.
    lost: bool,
    /// The watcher reported an error: the watch has to be armed again.
    broken: bool,
}

pub(crate) struct WatchShared {
    pub(crate) roots: Vec<RootWatch>,
    /// The device of the home folder, which is the startup volume.
    pub(crate) home_dev: Option<u64>,
}

/// Rescans asked for by lost events are sent at most this often.
const RESCAN_GAP: Duration = Duration::from_secs(3);

fn inside_skipped(root: &Path, path: &Path) -> bool {
    let relative = path.strip_prefix(root).unwrap_or(path);
    relative.components().any(|part| {
        part.as_os_str()
            .to_str()
            .is_some_and(|name| tree::skip_dir(name, true))
    })
}

/// Whether a changed path could change the tree: a note, or a folder. Paths
/// inside skipped folders (dependencies, caches, packages) never are — but
/// only below the Place root: a Place can itself live in `~/Library` (iCloud
/// Drive), `build`, `dist` or `target`.
fn worth_reporting(root: &Path, path: &Path) -> bool {
    if inside_skipped(root, path) {
        return false;
    }
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if tree::is_markdown(name) {
        return true;
    }
    // A folder that exists now, whatever its name (`notes.v2` included). A
    // path that is gone and has no extension, or a version-like extension
    // (`v1.0`), was probably a folder.
    match fs::metadata(path) {
        Ok(meta) => meta.is_dir(),
        Err(_) => match path.extension().and_then(|e| e.to_str()) {
            None => true,
            // No ordinary file is named with an all-digit extension.
            Some(ext) => !ext.is_empty() && ext.chars().all(|c| c.is_ascii_digit()),
        },
    }
}

/// A removed folder is worth reporting even when its name looks like a file
/// with an extension (`v1.0`), because the event itself says it was a folder.
fn worth_reporting_event(root: &Path, path: &Path, kind: EventKind) -> bool {
    if inside_skipped(root, path) {
        return false;
    }
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if tree::is_markdown(name) {
        return true;
    }
    match kind {
        EventKind::Remove(RemoveKind::Folder) | EventKind::Create(CreateKind::Folder) => {
            true
        }
        EventKind::Remove(RemoveKind::File) => false,
        _ => worth_reporting(root, path),
    }
}

fn wait_for_flush(first_event: Option<Instant>, now: Instant) -> Duration {
    match first_event {
        Some(first) => {
            let remaining = (first + WATCH_MAX_WAIT).saturating_duration_since(now);
            remaining.min(WATCH_QUIET)
        }
        None => WATCH_QUIET,
    }
}

/// What the watcher has seen since the last flush.
#[derive(Default)]
struct Batch {
    /// Notes and folders that changed.
    changed: HashSet<String>,
    /// Repositories whose HEAD or refs moved: a commit, checkout or push.
    repos: HashSet<String>,
    /// Paths renamed away that are gone now. Most are temporary files, so the
    /// UI only looks them up in its tree and never reads the disk for them.
    gone: HashSet<String>,
}

impl Batch {
    fn is_empty(&self) -> bool {
        self.changed.is_empty() && self.repos.is_empty() && self.gone.is_empty()
    }
}

fn flush_watch<R: Runtime>(
    app: &tauri::AppHandle<R>,
    self_writes: &Arc<Mutex<HashMap<String, Stamp>>>,
    batch: &mut Batch,
) {
    let mut own = self_writes.lock().unwrap();
    let changed: Vec<String> = batch
        .changed
        .drain()
        .filter(|p| !still_ours(&mut own, p))
        .collect();
    drop(own);
    if !changed.is_empty() {
        let _ = app.emit("fs-change", changed);
    }
    let gone: Vec<String> = batch.gone.drain().collect();
    if !gone.is_empty() {
        let _ = app.emit("fs-gone", gone);
    }
    let moved: Vec<String> = batch.repos.drain().collect();
    if !moved.is_empty() {
        let _ = app.emit("git-change", moved);
    }
}

/// A path renamed away and gone now (a folder moved out of the Place, however
/// it is named, or a temporary file). Notes are reported by their own rule.
fn gone_by_rename(root: &Path, path: &Path, kind: EventKind) -> bool {
    matches!(kind, EventKind::Modify(ModifyKind::Name(_)))
        && !inside_skipped(root, path)
        && fs::symlink_metadata(path).is_err()
}

/// The Places an event about `paths` concerns. With no path, or one under no
/// Place, any Place may be affected.
fn roots_for(roots: &[String], paths: &[PathBuf]) -> Vec<String> {
    let hit: Vec<String> = roots
        .iter()
        .filter(|root| paths.iter().any(|path| path.starts_with(root.as_str())))
        .cloned()
        .collect();
    if hit.is_empty() {
        roots.to_vec()
    } else {
        hit
    }
}

/// How long until another rescan may be sent.
fn rescan_wait(last: Option<Instant>, now: Instant) -> Duration {
    last.map_or(Duration::ZERO, |at| (at + RESCAN_GAP).saturating_duration_since(now))
}

fn on_startup_volume(identity: Option<Identity>, home_dev: Option<u64>) -> bool {
    matches!((identity, home_dev), (Some((dev, _)), Some(home)) if dev == home)
}

/// Whether the tree under this Place can be taken as current without a scan:
/// the watch was established, no event was lost, the path is the folder's
/// real path, it is on the startup volume (a network or external volume may
/// not report changes, and a remounted one kills the stream), and it is still
/// the same folder (`now` is read only when everything else holds).
fn root_trusted(
    root: &RootWatch,
    home_dev: Option<u64>,
    now: impl FnOnce() -> Option<Identity>,
) -> bool {
    root.watched
        && root.canonical
        && !root.lost
        && !root.broken
        && on_startup_volume(root.identity, home_dev)
        && root.identity == now()
}

/// The asked-for Places whose tree must be read again, because their watch
/// can't be trusted. A Place the watcher doesn't know is among them.
pub(crate) fn untrusted_roots(
    known: &[RootWatch],
    home_dev: Option<u64>,
    wanted: &[String],
    now: impl Fn(&str) -> Option<Identity>,
) -> Vec<String> {
    wanted
        .iter()
        .filter(|root| {
            !known
                .iter()
                .find(|k| &k.root == *root)
                .is_some_and(|k| root_trusted(k, home_dev, || now(root)))
        })
        .cloned()
        .collect()
}

/// Whether the running watch already does what is asked, so arming it again
/// would only open a gap: the same Places, each still the folder it watched
/// (one that could not be watched still being absent counts).
fn watch_reusable(
    known: &[RootWatch],
    wanted: &[String],
    now: impl Fn(&str) -> Option<Identity>,
) -> bool {
    let names: HashSet<&str> = wanted.iter().map(String::as_str).collect();
    known.len() == wanted.len()
        && known.iter().all(|k| {
            names.contains(k.root.as_str()) && {
                let current = now(&k.root);
                if k.watched {
                    !k.broken && current == k.identity
                } else {
                    current.is_none()
                }
            }
        })
}

/// The watched Place holding `path`, longest first, so a nested Place strips
/// its own root rather than the outer one.
fn place_root<'a>(roots: &'a [String], path: &Path) -> Option<&'a Path> {
    roots
        .iter()
        .map(|root| Path::new(root.as_str()))
        .filter(|root| path.starts_with(root))
        .max_by_key(|root| root.components().count())
}

pub(crate) fn arm_watch<R: Runtime>(
    app: &tauri::AppHandle<R>,
    roots: Vec<String>,
    slot: &Arc<Mutex<Option<WatchHandle>>>,
    self_writes: Arc<Mutex<HashMap<String, Stamp>>>,
) -> Result<(), String> {
    let running = slot.lock().unwrap().as_ref().map(|h| h.shared.clone());
    if let Some(shared) = running {
        let known = shared.lock().unwrap().roots.clone();
        if watch_reusable(&known, &roots, |root| identity(Path::new(root))) {
            return Ok(());
        }
    }
    let home_dev = app
        .path()
        .home_dir()
        .ok()
        .and_then(|home| identity(&home))
        .map(|(dev, _)| dev);
    let (tx, rx) = mpsc::channel::<notify::Result<notify::Event>>();
    let mut watcher = notify::recommended_watcher(tx).map_err(|e| e.to_string())?;
    let entries: Vec<RootWatch> = roots
        .iter()
        .map(|root| {
            let path = Path::new(root);
            let identity = identity(path);
            RootWatch {
                root: root.clone(),
                identity,
                watched: watcher.watch(path, RecursiveMode::Recursive).is_ok(),
                canonical: fs::canonicalize(path).is_ok_and(|real| real == path),
                lost: false,
                broken: false,
            }
        })
        .collect();
    let shared = Arc::new(Mutex::new(WatchShared { roots: entries, home_dev }));
    let handle = WatchHandle {
        _watcher: watcher,
        shared: shared.clone(),
    };
    let app = app.clone();
    std::thread::spawn(move || watch_loop(rx, app, roots, self_writes, shared));
    // The new watch is already running. Dropping the old one closes its
    // channel, which makes its thread send what it holds and end.
    let old = slot.lock().unwrap().replace(handle);
    drop(old);
    Ok(())
}

/// Tell the UI to read these Places again, and mark them as handled.
fn send_rescan<R: Runtime>(
    app: &tauri::AppHandle<R>,
    shared: &Arc<Mutex<WatchShared>>,
    lost: &mut HashSet<String>,
) {
    let roots: Vec<String> = lost.drain().collect();
    {
        let mut shared = shared.lock().unwrap();
        for entry in shared.roots.iter_mut().filter(|e| roots.contains(&e.root)) {
            entry.lost = false;
        }
    }
    let _ = app.emit("fs-rescan", roots);
}

/// Note that events were lost for these Places. `broken` also asks for the
/// watch to be armed again the next time it is asked for.
fn mark_lost(
    shared: &Arc<Mutex<WatchShared>>,
    lost: &mut HashSet<String>,
    roots: Vec<String>,
    broken: bool,
) {
    let mut shared = shared.lock().unwrap();
    for entry in shared.roots.iter_mut().filter(|e| roots.contains(&e.root)) {
        entry.lost = true;
        entry.broken |= broken;
    }
    lost.extend(roots);
}

fn watch_loop<R: Runtime>(
    rx: mpsc::Receiver<notify::Result<notify::Event>>,
    app: tauri::AppHandle<R>,
    watch_roots: Vec<String>,
    self_writes: Arc<Mutex<HashMap<String, Stamp>>>,
    shared: Arc<Mutex<WatchShared>>,
) {
    let mut batch = Batch::default();
    let mut first_event: Option<Instant> = None;
    // Places whose events were lost and that the UI has not been told about,
    // and when it was last told (a flood of errors must not become a flood of
    // scans).
    let mut lost: HashSet<String> = HashSet::new();
    let mut last_rescan: Option<Instant> = None;
    loop {
        if !lost.is_empty() && rescan_wait(last_rescan, Instant::now()).is_zero() {
            send_rescan(&app, &shared, &mut lost);
            last_rescan = Some(Instant::now());
            continue;
        }
        let busy = !batch.is_empty();
        if busy && first_event.is_some_and(|first| first.elapsed() >= WATCH_MAX_WAIT) {
            flush_watch(&app, &self_writes, &mut batch);
            first_event = None;
            continue;
        }
        let mut wait = if busy {
            wait_for_flush(first_event, Instant::now())
        } else {
            Duration::from_secs(3600)
        };
        if !lost.is_empty() {
            wait = wait.min(rescan_wait(last_rescan, Instant::now()));
        }
        match rx.recv_timeout(wait) {
            Ok(Ok(event)) => {
                // The OS dropped events (FSEvents MustScanSubDirs).
                if event.need_rescan() {
                    let roots = roots_for(&watch_roots, &event.paths);
                    mark_lost(&shared, &mut lost, roots, false);
                    continue;
                }
                if matches!(
                    event.kind,
                    EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)
                ) {
                    let mut added = false;
                    for path in event.paths {
                        if let Some(root) = git::moves_head(&path) {
                            added |= batch.repos.insert(root.to_string_lossy().to_string());
                        } else {
                            let root = place_root(&watch_roots, &path).unwrap_or(Path::new(""));
                            if worth_reporting_event(root, &path, event.kind) {
                                added |= batch.changed.insert(path.to_string_lossy().to_string());
                            } else if gone_by_rename(root, &path, event.kind) {
                                added |= batch.gone.insert(path.to_string_lossy().to_string());
                            }
                        }
                    }
                    if added && first_event.is_none() {
                        first_event = Some(Instant::now());
                    }
                }
            }
            // The watcher failed: what happened meanwhile is unknown.
            Ok(Err(error)) => {
                let roots = roots_for(&watch_roots, &error.paths);
                mark_lost(&shared, &mut lost, roots, true);
            }
            Err(RecvTimeoutError::Timeout) => {
                if busy {
                    flush_watch(&app, &self_writes, &mut batch);
                    first_event = None;
                }
            }
            // Replaced or stopped: send what is held first.
            Err(RecvTimeoutError::Disconnected) => {
                flush_watch(&app, &self_writes, &mut batch);
                if !lost.is_empty() {
                    send_rescan(&app, &shared, &mut lost);
                }
                break;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::files::{save_note, SelfWrites};
    use crate::tests::{scoped_app, scratch};

    #[test]
    fn reports_markdown_and_folders_but_not_other_files() {
        let root = Path::new("/p");
        assert!(worth_reporting(root, Path::new("/p/CLAUDE.md")));
        assert!(worth_reporting(root, Path::new("/p/notes.MARKDOWN")));
        assert!(worth_reporting(root, Path::new("/p/new-folder")));
        assert!(!worth_reporting(root, Path::new("/p/image.png")));
        assert!(!worth_reporting(root, Path::new("/p/.CLAUDE.md.tmp-brief")));
    }

    #[test]
    fn ignores_skipped_folders_below_the_place_root() {
        let root = Path::new("/p");
        assert!(!worth_reporting(root, Path::new("/p/node_modules/x/readme.md")));
        assert!(!worth_reporting(root, Path::new("/p/.git/HEAD.md")));
        assert!(!worth_reporting(
            Path::new("/Users/me"),
            Path::new("/Users/me/Library/notes.md")
        ));
        assert!(!worth_reporting(root, Path::new("/p/Photos Library.photoslibrary/x")));
    }

    #[test]
    fn reports_notes_in_a_place_inside_icloud_library_and_build_folders() {
        let icloud = Path::new("/Users/me/Library/Mobile Documents/com~apple~CloudDocs/notes");
        assert!(worth_reporting(icloud, &icloud.join("CLAUDE.md")));
        assert!(worth_reporting(icloud, &icloud.join("docs/readme.md")));
        assert!(!worth_reporting(icloud, &icloud.join("node_modules/x/readme.md")));
        let build = Path::new("/p/build/project");
        assert!(worth_reporting(build, &build.join("note.md")));
        assert!(!worth_reporting(build, &build.join("dist/out.md")));
        let nested = vec!["/Users/me".to_string(), icloud.to_string_lossy().into_owned()];
        assert_eq!(
            place_root(&nested, &icloud.join("CLAUDE.md")),
            Some(icloud)
        );
    }

    #[test]
    fn reports_a_removed_dotted_folder_and_caps_a_burst() {
        let dir = scratch("dotted");
        let folder = dir.join("v1.0");
        fs::create_dir(&folder).unwrap();
        fs::remove_dir_all(&folder).unwrap();
        assert!(worth_reporting(
            &dir,
            &dir.join("v1.0")
        ));
        assert!(worth_reporting_event(
            &dir,
            &dir.join("v1.0"),
            EventKind::Remove(RemoveKind::Folder)
        ));
        assert!(!worth_reporting(&dir, &dir.join("image.png")));
        fs::remove_dir_all(&dir).unwrap();

        let start = Instant::now();
        assert_eq!(wait_for_flush(Some(start), start), WATCH_QUIET);
        assert_eq!(
            wait_for_flush(Some(start), start + Duration::from_millis(900)),
            Duration::from_millis(100)
        );
        assert_eq!(
            wait_for_flush(Some(start), start + Duration::from_millis(2000)),
            Duration::ZERO
        );
    }

    fn entry(root: &str) -> RootWatch {
        RootWatch {
            root: root.into(),
            identity: Some((7, 100)),
            watched: true,
            canonical: true,
            lost: false,
            broken: false,
        }
    }

    const HOME_DEV: Option<u64> = Some(7);

    fn trusted(root: &RootWatch, now: Option<Identity>) -> bool {
        root_trusted(root, HOME_DEV, || now)
    }

    #[test]
    fn a_place_is_trusted_only_when_nothing_could_have_been_missed() {
        let ok = entry("/p");
        assert!(trusted(&ok, Some((7, 100))));
        // Not watched, other volume, other folder, gone, lost events, an error,
        // and a path that is not the real path.
        assert!(!trusted(&RootWatch { watched: false, ..ok.clone() }, Some((7, 100))));
        let external = RootWatch { identity: Some((9, 100)), ..ok.clone() };
        assert!(!trusted(&external, Some((9, 100))));
        assert!(!root_trusted(&ok, None, || Some((7, 100))));
        assert!(!trusted(&ok, Some((7, 101))));
        assert!(!trusted(&ok, None));
        assert!(!trusted(&RootWatch { lost: true, ..ok.clone() }, Some((7, 100))));
        assert!(!trusted(&RootWatch { broken: true, ..ok.clone() }, Some((7, 100))));
        assert!(!trusted(&RootWatch { canonical: false, ..ok.clone() }, Some((7, 100))));
    }

    #[test]
    fn the_folder_is_only_looked_at_when_everything_else_holds() {
        let lost = RootWatch { lost: true, ..entry("/p") };
        let known = [lost, entry("/q"), RootWatch { watched: false, ..entry("/r") }];
        let asked = std::cell::RefCell::new(Vec::new());
        let wanted: Vec<String> = ["/p", "/q", "/r", "/unknown"].map(String::from).to_vec();
        let out = untrusted_roots(&known, HOME_DEV, &wanted, |root| {
            asked.borrow_mut().push(root.to_string());
            Some((7, 100))
        });
        assert_eq!(out, vec!["/p", "/r", "/unknown"]);
        assert_eq!(*asked.borrow(), vec!["/q"]);
    }

    #[test]
    fn the_watch_is_reused_only_when_every_place_is_still_the_same_folder() {
        let wanted: Vec<String> = ["/a", "/b"].map(String::from).to_vec();
        let same = |_: &str| Some((7, 100));
        assert!(watch_reusable(&[entry("/b"), entry("/a")], &wanted, same));
        // Another set of Places.
        assert!(!watch_reusable(&[entry("/a")], &wanted, same));
        assert!(!watch_reusable(&[entry("/a"), entry("/c")], &wanted, same));
        // Replaced, or gone.
        assert!(!watch_reusable(&[entry("/a"), entry("/b")], &wanted, |_| Some((7, 5))));
        assert!(!watch_reusable(&[entry("/a"), entry("/b")], &wanted, |_| None));
        // The watcher reported an error.
        let broken = RootWatch { broken: true, ..entry("/b") };
        assert!(!watch_reusable(&[entry("/a"), broken], &wanted, same));
        // A Place that could not be watched: still absent is nothing to redo,
        // present now is.
        let unwatched = RootWatch { watched: false, identity: None, ..entry("/b") };
        assert!(watch_reusable(&[entry("/a"), unwatched.clone()], &wanted, |r| {
            (r == "/a").then_some((7, 100))
        }));
        assert!(!watch_reusable(&[entry("/a"), unwatched], &wanted, same));
    }

    #[test]
    fn lost_events_name_the_places_they_touch_or_all_of_them() {
        let roots: Vec<String> = ["/a", "/a/inner", "/b"].map(String::from).to_vec();
        let at = |p: &str| vec![PathBuf::from(p)];
        assert_eq!(roots_for(&roots, &at("/a/inner/x")), vec!["/a", "/a/inner"]);
        assert_eq!(roots_for(&roots, &at("/b")), vec!["/b"]);
        assert_eq!(roots_for(&roots, &[]), roots);
        assert_eq!(roots_for(&roots, &at("/elsewhere")), roots);
        // `/ab` is not inside `/a`.
        assert_eq!(roots_for(&roots, &at("/ab/x")), roots);
    }

    #[test]
    fn rescans_are_spaced() {
        let now = Instant::now();
        assert_eq!(rescan_wait(None, now), Duration::ZERO);
        assert_eq!(rescan_wait(Some(now), now), RESCAN_GAP);
        assert_eq!(
            rescan_wait(Some(now), now + Duration::from_secs(1)),
            RESCAN_GAP - Duration::from_secs(1)
        );
        assert_eq!(rescan_wait(Some(now), now + RESCAN_GAP * 2), Duration::ZERO);
    }

    #[test]
    fn a_folder_renamed_away_is_reported_whatever_it_is_called() {
        let dir = scratch("renamed-away");
        let rename = EventKind::Modify(ModifyKind::Name(notify::event::RenameMode::Any));
        // Gone, with a dotted name: the case `worth_reporting` drops.
        assert!(!worth_reporting_event(&dir, &dir.join("foo.bak"), rename));
        assert!(gone_by_rename(&dir, &dir.join("foo.bak"), rename));
        // Still there: nothing to report (the folder case is `worth_reporting`'s).
        fs::write(dir.join("here.json"), "x").unwrap();
        assert!(!gone_by_rename(&dir, &dir.join("here.json"), rename));
        // Only renames, and nothing inside skipped folders.
        let modify = EventKind::Modify(ModifyKind::Data(notify::event::DataChange::Any));
        assert!(!gone_by_rename(&dir, &dir.join("foo.bak"), modify));
        assert!(!gone_by_rename(&dir, &dir.join("node_modules/x.tmp.1"), rename));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_places_identity_changes_when_it_is_recreated_and_a_link_is_not_canonical() {
        let dir = scratch("identity").canonicalize().unwrap();
        let place = dir.join("place");
        fs::create_dir(&place).unwrap();
        let first = identity(&place).unwrap();
        fs::remove_dir(&place).unwrap();
        assert_eq!(identity(&place), None);
        fs::create_dir(&place).unwrap();
        assert_ne!(identity(&place), Some(first));
        std::os::unix::fs::symlink(&place, dir.join("link")).unwrap();
        assert_ne!(fs::canonicalize(dir.join("link")).unwrap(), dir.join("link"));
        assert_eq!(fs::canonicalize(&place).unwrap(), place);
        fs::remove_dir_all(&dir).unwrap();
    }

    /// The real thing: FSEvents on a temp folder. Waits generously for each
    /// event, and checks what the app sends when a note changes, when a
    /// folder with a dotted name moves away, and that arming again is a no-op.
    #[test]
    fn the_real_watcher_reports_changes_and_a_folder_moved_away() {
        use tauri::Listener;
        let app = scoped_app();
        let dir = scratch("real-watch").canonicalize().unwrap();
        let place = dir.join("place");
        fs::create_dir_all(place.join("foo.bak")).unwrap();
        fs::create_dir(dir.join("out")).unwrap();
        let (tx, rx) = mpsc::channel::<(String, String)>();
        for name in ["fs-change", "fs-gone", "fs-rescan"] {
            let tx = tx.clone();
            app.listen(name, move |event| {
                let _ = tx.send((name.to_string(), event.payload().to_string()));
            });
        }
        let slot = Arc::new(Mutex::new(None));
        let roots = vec![place.to_string_lossy().to_string()];
        let writes = Arc::new(Mutex::new(HashMap::new()));
        arm_watch(app.handle(), roots.clone(), &slot, writes.clone()).unwrap();
        {
            let shared = slot.lock().unwrap().as_ref().unwrap().shared.clone();
            let entry = shared.lock().unwrap().roots[0].clone();
            assert!(entry.watched && entry.canonical);
        }
        let first = slot.lock().unwrap().as_ref().unwrap().shared.clone();
        arm_watch(app.handle(), roots.clone(), &slot, writes.clone()).unwrap();
        assert!(
            Arc::ptr_eq(&first, &slot.lock().unwrap().as_ref().unwrap().shared),
            "the same Places, unchanged, keep their watch"
        );

        // Wait until `want` shows up among the events, up to 20 s.
        let wait_for = |names: &[&str], needle: &str| -> bool {
            let end = Instant::now() + Duration::from_secs(20);
            while Instant::now() < end {
                if let Ok((got, payload)) = rx.recv_timeout(Duration::from_millis(200)) {
                    if names.contains(&got.as_str()) && payload.contains(needle) {
                        return true;
                    }
                }
            }
            false
        };
        std::thread::sleep(Duration::from_millis(500));
        fs::write(place.join("note.md"), "x").unwrap();
        assert!(wait_for(&["fs-change"], "note.md"), "a new note is reported");
        fs::rename(place.join("foo.bak"), dir.join("out/foo.bak")).unwrap();
        // FSEvents may fold the move into a folder event, so either way of
        // telling the UI counts; the UI rescans the parent in both.
        assert!(
            wait_for(&["fs-gone", "fs-change"], "foo.bak"),
            "a dotted folder moved away is reported"
        );
        // The Place replaced by another folder is no longer trusted.
        let shared = slot.lock().unwrap().as_ref().unwrap().shared.clone();
        let (known, home_dev) = {
            let s = shared.lock().unwrap();
            (s.roots.clone(), s.home_dev)
        };
        // Trusted exactly when the temp folder is on the startup volume.
        assert_eq!(
            untrusted_roots(&known, home_dev, &roots, |r| identity(Path::new(r))).is_empty(),
            on_startup_volume(known[0].identity, home_dev)
        );
        fs::remove_dir_all(&place).unwrap();
        fs::create_dir(&place).unwrap();
        assert_eq!(
            untrusted_roots(&known, home_dev, &roots, |r| identity(Path::new(r))),
            roots
        );
        drop(slot);
        fs::remove_dir_all(&dir).unwrap();
    }

    /// A folder moved away (Finder's delete is a move to the Trash) is reported
    /// alone, without the notes in it, from any level and for the Place itself.
    /// The UI finds the open note under it by that path.
    #[test]
    fn the_real_watcher_reports_a_moved_folder_by_its_own_path() {
        use tauri::Listener;
        let app = scoped_app();
        let dir = scratch("real-moved").canonicalize().unwrap();
        // Made under another name, so the watcher has no older events for it.
        fs::create_dir_all(dir.join("made/top/mid")).unwrap();
        fs::create_dir(dir.join("made/old.bak")).unwrap();
        fs::write(dir.join("made/top/mid/note.md"), "x").unwrap();
        fs::write(dir.join("made/old.bak/note.md"), "x").unwrap();
        fs::create_dir(dir.join("out")).unwrap();
        let place = dir.join("place");
        fs::rename(dir.join("made"), &place).unwrap();
        std::thread::sleep(Duration::from_millis(1500));
        let (tx, rx) = mpsc::channel::<Vec<String>>();
        for name in ["fs-change", "fs-gone"] {
            let tx = tx.clone();
            app.listen(name, move |event| {
                let _ = tx.send(serde_json::from_str(event.payload()).unwrap());
            });
        }
        let slot = Arc::new(Mutex::new(None));
        let roots = vec![place.to_string_lossy().to_string()];
        arm_watch(app.handle(), roots, &slot, SelfWrites::default().0).unwrap();
        std::thread::sleep(Duration::from_millis(500));
        for (moved, to) in [("top", "out/top"), ("old.bak", "out/old.bak"), ("", "out/place")] {
            // `join("")` would leave a slash at the end.
            let from = if moved.is_empty() { place.clone() } else { place.join(moved) };
            fs::rename(&from, dir.join(to)).unwrap();
            let want = from.to_string_lossy().to_string();
            let end = Instant::now() + Duration::from_secs(20);
            let mut told = false;
            while !told && Instant::now() < end {
                if let Ok(paths) = rx.recv_timeout(Duration::from_millis(200)) {
                    told = paths.contains(&want);
                }
            }
            assert!(told, "{want} moved away is reported");
        }
        drop(slot);
        fs::remove_dir_all(&dir).unwrap();
    }

    /// The real watcher again: an outside edit is reported however soon it
    /// follows our save, and our own saves never are.
    #[test]
    fn the_real_watcher_tells_our_saves_from_edits_right_after_them() {
        use tauri::Listener;
        let app = scoped_app();
        let place = scratch("real-own").canonicalize().unwrap();
        let (tx, rx) = mpsc::channel::<(Instant, Vec<String>)>();
        app.listen("fs-change", move |event| {
            let paths = serde_json::from_str(event.payload()).unwrap();
            let _ = tx.send((Instant::now(), paths));
        });
        let slot = Arc::new(Mutex::new(None));
        let writes = SelfWrites::default();
        let roots = vec![place.to_string_lossy().to_string()];
        arm_watch(app.handle(), roots, &slot, writes.0.clone()).unwrap();
        std::thread::sleep(Duration::from_millis(500));

        let at = |name: &str| place.join(name).to_string_lossy().to_string();
        let edits: Vec<(String, Instant)> = std::thread::scope(|scope| {
            scope.spawn(|| {
                // Two in quick succession, then one after the watcher spoke.
                for (text, wait) in [("one", 50), ("two", 900), ("three", 0)] {
                    save_note(&writes, &at("own.md"), text, None).unwrap();
                    std::thread::sleep(Duration::from_millis(wait));
                }
            });
            let gaps: Vec<_> = [100, 500, 1000]
                .into_iter()
                .map(|gap| {
                    let (writes, path) = (&writes, at(&format!("edited-{gap}.md")));
                    scope.spawn(move || {
                        save_note(writes, &path, "ours", None).unwrap();
                        std::thread::sleep(Duration::from_millis(gap));
                        let edited = Instant::now();
                        fs::write(&path, "them").unwrap();
                        (path, edited)
                    })
                })
                .collect();
            gaps.into_iter().map(|t| t.join().unwrap()).collect()
        });
        // Written last: once it is reported, so is everything before it.
        std::thread::sleep(Duration::from_millis(400));
        fs::write(at("last.md"), "x").unwrap();

        let mut seen: Vec<(Instant, String)> = Vec::new();
        let done = |seen: &[(Instant, String)]| {
            let has = |path: &str| seen.iter().any(|(_, p)| p == path);
            has(&at("last.md")) && edits.iter().all(|(path, _)| has(path))
        };
        let end = Instant::now() + Duration::from_secs(20);
        while !done(&seen) && Instant::now() < end {
            if let Ok((when, paths)) = rx.recv_timeout(Duration::from_millis(200)) {
                seen.extend(paths.into_iter().map(|p| (when, p)));
            }
        }
        for (path, edited) in &edits {
            let reports: Vec<_> = seen.iter().filter(|(_, p)| p == path).collect();
            assert!(!reports.is_empty(), "{path} was edited and not reported");
            assert!(reports.iter().all(|(when, _)| when > edited), "our save of {path} was reported");
        }
        assert!(seen.iter().any(|(_, p)| *p == at("last.md")));
        assert!(!seen.iter().any(|(_, p)| *p == at("own.md")), "our own saves were reported");
        drop(slot);
        fs::remove_dir_all(&place).unwrap();
    }
}
