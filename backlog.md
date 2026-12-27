## Inbox

- **T138** `bug` **Renaming while adding an image drops it**

  A pasted or dropped image is first saved beside the note, then put in the text. If the note is renamed in between, the image is saved but never appears in the note, and nothing says so. This comes from reading the code.

  Done when: a test renames the note while its image is being saved, and the image is in the renamed note.

- **T139** `bug` **Tab of a deleted folder opens empty**

  When a folder is deleted outside Monocle while its note is open in another tab, switching to that tab probably shows an empty page for the missing folder instead of saying the note is gone. This comes from reading the code.

  Done when: switching to such a tab says that the note was deleted or moved.

---

## Open items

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
