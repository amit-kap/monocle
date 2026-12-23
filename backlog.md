## Inbox

---

## Open items

- **T120** `ux` **Show the full version number**

  The About box and Settings show only the first two numbers of the version, so 1.2.0 and 1.2.1 both read "1.2". Show all three, as in "Version 1.2.1 (build 310)". This replaces that part of decision 37 in `docs/decisions.md`.

  Done when: the About box and Settings of a built app both show the full version from `package.json` with the build number, and the decision is updated.

- **T121** `feat` **Full macOS menu for app features**

  The menu bar holds only a few items, so most features can be found only in the window or by knowing the shortcut. Give every main action a menu item with its shortcut:

  - **File:** New Note, New Folder, New Tab, Add Place…, Search, Open Recent, Save, Rename, Copy for Agent, Copy Path, Reveal in Finder, Move to Trash, Close Tab.
  - **Edit:** what is there now, plus Paste as Plain Text (`⌘⇧V`), Duplicate, Move Up, Move Down, and Add or Edit Link.
  - **Format (new):** Text, Heading 1 to 6, the lists, Quote, Code Block, Bold, Italic, Strikethrough, Inline Code, Clear Formatting, and Insert for a table, image, divider and footnote.
  - **View:** Rich Text, Markdown Source, Side by Side, Sidebar, Right Panel, Path Bar, Fold, Fold All, Collapse All Folders, Theme, Full Screen.
  - **Window:** what is there now, plus Next Tab and Previous Tab.
  - **Help (new):** Keyboard Shortcuts, Monocle Website, Releases.

  Items are greyed out when they cannot act, such as Format with no note open, and items that switch something carry a tick. The menu is built in Rust (`src-tauri/src/menu.rs`), so opening this item is Amit's yes to more menu code there under rule 8 of `AGENTS.md`; the actions themselves stay in the frontend.

  Done when: in the built app every item above works by mouse and by its shortcut, no shortcut fires twice, items are greyed out and ticked correctly as notes, views and dialogs change, and `docs/prd.md` lists the menus.

---

## Needs input

---

## Parked

- **T2** `feat` **Windows and Linux builds**

  (was P1) Blocked or out of scope: a platform port plus CI.

  Done when: Monocle builds and opens a real folder on Windows and on Linux.

- **T3** `feat` **Databases, kanban and embeds**

  (was P2) Out of scope: outside a markdown editor's model. Tables are supported, and anything richer would break round-trip fidelity.

  Done when: a database, a kanban board and an embed work in a note and the file still round-trips byte-identical.

- **T4** `feat` **Word autocomplete suggestions**

  (was P3) Parked by Amit 2026-12-08: IntelliSense-style suggestions as you type, from the words in the note and folder.

  Done when: typing a word shows suggestions taken from the note and its folder.

- **T6** `feat` **Support multiple windows**

  (was P5) Parked by Amit 2026-12-08: tabs cover most of it. The store is one module-level instance, so this starts with per-window state.

  Done when: two windows can be open on different notes at the same time.

- **T7** `feat` **Suggest Places from Spotlight**

  (was P6) Parked by Amit 2026-12-08: needs a new Rust command for the Spotlight query (AGENTS rule 8).

  Done when: the add-place dialog suggests folders found through Spotlight.

---
