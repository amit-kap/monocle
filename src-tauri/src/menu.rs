//! The app menu, built from `src/menu.json`, the list the frontend shares for
//! its shortcuts. The items only tell the frontend, which owns every action and
//! sends back which items can act, which are ticked and the recent notes.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde::Deserialize;
use tauri::menu::{
    AboutMetadata, CheckMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu,
};
use tauri::{AppHandle, Emitter, Listener, Manager, Runtime};

/// The event the frontend listens for, with the item's id as its payload.
pub const MENU_EVENT: &str = "menu";
/// The frontend's answer: a `MenuState`, sent at launch and on every change.
const STATE_EVENT: &str = "menu-state";
/// The frontend is ready for the web view's own "paste as plain text".
const PASTE_PLAIN_EVENT: &str = "paste-plain";
/// The id of an Open Recent item is this and the note's path.
const RECENT_PREFIX: &str = "recent:";

const MENU_JSON: &str = include_str!("../../src/menu.json");

#[derive(Deserialize)]
struct Group {
    label: String,
    items: Vec<Entry>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Entry {
    /// `"-"`, a separator.
    Separator(#[allow(dead_code)] String),
    Native {
        native: String,
    },
    Group(Group),
    Item {
        id: String,
        label: String,
        accel: Option<String>,
        #[serde(default)]
        check: bool,
        #[serde(default)]
        recent: bool,
    },
}

#[derive(Deserialize, Clone, Default, PartialEq, Debug)]
struct Recent {
    path: String,
    label: String,
}

#[derive(Deserialize, Clone, Default, PartialEq, Debug)]
struct MenuState {
    enabled: Vec<String>,
    checked: Vec<String>,
    recents: Vec<Recent>,
}

enum Item<R: Runtime> {
    Plain(MenuItem<R>),
    Check(CheckMenuItem<R>),
}

/// The items by id, and what the frontend last said about them.
struct Items<R: Runtime> {
    by_id: HashMap<String, Item<R>>,
    recent: Option<Submenu<R>>,
    last: Mutex<Option<MenuState>>,
    /// The frontend has sent its state, so it hears the menu from here on.
    /// Not `last`: that lock is held while the main thread is waited for.
    heard: AtomicBool,
}

fn groups() -> Vec<Group> {
    serde_json::from_str(MENU_JSON).expect("src/menu.json")
}

fn native<R: Runtime>(app: &AppHandle<R>, name: &str) -> tauri::Result<PredefinedMenuItem<R>> {
    match name {
        "cut" => PredefinedMenuItem::cut(app, None),
        "copy" => PredefinedMenuItem::copy(app, None),
        "paste" => PredefinedMenuItem::paste(app, None),
        "select-all" => PredefinedMenuItem::select_all(app, None),
        "fullscreen" => PredefinedMenuItem::fullscreen(app, None),
        "minimize" => PredefinedMenuItem::minimize(app, None),
        "maximize" => PredefinedMenuItem::maximize(app, None),
        _ => PredefinedMenuItem::separator(app),
    }
}

fn submenu<R: Runtime>(
    app: &AppHandle<R>,
    group: Group,
    items: &mut Items<R>,
) -> tauri::Result<Submenu<R>> {
    let menu = Submenu::new(app, group.label, true)?;
    for entry in group.items {
        match entry {
            Entry::Separator(_) => menu.append(&PredefinedMenuItem::separator(app)?)?,
            Entry::Native { native: name } => menu.append(&native(app, &name)?)?,
            Entry::Group(group) => menu.append(&submenu(app, group, items)?)?,
            Entry::Item {
                label,
                recent: true,
                ..
            } => {
                let recent = Submenu::new(app, label, false)?;
                menu.append(&recent)?;
                items.recent = Some(recent);
            }
            Entry::Item {
                id,
                label,
                accel,
                check,
                ..
            } => {
                let item = if check {
                    let item = CheckMenuItem::with_id(app, &id, label, true, false, accel)?;
                    menu.append(&item)?;
                    Item::Check(item)
                } else {
                    let item = MenuItem::with_id(app, &id, label, true, accel)?;
                    menu.append(&item)?;
                    Item::Plain(item)
                };
                items.by_id.insert(id, item);
            }
        }
    }
    Ok(menu)
}

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let pkg = app.package_info();
    let config = app.config();
    // "Version 1.2.1 (build N)": from package.json and git, through build.rs.
    let version = option_env!("MONOCLE_VERSION")
        .map(str::to_string)
        .unwrap_or_else(|| pkg.version.to_string());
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
            // Not the predefined item: that one ends the app before the
            // frontend can save.
            &MenuItem::with_id(
                app,
                "quit",
                format!("Quit {}", pkg.name),
                true,
                Some("CmdOrCtrl+Q"),
            )?,
        ],
    )?;

    let menu = Menu::with_items(app, &[&app_menu])?;
    let mut items = Items {
        by_id: HashMap::new(),
        recent: None,
        last: Mutex::new(None),
        heard: AtomicBool::new(false),
    };
    for group in groups() {
        let is_help = group.label == "Help";
        let group = submenu(app, group, &mut items)?;
        menu.append(&group)?;
        if is_help {
            // Gives the menu macOS's own search field.
            #[cfg(target_os = "macos")]
            group.set_as_help_menu_for_nsapp()?;
        }
    }
    app.manage(items);
    Ok(menu)
}

