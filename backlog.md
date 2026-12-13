## Inbox

---

## Open items

- **T9** `bug` **Second outside edit hides the first**

  When a note is edited outside Monocle twice before it is reviewed, Changes shows only the second edit and Revert only undoes that one, because the second notice replaces the first and takes its "before" from the first edit's result.

  Done when: two outside edits in a row show as one change from the original text, and Revert restores the original.

- **T10** `feat` **Show the git branch for git notes**

  Amit: a note in a git repository must always show its branch. Today the branch shows only in the Changes tab's header, so it is hidden while another tab is open.

  Done when: a note in a repository shows its branch in the status bar whichever right-pane tab is open (Amit, 2026-12-13), and a note outside a repository shows none.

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
