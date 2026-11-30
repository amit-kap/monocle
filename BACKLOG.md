# Monocle — Backlog

Tracks known issues, limitations, and deferred work. Add new items here as they
come up. Keep entries short: `- [ ] **Title** — what/why. (area)`.
Tick items when they ship and move them to **Done**; clear that section at the
next cleanup. Git history is the record, and `plan.md` holds the reasoning
behind the decisions.

## Open issues

Ordered smallest first.

- [ ] **Code block shows a box around every line** — the inline-code style
  (`.tiptap code`, `box-shadow` inset ring and `border-radius`) leaks into code
  blocks: `.tiptap pre code` resets `background` and `padding` but not
  `box-shadow` or `border-radius`, so the inline `<code>` draws a ring around
  each wrapped line. Fix: add `box-shadow: none; border-radius: 0;` to
  `.tiptap pre code`. See [screenshot](assets/image-1796024022113.png).
  (`src/styles.css` ~line 394)
- [ ] **Right pane tab order: Outline, Changes, Context** — reorder
  `RIGHT_TABS`; the tab bar maps over it. (`src/types.ts:43`)
- [ ] **Changes tab: count on the tab** — label reads `Changes (6)`, the number
  of changed hunks in the active note; plain `Changes` when there are none.
  (`TAB_LABEL` in `src/components/RightPanel.tsx`)
- [ ] **Changes tab: fixed header and footer** — keep the summary text ("Edited
  outside the app…") pinned above the scroll and the Keep all / Revert all
  buttons pinned below it; only the diff scrolls. (`ChangesTab`,
  `src/components/RightPanel.tsx`)
- [ ] **Changes tab: per-change keep / revert, collapsible** — split the diff into
  hunks (`changedHunks` in `src/lib/diff.ts`), each a collapsible row with its
  own Keep / Revert, so the user picks what stays. Needs a store action that
  applies a single hunk; `src/lib/patch.ts` already merges hunks by position.
  (`RightPanel.tsx`, `useStore.ts`)
- [ ] **Center note view shows no scrollbar** — the note scrolls, but no
  scrollbar appears, even while scrolling. The "quiet chrome" rules make every
  scrollbar thumb transparent until the pointer hovers the scrolling element
  (`src/styles.css` ~line 1541); in `.editor-scroll` (`EditorPane.tsx:471`) that
  hover doesn't seem to reach. Fix: show the thumb on the editor while
  scrolling and on hover, at least. (`styles.css`, `EditorPane.tsx`)
- [ ] **Tabs: open each file in its own tab** — a tab strip in the top bar, one
  tab per open note, ⌘W to close. Same groundwork as *Multiple windows / tabs*
  below: the store holds one active note today, so this starts with a list of
  open notes and per-tab editor state (buffer, scroll, selection). (app)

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
- [ ] **Multiple windows / tabs** — the store is one module-level instance, so this
  starts with per-window state. In-window tabs are tracked under Open issues.
  (app)

### Blocked, or out of scope

- [ ] Windows / Linux builds — a platform port plus CI.
- [ ] Databases, kanban, embeds. — outside a markdown editor's model (tables are
  supported, and anything richer would break round-trip fidelity).

## Done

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
