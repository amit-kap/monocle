## Inbox

- **T129** `bug` **Keep all drops what you typed since**

  When an outside edit loads into the open note and you type on top of it, pressing Keep all in Changes puts the outside version back in the editor. What you typed is gone from view and stays only in the file. Keep all should accept the outside edit and leave the newer typing alone.

  Done when: a test loads an outside edit, types and saves on top of it, presses Keep all, and the editor and the file both still hold the typing.

- **T130** `bug` **Quitting right after typing may lose it**

  Autosave runs one second after the last key, and closing the window saves or asks first. `⌘Q` uses the system Quit item, which by the code reaches neither, so the last second of typing may be lost. This comes from reading the code and has not been tried in the app. Save before quitting, and ask when the save fails.

  Done when: typing and pressing `⌘Q` within a second leaves the typing in the file, checked in the built app, and a failed save asks before the app quits.

---

## Open items

- **T128** `chore` **Read the folder tree in parallel**

  Monocle reads folders one at a time, so scanning a whole home folder takes about 0.5 seconds at launch and each time a note is added or removed at its top level. Read folders on four threads and look up a file's size only when it is a note. A scratch version took 0.13 seconds and gave an identical tree.

  Done when: the Rust tests show the same tree as today, and the `scan_home` benchmark takes under 0.25 seconds on the same Mac.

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
