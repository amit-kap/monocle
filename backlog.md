## Inbox

- **T118** `bug` **Turn into deletes HTML in list items**

  When a list item starts with raw HTML or a table, the block menu's Turn into destroys it. `- <details>x</details>` turned into Text, Heading or Quote loses the HTML, and an item holding a table keeps only the cell words run together (`a1`). Turned into a task list, the table stays but its words also appear as the task's text. To reproduce: open a note with such an item and use Turn into from its handle.

  Done when: Turn into on a list item never loses or repeats its HTML or table, for every kind in the menu, and a test covers each.

- **T119** `bug` **Select All to code makes many blocks**

  Select All and `⌘⌥C` on text with a list below it gives one code block for the text, one inside each list item, and an empty one at the end. Notion makes one code block of the selection.

  Done when: `⌘⌥C` over several blocks, lists included, makes one code block holding their Markdown, with no empty block added, and one undo restores them.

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
