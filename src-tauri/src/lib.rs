use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::{Emitter, Manager, RunEvent, Runtime};
use tauri_plugin_fs::FsExt;

use files::{decode_base64, identity, note_self_write, save_note, store_asset, SelfWrites};
use watch::{arm_watch, untrusted_roots, WatchState};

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

mod files;
mod git;
mod menu;
mod terminate;
mod traffic_lights;
mod tree;
mod watch;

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

    pub(super) fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("brief-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// An app with the real config's file scopes, and no window.
    pub(super) fn scoped_app() -> tauri::App<tauri::test::MockRuntime> {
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
}
