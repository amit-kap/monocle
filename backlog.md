# Monocle: backlog
What is left to do. The format and the rules are in `~/Personal/Projects/_process/develop.md`.

## Inbox

## Open items
Key: **N** next build, **I** open issues (smallest first), **F** feature requests, medium (ordered by effort, smallest first). `(area)` is the code the work lands in. Types: `bug`, `ux`, `feat`, `chore`.

### Next build
- [ ] **N1** `feat` Build full settings modal
  Settings modal. The next build (noted 2026-11-22, after v0.6.0). `SettingsModal.tsx` has two sections today, Files and Appearance; build it out into the full settings modal. Scope to agree with Amit first. (app)

### Open issues

### Feature requests: medium

## In progress

## Needs input

## Parked
- **P1** `feat` Windows and Linux builds. Blocked or out of scope: a platform port plus CI.
- **P2** `feat` Databases, kanban, embeds. Out of scope: outside a markdown editor's model (tables are supported, and anything richer would break round-trip fidelity).
- **P3** `feat` Word autocomplete suggestions. Parked by Amit 2026-12-08: IntelliSense-style suggestions as you type, from the words in the note and folder.
- **P4** `feat` Wiki links and backlinks. Parked by Amit 2026-12-08: `[[links]]` need a new node, its markdown round-trip, a note index and a backlinks view.
- **P5** `feat` Multiple windows. Parked by Amit 2026-12-08: tabs cover most of it; the store is one module-level instance, so this starts with per-window state.
- **P6** `feat` Suggest Places from Spotlight. Parked by Amit 2026-12-08: needs a new Rust command for the Spotlight query (AGENTS rule 8).

## Milestones
- **M1** What has to be true to call Monocle 1.0? OPEN for Amit (prd Open). Not planned until he decides.
