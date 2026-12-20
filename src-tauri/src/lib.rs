use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use notify::event::{CreateKind, RemoveKind};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{Emitter, Manager, RunEvent};
use tauri_plugin_fs::FsExt;

/// How long after our own write a file event is taken to be that write.
const SELF_WRITE_WINDOW: Duration = Duration::from_millis(1500);

/// Quiet time before a batch of watcher events is emitted, and the longest a
/// steady stream may delay it.
const WATCH_QUIET: Duration = Duration::from_millis(300);
const WATCH_MAX_WAIT: Duration = Duration::from_millis(1000);

/// Paths this app wrote itself, so the watcher can tell an agent's edit from
/// our own save.
#[derive(Default)]
struct SelfWrites(Arc<Mutex<HashMap<String, Instant>>>);

#[derive(Default)]
struct WatchState(Mutex<Option<RecommendedWatcher>>);

fn note_self_write(writes: &SelfWrites, path: &str) {
    writes
        .0
        .lock()
        .unwrap()
        .insert(path.to_string(), Instant::now());
}

/// Write to a temporary file beside the target, then rename over it, so a
/// crash mid-write can never leave a half-written note.
#[tauri::command]
fn write_file_atomic(
    path: String,
    contents: String,
    writes: tauri::State<SelfWrites>,
) -> Result<(), String> {
    let original = Path::new(&path);
    let real = write_target(original);
    atomic_write(original, &contents, || {
        note_self_write(&writes, &path);
        if real != original {
            note_self_write(&writes, &real.to_string_lossy());
        }
    })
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

/// Write beside the target and rename over it. `before_rename` runs once the
/// temporary file is written, so the caller can mark the write as its own
/// before the watcher sees the rename. A symlinked note writes through to its
/// target, keeping the target's permissions and extended attributes (Finder
/// tags), so the link stays a link.
fn atomic_write(target: &Path, contents: &str, before_rename: impl FnOnce()) -> Result<(), String> {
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
    before_rename();
    fs::rename(&tmp, target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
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
    note_self_write(&writes, &full.to_string_lossy());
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

fn flush_watch(
    app: &tauri::AppHandle,
    self_writes: &Arc<Mutex<HashMap<String, Instant>>>,
    pending: &mut HashSet<String>,
    repos: &mut HashSet<String>,
) {
    let mut own = self_writes.lock().unwrap();
    own.retain(|_, at| at.elapsed() < SELF_WRITE_WINDOW);
    let changed: Vec<String> = pending
        .drain()
        .filter(|p| !own.contains_key(p))
        .collect();
    drop(own);
    if !changed.is_empty() {
        let _ = app.emit("fs-change", changed);
    }
    let moved: Vec<String> = repos.drain().collect();
    if !moved.is_empty() {
        let _ = app.emit("git-change", moved);
    }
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
/// go quiet. Replaces any earlier watch. A Place that can't be watched (moved,
/// or on a drive that is gone) is skipped; the others still are.
#[tauri::command]
fn start_watch(
    app: tauri::AppHandle,
    roots: Vec<String>,
    state: tauri::State<WatchState>,
    writes: tauri::State<SelfWrites>,
) -> Result<(), String> {
    let (tx, rx) = mpsc::channel::<notify::Result<notify::Event>>();
    let mut watcher = notify::recommended_watcher(tx).map_err(|e| e.to_string())?;
    for root in &roots {
        let _ = watcher.watch(Path::new(root), RecursiveMode::Recursive);
    }
    // Dropping the old watcher closes its channel, which ends its thread.
    *state.0.lock().unwrap() = Some(watcher);

    let watch_roots = roots;
    let self_writes = writes.0.clone();
    std::thread::spawn(move || {
        let mut pending: HashSet<String> = HashSet::new();
        // Repositories whose HEAD or refs moved: a commit, checkout or push.
        let mut repos: HashSet<String> = HashSet::new();
        let mut first_event: Option<Instant> = None;
        loop {
            let busy = !pending.is_empty() || !repos.is_empty();
            if busy
                && first_event.is_some_and(|first| first.elapsed() >= WATCH_MAX_WAIT)
            {
                flush_watch(&app, &self_writes, &mut pending, &mut repos);
                first_event = None;
                continue;
            }
            let wait = if busy {
                wait_for_flush(first_event, Instant::now())
            } else {
                Duration::from_secs(3600)
            };
            match rx.recv_timeout(wait) {
                Ok(Ok(event)) => {
                    if matches!(
                        event.kind,
                        EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)
                    ) {
                        let mut added = false;
                        for path in event.paths {
                            if let Some(root) = git::moves_head(&path) {
                                added |= repos.insert(root.to_string_lossy().to_string());
                            } else {
                                let root = place_root(&watch_roots, &path);
                                if worth_reporting_event(
                                    root.unwrap_or(Path::new("")),
                                    &path,
                                    event.kind,
                                ) {
                                    added |= pending.insert(path.to_string_lossy().to_string());
                                }
                            }
                        }
                        if added && first_event.is_none() {
                            first_event = Some(Instant::now());
                        }
                    }
                }
                Ok(Err(_)) => {}
                Err(RecvTimeoutError::Timeout) => {
                    flush_watch(&app, &self_writes, &mut pending, &mut repos);
                    first_event = None;
                }
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }
    });
    Ok(())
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
/// does not report it as an outside edit.
#[tauri::command]
async fn git_discard(path: String, writes: tauri::State<'_, SelfWrites>) -> Result<(), String> {
    note_self_write(&writes, &path);
    off_thread(move || git::discard(Path::new(&path))).await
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
}

