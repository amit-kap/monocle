# Monocle: backlog
What is left to do. The format and the rules are in `~/Personal/Projects/_process/develop.md`.

## Inbox
- (from plan.md) Suggest Places from Spotlight.
- (from plan.md) Show a proper placeholder when an image fails to load (needs an `error` listener on the image node; CSS can't detect it).
- (from plan.md) Hand-check dragging blocks with a real pointer and the column-resize gesture (covered only indirectly by unit tests).
- (from plan.md) Optional custom app icon (the default Tauri icon set ships).
- (from brief-gap-plan.md) Only if wanted: `⌘P` lists recent files when empty, and shows tokens next to results.

## Open items

- [ ] **V1** `feat` Show version and build in the app
  Show "Monocle 0.8 (build N)" in its About box and Settings. The version is `MAJOR.MINOR` from `concept.md` (manifests get `MAJOR.MINOR.0`); the build number is `git rev-list --count main`, computed at build time and never stored (`_process/develop.md`, Version).
Key: **N** next build, **I** open issues (smallest first), **F** feature requests, medium, **L** feature requests, large (ordered by effort, smallest first). `(area)` is the code the work lands in. Types: `bug`, `ux`, `feat`, `chore`.

### Next build
- [ ] **N1** `feat` Build full settings modal
  Settings modal. The next build (noted 2026-11-22, after v0.6.0). `SettingsModal.tsx` has two sections today, Files and Appearance; build it out into the full settings modal. Scope to agree with Amit first. (app)

### Open issues
- [ ] **I1** `chore` Hand-check untested tab behaviors
  Tabs: hand-check the untested paths. `⌘`-click in the tree, scroll and selection restore on tab switch, `⌘⇧[ ]` and `⌘1–9`, middle-click close, tabs reopening after a relaunch. Covered by tests, not yet tried in the app. (app)

### Feature requests: medium
- [ ] **F1** `feat` Collapsible headings and list items
  Collapsible items. Fold a block's children away: a toggle beside headings and list items that have nested content, folded state remembered per note. Markdown has nowhere to keep that state, so it lives outside the file (per-note UI state) or in an HTML comment. (editor)

### Feature requests: large
- [ ] **L1** `feat` Word autocomplete suggestions
  Word autocomplete. IntelliSense-style suggestions as you type, from the words already in the note and folder. (editor)
- [ ] **L2** `feat` Wiki links and backlinks
  Wiki-style `[[links]]` and backlinks. A new node, markdown round-trip for it, a note index, and a backlinks view. (editor)
- [ ] **L3** `feat` Support multiple windows
  Multiple windows. The store is one module-level instance, so this starts with per-window state. (app)

## In progress

## Needs input

## Parked
- **P1** `feat` Windows and Linux builds. Blocked or out of scope: a platform port plus CI.
- **P2** `feat` Databases, kanban, embeds. Out of scope: outside a markdown editor's model (tables are supported, and anything richer would break round-trip fidelity).

## Milestones
- **M1** What has to be true to call Monocle 1.0? OPEN for Amit (prd Open). Not planned until he decides.
