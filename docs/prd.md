# Monocle: product brief
What Monocle is and how it must behave. Kept current: a change in behaviour updates this file in the same PR.

## User and problem
Monocle is Amit's own editor (personal track, macOS only). It is a small, fast, native-feeling markdown editor with a Notion-style block editor.

Notes stay as plain `.md` files in folders he picks, so any other tool or agent can still use them. Positioning on the landing page (`monocle.amitkap.com`): "a Markdown editor for your agents' files", "just a Markdown editor".

## First-version outcome
You can open a folder, see its markdown files in a sidebar, create, open, rename and delete notes, write in a block editor with slash commands and markdown shortcuts, and your edits save to disk as `.md`. The app builds to a `.app`/`.dmg` under about 25 MB.

## Main flow
1. Launch the app. It opens on Home (the first Place); tabs from the last session reopen.
2. Add more folders as Places ("Add place…", or "Add as place" on a folder). Pick a note in the tree. It opens in the selected tab.
3. Write in the block editor: slash (`/`) menu, markdown shortcuts, selection toolbar, block handles.
4. Save with `⌘S`. An autosave also fires 800ms after the last keystroke.
5. Use the right pane: Outline to jump to a section, Changes to keep or revert outside edits, Context.
6. Open Settings (Monocle › Settings…, `⌘,`) for hidden files, theme, page tint and page width.

## Included
What the app does now (1.0.0).

**Files and tree**
- Sidebar is one tree of Places. Each Place is a top-level header row with a chevron, a plus for a new note, and a menu: New file here, New folder here, Reveal in Finder, Move up/down, Remove from sidebar (never touches files).
- The tree lists every folder, empty ones included, but only `.md`/`.markdown` files. Folders with no note at any depth are dimmed.
- Agent folders (`.claude`, `.codex`, `.cursor`, `.github`, …) show with hidden files off. Other dot-folders need "Show hidden files" in Settings. Dependency, cache, build and macOS package folders are always skipped. A symlink to a markdown note (like `CLAUDE.md -> AGENTS.md`) is listed in the tree; folder links stay skipped. Saving a linked note writes through to its target, keeping the link, its permissions and its Finder tags.
- Nested Places are allowed; a folder that sits in two Places gets a row in each, keyed by Place and path, so focus, selection and arrow moves stay in the copy you are using. A Place that can't be read shows "Not found"; adding or removing another Place keeps that mark, a rescan of the folder clears it, and a refresh re-arms a watch that failed at launch. The first launch starts with Home.
- A starred note or folder the tree no longer holds is dimmed and disabled instead of opening to a read error; its star still removes it. If the open note is deleted or moved outside the app, a deleted/moved notice shows in the status bar, pending autosave is stopped, and later saves refuse to recreate the old path; Revert all writes the old text back, Keep all closes the note. Sidebar resizes by dragging its edge (180–480 px, persisted, double-click resets) and has a refresh button. Both side panes are clamped against the window so the editor column keeps at least 300 px; in a tight column the top bar drops its drag spacer and tightens its gaps. Search with `⌘P`: empty, it lists the starred notes, then the ones opened lately (most recent first, up to 10, never the open note); typed, it lists matches. Every note row carries its token estimate at the right.
- Keyboard: the tree exposes `tree`/`treeitem` roles with `aria-expanded` on folders and `aria-selected` on the row; arrows move through the tree, ←/→ fold and unfold, Enter or Space opens or folds, and F10 or the Context-menu key opens the row menu, where ↑/↓/Home/End move and Enter chooses. The invisible More button is out of the tab order unless its row is focused or selected. `⌘P` results walk with ↑/↓ inside the box; Enter opens and hands the caret to the editor.
- A note opened from outside every Place (Finder "Open With") opens without switching anything. The breadcrumb offers "Add folder to sidebar".
- Notes: create (`⌘N`), rename, delete. Titles are editable inline and rename the file; the extension is kept.
- A Place added while a scan is running triggers a scan of the new Place set, so the sidebar never stays on “Scanning…” with empty Places. One watcher covers every Place. Outside edits rescan only the changed folder's parent; Monocle's own saves are ignored. The skip list (`node_modules`, `build`, `dist`, `target`, `~/Library`, packages) applies only below the Place root, so a Place inside iCloud Drive or a build folder still gets outside-edit notices. The watcher flushes after 300 ms of quiet, or after at most one second during a steady stream, and a removed folder such as `v1.0` is reported as well as its contents.

