# Monocle — a simple macOS markdown editor (Notion style)

## 1. Goal

A small, fast, native-feeling macOS app for writing markdown in a Notion-like
block editor, backed by plain `.md` files in a local folder the user picks.

**Definition of v1 done:** you can open a folder, see its markdown files in a
sidebar, create/open/rename/delete notes, write in a block editor with slash
commands and markdown shortcuts, and your edits save to disk as `.md`.
The app builds to a `.app`/`.dmg` under ~25 MB.

## Status

- **Editor complete (branch `feature/editor`).** Every GitHub markdown element
  plus footnotes loads, edits and saves. Footnotes (`extensions/Footnotes.ts`)
  keep each definition where it was written, used or not. The slash menu offers
  every block type, the selection toolbar adds Turn into and Clear formatting,
  a table toolbar adds and removes rows and columns and aligns columns, and the
  block menu reaches H4–H6. `demo/` holds a note per element and a checklist
  (`00 Start here.md`); `demoFolder.test.ts` opens each one and checks it comes
  back byte-identical. Renaming a note from its title updates its tree row and
  breadcrumb as you type.

Phases 0–8 implemented, and the whole open backlog worked through. `Monocle.app`
and `Monocle_*.dmg` build and launch. Notable deltas from the plan:

- **File tree, step 1 of 3 (branch `feature/file-tree`).** The tree now lists
  every folder, empty ones included, but only `.md`/`.markdown` files; folders
  with no note at any depth are dimmed. It is read natively in one pass
  (`scan_tree`, `src-tauri/src/tree.rs`; the whole home folder in ~0.45 s), and
  a watcher event rescans only the changed folder's parent and splices it in
  (`refreshDirs`), instead of re-walking the root. Agent folders (`.claude`,
  `.codex`, `.cursor`, `.github`, …) show with hidden files off; other
  dot-folders need the toggle. Dependency, cache, build and macOS package
  folders are always skipped. `madeDirs` is gone: empty folders simply exist.
- **File tree, step 2 of 3: Places.** The single root folder is gone. The
  sidebar is built from a list of Places (`places`, saved as
  `monocle:places`), each a top-level header row in the one tree, so search,
  keyboard moves, folder pages and the per-folder rescans work unchanged. The
  old root carries over as the first Place; the first launch starts with Home.
  A header has a chevron (folded state saved as `monocle:collapsedPlaces`), a
  plus for a new note, and a menu: New file here, New folder here, Reveal in
  Finder, Move up/down, Remove from sidebar (never touches files). The foot
  button is "Add place…"; folders and folder pages offer "Add as place". A note
  opened from outside every Place opens without switching anything, and the
  breadcrumb offers "Add folder to sidebar". Nested Places are allowed (a
  rescan updates every copy, ⌘P lists each note once); a Place that can't be
  read shows "Not found". One watcher covers every Place.
  Next: suggesting Places from Spotlight.

- TipTap **v3** (not v2) — `tiptap-markdown` requires it.
- Save is **explicit (⌘S)**, with a debounced autosave behind it as a safety net
  (added after v0.4.1; the explicit model stays).
- The unsaved-changes guard is an in-app prompt (Save / Discard changes, with an
  ✕ — like Esc and the backdrop — meaning keep editing), not the native OK/Cancel
  alert whose "OK" meant losing the edits. It names the note and can save the
  buffer before a switch or a quit; a failed save holds the note open instead of
  dropping it.
- Every modal is one shell: `ModalHost` renders whatever `askModal` opened, so
  the ✕ / Esc / backdrop behaviour and the focus rule are uniform, and the native
  confirms are gone (delete was the last). Focus lands on the primary action, or
  on the ✕ when the only action is destructive, so Enter never deletes. Changing
  the root folder is guarded too — it used to drop a dirty buffer silently.
- Smoke + markdown round-trip tests added (`npm test`).
- Fixed: `BlockHandles` accessed `editor.view` before mount (blank window). It now
  receives the editor DOM element and guards `editor.isInitialized`; an
  `ErrorBoundary` prevents future component errors from blanking the app.
- Added missing `core:window:allow-set-title` capability.
- Sidebar upgraded from a flat list to a **recursive directory tree** (folders
  first, only `.md` files, dirs with no markdown pruned). Header now has two icon
  buttons: folder (dropdown: Change root folder… / Reveal in Finder / Show hidden
  files) and plus.
  New notes are created in the selected folder (root if none). Folders are
  read-only. Search auto-expands matching branches.
