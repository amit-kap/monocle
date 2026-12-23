## Inbox

- **T123** `ux` **Keep all right panel sections visible**

  The right panel is one long scrolling column, so a long Outline or Changes list pushes the other sections out of view. Keep the Outline, Changes and Context headers always in view, and scroll only the content inside an open section.

  Done when: with long content in every section, all three headers stay visible at any window height the app allows, the panel itself never scrolls, open sections share the height left and each scrolls its own content, and `docs/prd.md` describes it.

- **T124** `ux` **More space between tab path and name**

  With the path bar hidden, a tab shows its path in small text right above the note name, and the two lines sit too close together. Add more space between them.

  Done when: in a tab that shows its path, the gap between the path and the name is clearly larger than today, neither line is cut off, tabs with only a name look the same as now, and the tab sizes in `docs/prd.md` are updated.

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
