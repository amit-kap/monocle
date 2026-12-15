# Changelog

## Unreleased
- **T15** `bug` Search by folder name shows nothing: searching a folder's name now opens its parent Place so the matching folder shows.
- **T16** `bug` Commit row overflows the right panel: the git Changes buttons wrap at narrow panel widths so none is clipped.
- **T17** `bug` Source undo crosses into another note: switching notes gives the source pane a fresh undo history, and external text loads are not recorded.
- **T18** `bug` Git reads note names as patterns: commit and discard now treat a note's path literally, so `[WIP] plan.md` never touches `a.md` or another sibling.
- **T19** `bug` Commit and Pull ignore a save in flight: Commit, Pull and note switches now wait for a running save to finish first.
- **T20** `bug` Save result overwrites newer edits: `save` now applies its result only to the same note at the same edit, so typing during a write stays dirty and a late save never touches another note.
- **T21** `bug` Trashing an unsaved note can recreate it: trashing the open note now cancels autosave and asks about unsaved changes first, so nothing is written after it leaves the tree.
- **T22** `bug` List item starting with a block breaks: list items now accept a heading, code fence, quote, table, rule or raw HTML as their first block and keep the item and its markers after an edit.
- **T23** `bug` Image-only table cell is erased on edit: table cells now render inline atoms even when they have no text, so image-only and footnote-ref-only cells survive an edit to a neighbour.
- **T24** `bug` Header row menu destroys the table: Insert above and Delete row are now disabled on the header row, so the table keeps its header delimiter.
- **T25** `bug` Duplicating a fence with backticks corrupts it: a code block now writes a fence longer than any backtick run inside it, with a fixture.
- **T26** `bug` Turn into misbehaves on lists and atoms: the block menu now offers only conversions valid for the block, list items lift out of their list without losing children, nested items keep their siblings nested, and image paragraphs are never turned into code.
- **T27** `bug` Deleting the only list item leaves a bullet: deleting the last item now removes its list instead of leaving an empty bullet.
- **T28** `bug` Edited list line loses its marker: the line patch now keeps the original `*`, `+`, `1)` or task marker on the edited line.
- **T29** `bug` Typed links and URLs are rewritten: typed URLs and emails stay plain text, and typed Markdown links save as typed instead of being escaped.
- **T30** `bug` Editing a line rewrites its inline syntax: angle-bracket link and image destinations no longer percent-encode and autolinks keep their form after an edit; the PRD lists the accepted canonical rewrites.
- **T31** `bug` Table cell hard break writes a backslash: a hard break inside a table cell now saves as `<br>`.
- **T32** `bug` Block after an unclosed fence becomes code: the patch now writes the closing fence before a paragraph added after a block whose fence was never closed.
- **T33** `bug` Frontmatter swallows body text: a top `---` block without any `key:` line stays body text, and a BOM-prefixed frontmatter is detected and kept.
- **T34** `bug` Empty tags list cannot be edited: an empty list is now an editable property field, and duplicate tag chips render without a key warning.
- **T35** `bug` Outside edit jumps the note to the top: reloading the open note now keeps its scroll position and the caret where the text allows.
- **T36** `bug` Split view sync can drop a source edit: rich-to-source and source-to-rich sync now have separate timers, and a properties edit flushes a pending source edit first.
- **T37** `bug` Image drop and paste misplace images: drops insert at the drop point, text wins when a clipboard holds both, and an image finished after a note switch is not inserted.
- **T38** `bug` Failed title rename keeps the typed title: the editor title now resets to the file name when the rename fails.
- **T39** `bug` Link with a percent sign crashes panels: a bare `%` or `%zz` in a link target is kept as typed instead of throwing, so Outline and Context render.
- **T40** `bug` Outline misses headings and jumps wrong: the outline now parses headings with the same markdown parser as the editor, covering `C#`, setext, indented, quoted and CRLF headings.
- **T41** `bug` Diff freezes the UI on large notes: diff trims unchanged ends, the hidden panel skips hunk computation, and the status bar caches its change summary across keystrokes.
- **T42** `bug` Push picks the first remote alphabetically: push now uses `origin` when present, otherwise the branch's configured remote, and the warning host follows it.
- **T43** `bug` Opening a folder runs repo-defined commands: git calls now disable the repository's fsmonitor, hooks and external diff, so a hostile `.git/config` cannot run a command.
- **T44** `bug` Discarding every hunk can leave a diff: the merged result now takes its final newline from the side of the last kept change, so discarding all hunks matches HEAD byte for byte.
- **T45** `bug` Context tab shows stale and partial links: its lists now clear on note switch, backlinks cover every note, and note reads are cached per file so rescans without changes read nothing.
- **T46** `bug` Pull that removes the open note warns: a pull that deletes or renames the open note now closes it and shows its folder without a git warning.
- **T47** `ux` Nothing to commit gives a vague warning: committing with no changes now says "Nothing has changed since the last commit." instead of quoting git.
- **T48** `ux` Push shown on a detached HEAD: ahead is zero without a branch, and the Push button is hidden on a detached HEAD.
- **T49** `bug` Git warnings blame the login wrongly: login and network sentences now apply only to push and pull, so a commit failing on a locked index gets git's own first line.
- **T50** `bug` Git commands can hang or deadlock: git output is drained while running, killed children are reaped, and Commit and Discard have time limits.
- **T51** `bug` Overlapping git refreshes show stale state: each git refresh has a sequence number, so only the latest answer is applied.
- **T52** `ux` Commit message carries over between notes: the git changes view is remounted per note, clearing a half-typed commit message on switch.
- **T53** `bug` Outside commits missed in some repos: git-dir changes in linked worktrees and submodules resolve to their worktree root, and root matching resolves symlinked Places.
- **T54** `bug` Git edge cases in status and host: NFD note names are recomposed for HEAD, `@` in a URL path no longer breaks the host, worktree renames parse, and a failed status shows in the git warning.
- **T55** `bug` Watcher ignores Places under Library or build: the watcher now strips the Place root before checking skipped folders, so an iCloud Drive or build-folder Place reports edits.
- **T56** `bug` Watcher misses dotted folders and bursts: a removed folder like `v1.0` is reported, and the watcher flushes at most one second after the first pending event.
- **T57** `bug` Adding a Place mid-scan strands the sidebar: a refresh whose Place set changes rescans the new set instead of returning with loading stuck.
- **T58** `bug` Linked notes are hidden; save breaks links: linked markdown files are listed while folder links stay skipped, and saves write through to the target keeping the link, permissions and Finder tags.
- **T59** `bug` Case-only rename fails: a note or folder rename that changes only capitalization now keeps the typed name instead of adding a number or refusing it.
- **T60** `bug` Rename accepts slashes and hidden names: names with `/` or `:` and leading-dot names while hidden files are off are refused with a message.
- **T61** `bug` Ctrl shortcuts hijack text editing: app shortcuts now require ⌘, not Ctrl, and ignore key repeats, leaving Ctrl+N to move the caret.
- **T62** `bug` ⌘P does nothing with the sidebar hidden: ⌘P now opens the sidebar first and focuses (and selects) search.
- **T63** `bug` Missing Places stay unwatched and mislabelled: refresh re-arms watches, rescanning clears a stale missing mark, and adding or removing a Place keeps missing marks on the others.
- **T64** `ux` Missing favourite notes still shown: a starred note or folder no longer in the tree is dimmed and disabled, with its star still available to remove it.
- **T65** `bug` Folder rename leaves state behind: folder renames now rebase folded Places, change notices, watcher last-seen text and file revisions too.
- **T66** `bug` Open note deleted outside is recreated: a deleted or moved open note now shows a notice, stops autosave, and later saves refuse to recreate the old path.
- **T67** `bug` Nested Places share row identity: tree rows are keyed by Place and path, so focus, selection and ArrowLeft stay in the second copy.
- **T68** `bug` Closing the window on the last tab fails: the window now has close permission, so ⌘W on the last tab closes through the unsaved-changes guard instead of rejecting.
- **T69** `bug` Side panes crowd out the editor: stored pane widths are fitted to the window leaving at least 300 px for the editor, and the top bar compacts when tight.

## 1.1 (2026-12-13)
- **T14** `feat` Pull button for git notes: Changes shows `Pull (n)` when the remote has new commits, and pulling brings them in and reloads the note without ever leaving the repository half-merged.
- **T13** `ux` Git warning in the status bar: when git can't commit or push, a warning triangle takes the branch's place and its tooltip says why and how to fix it; Monocle never triggers Apple's install prompt.
- **T12** `ux` Folder dot for uncommitted notes inside: a closed folder or Place holding an uncommitted note shows a dot.
- **T11** `ux` Tree dot for uncommitted git notes: every note in a git repository with uncommitted changes shows a dot in the tree, which goes once it is committed or discarded.
- **T10** `feat` Show the git branch for git notes: the status bar shows the branch of a note in a git repository, whichever tab is open.
- **T9** `bug` Second outside edit hides the first: outside edits made before a review now stack into one change from the original text, and Revert restores the original.
- **T8** `feat` Changes pane knows about git: a note in a git repository shows its changes since the last commit, with Discard, Commit (this note alone) and Push, and a commit made anywhere clears it.

## 1.0 (2026-12-08)
- **T1** `chore` Set up the project: done before the move to this layout, with Tauri v2, React, TypeScript and Vite, and `npm test && npm run build` as the check.