/// Whether the frontend hears `MENU_EVENT` yet.
pub fn heard<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.try_state::<Items<R>>()
        .is_some_and(|items| items.heard.load(Ordering::SeqCst))
}

pub fn on_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    let id = event.id().as_ref();
    if id == "quit" {
        // The frontend saves, then closes the window. Its first state comes as
        // it mounts, before a note is read: until then there is nothing typed
        // to save and no one to hear the event.
        if heard(app) {
            let _ = app.emit(MENU_EVENT, id);
        } else {
            app.exit(0);
        }
        return;
    }
    let item = app
        .try_state::<Items<R>>()
        .and_then(|items| match items.by_id.get(id) {
            Some(Item::Check(item)) => Some(Some(item.clone())),
            Some(Item::Plain(_)) => Some(None),
            None => None,
        });
    if let Some(Some(check)) = &item {
        // macOS has already flipped the tick. Flip it back, so it changes only
        // when the frontend says the state did (it ignores the menu while a
        // dialog is open).
        if let Ok(checked) = check.is_checked() {
            let _ = check.set_checked(!checked);
        }
    }
    if item.is_some() || id == "settings" || id.starts_with(RECENT_PREFIX) {
        let _ = app.emit(MENU_EVENT, id);
    }
}

/// Mirrors the frontend's state on the items. Call after `build`.
pub fn follow_state<R: Runtime>(app: &AppHandle<R>) {
    let handle = app.clone();
    app.listen_any(STATE_EVENT, move |event| {
        if let Ok(state) = serde_json::from_str::<MenuState>(event.payload()) {
            apply(&handle, state);
        }
    });
    let handle = app.clone();
    app.listen_any(PASTE_PLAIN_EVENT, move |_| {
        let _ = handle.run_on_main_thread(paste_plain);
    });
}

