## Inbox

---

## Open items

- **T15** `bug` **Search by folder name shows nothing**

  (from Duet) Searching a folder's name, such as "agent" for the Agents folder, matches it but leaves its Place collapsed, so no results show. `searchTree` in `src/lib/fs.ts` opens a parent only when a file under it matches.

  Done when: searching "agent" with an Agents folder shows that folder under its expanded Place, with a test in `fs.test.ts`.

- **T16** `bug` **Commit row overflows the right panel**

  (from Duet) In the git Changes view, the Discard all, Pull, Push and Commit row is wider than the 280px panel, so Commit is cut off.

  Done when: at the 280px panel width every button in the row shows in full, with none clipped.

- **T17** `bug` **Source undo crosses into another note**

  (from audit) In Source or Split view, open note A then note B and press ⌘Z: CodeMirror undoes the external `setText`, B shows A's text, and autosave writes it into B. `setText` in `SourcePane.tsx` is recorded in the undo history.

  Done when: after a note switch, ⌘Z in the source pane changes nothing, with a test.

- **T18** `bug` **Git reads note names as patterns**

  (from audit) `git add`, `commit --only`, `restore` and `check-ignore` in `git.rs` get note paths as pathspecs, so `[WIP] plan.md`, `Why?.md` or `a*.md` also match sibling notes. Commit can include other notes and Discard all can revert another note's work.

  Done when: a Rust test commits and discards `[a].md` next to `a.md` and only `[a].md` changes.

- **T19** `bug` **Commit and Pull ignore a save in flight**

  (from audit) `settleEdits` in `useStore.ts` waits only when status is `dirty`, not `saving`. Clicking Commit or Pull during an autosave commits the old disk text or pulls over a write that lands after.

  Done when: with a slow `writeNote`, a test shows the commit holds the latest text.

- **T20** `bug` **Save result overwrites newer edits**

  (from audit) `save` sets `status: saved` and `diskText` after the write without checking that nothing changed. Typing during the write is marked saved, so a switch or quit skips the unsaved prompt; opening another note mid-write gives it the old note's `diskText`.

  Done when: `save` applies its result only when `activePath` and the edit count are unchanged, with a test for each case.

- **T21** `bug` **Trashing an unsaved note can recreate it**

  (from audit) `trashEntry` clears `activePath` only after `await refreshDirs`. If autosave fires in that window, `write_file_atomic` recreates the trashed note; if not, the edits vanish without a prompt.

  Done when: cancels autosave and shows the unsaved-changes prompt before trashing the open note (Amit, 2026-12-13), and a test shows no write after `trashPath`.

- **T22** `bug` **List item starting with a block breaks**

  (from audit) An item whose first block is a heading, code fence, quote, table, rule or raw HTML (`- ### In list`) opens as an empty bullet plus a lifted block. Editing that block saves without the `- ` and drops fences and quote markers.

  Done when: fixtures with each of those as an item's first block open without a stray bullet and keep their markers after an edit.

- **T23** `bug` **Image-only table cell is erased on edit**

  (from audit) `writeCell` in `MarkdownTable.ts` skips cells whose text is empty, so a cell holding only an image or footnote ref saves empty when another cell in its row is edited.

  Done when: a fixture with an image-only and a ref-only cell survives an edit to a neighbouring cell.

- **T24** `bug` **Header row menu destroys the table**

  (from audit) With the caret in the header row, Insert above or Delete row in `TableControls.tsx` leaves an invalid table that is written as plain `a | b` lines and reopens as paragraphs.

  Done when: those items are disabled on the header row, and a test shows the table keeps its `|---|` line.