**Tabs**
- A tab is a view. A tree click changes the selected tab; `+` or `⌘T` opens one; `⌘`-click opens in a new one; `⌘W` closes (the last closes the window, and closing guards unsaved edits exactly like the window button). Also `⌘⇧[ ]`, `⌘1–9` and middle-click close. Both tab strips use roving tabindex and arrow keys (Home/End too); every close button is focusable, and tabs point at their panel with `aria-controls`.
- App keyboard shortcuts use ⌘ only, never Ctrl, and ignore key repeats; Ctrl+N stays the text editor's own next-line key. ⌘P opens the sidebar when it is hidden and puts focus in search.
- A note shows in one tab at most. Each tab keeps its scroll, selection and undo. Tabs reopen on launch. A failed rename resets the title to the file's name. Renaming a note or folder rebases its tabs, favourites, recents, open/folded state, outside-change notices and watcher history to the new path. A case-only rename (`foo.md` to `Foo`, `notes` to `Notes`) keeps the typed capitalization instead of adding a number or saying it exists. A name with `/` or `:`, or starting with `.` while hidden files are off, is refused with a message on the toast. A reload of the open note after an outside edit keeps scroll and, where the text allows, the caret.
- Tabs start at 160px, shrink to 96px, then scroll sideways. File actions sit at the right of the tab row; the folder path is a quiet line above the title.

