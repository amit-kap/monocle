# Monocle: backlog
What is left to do. The format and the rules are in `~/Personal/Projects/_process/develop.md`.

## Inbox

## Open items
Key: **N** next build, **I** open issues (smallest first), **F** feature requests, medium (ordered by effort, smallest first). `(area)` is the code the work lands in. Types: `bug`, `ux`, `feat`, `chore`.

### Next build
- [ ] **N1** `feat` Build full settings modal
  Settings modal. The next build (noted 2026-11-22, after v0.6.0). `SettingsModal.tsx` has two sections today, Files and Appearance; build it out into the full settings modal. Scope to agree with Amit first. (app)

### Open issues
- [ ] **I3** `ux` Placeholder for images that fail
  Show a proper placeholder when an image fails to load. Needs an `error` listener on the image node; CSS can't detect it. (editor)
- [ ] **I1** `chore` Hand-check untested tab behaviors
  Tabs: hand-check the untested paths. `⌘`-click in the tree, scroll and selection restore on tab switch, `⌘⇧[ ]` and `⌘1–9`, middle-click close, tabs reopening after a relaunch. Covered by tests, not yet tried in the app. (app)
- [ ] **I4** `chore` Hand-check block drag and column resize
  Drag blocks with a real pointer and try the column-resize gesture. Covered only indirectly by unit tests. (editor)
- [ ] **I5** `chore` Custom app icon
  Optional: replace the default Tauri icon set that ships. (app)

### Feature requests: medium
- [ ] **V1** `feat` Show version and build in the app
  Show "Monocle 0.8 (build N)" in its About box and Settings. The version is `MAJOR.MINOR` from `concept.md` (manifests get `MAJOR.MINOR.0`); the build number is `git rev-list --count main`, computed at build time and never stored (`_process/develop.md`, Version).
- [ ] **F2** `feat` Recent files and tokens in ⌘P
  Only if wanted: `⌘P` lists recent files when its query is empty, and shows tokens next to results. (app)
- [ ] **F3** `feat` Suggest Places from Spotlight
  Suggest Places from Spotlight. (app)
- [ ] **F1** `feat` Collapsible headings and list items
  Collapsible items. Fold a block's children away: a toggle beside headings and list items that have nested content, folded state remembered per note. Markdown has nowhere to keep that state, so it lives outside the file (per-note UI state) or in an HTML comment. (editor)

## In progress

## Needs input

## Parked
- **P1** `feat` Windows and Linux builds. Blocked or out of scope: a platform port plus CI.
- **P2** `feat` Databases, kanban, embeds. Out of scope: outside a markdown editor's model (tables are supported, and anything richer would break round-trip fidelity).
- **P3** `feat` Word autocomplete suggestions. Parked by Amit 2026-12-08: IntelliSense-style suggestions as you type, from the words in the note and folder.
- **P4** `feat` Wiki links and backlinks. Parked by Amit 2026-12-08: `[[links]]` need a new node, its markdown round-trip, a note index and a backlinks view.
- **P5** `feat` Multiple windows. Parked by Amit 2026-12-08: tabs cover most of it; the store is one module-level instance, so this starts with per-window state.

## Milestones
- **M1** What has to be true to call Monocle 1.0? OPEN for Amit (prd Open). Not planned until he decides.