- **T25** `bug` **Duplicating a fence with backticks corrupts it**

  (from audit) The code block serialiser always writes a three-tick fence, so duplicating a ````md block that contains ```js saves colliding fences. Opening such a note twice also gives different output.

  Done when: the fence is longer than the longest backtick run inside, with a fixture.

- **T26** `bug` **Turn into misbehaves on lists and atoms**

  (from audit) `turnIntoBlock` in `blockUtils.ts`: Text and Quote do nothing on list items, Divider deletes an item with its children, a nested item turned into a heading un-nests its siblings, a table turned into a list is shredded, an image turned into code is lost, and rules, raw HTML and footnotes offer options that do nothing.

  Done when: the menu offers only options valid for the block, with tests for a list item, nested item, table, image and footnote.

- **T27** `bug` **Deleting the only list item leaves a bullet**

  (from audit) `deleteBlock` in `blockUtils.ts` removes the item but not its list, so deleting `- only` leaves `- `. `moveBlockTo` already handles this case.

  Done when: deleting the only item removes the whole list, with a test.

- **T28** `bug` **Edited list line loses its marker**

  (from audit) The line patch rewrites an edited item with `-` or `1.`, so editing `a` in `* a\n* b` saves `- aZ\n* b`, which CommonMark reads as two lists. Same for `+`, `1)` and `* [ ]`.

  Done when: an edited line keeps its original marker, with fixtures for `*`, `+` and `1)`.

- **T29** `bug` **Typed links and URLs are rewritten**

  (from audit) StarterKit's Link autolinks while typing: `https://x.com/a_b ` saves as `<https://x.com/a_b>`, `me@x.com ` as a mailto link, and a typed `[a](http://x.com) ` saves escaped as `\[a\](http://x.com)`.

  Done when: typed URLs and `[a](url)` save as typed, with a test.

- **T30** `bug` **Editing a line rewrites its inline syntax**

  (from audit) Any edit re-serialises the whole line: `[b](<http://x y.com>)` and `![a](<my pic.png>)` become percent-encoded, `<https://x.com>` becomes `[..](..)`, `[a][ref]` is inlined, `__b__` becomes `**b**` and `&nbsp;` a literal character.

  Done when: angle-bracket links and paths keep their form after an edit. Amit accepts the rest (2026-12-13): `__b__` to `**b**`, two-space break to `\\`, reference links inlined, `&nbsp;` to the literal character; the PRD lists them.

- **T31** `bug` **Table cell hard break writes a backslash**

  (from audit) Shift+Enter in a cell saves as `| 1\ z |`: the break is lost and a literal backslash stays (`MarkdownTable.ts`).

  Done when: a hard break in a cell saves as `<br>`, with a fixture.

