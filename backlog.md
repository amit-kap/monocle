## Inbox

- **T149** `chore` `low` **Path bar menu test passes by timing**

  (from the T144 run) "is left alone by the menu while Settings is open, and sends nothing" passes only because the menu state is sent 120 ms later, after the test has ended. When it is sent in time, the test counts that first state as a change, so it does not prove what its name says.

  Done when: the test passes alone and without the `editorFocusRequest` set in `pathAndSelection.test.tsx`, and fails when the menu does toggle the path bar.

- **T150** `bug` `low` **Long title cut off side by side**

  (from the T146 run) Open "10 Frontmatter" and switch to Side by side: the title wraps in the narrower column, but its field keeps its old height, so only "10" shows. Opening another note and coming back fixes it. It was so before T146.

  Done when: the whole title shows after a view switch and after the column or window changes width.

- **T151** `bug` `low` **Right-click menu ignores the first key**

  (from the T146 run) After a right-click on a sidebar row, Escape needs two presses, and the first arrow key is ignored, so Enter can run the wrong item. A menu opened with Shift+F10 is right. Seen in the hidden browser only, and it was so before T146.

  Done when: in a menu opened by right-click, the first Escape closes it and the first arrow key moves.

- **T154** `bug` `medium` **Typing while a note is created is lost**

  (from the T145 run) Text typed in the open note after New note is pressed, but before the new note shows, is dropped without a word. The same happens to text typed while the open note is moving to the Trash. The gap is short on a normal disk. It was so before T145.

  Done when: text typed in that gap is saved in the note it was typed in, or for the Trash, Monocle asks first.

---

## Open items

- **T152** `bug` `high` **Typing during a pull is lost**

  (from the T145 run) Press Pull and type in the note before it finishes: the pulled text replaces the editor's, and what was typed is in neither the editor nor the file. Made to happen twice in a test of the store; not tried in the built app. It was so before T145.

  Done when: text typed while a pull runs is still in the note after it, or the outside-edit notice asks which version to keep.

- **T153** `bug` `high` **One note in two tabs hangs Monocle**

  (from the T145 run) When two tabs hold the same note, choosing the other one makes them hand over to each other without end. It happens when a note is deleted outside and another is renamed to its name, and on two quick ⌘-clicks on a note while a save is writing. Made to happen twice in a test of the store; not tried in the built app. It was so before T145.

  Done when: both cases end with the note open in one tab, and choosing a tab never repeats.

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
