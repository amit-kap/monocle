## Inbox

- **T101** `ux` **Right panel sections instead of tabs**

  The right panel splits Outline, Changes and Context into tabs, so only one shows at a time. Replace the tabs with three sections stacked in one panel, each of which collapses and expands on its own.

  Done when: the right panel has no tabs, Outline, Changes and Context each open and close from their header by mouse and keyboard, their open state is remembered after a restart, and a collapsed Context reads no notes.

- **T102** `ux` **Brass for selected row and favorite star**

  In the file tree the selected row's name takes the brass color, and so does the star icon on favorites, so both stand out from the graphite rows. This adds two exceptions to the brass rule in `AGENTS.md`, `docs/prd.md` and `docs/decisions.md`. The light theme needs a deeper brass for the name, because `--accent` is only 3.9:1 on the sidebar.

  Done when: the selected name and the favorite star are brass in both themes, the name stays at 4.5:1 or more on the selected row, and the brass rule names both exceptions.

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