- **T32** `bug` **Block after an unclosed fence becomes code**

  (from audit) For a note ending in an unclosed fence (```js\ncode), a paragraph typed after the block is saved with no closing fence, so it becomes code (`patch.ts`).

  Done when: the patch writes the closing fence, with a fixture.

- **T33** `bug` **Frontmatter swallows body text**

  (from audit) The regex in `frontmatter.ts` treats any `---` … `---` at the top as frontmatter, so `---\n\nHello\n\n---` hides Hello in rich view because no `key:` lines parse. A BOM-prefixed file is not detected at all.

  Done when: a block with no `key:` lines shows as body text, and the BOM case is tested.

- **T34** `bug` **Empty tags list cannot be edited**

  (from audit) `tags: []` renders as a zero-width button in `PropertiesBlock.tsx`, so there is nothing to click. `tags: [a, a]` also gives duplicate React keys.

  Done when: an empty list shows a click target, and duplicate tags render without a key warning.

- **T35** `bug` **Outside edit jumps the note to the top**

  (from audit) A reload of the open note bumps `loadId`, and `EditorPane` restores scroll, caret and undo only on a tab switch. When an agent saves the open note, the editor jumps to the top and the caret is lost.

  Done when: a reload of the same path keeps scroll and, where the text allows, the caret.

- **T36** `bug` **Split view sync can drop a source edit**

  (from audit) Both sync directions share `syncTimer` in `EditorPane.tsx`. A rich or properties edit within 250 ms of a source edit cancels the source-to-rich sync, and the source edit is overwritten.

  Done when: each direction has its own timer or flushes the other first, with a test.

- **T37** `bug` **Image drop and paste misplace images**

  (from audit) A dropped image is inserted at the caret, not the drop point. A clipboard with both image and text is taken as an image and the text is lost. `insertImage` awaits the file write and then inserts into whatever note is open by then.

  Done when: drops land at the drop point, text wins when present, and the note is rechecked after the await.

- **T38** `bug` **Failed title rename keeps the typed title**

  (from audit) When `renameNote` fails, the editor title keeps the typed text while the tree and breadcrumb show the old name.

  Done when: the title resets to the file name on failure.

- **T39** `bug` **Link with a percent sign crashes panels**

  (from audit) `stripAnchor` in `outline.ts` calls `decodeURI`, which throws on `[x](100%.md)`. The Context tab throws during render and Outline checks silently stop.

  Done when: a note with `%` or `%zz` in a link target renders Outline and Context, with a test.

- **T40** `bug` **Outline misses headings and jumps wrong**

  (from audit) `outline.ts` finds only `#` headings at column 0: `# Learning C#` shows as "Learning C", setext, indented, quoted and CRLF headings are missed. The editor counts every heading node, so later outline clicks and Copy section land on the wrong heading.

  Done when: one heading definition is shared by both, with tests for `C#`, setext, indented, quoted and CRLF headings.

- **T41** `bug` **Diff freezes the UI on large notes**

  (from audit) `diff.ts` builds a full N×M table with no prefix or suffix trimming. `useHunks` reruns on every git refresh even with the panel closed, and `StatusBar` recomputes `changeSummary` on every keystroke while a change notice shows.

  Done when: two 10k-line texts with a one-line change diff in under 50 ms, and the status bar does not diff per keystroke.

- **T42** `bug` **Push picks the first remote alphabetically**

  (from audit) `git.rs` takes the first line of `git remote`, so with `backup` and `origin` and no upstream, Push sets upstream to `backup`, and warnings name its host.

  Done when: `origin` is used when present, otherwise the branch's configured remote, with a two-remote test.

- **T43** `bug` **Opening a folder runs repo-defined commands**

  (from audit) `git status` and the other reads run with the repo's own config, so a downloaded folder whose `.git/config` sets `core.fsmonitor` runs that command as soon as the tree loads.

  Done when: read-only git calls pass `-c core.fsmonitor=false` and neutralise hooks and external diff, with a hostile-config test.

- **T44** `bug` **Discarding every hunk can leave a diff**

  (from audit) `mergeHunks` takes the trailing newline from the new text, so when HEAD has no final newline, discarding all hunks leaves a file that still differs. The pane shows changes with zero hunks and the dot stays.

  Done when: discarding every hunk makes the file equal HEAD byte for byte, with a test.

- **T45** `bug` **Context tab shows stale and partial links**

  (from audit) `linked` and `backlinks` in `RightPanel.tsx` are not reset on note switch, so the new note shows the last note's lists. Backlinks read only the first 400 notes, so "No other file links here" can be false, and every rescan re-reads them.

  Done when: state clears on switch, the cap is removed or shown, and reads rerun only when files change.

- **T46** `bug` **Pull that removes the open note warns**

  (from audit) When a pull deletes or renames the open note, the following `readNote` throws and the catch shows "Git couldn't pull" while the editor keeps the deleted text.

  Done when: that pull shows no pull warning and the note is handled like a deleted file.

- **T47** `ux` **Nothing to commit gives a vague warning**

  (from audit) Typing and undoing within the autosave window leaves Commit live; `git commit` then says nothing to commit and the tooltip reads "Git couldn't commit: On branch main."

  Done when: the case gets its own sentence, or Commit is disabled when the saved text equals HEAD.

- **T48** `ux` **Push shown on a detached HEAD**

  (from audit) On a detached HEAD, `ahead` still counts, so Push (n) shows and then fails with "You are not currently on a branch."

  Done when: Push is hidden or explained on a detached HEAD.

- **T49** `bug` **Git warnings blame the login wrongly**

  (from audit) `gitWarning.ts` matches `Permission denied` and network words for every action, so a commit failing on `.git/index.lock: Permission denied` tells the user to save their login.

  Done when: auth and network messages apply only to push and pull, with tests.

- **T50** `bug` **Git commands can hang or deadlock**

  (from audit) `run_timed` in `git.rs` reads stdout and stderr only after exit, so more than about 64 KB of output blocks until the 60 s kill, and the killed child is not reaped. `commit` and `discard` have no timeout, so a hanging hook keeps the panel busy forever.

  Done when: output is drained while running, killed children are reaped, and commit has a timeout.

- **T51** `bug` **Overlapping git refreshes show stale state**

  (from audit) `refreshGit` has no sequencing, so an older answer from before a commit can land last and show the old head, diff and counts.

  Done when: only the latest call's result is applied, with a test of two overlapping calls.

- **T52** `ux` **Commit message carries over between notes**

  (from audit) The Changes tab stays mounted on note switch, so a half-typed message for note A makes Commit live for note B.

  Done when: the message clears, or is kept per note, on note change.

- **T53** `bug` **Outside commits missed in some repos**

  (from audit) `moves_head` ignores refs when `.git` is a file (submodule or worktree), and `handleGitChange` compares roots as plain strings, so a Place added through a symlink never matches canonical paths.

  Done when: a commit in a submodule and in a symlinked Place updates the pane.

- **T54** `bug` **Git edge cases in status and host**

  (from audit) A decomposed (NFD) file name is not recomposed before `git show`, so the note looks never committed. `url_host` misreads a URL with `@` in its path. `parse_status` mishandles `R` in the second column. A failed `git status` silently drops that repo's dots.

  Done when: each case has a Rust test and a failed status is surfaced.

- **T55** `bug` **Watcher ignores Places under Library or build**

  (from audit) `worth_reporting` in `lib.rs` tests every part of the absolute path with `skip_dir`, so a Place inside `~/Library` (iCloud Drive), `build`, `dist` or `target` gets no outside-edit notices, rescans or dots.

  Done when: the Place root is stripped before the test, with a Rust test for an iCloud Drive path.

- **T56** `bug` **Watcher misses dotted folders and bursts**

  (from audit) A deleted folder named like `v1.0` is not reported, and the watcher flushes only after 300 ms of quiet, so a steady stream of events delays it indefinitely.

  Done when: the flush has a maximum wait, and dotted-folder removal has a Rust test.

- **T57** `bug` **Adding a Place mid-scan strands the sidebar**

  (from audit) `refresh` returns early when `places` changed but leaves `loading: true`, and `addPlace` fills other Places from an empty tree. The sidebar shows "Scanning…" with empty Places until a focus rescan.

  Done when: a store test starts a slow refresh, adds a Place, and ends with `loading: false` and every Place filled.

- **T58** `bug` **Linked notes are hidden; save breaks links**

  (from audit) `tree.rs` skips every symlink, so `CLAUDE.md -> AGENTS.md` is missing from the tree. Opened from Finder and saved, the atomic write replaces the link with a file and resets permissions and Finder tags.

  Done when: symlinked notes are listed in the tree while folder links stay skipped (Amit, 2026-12-13), saving writes through to the target keeping permissions, and tests cover both.

- **T59** `bug` **Case-only rename fails**

  (from audit) Renaming `foo.md` to `Foo` gives `Foo 2.md`, and `notes` to `Notes` throws "already exists", because APFS reports the same file as existing.

  Done when: case-only renames keep the typed name, with tests.

- **T60** `bug` **Rename accepts slashes and hidden names**

  (from audit) Rename checks only empty and unchanged names, so `a/b` moves the item into a sibling folder with a wrong tree, and `.x` hides the open note.

  Done when: names with `/` or `:`, and a leading dot while hidden files are off, are refused with a message.

- **T61** `bug` **Ctrl shortcuts hijack text editing**

  (from audit) `App.tsx` and `Sidebar.tsx` accept `metaKey || ctrlKey` and key repeats, so Ctrl+N (next line on macOS) creates a note, Ctrl+P opens search, and holding ⌘N creates a stream of notes.

  Done when: app shortcuts need ⌘ only and ignore repeats; Ctrl+N moves the caret down.

- **T62** `bug` **⌘P does nothing with the sidebar hidden**

  (from audit) With the sidebar collapsed, ⌘P sets `searchOpen` but the aside is `inert`, so nothing shows until the sidebar is next opened.

  Done when: ⌘P opens the sidebar and focuses search.

- **T63** `bug` **Missing Places stay unwatched and mislabelled**

  (from audit) A watch that fails at launch is never re-armed on refresh, so a drive mounted later gets no events. `replaceDir` keeps a stale `missing`, and adding or removing a Place drops `missing` from the others.

  Done when: refresh re-arms failed watches, and a test shows `missing` correct after adding another Place.

- **T64** `ux` **Missing favourite notes still shown**

  (from audit) Favourite notes are shown without checking the file exists, so a deleted favourite opens to a read error.

  Done when: missing favourite notes are hidden or dimmed like missing folders.

- **T65** `bug` **Folder rename leaves state behind**

  (from audit) `renameEntry` rebases expanded folders, Places, favourites, recents and tabs, but not `collapsedPlaces`, `lastSeen` or `changes`. A folded Place reopens after rename and changed-on-disk dots are lost.

  Done when: a test renames a folded Place and a folder holding a changed note.

- **T66** `bug` **Open note deleted outside is recreated**

  (from audit) When the open note is deleted or moved outside the app, `handleFsChange` skips it, and the next autosave recreates it at the old path, giving a duplicate after an agent's move.

  Done when: a deleted or moved open note shows a notice and is not written back.

- **T67** `bug` **Nested Places share row identity**

  (from audit) Rows are found by path alone, so with Places `~` and `~/.claude` the folder appears twice and selection, focus and rename resolve to the first copy.

  Done when: no `--accent` text or icon colour remains; tree, favourite and folder-page rows show hover and active with a background tint and neutral text and icons (Amit, 2026-12-13).

- **T68** `bug` **Closing the window on the last tab fails**

  (from audit) ⌘W on the last tab calls `getCurrentWindow().close()`, but the capability grants `allow-destroy`, not `allow-close`, and the rejection is uncaught.

  Done when: ⌘W on the last tab closes the window in the built app, guarding unsaved edits.

- **T69** `bug` **Side panes crowd out the editor**

  (from audit) Both side panes keep their saved width with no clamp, so at the 720 px minimum window both panes can leave the editor and top bar 0–200 px and clip the right panel.

  Done when: at 720×480 with both panes at max width, the editor and top-bar controls stay usable.

- **T70** `bug` **Brass used as text and icon colour**

  (from audit) `--accent` colours inline code, footnote refs, tree row text and icons on hover, the Copy menu path, Review diff, and a sidebar icon button. Light brass on bone is 3.84:1, so these also fail AA. Rule 2.

  Done when: no `--accent` text or icon colour remains outside the allowed state uses.

- **T71** `bug` **Text contrast below AA in places**

  (from audit) Light `--text-faint` on the sidebar is 4.35:1; dark faint on the sand, sage, rose and fog tints is 4.25–4.45; light `--code-comment` is 3.25:1; the hard-coded diff green is about 2.5:1 in dark mode; the Settings switch is 4.0:1 on and 1.5:1 off. Rule 3.

  Done when: each pair reaches 4.5:1 for text and 3:1 for the switch, in both themes.

- **T72** `ux` **Modals do not hold focus**

  (from audit) Settings never moves focus in, traps Tab or restores focus, so typing still edits the note and ⌘N, ⌘T and ⌘W still act. `ModalHost` has no Tab trap, and two window Escape handlers close stacked dialogs together.

  Done when: opening a modal focuses it, Tab stays inside, Escape closes only the top one and restores focus, and app shortcuts are off meanwhile.

- **T73** `ux` **Tab strips are not keyboard operable**

  (from audit) The top tab strip and the right panel tabs have `role=tab` but no arrow keys, roving tabindex or `aria-controls`; the top strip's tabs are wrapped in divs, and inactive close buttons are invisible and out of tab order.

  Done when: arrow keys move between tabs in both strips, and every close button is reachable by keyboard.

- **T74** `ux` **Sidebar tree and row menu need keyboard**

  (from audit) The More button is tabbable while invisible, Enter on it opens the row, the context menu takes no focus or arrow keys, and there is no key to open a row menu. Rows have no tree roles or `aria-expanded`.

  Done when: a keyboard user opens a row menu, arrows to an item and presses Enter; VoiceOver reads a tree.

- **T75** `ux` **Editor menus and handles are mouse-only**

  (from audit) The block handle has only `onMouseDown`; the block, table and selection Turn into menus have no Escape, arrow keys or focus; the code language label shows only on hover.

  Done when: each is reachable and dismissible from the keyboard.

- **T76** `ux` **Errors and warnings are not announced**

  (from audit) The error toast has no `role=alert` and no accessible name, the git warning icon is not focusable, and hunk buttons are all named just Keep, Revert or Discard.

  Done when: a failed save is announced, the warning is reachable, and hunk buttons name their line.

- **T77** `bug` **Copy menu flashes wrong and copies stale path**

  (from audit) `flash()` in `TopBar.tsx` never clears its timer, so a second copy's message is cut short. The path reference refreshes only while the menu is open, so the first click after switching notes copies the old path.

  Done when: moving, duplicating or deleting a folded heading acts on its whole hidden section (Amit, 2026-12-13), with tests.

- **T78** `ux` **Folder rename selects part of the name**

  (from audit) The rename input selects up to the last dot for folders too, so `notes.v2` selects only `notes`.

  Done when: folder rename selects the whole name.

- **T79** `ux` **Folder page order differs from the sidebar**

  (from audit) `FolderPage` sorts with `localeCompare` while the tree uses Rust's lowercase code-point order, so accented names order differently.

  Done when: both use one sort, with a test.

- **T80** `ux` **Folded heading moves without its section**

  (from audit) Moving, duplicating or deleting a folded heading touches only the heading, so its hidden section stays behind under the previous heading.

  Done when: the behaviour is decided in the PRD and covered by a test.

- **T81** `ux` **View switch resets the source pane**

  (from audit) Toggling the view remounts `SourcePane`, so its caret, scroll and undo are lost on every switch.

  Done when: switching views keeps the source caret, scroll and undo.

- **T82** `bug` **Undo menu items may bypass the editor**

  (from audit) The Edit menu uses native Undo and Redo items, which in WKWebView may go to the native undo manager instead of ProseMirror or CodeMirror history. Not verified.

  Done when: ⌘Z and ⇧⌘Z from the menu undo and redo through the editor history in both panes.

- **T83** `bug` **Link clicks may open in the webview**

  (from audit) StarterKit's Link has `openOnClick` on and calls `window.open`, which is not routed through the opener plugin. Not verified in the built app.

  Done when: clicking a link in the built app opens it in the browser, or does nothing by design.

- **T84** `chore` **Move heavy work off the main thread**

  (from audit) `scan_tree` does blocking I/O on async workers, image bytes cross IPC as a JSON number array, `composeText` runs on every render in source view, Folding recomputes on every transaction, `LocalImages` resets every `img.src` per update, and one note edit rescans the whole Place.

  Done when: a large paste, save or rescan does not freeze the window, and the source view does no per-render serialisation.

- **T85** `chore` **Guard every localStorage write**

  (from audit) `theme.ts` calls `removeItem` at import and several setters call `setItem` unguarded, so blocked or full storage can stop the app from starting.

  Done when: unused write, remove and mkdir permissions are gone, file and image access is limited to the picked Places at runtime, and a CSP is set (Amit, 2026-12-13).

- **T86** `chore` **Narrow file access or record why**

  (from audit) The fs scope allows `**` with write, remove and mkdir the code never uses, the asset scope is `$HOME/**` and `/Volumes/**`, and `csp` is null. Rule 7 and decision 14.

  Done when: unused permissions are removed and the scope is narrowed, or a decision entry explains it.

- **T87** `chore` **Remove dead code and CSS**

  (from audit) Unused: the `AppearanceMenu` popover and about 150 lines of its CSS, a duplicate `.modal-backdrop`, `.footnote-def.is-target`, `ancestorDirs`, `isInside`, `stopWatch` and `stop_watch`, `forceExpand`, `filterTree`, `getImageBaseDir`, TopBar's `trailing` prop and duplicate import.

  Done when: they are gone and `npm test && npm run build` pass.

- **T88** `chore` **Align the PRD with the code**

  (from audit) The PRD says arrows open notes, a refresh button exists, every row shows tokens, the sidebar is 180–480 px, autosave is 800 ms and About reads 1.0. The code does none of these (`AUTOSAVE_DELAY` is 1000, width is 200–440, version is 1.1).

  Done when: the PRD and decisions match the code as Amit chose (2026-12-13): arrows move and Enter opens, Enter on a folder opens its page, no refresh button, tokens only in search results, sidebar 200–440 px, autosave 1000 ms, and About shows the `package.json` version.

- **T89** `chore` **Add tests for untested risky logic**

  (from audit) No tests cover EditorPane sync and reloads, SourcePane, SelectionToolbar, TableControls, BlockHandles, `turnIntoBlock` edge cases, renames with odd names, `settleEdits` while saving, large diffs, or Rust watcher, symlink and multi-remote cases.

  Done when: each area named has at least one regression test.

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
