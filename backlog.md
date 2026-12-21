## Inbox

---

## Open items

- **T95** `bug` **Context tab freezes the whole app**

  With a large Place, the Context tab reads every note, then searches all their text for links on the UI thread. That blocks for 5 to 7 seconds on 26,224 notes, and repeats on note switches, saves and outside edits. Keep a link index per note, built in small steps while the tab is visible, update only the notes that changed, and stop a run when a newer one starts. Backlinks still cover every note, with no cap.

  Done when: with 26,000 notes and Context open, no single step of the index work blocks the UI for more than 50 ms, saving re-reads only the saved note, hiding the panel or leaving the tab stops the work, and the backlinks match today's.

- **T99** `ux` **Show a spinner while work runs**

  (from Amit) Loading, scanning and searching must show that something is happening, never a frozen UI. Show a small spinner where the result will appear: the sidebar scan, search, opening a note, and the Context tab's links. It appears only after a short wait, so quick actions do not flicker. It needs T95 first, because a blocked UI cannot respond even with a spinner on screen.

  Done when: each of those four shows the spinner when it takes longer than 200 ms and removes it on success, error or cancel, the tree and typing still respond while it spins, it uses the lucide loader icon and not brass, and it respects reduced motion and is announced to screen readers.

- **T96** `chore` **Add a large-folder speed test**

  The tests use small folders, so T45 passed while freezing on a home folder. Add a generated set of 26,000 notes and check the amount of work done, not only the time, so the test is stable.

  Done when: `npm test` fails if a save or a note switch re-reads or re-parses notes that did not change.

- **T97** `bug` **Nested Places are scanned twice**

  With `~` and `~/Personal` as Places, every full refresh reads `~/Personal` twice, about 0.3 seconds extra. Scan the outer Place once and take the inner one from its result, unless the outer scan skips that folder.

  Done when: a refresh reads each folder once, and both Places show the same rows as before, including a Place inside a skipped or hidden folder.

- **T98** `bug` **Returning to the window rescans everything**

  Coming back after 10 seconds rescans every Place: about 1.2 seconds of disk work and 11 MB sent to the UI, even when nothing changed. The watcher already reports changes, so do a full rescan only for a Place whose watch failed or lost events.

  Done when: returning with nothing changed runs no full scan, and changes made while away, a reconnected drive and lost watcher events still show up.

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