- Fixed folder selection doing nothing: the fs scope `$HOME/**` did not include
  `$HOME` itself, so picking the home folder was forbidden. Scope now allows `**`
  (a local editor lets the user pick any folder); also removed the per-file
  `join` IPC call, parallelized the scan with a 32-way concurrency cap, skip
  `Library`/`node_modules`/symlinks, tolerate unreadable subdirs, and show a
  "Scanning…" state. Home (1403 dirs) scans in ~460 ms.
- **Hidden files are a toggle in the folder menu, off by default.** The scan used
  to skip every dot-entry, so a notes root with a `.notes/` subfolder looked
  empty and there was no way to reach it. "Show hidden files" (checkmark when on,
  remembered in `localStorage`, re-scans on change) includes dot-files and
  dot-folders; `Library`, `node_modules`, `.git` and `.Trash` stay out either way
  because they are never notes. Tauri's fs scope needed
  `requireLiteralLeadingDot: false` (`src-tauri/tauri.conf.json`): its globs skip
  dot-components by default on Unix, so `**` never matched `~/.notes` and every
  read inside a hidden folder was denied — silently, because the walk treats an
  unreadable subfolder as empty rather than failing the whole scan.
- Sidebar is now horizontally resizable by dragging its right edge (180–480 px,
  width persisted, hairline at rest like the content column's edges) and has a
  refresh button that re-scans the tree.
- Block hover handle stays put when the pointer moves onto it (window-level
  mousemove, ignores handle/menu) so blocks can be dragged; the block's type
  (Text, H1, List, …) now heads its menu instead of sitting beside the handle.
- Note titles are editable inline in the editor and rename the file (extension
  is preserved); sidebar shows full file names including `.md`.
- **Markdown round-trip fixtures written** (`src/editor/markdownRoundTrip.test.ts`):
  every node and mark, exact-output plus idempotency, plus a word-integrity
  check that catches welded-together text. The shared extension stack now lives
  in `src/editor/extensions.ts` so the editor pane and the fixtures cannot drift.
- **Fixed: words welded together across soft line breaks.** A wrapped line whose
  text ended in an inline mark lost the only space between the words, and the
  damage was written back to disk — `Some **bold**` ⏎ `next line` saved as
  `Some **bold**next line`. Cause was tiptap-markdown emitting the soft break as
  `"\n"`, then deleting any newline that followed an inline element.
  `SoftBreakSpace` emits a real space instead.
- **Fixed: ⌘U silently deleted text.** StarterKit v3 ships an underline mark that
  markdown cannot express and tiptap-markdown cannot serialize, so the mark was
  dropped along with the spaces around it: `p<u>under</u>lain` saved as
  `punderlain`. The mark is now switched off in StarterKit.
- **Fixed: images were deleted from the file.** `![alt](img.png)` was dropped
  from the document on load, so opening a note with an image and saving it
  destroyed the image. `@tiptap/extension-image` is now registered *inline*,
  which matters: markdown allows an image mid-sentence, and the block-level
  default hoisted it out of its paragraph and welded it to the neighbouring
  text (`text ![a](i.png) more` saved as `text\n\n![a](i.png)more`) or out of its
  list item entirely. `allowBase64` is on so pasted data URIs aren't dropped
  either. Images survive a round-trip but do not yet *display*: relative paths
  need the note's directory plus Tauri's asset protocol.
- **Tables load and round-trip** (they used to collapse to the paragraph `ab`).
  Registering the table extension exposed two defects in tiptap-markdown's own
  serializer: a bare pipe inside a cell split it into two cells, and column
  alignment was parsed into each header cell but never written back. The
  override has to *extend* the `table` extension, because tiptap-markdown
  resolves a node's markdown spec by extension name.
- **Task lists stay tight**, so a save no longer inserts a blank line between
  items. tiptap-markdown never passes `tightLists` to prosemirror-markdown;
  bullet and ordered lists were tight only because `MarkdownTightLists` registers
  a `tight` attribute on them, and `taskList` was missing from that list.
- **Code blocks are highlighted** with lowlight's common grammars. Token colours
  come from CSS custom properties, so highlighting follows the light/dark themes
  instead of shipping two JS themes. Costs +230 kB raw / +67 kB gzipped.
- **The content column is resizable** and persists, default 860px rather than a
  fixed 720px; drag either edge, double-click to reset. Bounds and persistence
  live in `lib/layout.ts`, shared with the sidebar.
- **Every nested block is draggable.** A block is a direct child of the document
  or a list item at any depth. Crossing a list boundary converts rather than
  refusing, since a list item is not a legal child of the document.
- **Images are served through the asset protocol** (needs the `protocol-asset`
  Cargo feature). Relative paths resolve against the note's folder; the document
  is never mutated, so the note still saves the author's own paths. Confirmed by
  hand in 0.4.0: same-folder, subfolder, mid-sentence, absolute and remote
  sources all render, and saving leaves the markdown untouched.
- **One resize handle, used by both panes** (`components/ResizeHandle.tsx`): 4px
  of grab area straddling a persistent 1px hairline that turns accent on hover,
  double-click to reset. The sidebar dropped its own `border-r`, so its edge is
  one line (the handle's) like the content column's, and it gained the
  double-click reset it was missing. The content column is dragged from **either**
  edge.
- **The sidebar tree is keyboard-navigable.** Rows take focus (a roving tab stop,
  so Tab lands on the open note) and the row logic lives in `lib/treeNav.ts`:
  ↑/↓ move and *open* the note they land on, so the tree and the editor never
  disagree; ←/→ fold and unfold folders (← on a file walks out to its parent);
  Enter/Space opens a note or folds a folder. Collapsing is disabled while
  searching, where every folder is shown open. The rename field keeps its own
  keys. A dismissed unsaved-changes prompt puts the focus back on the note that
  stayed open.
- **Opens no longer steal focus.** The editor focused itself on every load, so the
  caret always ended up in the note and ↑/↓/←/→ could never drive the sidebar.
  Now the caret moves only when an open means "start writing" — a new note (⌘N),
  a picked search result, a file opened from outside the app — via
  `requestEditorFocus`, so a click or an arrow in the tree leaves the focus
  where the user put it.
- **⌘P walks its results without leaving the box**: ↑/↓ move a highlight that is
  scrolled into view, Enter opens the highlighted note and hands the caret to the
  editor, and Esc or a click closes the search.
- **The block type moved into the handle's menu.** The label used to sit beside
  the handle, which forced a wide gutter and an ellipsis cap to keep it off the
  column's hairline. The menu now names the block in its header (the same label),
  with the matching option checked, so the gutter is back to 40px — enough for the
  24px handle, which starts 26px left of the text — and the label cannot collide.
- **A code block names its language in its own corner.** Hovering a block shows a
  small label in the top-right — the language the fence names, or Plain text when
  it names none — and clicking it opens a searchable picker. The label reads the
  fence's tag through `lib/languages.ts` (a `js` fence shows JavaScript, an `html`
  fence shows HTML rather than XML) and writes back the tag the author already
  used, so picking JavaScript for a ```js block leaves the fence alone; Plain text
  clears the tag. The list comes from lowlight's own grammars, so it can only
  offer languages the editor can highlight, and `codeHighlight.test.ts` keeps the
  names table in step with that list. The picker reuses the block menu's design
  (`.block-menu`, the shared ✓) and never moves the caret: the label swallows its
  own mousedown, the search box takes focus while the menu is open, and the editor
  gets the focus back only if it had it.
- **`1) ` starts a numbered list too.** markdown-it reads "1)" as a list marker
  exactly like "1.", but tiptap's ordered-list input rule only matched "1. ", so a
  typed "1) " stayed literal text and became a list only on the next load — the
  file said one thing and the editor another. `ParenOrderedList` adds the missing
  rule, with the same start number and the same "carry on the sequence" join as
  "1. ", so the two markers behave identically.
- **The language names moved out of the code-block extension.** `resolveLanguage`
  and its `ALIASES` table in `extensions/CodeBlock.ts` were reachable only from
  their own test: lowlight resolves fence aliases (`js`, `sh`, `yml`) itself, and
  auto-detects a tag no grammar matches rather than throwing. The names and tags
  now live in `lib/languages.ts` as the picker's data, with its drift test moved to
  the file that owns the lowlight instance.
### Why raw HTML is kept but never rendered

Raw HTML (`<kbd>`, `<details>`, comments) is parsed into its own nodes
(`extensions/RawHtml.ts`): an inline tag or an HTML block shows as its own
source in a faint mono style and is written back exactly as it was. It used to
be escaped, which turned `<details>` into `&lt;details&gt;` on the first edit
of that line.

It is never rendered: that would let any note inject markup and CSS into the
app. Revisit rendering only alongside a sanitiser and a CSP. Markdown has no
underline syntax, so StarterKit's underline mark stays off and ⌘U does nothing;
an underline written as `<u>` is kept as raw tags.

Text is escaped only where it must be: a `<` that would open a tag becomes
`&lt;`; `->`, `x < y` and `>` are written as typed (`extensions/MarkdownText.ts`).

### Known limits

- **Image asset scope is `$HOME/**` and `/Volumes/**`.** Tauri v2 has no runtime
  scope API, so it must be static. A folder outside those two round-trips its
  markdown perfectly but will not display its images. `https:` and `data:`
  sources always display, since they bypass the asset protocol entirely.
- **A failed image load shows the browser's broken-image glyph.** CSS cannot
  detect a failed load, only an empty `src`, so styling this needs an `error`
  listener on the image node.
- **Autosave is a safety net, not the model.** Saving is still explicit (⌘S);
  an edit also saves itself 800ms after the last keystroke, keyed on `loadId` so a
  rename carries the pending save to the new name. The unsaved-changes prompt now
  only catches edits made inside that window.
- Still open: signing/notarization and a custom icon (Phase 8).

## 2. Stack and rationale

| Concern | Choice | Why |
|---|---|---|
| Shell | **Tauri v2** | Native WKWebView, ~15 MB app, low RAM, no bundled browser |
| UI | **React 19 + TypeScript + Vite** | Fast iteration, huge editor ecosystem |
| Editor engine | **TipTap v3** (ProseMirror) | Block model, input rules, slash menus, undo, nesting out of the box |
| Markdown I/O | **tiptap-markdown** | Parse `.md` → TipTap JSON and serialize back |
| State | **Zustand** | Tiny, no boilerplate |
| Styling | **Tailwind CSS v4** (`@tailwindcss/vite`) | Fast UI work, minimal config |
| File access | **@tauri-apps/plugin-fs** + **plugin-dialog** | Do file I/O from JS; near-zero Rust |
| Rust surface | Minimal | Only plugin registration; no custom commands |

## 3. Architecture

```
React (renderer)
  ├─ Sidebar        folder tree, create/rename/delete, search, active note
  ├─ EditorPane     TipTap instance, title, save status
  ├─ SlashMenu      suggestion popup for "/" commands
  └─ BlockHandles   hover gutter: drag-to-reorder, block menu
        │
   Zustand store (workspace path, file list, active doc, save status)
        │
   lib/fs.ts  ── invoke ──▶  Tauri plugin-fs / plugin-dialog
   lib/markdown.ts  (serialize helper)
        │
   src-tauri/ (Rust)  plugin registration only
```

**Source of truth in memory:** TipTap document JSON.
**On disk:** markdown. Serialize on save, parse on load.

## 4. Project structure

```
monocle/
├── plan.md
├── package.json
├── vite.config.ts
├── tsconfig.json
├── index.html
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── styles.css
│   ├── types.ts
│   ├── components/
│   │   ├── Sidebar.tsx
│   │   ├── EditorPane.tsx
│   │   ├── SlashMenu.tsx
│   │   └── BlockHandles.tsx
│   ├── editor/
│   │   ├── slashItems.tsx
│   │   ├── blockUtils.ts
│   │   └── extensions/
│   │       └── SlashCommand.ts
│   ├── lib/
│   │   ├── fs.ts
│   │   └── markdown.ts
│   └── store/
│       └── useStore.ts
└── src-tauri/
    ├── Cargo.toml
    ├── tauri.conf.json
    ├── capabilities/default.json
    ├── icons/
    └── src/
        ├── main.rs
        └── lib.rs
```

## 5. Work plan

### Phase 0 — Prerequisites
- [x] Install Rust (`rustup`)
- [x] Verify `rustc -V`, `cargo -V`; Xcode CLT present
- **Done when:** toolchain checks pass.

### Phase 1 — Scaffold
- [x] `npm create tauri-app` → React + TS + Vite
- [x] Install deps; `npm run tauri dev` opens a window
- [x] App identifier `com.monocle.app`, product name "Monocle", window title + min size
- **Done when:** blank native window runs in dev and hot-reloads.

### Phase 2 — Design foundation & shell
- [x] Design tokens (colors, spacing, radii, type scale) as CSS variables
- [x] App layout: title bar, sidebar (~240px), editor pane (centered ~720px column)
- [x] Light theme first; dark theme tokens following the system
- **Done when:** shell looks like a clean Notion-style frame.

### Phase 3 — Workspace & sidebar
- [x] "Open folder" via dialog; persist last folder (localStorage)
- [x] List `.md`/`.markdown` files via plugin-fs `readDir`; sort by name
- [x] Create note, rename, delete (with confirm)
- [x] Active-note highlight; empty states ("No folder", "No notes")
- [x] New-note naming collision handling (`Untitled`, `Untitled 1`, …)
- **Done when:** full file lifecycle works against a real folder on disk.

### Phase 4 — Editor core
- [x] TipTap with StarterKit (headings, bold/italic/strike/code, lists, blockquote, code block, hr, history)
- [x] TaskList + TaskItem (checkboxes)
- [x] Placeholder extension ("Write something…")
- [x] Notion-like typography styling (headings, lists, spacing, selection, caret)
- **Done when:** typing, formatting, lists, checkboxes all feel right.

### Phase 5 — Markdown load/save
- [x] Parse `.md` → TipTap JSON on open (`tiptap-markdown`)
- [x] Serialize TipTap JSON → `.md` on save
- [x] **Explicit save** via `⌘S`; dirty indicator when the buffer differs from disk
- [x] Guard before switching notes or quitting (unsaved-changes guard)
- [x] Round-trip test fixtures (headings, nested lists, tasks, code, quotes, links)
- **Done when:** `⌘S` writes valid markdown and edits survive reload.

### Phase 6 — Notion affordances
- [x] Input rules: `# `, `- `, `1. `, `> `, ``` ``` ``, `[] `, `---`
- [x] Slash menu: `/` opens filterable, keyboard-navigable block-type picker
- [x] Block hover gutter with drag-to-reorder
- [x] Block menu (turn into, duplicate, move up/down, delete)
- [x] Enter/Backspace behaviors at block boundaries (from StarterKit)
- **Done when:** core Notion editing gestures work smoothly.

### Phase 7 — Polish & shortcuts
- [x] Shortcuts: `⌘N` new, `⌘S` save now, `⌘P` search notes
- [x] Unsaved-changes guard on quit/switch
- [x] Dark mode following system
- [x] Window title reflects active note
- [x] Empty-note placeholder and focus-on-open
- **Done when:** app feels finished for daily writing.

### Phase 8 — Package & verify
- [x] Default Tauri icon set
- [x] `npm run tauri build` → `Monocle.app` (4.5 MB) + `.dmg` (2.2 MB)
- [x] Smoke test the packaged app against a real notes folder
- [ ] (Optional) custom icon, signing/notarization notes
- **Done when:** installable app runs standalone.

### Delivery
- **App:** `.github/workflows/release.yml` builds on a macOS Apple-silicon runner
  when a `v*` tag is pushed, runs the tests, and publishes
  `Monocle_<version>_aarch64.dmg` as a GitHub release.
- **Release:** bump `version` in `package.json` (the app reads it from there),
  commit, then `git tag v0.7.0 && git push origin v0.7.0`. `Cargo.toml`'s version
  is not used for the bundle.
- **Signing:** releases are signed with a Developer ID Application certificate
  (team `4QUY29X9NB`) and notarized in CI; the cert, Apple ID and app-specific
  password come from the `APPLE_*` repository secrets listed in `release.yml`.
  Local `npm run tauri build` stays ad-hoc (`signingIdentity: "-"`) unless
  `APPLE_SIGNING_IDENTITY` is set in the shell.
- **Site:** `site/` is static. Cloudflare Pages deploys it from `main` (output
  directory `site`, no build command) to `monocle.amitkap.com`; other branches
  get preview URLs. The download buttons read the latest release from the
  GitHub API and fall back to the releases page.

## 6. Data model

```ts
type NoteFile = { name: string; path: string };
type SaveStatus = "idle" | "dirty" | "saving" | "saved" | "error";

type Store = {
  folder: string | null;
  notes: NoteFile[];
  activePath: string | null;
  activeContent: string;   // raw markdown loaded from disk
  status: SaveStatus;
  error: string | null;
};
```

In-memory document: TipTap JSON. Disk: markdown string.

## 7. Non-goals (v1)

- Cloud sync, accounts, collaboration
- Databases/tables, kanban, embeds
- Inline image upload
- Multiple windows, tabs, mobile
- Wiki-style `[[links]]` and backlinks

## 8. Risks & mitigations

| Risk | Mitigation |
|---|---|
| Markdown ↔ TipTap round-trip fidelity | Fixture tests in `markdownRoundTrip.test.ts` pin every node/mark and assert no visible word is lost. Raw HTML is escaped by choice — see *Why raw HTML is escaped* above |
| Drag-to-reorder block handles are custom ProseMirror work | Isolated in `blockUtils.ts` + `BlockHandles.tsx` |
| Rust first-build time | One-time cost; UI hot-reloads without recompiling |
| WKWebView (Safari engine) quirks | Tested in `tauri dev`; avoided Chromium-only CSS |
| External file changes / file watching | Deferred; add `notify`-based watcher later |
| `dmg` bundling fails headlessly | Build with `CI=true` (skips Finder AppleScript step) |

## 9. Verification

- **Unit:** 340 Vitest tests, `npm test`. Covers markdown round-trip
  (100+ fixtures), code highlighting, image path resolution, pane widths, the
  store, and nested block moves.
- **Manual QA:** sidebar lifecycle, editing gestures, slash menu, block handles,
  save. Image display and save-safety were confirmed by hand in 0.4.0; dragging
  blocks with a real pointer and the column-resize gesture are still only
  covered indirectly (move logic by unit test, hover and drop targets against
  real layout).
- **Build check:** `npm run tauri build` succeeds and the app opens a real folder.

## 10. Dependencies

```
@tauri-apps/api @tauri-apps/plugin-fs @tauri-apps/plugin-dialog
@tiptap/react @tiptap/starter-kit @tiptap/pm @tiptap/extensions
@tiptap/extension-task-list @tiptap/extension-task-item @tiptap/extension-image
@tiptap/extension-table @tiptap/extension-table-row @tiptap/extension-table-header
@tiptap/extension-table-cell @tiptap/extension-code-block-lowlight
@tiptap/suggestion
tiptap-markdown lowlight zustand
tailwindcss @tailwindcss/vite
dev: typescript vite @vitejs/plugin-react vitest
```

## 11. Decisions (locked)

1. **Sidebar: recursive folder tree.** Folders first, only `.md` files, empty
   directories pruned. (Supersedes the original flat-list v1 decision.)
2. **Explicit save via `⌘S`.** Dirty indicator and a guard against losing unsaved
   changes on note switch/quit. (Amended 2026-10-21: a debounced autosave rides
   behind `⌘S` — the user asked for it — but the explicit model is unchanged and
   `⌘S` still saves on demand.)
3. **User-chosen folder.** Monocle reads/writes `.md` files in a folder the user
   picks; it does not manage its own hidden library.
4. **Brass is a state colour, not an accent.** Checks, focus rings, the current
   block, the drop line and the caret use `--accent` (brass); body copy, links
   and icons do not, because `#A87526` on bone is 3.9:1. Text uses graphite, and
   `--text-faint` is `#767066` light / `#938E84` dark so 11–12px labels clear
   4.5:1 (the Paper frame's `#A19C92` does not).
5. **The keyboard earns the brass ring.** The sidebar shows the focus ring only
   after a key event, never from a click or the row WebKit focuses at launch.
   (Added 2026-10-21 — focus alone painted the active note.)
6. **One appearance control in the titlebar.** A sliders button opens a popover
   holding theme, page tint and page width; the standalone theme switcher is
   gone, and no control floats over the page. Page tint is app-wide
   (`monocle:pageTint`), chosen from five warm values with dark counterparts, and
   the page is a full-bleed band with a tint-aware hairline. `contentWidth` lives
   in the store so the popover's slider and the column's drag handles are two
   views of one value. (Added 2026-10-29.)
7. **The sidebar runs to the top of the window.** Each column carries its own
   top row: the sidebar's search/refresh/more sit beside the traffic lights on a
   40px window row, the root folder gets a 36px row of its own, and the note's
   toolbar is 40px with the title left-aligned at 16px and the appearance button
   at its right end. There is no window-wide titlebar. (Added 2026-10-29; the
   frame drew 36px for the toolbar, Amit asked for 40.)
