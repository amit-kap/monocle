use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use notify::event::{CreateKind, ModifyKind, RemoveKind};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{Emitter, Manager, RunEvent, Runtime};
use tauri_plugin_fs::FsExt;

/// Our own writes remembered at once. Forgetting one is harmless: its event
/// then reaches the UI, which finds the text it already has.
const MAX_SELF_WRITES: usize = 256;

/// Quiet time before a batch of watcher events is emitted, and the longest a
/// steady stream may delay it.
const WATCH_QUIET: Duration = Duration::from_millis(300);
const WATCH_MAX_WAIT: Duration = Duration::from_millis(1000);

/// The files this app wrote itself, by path, so the watcher can tell an agent's
/// edit from our own save.
#[derive(Default)]
struct SelfWrites(Arc<Mutex<HashMap<String, Stamp>>>);

/// What a file we wrote looks like on disk. Any later write by someone else
/// changes at least one of these, however soon it comes.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Stamp {
    identity: Option<Identity>,
    modified: SystemTime,
    len: u64,
}

impl Stamp {
    /// The file at `path` now (a link's target), or none when it is gone.
    fn of(path: &Path) -> Option<Self> {
        let meta = fs::metadata(path).ok()?;
        Some(Stamp {
            identity: meta_identity(&meta),
            modified: meta.modified().ok()?,
            len: meta.len(),
        })
    }
}

/// The running watcher, and what it knows about each Place it watches.
struct WatchHandle {
    /// Kept alive: dropping it stops the watch and ends its thread.
    _watcher: RecommendedWatcher,
    shared: Arc<Mutex<WatchShared>>,
}

#[derive(Default)]
struct WatchState(Arc<Mutex<Option<WatchHandle>>>);

/// A folder's device and inode: what tells a Place's root from another folder
/// put at the same path.
type Identity = (u64, u64);

#[cfg(unix)]
fn meta_identity(meta: &fs::Metadata) -> Option<Identity> {
    use std::os::unix::fs::MetadataExt;
    Some((meta.dev(), meta.ino()))
}

#[cfg(not(unix))]
fn meta_identity(_meta: &fs::Metadata) -> Option<Identity> {
    None
}

fn identity(path: &Path) -> Option<Identity> {
    fs::metadata(path).ok().as_ref().and_then(meta_identity)
}