**Editor**
- A `---` block at the top is properties only when it holds at least one `key: value` line; a pair of horizontal rules stays body text. A UTF-8 BOM before the opening delimiter is kept and does not hide the properties. A `[a, b]` value shows as chips; an empty list is an editable field, and repeated chips render without duplicate keys.
- Every GitHub markdown element plus footnotes loads, edits and saves. A list item can start with any block (heading, code fence, quote, table, rule or raw HTML) and keeps its marker when edited: `*`, `+`, `1)` and task markers stay as written. A code block's fence grows longer than any backtick run inside it. Footnote definitions stay where they were written, used or not. Typed URLs and emails stay plain text, and a typed Markdown link saves as typed. Angle-bracket link and image destinations (`[b](<http://x y.com>)`, `![a](<my pic.png>)`) and autolinks (`<url>`) keep their form after an edit. Accepted canonical rewrites on save: `__b__` becomes `**b**`, a two-space hard break becomes `\`, reference links are inlined, and `&nbsp;` becomes the literal character.
- Tables with column alignment; a table toolbar adds and removes rows and columns and aligns columns. A hard break inside a cell saves as `<br>`. A note ending inside an unclosed code fence gets its closing fence before a paragraph added after the block. On the header row, Insert above and Delete row are disabled so the table keeps its header delimiter.
- Task lists, quotes, dividers, bullet and numbered lists. Input shortcuts: `# `, `- `, `1. `, `1) `, `[] `, `> `, ``` ``` ``, `---`.
- Slash menu offers every block type. The block menu reaches H4–H6.
- Selection toolbar: bold, italic, strikethrough, code, link, turn into heading, Turn into, Clear formatting.
- Block handle on hover: drag to reorder, or a menu to turn into, duplicate, move up/down, delete. The block's type heads the menu. Every nested block is draggable; crossing a list boundary converts the block. The menu offers only conversions a block can take: none for a table, rule, raw HTML or footnote, and no code block for an image; converting a list item to text, heading, quote or divider lifts it out of its list and keeps its children. Deleting a list's only item removes the list. The handle and every editor menu (block, table, selection Turn into, code language) are reachable by keyboard: menus take focus, arrow keys move, Enter chooses and Escape dismisses back to the trigger; the code language label shows while the caret is in a code block as well as on hover.
- Fold headings and list items. A chevron left of the block handle shows on hover, and stays when the block is folded. A heading folds every block after it up to the next heading of the same or higher level; a list item folds its nested lists. Folding is display-only: the note is never changed, so the saved markdown is identical. Folds are remembered per note on this Mac (not in the file) and follow a rename. The caret entering a folded section, or an outline click on a heading inside one, unfolds it. Source view always shows everything.
- Code blocks are syntax highlighted. A corner label shows the fence's language (or Plain text) and opens a searchable picker. The author's tag is kept; Plain text clears it.
- Raw HTML (`<kbd>`, `<details>`, comments) shows as faint mono source and is written back exactly. It is never rendered. A line diff trims the unchanged ends before comparing, so a one-line change in a 10k-line note stays fast; the status bar's change summary is cached per outside edit, not recomputed on each keystroke, and the hidden right panel does not re-diff on git refreshes. The outline and the editor share one heading definition: ATX and setext headings, indented up to three spaces, quoted headings and CRLF line endings all count, and `# Learning C#` keeps its `#`. A link target with a bare `%`, like `100%.md`, stays as typed in Outline and Context instead of crashing on URI decoding. Inline code, footnote refs and links use neutral ink; the Copy menu path and Review diff are neutral; hovered or active tree, favourite and folder-page rows use a background tint with neutral text and icons. Brass stays state-only.
- Images: pick from the slash menu, paste or drop. The file is copied beside the note and a relative `![]()` is inserted. Existing images display through the asset protocol; the note keeps the author's own paths.
- The content column is resizable (default 860px, either edge, double-click resets, persisted).
- Right pane tabs in order: Outline (headings, click to jump), Changes, Context. Changes shows `Changes (n)`, n = hunks, with a fixed summary header and Keep all / Revert all footer, and per-change keep or revert, collapsible. Context clears its linked and backlink lists on a note switch, reads every note for backlinks with no cap, and caches note text per path so it re-reads only files that changed rather than every rescan. Per-change actions are hidden while the editor has unsaved edits. Outside edits made before a review stack into one change from the original text, so Revert all puts the original back; an edit that restores the original clears the change.
- A note git tracks (inside a repository, not ignored) speaks git instead. Changes shows what changed since the last commit, whoever changed it, with the branch name. The status bar shows the branch for such a note whichever tab is open; a note outside a repository shows none. When git can't do its job, a red warning triangle takes the branch's place and its tooltip says why and how to fix it, in one sentence: git not installed, no name and email for commits, nothing to commit since the last commit, no saved login for the remote, the remote has newer commits, or the remote can't be reached (otherwise git's first line). Login and network sentences apply only to Push and Pull, never to a Commit or Discard error such as a locked index file. The tooltip is all it does; clicking does nothing. Git errors never go to the error toast. The branch comes back once the next commit, push or discard works, or another note opens. A note in a repository on a Mac without git works as a plain note, with the triangle. Each change has Discard; discarding every hunk restores the committed text byte for byte, including its final newline; the footer has a commit message, Discard all (asks first), Commit, `Pull (n)` when the remote has commits the branch lacks, and `Push (n)` when the branch has commits the remote lacks. Pull saves the note, brings the commits in and reloads it; if the pull deletes or renames the open note it closes the note and shows its folder without a git warning; it never leaves the repository half-merged: with no commits of our own it only fast-forwards, otherwise ours are replayed on top, and a clash or uncommitted work in the way changes nothing and says why in the git warning. The remote is fetched in the background when a git note opens or the window comes back, at most every two minutes per repository, and right after a push is turned down. Commit saves the note, then commits this note alone; other staged files stay staged. Push without an upstream uses `origin` when the repository has it, otherwise the branch's configured remote, so a `backup` remote does not win just by sorting first; the git warning's host follows that same remote. On a detached HEAD there is no branch to push, so Push is hidden. A commit, checkout or push made anywhere (an agent, the terminal) updates the pane on its own. A failed git status check shows in the git warning instead of silently dropping dots; decomposed (NFD) note names are recomposed before reading HEAD, remote URLs with `@` in the path still name the host, and renames in either status column are parsed. Git-directory changes in a linked worktree or submodule are resolved to its worktree root, and root comparisons resolve symlinks so a Place added through one still updates. Only the latest git refresh's answer is applied, so an overlapping older answer cannot show a stale head or count. A half-typed commit message is cleared when another note opens. Every tracked note with uncommitted changes (whoever made them, never-committed notes included) shows a dot in the tree, titled "Uncommitted changes", which goes when the note is committed or discarded. A closed folder or Place holding such a note shows the same dot ("Uncommitted changes inside"); opened, the dot is left to the notes. Outside edits to tracked notes get no status notice, except when an outside edit meets unsaved edits: then Keep / Revert asks which wins first. Only `.md` notes, never other files in the repository. Notes outside a repository keep Keep and Revert. Every git call ignores a repository's own fsmonitor, hooks and external diff program, so opening a folder never runs commands from its config. Git commands drain output while running, stop after their time limit (including Commit and Discard), and reap a killed child.
- Source and split views (CodeMirror 6), frontmatter, and the Context token estimate (chars / 3.5) were built in gap-plan steps G3 and G5.
- Split view keeps both directions' changes: a rich or properties edit soon after a source edit does not drop or overwrite the source edit.

