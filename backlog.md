## Inbox

- **T123** `ux` **Keep all right panel sections visible**

  The right panel is one long scrolling column, so a long Outline or Changes list pushes the other sections out of view. Keep the Outline, Changes and Context headers always in view, and scroll only the content inside an open section.

  Done when: with long content in every section, all three headers stay visible at any window height the app allows, the panel itself never scrolls, open sections share the height left and each scrolls its own content, and `docs/prd.md` describes it.

- **T124** `ux` **More space between tab path and name**

  With the path bar hidden, a tab shows its path in small text right above the note name, and the two lines sit too close together. Add more space between them.

  Done when: in a tab that shows its path, the gap between the path and the name is clearly larger than today, neither line is cut off, tabs with only a name look the same as now, and the tab sizes in `docs/prd.md` are updated.

- **T125** `bug` **Agent edits right after a save are lost**

  If an agent changes a note within 1.5 seconds of Monocle saving it, the watcher takes the change for our own save and never reports it, and the next autosave writes over it. Recognise our own saves by the file we wrote, not by a time window, and check the file on disk before a save replaces it. When it changed outside, show the notice Monocle already uses for outside edits instead of saving over it.

  Done when: an outside edit made 0.1, 0.5 and 1 second after our save is reported, our own saves are not, a save never overwrites an outside edit that was not shown, each of these has a test, and `docs/prd.md` says so.

- **T126** `chore` **Run the Rust tests in every check**

  The 47 Rust tests run only when someone starts them by hand: `Verify:` and the release workflow run the TypeScript tests only. Add `cargo test` to both, which makes each check about 6 to 9 seconds longer once it is built. Opening this item is Amit's yes to changing `Verify:`.

  Done when: `Verify:` in `AGENTS.md` and `.github/workflows/release.yml` both run the Rust tests, and a Rust test broken on purpose makes `Verify:` fail.

- **T127** `chore` **Ask git less often and in parallel**

  When many notes change at once, Monocle starts one git process per note, so 200 notes take 1.16 seconds, and opening a note runs about nine git processes in a row. Ask git once per repository, run the questions that do not depend on each other at the same time, and put a time limit on each. If git stops part-way through a list, ask note by note, so the answers stay the same.

  Done when: the Rust tests show the same answers as today, the number of git processes for changed notes depends on the repositories and not on the notes, a git that hangs is stopped with a warning, and 200 changed notes are checked in under 0.2 seconds on the same Mac.

- **T128** `chore` **Read the folder tree in parallel**

  Monocle reads folders one at a time, so scanning a whole home folder takes about 0.5 seconds at launch and each time a note is added or removed at its top level. Read folders on four threads and look up a file's size only when it is a note. A scratch version took 0.13 seconds and gave an identical tree.

  Done when: the Rust tests show the same tree as today, and the `scan_home` benchmark takes under 0.25 seconds on the same Mac.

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