/// What the watcher knows about one Place.
#[derive(Clone, Debug)]
struct RootWatch {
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

struct WatchShared {
    roots: Vec<RootWatch>,
    /// The device of the home folder, which is the startup volume.
    home_dev: Option<u64>,
}

/// Rescans asked for by lost events are sent at most this often.
const RESCAN_GAP: Duration = Duration::from_secs(3);

/// Remember that the file now at `file` is our own write to `path`.
fn note_self_write(own: &mut HashMap<String, Stamp>, path: &str, file: &Path) {
    if own.len() >= MAX_SELF_WRITES {
        own.clear();
    }
    match Stamp::of(file) {
        Some(stamp) => own.insert(path.to_string(), stamp),
        None => own.remove(path),
    };
}

/// Write to a temporary file beside the target, then rename over it, so a
/// crash mid-write can never leave a half-written note.
///
/// With `expected`, the file is replaced only while it still holds that text.
/// Otherwise nothing is written and the text found is returned.
#[tauri::command]
fn write_file_atomic(
    path: String,
    contents: String,
    expected: Option<String>,
    writes: tauri::State<SelfWrites>,
) -> Result<Option<String>, String> {
    save_note(&writes, &path, &contents, expected.as_deref())
}

fn save_note(
    writes: &SelfWrites,
    path: &str,
    contents: &str,
    expected: Option<&str>,
) -> Result<Option<String>, String> {
    let original = Path::new(path);
    let real = write_target(original);
    replace_file(original, contents, expected, |tmp| {
        // The rename keeps the temporary file's stamp. The lock is held until
        // the rename is done, so the watcher never compares in between.
        let mut own = writes.0.lock().unwrap();
        note_self_write(&mut own, path, tmp);
        if real != original {
            note_self_write(&mut own, &real.to_string_lossy(), tmp);
        }
        own
    })
}

/// The text of `target` when it is not `expected`, read as the UI reads a note:
/// without a byte order mark, and with a mark in place of each invalid byte. A
/// missing file has no text to lose.
fn other_text(target: &Path, expected: &str) -> Result<Option<String>, String> {
    let bytes = match fs::read(target) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let raw = String::from_utf8_lossy(&bytes);
    let text = raw.strip_prefix('\u{feff}').unwrap_or(&raw);
    Ok((text != expected && raw != expected).then(|| text.to_string()))
}

/// Where a save really goes: a symlinked note writes through to its target,
/// leaving the link itself in place.
fn write_target(target: &Path) -> std::path::PathBuf {
    if let Ok(meta) = fs::symlink_metadata(target) {
        if meta.file_type().is_symlink() {
            if let Ok(real) = fs::canonicalize(target) {
                return real;
            }
            if let Ok(link) = fs::read_link(target) {
                return if link.is_absolute() {
                    link
                } else {
                    target.parent().unwrap_or(Path::new(".")).join(link)
                };
            }
        }
    }
    target.to_path_buf()
}

#[cfg(target_os = "macos")]
fn copy_xattrs(from: &Path, to: &Path) -> Result<(), String> {
    use std::ffi::{c_char, c_int, c_void, CString};
    use std::os::unix::ffi::OsStrExt;
    extern "C" {
        fn listxattr(path: *const c_char, namebuf: *mut c_char, size: usize, options: c_int) -> isize;
        fn getxattr(
            path: *const c_char,
            name: *const c_char,
            value: *mut c_void,
            size: usize,
            position: u32,
            options: c_int,
        ) -> isize;
        fn setxattr(
            path: *const c_char,
            name: *const c_char,
            value: *const c_void,
            size: usize,
            position: u32,
            options: c_int,
        ) -> c_int;
    }
    let cpath = |p: &Path| CString::new(p.as_os_str().as_bytes()).map_err(|e| e.to_string());
    let from_c = cpath(from)?;
    let to_c = cpath(to)?;
    let needed = unsafe { listxattr(from_c.as_ptr(), std::ptr::null_mut(), 0, 0) };
    if needed <= 0 {
        return Ok(());
    }
    let mut names = vec![0u8; needed as usize];
    let got = unsafe {
        listxattr(
            from_c.as_ptr(),
            names.as_mut_ptr().cast::<c_char>(),
            names.len(),
            0,
        )
    };
    if got <= 0 {
        return Ok(());
    }
    for raw in names[..got as usize].split(|b| *b == 0).filter(|n| !n.is_empty()) {
        let Ok(name) = CString::new(raw) else { continue };
        let size = unsafe {
            getxattr(from_c.as_ptr(), name.as_ptr(), std::ptr::null_mut(), 0, 0, 0)
        };
        if size < 0 {
            continue;
        }
        let mut value = vec![0u8; size as usize];
        let read = unsafe {
            getxattr(
                from_c.as_ptr(),
                name.as_ptr(),
                value.as_mut_ptr().cast::<c_void>(),
                value.len(),
                0,
                0,
            )
        };
        if read < 0 {
            continue;
        }
        let ok = unsafe {
            setxattr(
                to_c.as_ptr(),
                name.as_ptr(),
                value.as_ptr().cast::<c_void>(),
                read as usize,
                0,
                0,
            )
        };
        if ok != 0 {
            return Err(format!("Couldn't copy extended attribute {}", name.to_string_lossy()));
        }
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn copy_xattrs(_from: &Path, _to: &Path) -> Result<(), String> {
    Ok(())
}

/// Write beside the target and rename over it. `before_rename` gets the finished
/// temporary file, so the caller can mark the write as its own before the
/// watcher sees the rename; what it returns is held until the rename is done.
/// The check against `expected` comes last, right before the rename. A
/// symlinked note writes through to its target, keeping the target's
/// permissions and extended attributes (Finder tags), so the link stays a link.
fn replace_file<Held>(
    target: &Path,
    contents: &str,
    expected: Option<&str>,
    before_rename: impl FnOnce(&Path) -> Held,
) -> Result<Option<String>, String> {
    let target = write_target(target);
    let target = target.as_path();
    let name = target
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("invalid path")?;
    let tmp = target.with_file_name(format!(".{name}.tmp-brief"));
    let old = fs::metadata(target).ok();
    fs::write(&tmp, contents).map_err(|e| e.to_string())?;
    if let Some(meta) = &old {
        fs::set_permissions(&tmp, meta.permissions()).map_err(|e| e.to_string())?;
        copy_xattrs(target, &tmp)?;
    }
    let _held = before_rename(&tmp);
    let found = match expected {
        Some(expected) => other_text(target, expected),
        None => Ok(None),
    };
    if !matches!(found, Ok(None)) {
        let _ = fs::remove_file(&tmp);
        return found;
    }
    fs::rename(&tmp, target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })?;
    Ok(None)
}

/// Move a file or folder to the system Trash. Never deletes permanently.
#[tauri::command]
fn trash_path(path: String) -> Result<(), String> {
    trash::delete(&path).map_err(|e| e.to_string())
}

#[tauri::command]
fn create_dir(path: String) -> Result<(), String> {
    if Path::new(&path).exists() {
        return Err("already exists".into());
    }
    fs::create_dir(&path).map_err(|e| e.to_string())
}

/// Save a pasted or dropped image into an `assets` folder beside the note and
/// return its path relative to the note.
/// Decode standard base64 from the IPC payload without a JSON number array for
/// every byte of a pasted image.
fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    fn value(byte: u8) -> Option<u8> {
        match byte {
            b'A'..=b'Z' => Some(byte - b'A'),
            b'a'..=b'z' => Some(byte - b'a' + 26),
            b'0'..=b'9' => Some(byte - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let mut out = Vec::new();
    let mut buffer: u32 = 0;
    let mut bits = 0;
    for byte in input.bytes() {
        if byte.is_ascii_whitespace() {
            continue;
        }
        if byte == b'=' {
            break;
        }
        let value = value(byte).ok_or("invalid base64 image data")?;
        buffer = (buffer << 6) | value as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
            buffer &= (1 << bits) - 1;
        }
    }
    if bits >= 6 {
        return Err("invalid base64 image data".into());
    }
    Ok(out)
}

#[tauri::command]
fn save_asset(
    file_path: String,
    data: String,
    ext: String,
    writes: tauri::State<SelfWrites>,
) -> Result<String, String> {
    let bytes = decode_base64(&data)?;
    let (relative, full) = store_asset(Path::new(&file_path), &bytes, &ext)?;
    note_self_write(&mut writes.0.lock().unwrap(), &full.to_string_lossy(), &full);
    Ok(relative)
}

/// Save `bytes` into an `assets` folder beside the note. Returns the path
/// relative to the note, and the full path.
fn store_asset(note: &Path, bytes: &[u8], ext: &str) -> Result<(String, std::path::PathBuf), String> {
    let ext: String = ext
        .trim_start_matches('.')
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect();
    let ext = if ext.is_empty() { "png".to_string() } else { ext };
    let dir = note.parent().ok_or("invalid path")?.join("assets");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let mut name = format!("image-{stamp}.{ext}");
    let mut n = 2;
    while dir.join(&name).exists() {
        name = format!("image-{stamp}-{n}.{ext}");
        n += 1;
    }
    let full = dir.join(&name);
    fs::write(&full, bytes).map_err(|e| e.to_string())?;
    Ok((format!("assets/{name}"), full))
}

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

/// We wrote this path and something is still there. We write by renaming over
/// the file, so one that is gone was removed by someone else.
fn is_own_write<T>(own: &HashMap<String, T>, path: &str) -> bool {
    own.contains_key(path) && fs::symlink_metadata(path).is_ok()
}

/// The file at `path` is still the very one we wrote. Once it is not, our write
/// is over and is forgotten.
fn still_ours(own: &mut HashMap<String, Stamp>, path: &str) -> bool {
    let ours = is_own_write(own, path) && own.get(path) == Stamp::of(Path::new(path)).as_ref();
    if !ours {
        own.remove(path);
    }
    ours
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
fn untrusted_roots(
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

/// The tree under `root`, read natively. Async so a large folder never blocks
/// the window.
#[tauri::command]
async fn scan_tree(root: String, show_hidden: bool) -> Result<Vec<tree::Node>, String> {
    off_thread(move || tree::scan(&root, show_hidden)).await
}

/// Let the fs plugin and the asset protocol reach the Places the user picked.
/// The capabilities and config start with no file scope; paths are opened only
/// as Places are added (and remain for the session if a Place is removed).
/// `notes` are single markdown files outside every Place, such as one opened
/// from Finder: each is opened alone, never its folder.
#[tauri::command]
fn set_places<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    places: Vec<String>,
    notes: Vec<String>,
) -> Result<(), String> {
    let fs_scope = app.fs_scope();
    let asset_scope = app.asset_protocol_scope();
    for place in places {
        if place.is_empty() {
            continue;
        }
        let path = Path::new(&place);
        fs_scope
            .allow_directory(path, true)
            .map_err(|e| e.to_string())?;
        asset_scope
            .allow_directory(path, true)
            .map_err(|e| e.to_string())?;
    }
    for note in notes.iter().filter(|note| tree::is_markdown(note)) {
        fs_scope.allow_file(note).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Name the window after the open note. AppKit puts the traffic lights back
/// when the title changes, so they are centred again in the same step.
#[tauri::command]
fn set_window_title(window: tauri::Window, title: String) -> Result<(), String> {
    window.set_title(&title).map_err(|e| e.to_string())?;
    traffic_lights::place(&window);
    Ok(())
}

/// Watch every Place and emit `fs-change` with the changed paths once things
/// go quiet. A Place that can't be watched (moved, or on a drive that is gone)
/// is skipped; the others still are. Asking again for the same Places that are
/// all still the folders watched changes nothing; otherwise the new watch is
/// running before the old one stops, so no change falls between them.
#[tauri::command]
async fn start_watch<R: Runtime>(
    app: tauri::AppHandle<R>,
    roots: Vec<String>,
    state: tauri::State<'_, WatchState>,
    writes: tauri::State<'_, SelfWrites>,
) -> Result<(), String> {
    let slot = state.0.clone();
    let own = writes.0.clone();
    off_thread(move || arm_watch(&app, roots, &slot, own)).await
}

/// Which of these Places must be read again, because the watch can't vouch for
/// them (see `root_trusted`). Only the root folders of trusted Places are
/// looked at, and those are on the startup volume.
#[tauri::command]
async fn check_watch(
    roots: Vec<String>,
    state: tauri::State<'_, WatchState>,
) -> Result<Vec<String>, String> {
    let shared = state.0.lock().unwrap().as_ref().map(|h| h.shared.clone());
    off_thread(move || {
        let Some(shared) = shared else { return Ok(roots) };
        let (known, home_dev) = {
            let shared = shared.lock().unwrap();
            (shared.roots.clone(), shared.home_dev)
        };
        Ok(untrusted_roots(&known, home_dev, &roots, |root| {
            identity(Path::new(root))
        }))
    })
    .await
}

fn arm_watch<R: Runtime>(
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

/// Run blocking git work off the main thread and the async workers.
async fn off_thread<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}

/// What git knows about a note, or null when it is not in a repository.
#[tauri::command]
async fn git_note(path: String) -> Result<Option<git::GitNote>, String> {
    off_thread(move || git::note(Path::new(&path))).await
}

/// For each path, whether git tracks it.
#[tauri::command]
async fn git_in_repo(paths: Vec<String>) -> Result<Vec<bool>, String> {
    off_thread(move || Ok(git::in_repo(&paths))).await
}

/// Notes with uncommitted changes in the repositories holding these folders.
#[tauri::command]
async fn git_dirty(paths: Vec<String>) -> Result<git::Dirty, String> {
    off_thread(move || Ok(git::dirty(&paths))).await
}

#[tauri::command]
async fn git_commit(path: String, message: String) -> Result<(), String> {
    off_thread(move || git::commit(Path::new(&path), &message)).await
}

/// Put the note back to its last commit. The write is ours, so the watcher
/// does not report it as an outside edit. Git writes the file, so it is marked
/// afterwards; the UI reads the note again once this returns.
#[tauri::command]
async fn git_discard(path: String, writes: tauri::State<'_, SelfWrites>) -> Result<(), String> {
    let own = writes.0.clone();
    off_thread(move || {
        let note = Path::new(&path);
        git::discard(note)?;
        note_self_write(&mut own.lock().unwrap(), &path, note);
        Ok(())
    })
    .await
}

#[tauri::command]
async fn git_push(path: String) -> Result<(), String> {
    off_thread(move || git::push(Path::new(&path))).await
}

#[tauri::command]
async fn git_fetch(path: String) -> Result<(), String> {
    off_thread(move || git::fetch(Path::new(&path))).await
}

/// Pull the branch. The files it changes are git's, not an outside edit the
/// user made, but the UI reloads the note itself, so no notice is needed.
#[tauri::command]
async fn git_pull(path: String) -> Result<(), String> {
    off_thread(move || git::pull(Path::new(&path))).await
}

#[derive(Default)]
struct PendingOpen(Mutex<Vec<String>>);

#[derive(Default)]
struct FrontendReady(AtomicBool);

#[tauri::command]
fn frontend_ready(
    app: tauri::AppHandle,
    pending: tauri::State<PendingOpen>,
    ready: tauri::State<FrontendReady>,
) {
    ready.0.store(true, Ordering::SeqCst);
    if let Some(window) = app.get_webview_window("main") {
        traffic_lights::place(&window.as_ref().window());
    }
    let files = std::mem::take(&mut *pending.0.lock().unwrap());
    if !files.is_empty() {
        let _ = app.emit("open-file", files);
    }
}

fn file_paths(urls: Vec<tauri::Url>) -> Vec<String> {
    urls.into_iter()
        .filter_map(|url| url.to_file_path().ok())
        .map(|path| path.to_string_lossy().to_string())
        .collect()
}

mod git;
mod menu;
mod terminate;
mod traffic_lights;
mod tree;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(PendingOpen::default())
        .manage(FrontendReady::default())
        .manage(SelfWrites::default())
        .manage(WatchState::default())
        .invoke_handler(tauri::generate_handler![
            frontend_ready,
            write_file_atomic,
            trash_path,
            create_dir,
            save_asset,
            start_watch,
            check_watch,
            scan_tree,
            set_places,
            set_window_title,
            git_note,
            git_in_repo,
            git_dirty,
            git_commit,
            git_discard,
            git_push,
            git_fetch,
            git_pull
        ])
        .on_menu_event(menu::on_event)
        .setup(|app| {
            app.set_menu(menu::build(app.handle())?)?;
            menu::follow_state(app.handle());
            terminate::install(app.handle());
            if let Some(window) = app.get_webview_window("main") {
                traffic_lights::place(&window.as_ref().window());
            }
            Ok(())
        })
        // AppKit puts the buttons back on resize, full screen, theme and scale
        // changes, so they are centred again each time.
        .on_window_event(|window, event| {
            use tauri::WindowEvent;
            if matches!(
                event,
                WindowEvent::Resized(_)
                    | WindowEvent::Focused(_)
                    | WindowEvent::ThemeChanged(_)
                    | WindowEvent::ScaleFactorChanged { .. }
            ) {
                traffic_lights::place(window);
            }
            if matches!(event, WindowEvent::Destroyed) {
                terminate::window_gone(window.app_handle());
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let RunEvent::Opened { urls } = event {
                let files = file_paths(urls);
                if files.is_empty() {
                    return;
                }
                let ready = app.state::<FrontendReady>();
                if ready.0.load(Ordering::SeqCst) {
                    let _ = app.emit("open-file", files);
                } else {
                    app.state::<PendingOpen>().0.lock().unwrap().extend(files);
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("brief-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A write that replaces whatever is there.
    fn atomic_write(target: &Path, contents: &str, before: impl FnOnce()) -> Result<(), String> {
        replace_file(target, contents, None, |_| before()).map(|_| ())
    }

    /// An app with the real config's file scopes, and no window.
    fn scoped_app() -> tauri::App<tauri::test::MockRuntime> {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().plugins =
            serde_json::from_value(config["plugins"].clone()).unwrap();
        context.config_mut().app.security.asset_protocol =
            serde_json::from_value(config["app"]["security"]["assetProtocol"].clone()).unwrap();
        tauri::test::mock_builder()
            .plugin(tauri_plugin_fs::init())
            .build(context)
            .unwrap()
    }

    /// A picked Place reaches notes and images inside its dot-folders (an
    /// agent's `.claude/worktrees/…`), and nothing outside.
    #[test]
    fn a_place_reaches_into_its_dot_folders() {
        let app = scoped_app();
        let dir = scratch("scope");
        let place = dir.join("place");
        let inside = place.join(".claude/worktrees/meadow/backlog.md");
        let outside = dir.join("other.md");
        fs::create_dir_all(inside.parent().unwrap()).unwrap();
        fs::write(&inside, "x").unwrap();
        fs::write(&outside, "x").unwrap();
        set_places(app.handle().clone(), vec![place.to_string_lossy().into()], vec![]).unwrap();

        for scope in [app.fs_scope(), app.asset_protocol_scope()] {
            assert!(scope.is_allowed(&inside));
            assert!(!scope.is_allowed(&outside));
        }
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_note_outside_every_place_opens_alone() {
        let app = scoped_app();
        let dir = scratch("lone-note");
        let [note, neighbour, other] = ["note.md", "neighbour.md", "keys.txt"].map(|n| dir.join(n));
        for file in [&note, &neighbour, &other] {
            fs::write(file, "x").unwrap();
        }
        let asked = [&note, &other].map(|p| p.to_string_lossy().into()).to_vec();
        set_places(app.handle().clone(), vec![], asked).unwrap();

        let scope = app.fs_scope();
        assert!(scope.is_allowed(&note));
        assert!(!scope.is_allowed(&neighbour));
        assert!(!scope.is_allowed(&other), "only markdown files open this way");
        fs::remove_dir_all(&dir).unwrap();
    }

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

    #[test]
    fn decodes_base64_image_bytes() {
        assert_eq!(decode_base64("AQID").unwrap(), vec![1, 2, 3]);
        assert_eq!(decode_base64("AQI=").unwrap(), vec![1, 2]);
        assert!(decode_base64("not!base64").is_err());
    }

    #[test]
    fn atomic_write_replaces_the_file_and_leaves_no_temporary() {
        let dir = scratch("atomic");
        let file = dir.join("a.md");
        fs::write(&file, "old").unwrap();
        let mut marked = false;
        atomic_write(&file, "new text\n", || marked = true).unwrap();
        assert!(marked);
        assert_eq!(fs::read_to_string(&file).unwrap(), "new text\n");
        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(leftovers, vec!["a.md"]);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn writing_through_a_link_keeps_the_link_permissions_and_tags() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let dir = scratch("link-write");
        let target = dir.join("AGENTS.md");
        fs::write(&target, "old\n").unwrap();
        fs::set_permissions(&target, fs::Permissions::from_mode(0o640)).unwrap();
        let tag = std::process::Command::new("/usr/bin/xattr")
            .args(["-w", "com.example.monocle", "keep me"])
            .arg(&target)
            .status()
            .unwrap();
        assert!(tag.success());

        let link = dir.join("CLAUDE.md");
        symlink(&target, &link).unwrap();
        let mut marked = false;
        atomic_write(&link, "new text\n", || marked = true).unwrap();
        assert!(marked);
        assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
        assert_eq!(fs::read_to_string(&target).unwrap(), "new text\n");
        assert_eq!(fs::metadata(&target).unwrap().permissions().mode() & 0o777, 0o640);
        let xattr = std::process::Command::new("/usr/bin/xattr")
            .args(["-p", "com.example.monocle"])
            .arg(&target)
            .output()
            .unwrap();
        assert_eq!(String::from_utf8_lossy(&xattr.stdout), "keep me\n");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn saves_an_asset_beside_the_note_and_returns_a_relative_path() {
        let dir = scratch("asset");
        let note = dir.join("note.md");
        let (relative, full) = store_asset(&note, &[1, 2, 3], ".PNG!").unwrap();
        assert!(relative.starts_with("assets/image-"));
        assert!(relative.ends_with(".PNG"));
        assert_eq!(fs::read(&full).unwrap(), vec![1, 2, 3]);
        assert_eq!(full.parent().unwrap(), dir.join("assets"));
        fs::remove_dir_all(&dir).unwrap();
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
    fn a_note_deleted_right_after_our_save_is_not_our_write() {
        let dir = scratch("own-write");
        let note = dir.join("a.md");
        fs::write(&note, "x").unwrap();
        let path = note.to_string_lossy().to_string();
        let own = HashMap::from([(path.clone(), Instant::now())]);
        assert!(is_own_write(&own, &path));
        assert!(!is_own_write(&own, &dir.join("b.md").to_string_lossy()));
        fs::remove_file(&note).unwrap();
        assert!(!is_own_write(&own, &path));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn only_the_very_file_we_wrote_is_our_write() {
        let dir = scratch("stamp").canonicalize().unwrap();
        let writes = SelfWrites::default();
        let ours = |path: &Path| still_ours(&mut writes.0.lock().unwrap(), &path.to_string_lossy());
        let note = dir.join("a.md");
        let path = note.to_string_lossy().to_string();

        // Two saves in a row: the last one is on disk, and it is ours.
        save_note(&writes, &path, "one", None).unwrap();
        save_note(&writes, &path, "two", None).unwrap();
        assert!(ours(&note));
        // The same length, written in place.
        fs::write(&note, "TWO").unwrap();
        assert!(!ours(&note));
        assert!(writes.0.lock().unwrap().is_empty(), "a write that is over is forgotten");
        // Replaced by a rename, as many agents write.
        save_note(&writes, &path, "two", None).unwrap();
        fs::write(dir.join("other"), "two").unwrap();
        fs::rename(dir.join("other"), &note).unwrap();
        assert!(!ours(&note));

        // A linked note: the watcher reports the target, but both are ours.
        let link = dir.join("link.md");
        std::os::unix::fs::symlink(&note, &link).unwrap();
        save_note(&writes, &link.to_string_lossy(), "three", None).unwrap();
        assert!(ours(&link) && ours(&note));
        fs::write(&note, "THREE").unwrap();
        assert!(!ours(&link) && !ours(&note));

        // The list of our writes stays short.
        for n in 0..MAX_SELF_WRITES + 5 {
            let path = dir.join(format!("{n}.md"));
            save_note(&writes, &path.to_string_lossy(), "x", None).unwrap();
        }
        assert!(writes.0.lock().unwrap().len() <= MAX_SELF_WRITES);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_save_never_replaces_text_it_did_not_expect() {
        let dir = scratch("expected");
        let writes = SelfWrites::default();
        let note = dir.join("a.md");
        let save = |path: &Path, contents: &str, expected: &str| {
            save_note(&writes, &path.to_string_lossy(), contents, Some(expected)).unwrap()
        };
        fs::write(&note, "old\r\n").unwrap();
        assert_eq!(save(&note, "mine\r\n", "old\r\n"), None);
        assert_eq!(fs::read(&note).unwrap(), b"mine\r\n");

        fs::write(&note, "agent\r\n").unwrap();
        assert_eq!(save(&note, "mine 2", "mine\r\n").as_deref(), Some("agent\r\n"));
        assert_eq!(fs::read(&note).unwrap(), b"agent\r\n");
        // Line endings are part of the text.
        assert_eq!(save(&note, "mine 2", "agent\n").as_deref(), Some("agent\r\n"));
        // An emptied note is an edit too.
        fs::write(&note, "").unwrap();
        assert_eq!(save(&note, "mine 2", "agent\r\n").as_deref(), Some(""));
        // Through a link: the target is what counts.
        let link = dir.join("link.md");
        std::os::unix::fs::symlink(&note, &link).unwrap();
        fs::write(&note, "agent").unwrap();
        assert_eq!(save(&link, "mine", "").as_deref(), Some("agent"));
        assert_eq!(save(&link, "mine", "agent"), None);
        assert_eq!(fs::read(&note).unwrap(), b"mine");
        assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink());

        let mut names: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        names.sort();
        assert_eq!(names, vec!["a.md", "link.md"], "no temporary file is left");
        fs::remove_dir_all(&dir).unwrap();
    }

    /// The UI reads a note without its byte order mark and with U+FFFD for
    /// invalid bytes. Such a note, and one that is missing, can still be saved.
    #[test]
    fn a_note_the_ui_reads_differently_can_still_be_saved() {
        let dir = scratch("expected-bytes");
        let writes = SelfWrites::default();
        let note = dir.join("a.md");
        let path = note.to_string_lossy().to_string();
        let cases: [(&[u8], &str, &str); 4] = [
            (b"\xef\xbb\xbfhi\r\n", "hi\r\n", "hi\r\n"),
            // Saved with the mark still in the text.
            (b"\xef\xbb\xbfhi", "\u{feff}hi", "hi"),
            (b"a\xffb\xe2\x82", "a\u{fffd}b\u{fffd}", "a\u{fffd}b\u{fffd}"),
            (b"\xed\xa0\x80", "\u{fffd}\u{fffd}\u{fffd}", "\u{fffd}\u{fffd}\u{fffd}"),
        ];
        for (bytes, expected, shown) in cases {
            fs::write(&note, bytes).unwrap();
            assert_eq!(save_note(&writes, &path, "new", Some("else")).unwrap().as_deref(), Some(shown));
            assert_eq!(fs::read(&note).unwrap(), bytes);
            assert_eq!(save_note(&writes, &path, "new", Some(expected)).unwrap(), None);
            assert_eq!(fs::read(&note).unwrap(), b"new");
        }
        fs::remove_file(&note).unwrap();
        assert_eq!(save_note(&writes, &path, "back", Some("new")).unwrap(), None);
        assert_eq!(fs::read(&note).unwrap(), b"back");
        fs::remove_dir_all(&dir).unwrap();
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
