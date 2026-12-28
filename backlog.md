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

- **T155** `bug` `medium` **Rare ways typed text is still lost**

  (from the T154 run) In random store sessions that type at the worst moments, 41 of 1,500 still lose text; it was 98 before T154, and none are new. One is traced: when the text typed is the same as Monocle last saved, but the file changed outside since, Save counts it as saved and the note can be left without a choice. Another starts with the note's folder deleted outside. The rest are not traced: most have a folder, a tab or another note opened, or a Keep or Revert, while a save is still writing.

  Done when: each kind is traced, and is either fixed with a test or written down as intended.

- **T156** `chore` `medium` **Local release script as a backup**

  (from the 1.3.2 release) GitHub had no free Mac machine, so 1.3.2 waited over an hour. A script on Amit's Mac could release without that queue, as `scripts/release.sh` does in Record Player. The Developer ID key is held by Apple, so Xcode has to sign the Tauri app, wrapped as an archive, which is untried. The saved `notary` login notarizes it. GitHub stays the normal way to release.

  Done when: one command runs Verify, then builds, signs, notarizes and staples the `.dmg`, the app in it passes the Gatekeeper check, and `--publish` puts the same files on the release as GitHub does.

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

- **T140** `bug` **Open folder page stays after its deletion**

  Parked by Amit 2026-12-27: no text is lost. When a folder is deleted or moved outside Monocle while its page is open, the page stays and says "Nothing here yet", with a New file button for a folder that is gone. Seen in the built app.

  Done when: deleting a folder whose page is open says that it was deleted or moved, and shows the nearest folder still there.

---
