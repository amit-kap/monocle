## Inbox

---

## Open items

- **T135** `bug` **Quitting drops a sidebar rename or property edit**

  T134 covers only the title above the note. A name typed in the sidebar and a value typed in the properties block are also applied only on Enter or when the field loses focus, so quitting or closing the window while typing probably drops them. This comes from reading the code.

  Done when: a test types a sidebar name and a property value, quits without leaving the field, and the file has both.

- **T136** `bug` **Renaming mid-save may restore the old file**

  Renaming a note does not wait for a save that is already being written. That save may then create the file again under the old name. This comes from reading the code.

  Done when: a test renames a note while its save is being written, and one file is left, with the new name and the newest text.

- **T137** `bug` **Deleting a note's folder may show no notice**

  When the folder that holds the open note is deleted or moved outside Monocle, the watcher may report only the folder. The open note may then get no deleted notice. This comes from reading the code.

  Done when: deleting that folder in Finder shows the same notice as deleting the note, and unsaved typing is kept.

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
