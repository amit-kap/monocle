## Inbox

---

## Open items

- **T12** `ux` **Folder dot for uncommitted notes inside**

  A folded folder hides the dots of the uncommitted notes inside it, so a change deep in a project is easy to miss. A quiet dot on the folder row would show there is something to commit below.

  Done when: a collapsed folder holding an uncommitted note shows a dot, and the dot goes when nothing inside is left uncommitted.

- **T13** `ux` **Git warning in the status bar**

  When git can't do its job for the open note, the status bar shows a warning triangle where the branch sits; hovering it says why in plain words (a tooltip only: clicking does nothing, Amit 2026-12-13), and the git error no longer goes to the toast. Cases: git is not installed (found without triggering Apple's install prompt), no name or email for commits, no saved GitHub login, GitHub has newer commits, or offline.

  Done when: each case shows the triangle with its own sentence on hover, the branch comes back once the next git action works or another note opens, and a Mac without git never sees Apple's install prompt from Monocle.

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

- **T5** `feat` **Wiki links and backlinks**

  (was P4) Parked by Amit 2026-12-08: `[[links]]` need a new node, its markdown round-trip, a note index and a backlinks view.

  Done when: a `[[link]]` opens its note, a backlinks view lists the notes that link to it, and the round-trip tests pass.

- **T6** `feat` **Support multiple windows**

  (was P5) Parked by Amit 2026-12-08: tabs cover most of it. The store is one module-level instance, so this starts with per-window state.

  Done when: two windows can be open on different notes at the same time.

- **T7** `feat` **Suggest Places from Spotlight**

  (was P6) Parked by Amit 2026-12-08: needs a new Rust command for the Spotlight query (AGENTS rule 8).

  Done when: the add-place dialog suggests folders found through Spotlight.

---