**Saving and prompts**
- Explicit save (`⌘S`) with debounced autosave behind it. There is no visible "unsaved changes" label; save failures show in a bottom-right error toast (concept.md, 2026-10-29).
- Unsaved-changes prompt (Save / Discard changes; ✕, Esc and backdrop keep editing) on switch, quit, or trashing the open note. It names the note and can save the buffer. Trashing the open note cancels autosave first, so a late save cannot write it back. A failed save holds the note open.
- Every modal focuses inside itself on open, traps Tab, restores focus when it closes, and Escape closes only the top-most dialog. App shortcuts are off while any modal is open. Changing the root folder is guarded too.

**Settings and appearance**
- Settings modal (Monocle › Settings…, `⌘,`) with three sections: Files (hidden-files toggle, start-folder note), Appearance (Theme, Page tint, Page width) and About. About reads "Monocle 1.0 (build N)": the version is `MAJOR.MINOR` from `package.json`, N is the git commit count at build time (never stored in a file; left out when git is unavailable). It also has GitHub and Releases links, which open in the system browser. The native About box shows the same version.
- Theme follows the system (light, dark, system). Page tint is app-wide (`monocle:pageTint`), five warm values with dark counterparts.

**Delivery**
- Releases are signed with a Developer ID certificate and notarized in CI (since v0.7.0), published as `Monocle_<version>_aarch64.dmg` on GitHub.
- Landing site `monocle.amitkap.com` (static, `site/`) with a Live UI demo that has the tab row and path line.

## Excluded
1. Cloud sync, accounts, collaboration.
2. Databases, kanban, embeds. Tables are supported; richer models would break round-trip fidelity.
3. Mobile. Windows and Linux builds (parked). Apple silicon only.
4. The spec's `⌘K` overlay (5.12). `⌘P` filename search stays. Scenarios 4, 8 and 9 of the brief are not met by search.
5. Math, Mermaid and callouts. Raw HTML rendering (needs a sanitiser and a CSP first).
6. Underline: markdown has none, so `⌘U` does nothing; `<u>` is kept as raw tags.
7. Matching the Brief prototype's colours and spacing (spec rule 12.3). The prototype is a behavioural reference only.
8. A hidden library: Monocle reads and writes only folders the user picks.

## Later
See `backlog.md`.

## Acceptance criteria
1. Every note in `demo/` opens and saves back byte-identical (`demoFolder.test.ts`). The markdown round-trip fixtures pass: exact output, idempotency, and no visible word lost.
2. Raw HTML is written back exactly as typed. Text is escaped only where it must be: a `<` that would open a tag becomes `&lt;`; `->`, `x < y` and `>` stay as typed.
3. Images never leave the file: a note with an image saves with the image. A dropped image lands at the drop point, a clipboard carrying text and an image pastes the text, and an image save that finishes after the note changed is dropped. Relative paths resolve against the note's folder; the document is never mutated. `https:` and `data:` sources always display. An image that fails to load (missing file, bad path, dead URL) shows a quiet placeholder box with an image-off icon and its alt text or file name; it is display-only and clears if the image loads later.
4. No edit is lost silently: switch, quit and root change are guarded; a failed save keeps the note open.
5. Every modal backs out with ✕, Esc or backdrop without an answer. Focus lands on the primary action, or on ✕ when the only action is destructive, so Enter never deletes.
6. Brass (`--accent`) marks state only (checks, focus rings, current block, drop line, caret), never body copy, links or icons. `--text-faint` is `#767066` light and `#938E84` dark so 11–12px labels clear 4.5:1; the light sidebar surface and both light and dark page tints lift faint ink where needed, the light code comment clears 4.5:1, diff-add green clears 4.5:1 in both themes, and the Settings switch track and knob clear 3:1 in both themes and states.
7. The sidebar focus ring shows only after a key event, never from a click or the row WebKit focuses at launch.
8. Opening a note does not move the caret, except for a new note (`⌘N`), a picked search result, or a file opened from outside the app.
9. Our own saves never show up as outside changes; outside edits do. For a note git tracks, Changes is the diff against the last commit, and a commit made anywhere clears it.
10. `npm test` passes and `npm run build` passes. `npm run tauri build` produces `Monocle.app` and a `.dmg` under about 25 MB that open a real folder.
11. Spec sections 5 and 13 of the Brief pass by hand, except 5.12 and scenarios 4, 8 and 9.
12. Empty and error states: a Place that can't be read shows "Not found"; an unreadable subfolder is treated as empty rather than failing the scan.

## Success test
Do I actually use it?

## Open
1. OPEN: product name (brief-gap-plan decision 5).
2. OPEN: Mermaid, deferred past v1 (brief-gap-plan decision 5).
3. OPEN: whether Context's Checks (named in `brief-gap-plan.md` G5) ships. The right pane lists Outline, Changes, Context only.
