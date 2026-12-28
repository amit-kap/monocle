## Inbox

---

## Open items

- **T142** `chore` `medium` **Update packages with security warnings**

  `npm audit` lists 7 vulnerabilities. Only `markdown-it` ships in the app; the others are development tools. Update only the flagged packages, and leave TipTap and the rest as they are.

  Done when: `npm audit` reports none, or the item says which are left and why, and every note in `demo/` still saves byte-identical.

- **T143** `chore` `low` **Remove unused code and stale text**

  Five icons in `icons.tsx`, the `--code-variable` colour and possibly the packages `@codemirror/language` and `@tiptap/extension-task-list` are unused; check that no other package needs those two before removing them. About ten copies of the `.md` name pattern become one helper, and `concept.md` says autosave takes 800 ms where the app uses 1000.

  Done when: the unused icons and colour are gone, each of the two packages is removed or has a reason to stay, the `.md` pattern lives in one place, and `concept.md` says 1000 ms.

- **T144** `chore` `medium` **Share the app test setup**

  Six test files start the whole app, and mocks and sample notes are copied between them. `plan.test.tsx` is 2,797 lines. Move the setup to one helper and split that file by feature, without deleting or weakening a test.

  Done when: the six files use the shared helper, `plan.test.tsx` is split by feature, and the same tests pass with the count unchanged.

- **T145** `chore` `medium` **Split the store into smaller files**

  `useStore.ts` is 2,916 lines. Move storage, git, tree scans, tabs, and saving with outside edits into their own files, and load note text through one function, keeping the differences between its callers. What `useStore` offers and what the app does stay the same. This code prevents lost edits, so it moves in small steps.

  Done when: each area has its own file, note text is loaded in one place, the store tests pass with their checks unchanged, and a session that tries to lose edits finds nothing new.

- **T146** `chore` `medium` **Split EditorPane and Sidebar**

  `EditorPane` is one function of about 640 lines and `Sidebar` one of about 860. Move autosave, view syncing and tab state out of the first, and search, menus and keyboard handling out of the second, with no change in what they do.

  Done when: those parts have their own files, the tests pass with their checks unchanged, and `/verify` finds typing, view switches, tabs, search and the row menus working as before.

- **T147** `chore` `low` **Split lib.rs by responsibility**

  `lib.rs` mixes file writes, the folder watcher and the app's commands. Move file writes and the watcher into their own files with their tests, and add no new command.

  Done when: file writes and the watcher have their own files, and the same Rust tests pass with the count unchanged.

- **T148** `chore` `low` **Delete the merged branches**

  12 local branches and 18 on GitHub are fully in `main`. Amit agreed on 2026-12-28 to delete them. `glaze-pilot` stays: it has a commit that is not merged and uncommitted files. Check each branch again just before deleting it.

  Done when: only `main` and `glaze-pilot` are left locally, only `main` is left on GitHub, and no deleted branch held a commit missing from `main`.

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

- **T140** `bug` **Open folder page stays after its deletion**

  Parked by Amit 2026-12-27: no text is lost. When a folder is deleted or moved outside Monocle while its page is open, the page stays and says "Nothing here yet", with a New file button for a folder that is gone. Seen in the built app.

  Done when: deleting a folder whose page is open says that it was deleted or moved, and shows the nearest folder still there.

---
