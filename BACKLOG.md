# Monocle — Backlog

Tracks known issues, limitations, and deferred work. Add new items here as they
come up. Keep entries short: `- [ ] **Title** — what/why. (area)`.
Tick items when they ship and move them to **Done**; clear that section at the
next cleanup. Git history is the record, and `plan.md` holds the reasoning
behind the decisions.

## Open issues

Ordered smallest first.

- [ ] **Tabs: hand-check the untested paths** — ⌘-click in the tree, scroll and
  selection restore on tab switch, ⌘⇧[ ] and ⌘1–9, middle-click close, tabs
  reopening after a relaunch. Covered by tests, not yet tried in the app. (app)

## Next

- [ ] **Settings modal** — the next build (noted 2026-11-22, after v0.6.0).
  `SettingsModal.tsx` today has two sections, Files and Appearance; build it out
  into the full settings modal. Scope to agree with Amit first. (app)

## Feature requests

Ordered by effort, smallest first. `(area)` is the code the work lands in.

### Medium

- [ ] **Collapsible items** — fold a block's children away: a toggle beside
  headings and list items that have nested content, and the folded state
  remembered per note. Markdown has nowhere to keep that state, so it has to live
  outside the file (per-note UI state) or in an HTML comment. (editor)

### Large

- [ ] **Word autocomplete** — IntelliSense-style suggestions as you type, from the
  words already in the note and folder. (editor)
- [ ] **Wiki-style `[[links]]` and backlinks** — a new node, markdown round-trip
  for it, a note index, and a backlinks view. (editor)
- [ ] **Multiple windows** — the store is one module-level instance, so this
  starts with per-window state. (app)

### Blocked, or out of scope

- [ ] Windows / Linux builds — a platform port plus CI.
- [ ] Databases, kanban, embeds. — outside a markdown editor's model (tables are
  supported, and anything richer would break round-trip fidelity).

## Done

- [x] **Tabs** — a tab is a view: a tree click changes the selected tab, `+` or
  ⌘T opens one, ⌘-click opens in a new one, ⌘W closes (the last closes the
  window). A note shows in one tab at most. Each tab keeps its scroll, selection
  and undo; tabs reopen on launch. Tabs start at 160px, shrink to 96px, then
  scroll sideways. The file actions sit at the right of the tab row; the folder path
  is a quiet line above the title. (`TabStrip.tsx`, `PathLine.tsx`,
  `useStore.ts`, `src-tauri/src/menu.rs`) — 0.8.0
- [x] **Landing page demo shows tabs** — the Live UI has the tab row and the
  path line, and behaves like the app. (`site/demo.js`, `site/demo.css`)
- [x] **Code block shows a box around every line** — `.tiptap pre code` now
  clears the inline-code ring and radius. (`styles.css`)
- [x] **Right pane tab order: Outline, Changes, Context** — (`types.ts`)
- [x] **Changes tab: count on the tab** — `Changes (n)`, n = hunks.
  (`RightPanel.tsx`)
- [x] **Changes tab: fixed header and footer** — summary and Keep all / Revert
  all pinned; only the hunks scroll. (`RightPanel.tsx`)
- [x] **Changes tab: per-change keep / revert, collapsible** — `groupHunks` and
  `mergeHunks` in `diff.ts`, `keepHunk` / `revertHunk` in the store. Hidden
  while the editor has unsaved edits; Keep all / Revert all still work.
- [x] **Center note view shows no scrollbar** — the editor sets `is-hovered` /
  `is-scrolling` classes that show the thumb. (`EditorPane.tsx`, `styles.css`)
- [x] **Code signing & notarization** — Developer ID signing and notarization in
  CI since v0.7.0.
- [x] **Notion-style code blocks** — syntax highlighting plus a searchable
  language picker that reads and writes the fence's info string.
  (`CodeBlockLanguage.tsx`)
- [x] **Selection text styling** — floating toolbar: bold, italic,
  strikethrough, code, link, and turn into heading. (`SelectionToolbar.tsx`)
- [x] **Outline** — headings in the right pane's Outline tab; a click jumps to
  the section. (`RightPanel.tsx`)
- [x] **Inserting images** — pick from the slash menu, paste or drop; the file is
  copied beside the note and a relative `![]()` inserted. (`imagePaste.ts`)
- [x] **External file-change watching** — native watcher, rescan on outside
  edits, our own saves ignored. (`src-tauri/src/lib.rs`, `useStore.ts`)
