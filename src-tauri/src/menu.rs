//! The app menu: Tauri's default, with File holding New Tab (⌘T) and Close Tab
//! (⌘W) in place of Close Window, and the app menu holding Settings… (⌘,).
//! These items only tell the frontend, which owns the tabs and the Settings
//! modal; closing the last tab closes the window from there.

use tauri::menu::{
    AboutMetadata, CheckMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu,
};
use tauri::{AppHandle, Emitter, Listener, Manager, Runtime};

/// The event the frontend listens for, with the item's id as its payload.
pub const MENU_EVENT: &str = "menu";

/// View ▸ Show Path Bar. The frontend owns and remembers the state and sends it
/// in this event; the tick only mirrors it.
const PATH_BAR_ID: &str = "toggle-path-bar";
const PATH_BAR_STATE_EVENT: &str = "path-bar-state";

struct PathBarItem<R: Runtime>(CheckMenuItem<R>);

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let pkg = app.package_info();
    let config = app.config();
    // "Monocle 1.1 (build N)": MAJOR.MINOR from package.json, N from build.rs.
    let version = option_env!("MONOCLE_VERSION")
        .map(|v| v.split('.').take(2).collect::<Vec<_>>().join("."))
        .unwrap_or_else(|| format!("{}.{}", pkg.version.major, pkg.version.minor));
    let about = AboutMetadata {
        name: Some(pkg.name.clone()),
        version: Some(version),
        short_version: option_env!("MONOCLE_BUILD").map(|n| format!("build {n}")),
        copyright: config.bundle.copyright.clone(),
        authors: config.bundle.publisher.clone().map(|p| vec![p]),
        ..Default::default()
    };

    let app_menu = Submenu::with_items(
        app,
        pkg.name.clone(),
        true,
        &[
            &PredefinedMenuItem::about(app, None, Some(about))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let file_menu = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &MenuItem::with_id(app, "new-tab", "New Tab", true, Some("CmdOrCtrl+T"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "close-tab", "Close Tab", true, Some("CmdOrCtrl+W"))?,
        ],
    )?;
    let edit_menu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            // Routed through the frontend so undo/redo hit ProseMirror or
            // CodeMirror history instead of WKWebView's native undo manager.
            &MenuItem::with_id(app, "undo", "Undo", true, Some("CmdOrCtrl+Z"))?,
            &MenuItem::with_id(app, "redo", "Redo", true, Some("CmdOrCtrl+Shift+Z"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    // Ticked because the bar starts shown; the frontend corrects it at launch.
    let path_bar = CheckMenuItem::with_id(
        app,
        PATH_BAR_ID,
        "Show Path Bar",
        true,
        true,
        None::<&str>,
    )?;
    app.manage(PathBarItem(path_bar.clone()));
    let view_menu = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &path_bar,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;
    let window_menu = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
        ],
    )?;

    Menu::with_items(
        app,
        &[&app_menu, &file_menu, &edit_menu, &view_menu, &window_menu],
    )
}

pub fn on_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    let id = event.id().as_ref();
    if id == PATH_BAR_ID {
        // macOS has already flipped the tick. Flip it back, so it changes only
        // when the frontend says the bar did (it ignores the menu while a
        // dialog is open).
        if let Some(item) = app.try_state::<PathBarItem<R>>() {
            if let Ok(checked) = item.0.is_checked() {
                let _ = item.0.set_checked(!checked);
            }
        }
    }
    if matches!(
        id,
        "new-tab" | "close-tab" | "settings" | "undo" | "redo" | PATH_BAR_ID
    ) {
        let _ = app.emit(MENU_EVENT, id);
    }
}

/// Mirrors the frontend's path bar state on the menu item. Call after `build`.
pub fn follow_path_bar<R: Runtime>(app: &AppHandle<R>) {
    let handle = app.clone();
    app.listen_any(PATH_BAR_STATE_EVENT, move |event| {
        let Some(open) = path_bar_state(event.payload()) else {
            return;
        };
        if let Some(item) = handle.try_state::<PathBarItem<R>>() {
            let _ = item.0.set_checked(open);
        }
    });
}

/// The event's payload is the JSON boolean the frontend sent.
fn path_bar_state(payload: &str) -> Option<bool> {
    payload.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::path_bar_state;

    #[test]
    fn reads_only_a_boolean_payload() {
        assert_eq!(path_bar_state("true"), Some(true));
        assert_eq!(path_bar_state("false"), Some(false));
        assert_eq!(path_bar_state("\"false\""), None);
        assert_eq!(path_bar_state(""), None);
    }
}
