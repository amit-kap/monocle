## Inbox

- **T8** `feat` **Changes pane knows about git**

  A note inside a git repo speaks git: Changes shows the open note's uncommitted changes against the last commit, whoever made them, with Discard (back to the last commit), Commit (a message, commits only this note) and a separate Push button. A commit made anywhere (agent, terminal) clears the list on its own. Only `.md` notes, never other files in the repo. Notes outside a repo keep Keep and Revert. Needs a small Rust command that runs `git`: Amit agreed on 2026-12-13 (rule 8, decision 11).

  Done when: an agent edits a note in a repo and it shows in Changes; Commit commits only that note; Push sends it; a `git commit` from the terminal clears it without a click; a note outside a repo behaves as before.

- **T9** `bug` **Second outside edit hides the first**

  When a note is edited outside Monocle twice before it is reviewed, Changes shows only the second edit and Revert only undoes that one, because the second notice replaces the first and takes its "before" from the first edit's result.

  Done when: two outside edits in a row show as one change from the original text, and Revert restores the original.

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