fn apply<R: Runtime>(app: &AppHandle<R>, state: MenuState) {
    let Some(items) = app.try_state::<Items<R>>() else {
        return;
    };
    items.heard.store(true, Ordering::SeqCst);
    let mut last = items.last.lock().unwrap();
    // Only what changed: each call goes to the main thread.
    let changed = |now: &[String], before: Option<&[String]>, id: &String| {
        let on = now.contains(id);
        (before.map(|ids| ids.contains(id)) != Some(on)).then_some(on)
    };
    for (id, item) in &items.by_id {
        if let Some(on) = changed(&state.enabled, last.as_ref().map(|s| &s.enabled[..]), id) {
            let _ = match item {
                Item::Plain(item) => item.set_enabled(on),
                Item::Check(item) => item.set_enabled(on),
            };
        }
        if let Item::Check(item) = item {
            if let Some(on) = changed(&state.checked, last.as_ref().map(|s| &s.checked[..]), id) {
                let _ = item.set_checked(on);
            }
        }
    }
    if last.as_ref().map(|s| &s.recents) != Some(&state.recents) {
        if let Some(menu) = &items.recent {
            let _ = fill_recents(app, menu, &state.recents);
        }
    }
    *last = Some(state);
}

fn fill_recents<R: Runtime>(
    app: &AppHandle<R>,
    menu: &Submenu<R>,
    recents: &[Recent],
) -> tauri::Result<()> {
    while menu.remove_at(0)?.is_some() {}
    for recent in recents {
        let id = format!("{RECENT_PREFIX}{}", recent.path);
        // A lone `&` would mark a shortcut letter and vanish.
        let label = recent.label.replace('&', "&&");
        menu.append(&MenuItem::with_id(app, id, label, true, None::<&str>)?)?;
    }
    menu.set_enabled(!recents.is_empty())
}

/// Sends the web view's own command to whatever has the keyboard. There is no
/// ready-made menu item for it, and a page cannot read the clipboard itself
/// without macOS asking the user.
#[cfg(target_os = "macos")]
fn paste_plain() {
    use objc2::{class, msg_send, runtime::AnyObject, sel};
    // SAFETY: runs on the main thread, on the shared application, with a
    // selector that takes the sender alone.
    unsafe {
        let app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let none: *mut AnyObject = std::ptr::null_mut();
        let _: bool = msg_send![app, sendAction: sel!(pasteAsPlainText:), to: none, from: none];
    }
}

#[cfg(not(target_os = "macos"))]
fn paste_plain() {}

#[cfg(test)]
mod tests {
    use super::*;
    use std::str::FromStr;
    use tauri::menu::MenuId;

    fn collect(items: Vec<Entry>, ids: &mut Vec<(String, Option<String>)>) {
        for entry in items {
            match entry {
                Entry::Group(group) => collect(group.items, ids),
                Entry::Item { id, accel, .. } => ids.push((id, accel)),
                Entry::Native { native } => assert!(
                    [
                        "cut",
                        "copy",
                        "paste",
                        "select-all",
                        "fullscreen",
                        "minimize",
                        "maximize"
                    ]
                    .contains(&native.as_str()),
                    "{native}"
                ),
                Entry::Separator(mark) => assert_eq!(mark, "-"),
            }
        }
    }

    #[test]
    fn the_shared_list_parses_with_ids_and_shortcuts_used_once() {
        let mut found = Vec::new();
        for group in groups() {
            collect(group.items, &mut found);
        }
        assert!(found.len() > 40);
        let mut ids: Vec<_> = found.iter().map(|(id, _)| MenuId::from_str(id).unwrap()).collect();
        let mut accels: Vec<_> = found.iter().filter_map(|(_, accel)| accel.clone()).collect();
        let (all_ids, all_accels) = (ids.len(), accels.len());
        ids.sort_by(|a, b| a.0.cmp(&b.0));
        ids.dedup();
        accels.sort();
        accels.dedup();
        assert_eq!((ids.len(), accels.len()), (all_ids, all_accels));
    }

    #[test]
    fn reads_the_frontends_state() {
        let state: MenuState = serde_json::from_str(
            r#"{"enabled":["save"],"checked":[],"recents":[{"path":"/a.md","label":"a"}]}"#,
        )
        .unwrap();
        assert_eq!(state.enabled, ["save"]);
        assert_eq!(state.recents[0].path, "/a.md");
        assert!(serde_json::from_str::<MenuState>("true").is_err());
    }
}
