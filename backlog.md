## Inbox

---

## Open items

- **T104** `ux` **Show the folder on same-name tabs**

  Many notes share a name, such as `AGENTS`, so a tab does not say which folder it belongs to. A tab whose name exists more than once in the Places shows its folder in small muted text above the name, also when it is the only such tab open; a unique name stays as it is. If the folder names match as well, it shows enough of the path to tell them apart. Style picked by Amit on 2026-12-23.

  Done when: `AGENTS` notes from three folders can be told apart from their tabs alone at any scroll position, two notes with the same name and the same folder name also differ, and a note with a unique name shows no folder.

- **T105** `feat` **Path bar the user can hide**

  The breadcrumb scrolls away with the note. A fixed bar under the tabs shows the folder path and the note name, in the rich, source and split views and on folder pages. The user shows or hides it from the bar itself and from the View menu in the macOS menu bar. It starts shown. While it is hidden, the breadcrumb sits above the title as it does today; the view and copy buttons stay in the tab row either way.

  Done when: the path stays visible at any scroll position while the bar is shown, each folder in it opens its page, the bar and the View menu both hide it, the View menu brings it back and has a tick that matches, and the choice is remembered after a restart.

- **T102** `ux` **Brass for selected row and favorite star**

  In the file tree the selected row's name takes the brass color, and so does the star icon on favorites, so both stand out from the graphite rows. This adds two exceptions to the brass rule in `AGENTS.md`, `docs/prd.md` and `docs/decisions.md`. The light theme needs a deeper brass for the name, because `--accent` is only 3.9:1 on the sidebar.

  Done when: the selected name and the favorite star are brass in both themes, the name stays at 4.5:1 or more on the selected row, and the brass rule names both exceptions.

- **T101** `ux` **Right panel sections instead of tabs**

  The right panel splits Outline, Changes and Context into tabs, so only one shows at a time. Replace the tabs with three sections stacked in one panel, each of which collapses and expands on its own.

  Done when: the right panel has no tabs, Outline, Changes and Context each open and close from their header by mouse and keyboard, their open state is remembered after a restart, and a collapsed Context reads no notes.

- **T5** `feat` **Wiki links and backlinks**

  (was P4) `[[links]]` need a new node and its markdown round-trip. The note index and the backlinks list in Context already exist for normal markdown links (T95), so they grow to count `[[links]]` too.

  Done when: a `[[link]]` opens its note, a backlinks view lists the notes that link to it, and the round-trip tests pass.

- **T103** `ux` **Bring the editor to Notion level**

  Some elements still misbehave, such as collapsing bullet lists and pasting links, and the editor should feel as fast and dependable as Notion's. Review the whole editor view, test every block, list, fold, paste and link action, measure typing and opening speed on long notes, and add each problem found to the Inbox as its own item. Leads from a first read of the code: pasted Markdown is not turned into formatting, editing the text of a folded line loses its fold, and the fold arrows are rebuilt on every keystroke and caret move.

  Done when: every editor action in `docs/prd.md` has been tried in the running app, list collapse and link pasting are compared with Notion's, typing and opening times on a long note are written down, and each problem has an Inbox item with steps to reproduce it.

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
