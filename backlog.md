## Inbox

---

## Open items

- **T131** `bug` **Typing is lost when a note is deleted**

  When the open note is deleted or moved outside Monocle while it holds unsaved typing, the note is marked as having nothing to save. Closing the window or quitting then drops the typing without asking, and Revert all writes back only the last saved text. This comes from reading the code.

  Done when: a test types into a note, deletes its file outside, and the typing is still offered on Revert all, on closing the window and on quitting.

- **T132** `bug` **Revert all ignores or drops newer typing**

  This is about an outside edit that has loaded into the open note, with typing on top of it. If the typing was saved, Revert all only closes the notice and the outside edit stays. If it was not saved yet, Revert all puts the old text back and the typing is lost. The per-change buttons also show in that second case, though they should be hidden while there are unsaved edits.

  Done when: tests cover both cases, Revert all takes out the outside edit or says why it cannot, and no typing is lost without asking.

- **T133** `bug` **Dock Quit and logging out skip the save**

  T130 made `⌘Q` and Quit Monocle save first. Quit from the Dock icon, logging out and shutting down still go straight to macOS, so the last second of typing may be lost. The fix needs a small piece of new Rust, which rule 8 leaves to Amit; opening this item is the yes.

  Done when: typing and choosing Quit from the Dock within a second leaves the typing in the file, checked in the built app, and a failed save asks before the app quits.

- **T134** `bug` **Quitting while renaming drops the new name**

  A new title is applied when the title field loses focus or on Enter. Quitting or closing the window while still typing it probably leaves the old name. This comes from reading the code.

  Done when: a test types a new title, quits without leaving the field, and the file has the new name.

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
