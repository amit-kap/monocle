# Monocle: build plan
The record of how Monocle was built, up to 0.8.0. Frozen: later work is in `backlog.md` and `changelog.md`.

## Approach
Tauri v2 shell, React 19 + TypeScript + Vite UI, TipTap v3 block editor over plain `.md` files. In memory the source of truth is the TipTap document JSON; on disk it is markdown, serialized on save and parsed on load.

**Stack**
1. Shell: Tauri v2 (native WKWebView, ~15 MB app, low RAM, no bundled browser).
2. UI: React 19, TypeScript, Vite.
3. Editor: TipTap v3 (ProseMirror): block model, input rules, slash menus, undo, nesting. v3 not v2 because `tiptap-markdown` requires it.
4. Markdown I/O: `tiptap-markdown`, plus `markdown-it-footnote`.
5. State: Zustand. Styling: Tailwind CSS v4 (`@tailwindcss/vite`).
6. File access: `@tauri-apps/plugin-fs` and `plugin-dialog` from JS.
7. Rust surface: originally plugin registration only. The brief-gap plan added Rust for `write` (atomic), `trash`, `watch`, `save_asset`, `create_dir`; the tree scan is native too (`scan_tree`, `src-tauri/src/tree.rs`; home folder in ~0.45 s).

**Architecture (original)**
```
React (renderer)
  ├─ Sidebar        folder tree, create/rename/delete, search, active note
  ├─ EditorPane     TipTap instance, title, save status
  ├─ SlashMenu      suggestion popup for "/" commands
  └─ BlockHandles   hover gutter: drag-to-reorder, block menu
Zustand store (workspace path, file list, active doc, save status)
lib/fs.ts ── invoke ──▶ Tauri plugin-fs / plugin-dialog
lib/markdown.ts (serialize helper)
src-tauri/ (Rust)
```

**Project structure (original scaffold)**
- `src/`: `main.tsx`, `App.tsx`, `styles.css`, `types.ts`.
- `src/components/`: `Sidebar.tsx`, `EditorPane.tsx`, `SlashMenu.tsx`, `BlockHandles.tsx`.
- `src/editor/`: `slashItems.tsx`, `blockUtils.ts`, `extensions/SlashCommand.ts`.
- `src/lib/`: `fs.ts`, `markdown.ts`. `src/store/useStore.ts`.
- `src-tauri/`: `Cargo.toml`, `tauri.conf.json`, `capabilities/default.json`, `icons/`, `src/main.rs`, `src/lib.rs`.
- Added later: `src/editor/extensions.ts` (shared stack, so the editor pane and the fixtures cannot drift), `extensions/` (`Footnotes.ts`, `RawHtml.ts`, `MarkdownText.ts`, `CodeBlock.ts`), `lib/layout.ts`, `lib/treeNav.ts`, `lib/languages.ts`, `components/ResizeHandle.tsx`, `ModalHost`, `SettingsModal.tsx`, `TabStrip.tsx`, `PathLine.tsx`, `RightPanel.tsx`, `SelectionToolbar.tsx`, `diff.ts`, `demo/`, `site/`.

**Data model (original)**
```ts
type NoteFile = { name: string; path: string };
type SaveStatus = "idle" | "dirty" | "saving" | "saved" | "error";
type Store = {
  folder: string | null; notes: NoteFile[]; activePath: string | null;
  activeContent: string;   // raw markdown loaded from disk
  status: SaveStatus; error: string | null;
};
```
Since then the store gained `places` (`monocle:places`), `contentWidth`, tabs and page tint. See `decisions.md`.

**Dependencies**
- Tauri: `@tauri-apps/api`, `plugin-fs`, `plugin-dialog`, `plugin-opener`.
- TipTap: `react`, `starter-kit`, `pm`, `extensions`, `suggestion`, `text`, task-list, task-item, image, table (+ row, header, cell), code-block-lowlight.
- Other: `tiptap-markdown`, `markdown-it-footnote`, `lowlight`, `zustand`, `react`, `react-dom`, `lucide-react`, CodeMirror 6 (`@codemirror/commands`, `lang-markdown`, `language`, `state`, `view`).
- Dev: `typescript`, `vite`, `@vitejs/plugin-react`, `vitest`, `jsdom`, `tailwindcss`, `@tailwindcss/vite`, `@tauri-apps/cli`.

**Known limits at 0.8.0**
- Image asset scope is `$HOME/**` and `/Volumes/**` (Tauri v2 has no runtime scope API). Outside those, markdown round-trips but images don't display.
- A failed image load shows the browser's broken-image glyph; CSS can't detect it, so it needs an `error` listener on the image node.
- Blocks dragged with a real pointer and the column-resize gesture are covered only indirectly.

## Risks
1. Markdown to TipTap round-trip fidelity. Mitigation: fixtures in `markdownRoundTrip.test.ts` pin every node and mark and assert no visible word is lost; `demoFolder.test.ts` checks byte-identity. Raw HTML is kept and written back exactly, never rendered (the original row said "escaped by choice"; that changed, see `decisions.md` 19).
2. Drag-to-reorder block handles are custom ProseMirror work. Mitigation: isolated in `blockUtils.ts` and `BlockHandles.tsx`.
3. Rust first-build time. One-time cost; the UI hot-reloads without recompiling.
4. WKWebView (Safari engine) quirks. Tested in `tauri dev`; Chromium-only CSS avoided.
5. External file changes and file watching. Deferred at first; the `notify`-based watcher shipped later.
6. `dmg` bundling fails headlessly. Build with `CI=true` (skips the Finder AppleScript step).

## Milestones
**Work plan**
- [x] Phase 0, Prerequisites: Rust (`rustup`), `rustc -V`, `cargo -V`, Xcode CLT. Done when toolchain checks pass.
- [x] Phase 1, Scaffold: `npm create tauri-app` (React + TS + Vite), `npm run tauri dev` opens a window, identifier `com.monocle.app`, product name "Monocle", title and min size.
- [x] Phase 2, Design foundation and shell: CSS-variable tokens, layout (sidebar ~240px, editor column ~720px), light theme first, dark following the system.
- [x] Phase 3, Workspace and sidebar: open folder via dialog, persist last folder (localStorage), `.md`/`.markdown` list, create, rename, delete with confirm, `Untitled`, `Untitled 1` collision naming, empty states.
- [x] Phase 4, Editor core: StarterKit, TaskList + TaskItem, "Write something…" placeholder, Notion-like typography.
- [x] Phase 5, Markdown load/save: `tiptap-markdown` parse and serialize, explicit `⌘S`, dirty indicator, unsaved-changes guard, round-trip fixtures.
- [x] Phase 6, Notion affordances: input rules, filterable slash menu, hover gutter with drag, block menu (turn into, duplicate, move, delete).
- [x] Phase 7, Polish and shortcuts: `⌘N`, `⌘S`, `⌘P`, dark mode, window title, placeholder and focus-on-open.
- [x] Phase 8, Package and verify: default Tauri icon set, `npm run tauri build` gave `Monocle.app` (4.5 MB) and `.dmg` (2.2 MB), smoke-tested on a real folder. Optional custom icon not done (in `backlog.md` Inbox).

**Brief gap work** (closes gaps between the build and the Brief spec; compared 2026-11-11; one branch per milestone; about 23.5 days planned plus G8)
- [x] G0 Decisions (0.5 d): name, Mermaid, confirm the stack.
- [x] G1 Shell (2 d): three panes, top bar, status bar frame, toggles (`⌘\`, `⌥⌘\`), resize ranges (right 220–460, left 200–440).
- [x] G2 Root and tree (4 d): root, menu, sort, merged rows, menus, folder page, breadcrumb, persistence, hidden toggle.
- [x] G3 Editor and fidelity (4 d): source and split views, frontmatter, HTML passthrough, atomic write, Tests A and B.
- [x] G4 Editing (3 d): selection toolbar, slash menu, image paste, tables and tasks checked.
- [x] G5 Tokens and right panel (4 d): Outline, Checks, Context, status bar numbers.
- [x] G6 Changes (3 d): watch, dot, Changes tab, Keep and Revert.
- [x] G7 Remaining (3 d): Trash, New folder, copy menu, Settings modal (Files, Appearance), `F2`, `⌘⌫`.
- [x] G8 Ship: signing and notarization. The gap plan says blocked on Apple credentials; `BACKLOG.md` says done in CI since v0.7.0.
- Verified by `src/plan.test.tsx`, one test per plan item, run against the whole app. Pass criterion: spec sections 5 and 13 by hand, except 5.12 and scenarios 4, 8, 9.

**Other work before 0.8.0**
- [x] File tree step 1 of 3 (`feature/file-tree`): native scan, every folder listed.
- [x] File tree step 2 of 3: Places.
- [x] Editor complete (`feature/editor`): every GitHub element plus footnotes.
- [x] Merged PRs #1–#19, 2026-11-12 to 2026-12-02.

**Releases** (tags)
- [x] `v0.2.0` 2026-09-18
- [x] `v0.3.0` 2026-09-23
- [x] `v0.6.0` 2026-11-23
- [x] `v0.7.0` 2026-11-29
- [x] `v0.7.1` 2026-11-30
- [x] `v0.8.0` 2026-12-02 (tabs)

## Delivery
1. Build: `npm run tauri build -- --bundles app` gives `Monocle.app`. `CI=true npm run tauri build -- --bundles dmg` gives `Monocle_*.dmg`. Output: `src-tauri/target/release/bundle/`.
2. CI: `.github/workflows/release.yml` runs on a macOS Apple-silicon runner when a `v*` tag is pushed, runs the tests, and publishes `Monocle_<version>_aarch64.dmg` as a GitHub release.
3. Release steps: bump `version` in `package.json` (the app reads it from there; `Cargo.toml`'s version is not used for the bundle), commit, then `git tag v0.7.0 && git push origin v0.7.0` (example from the source).
4. Signing: Developer ID Application certificate (team `4QUY29X9NB`), notarized in CI. The certificate, Apple ID and app-specific password come from the `APPLE_*` repository secrets listed in `release.yml`. Local builds stay ad-hoc (`signingIdentity: "-"`) unless `APPLE_SIGNING_IDENTITY` is set.
5. Site: `site/` is static. Cloudflare Pages deploys it from `main` (output directory `site`, no build command) to `monocle.amitkap.com`; other branches get preview URLs. Download buttons read the latest release from the GitHub API and fall back to the releases page.
6. Distribution: Apple silicon only. Repo: `github.com/amit-kap/monocle`. Running costs: none stated.

## Review
1. Shipped by 0.8.0: Phases 0–8, the brief-gap work G0–G8, the tree with Places, the full markdown editor, tabs, right pane (Outline, Changes, Context), Settings modal, signed and notarized releases, landing site.
2. Actual use: OPEN for Amit.
3. Verification at 0.8.0: 422 tests (`npm test`, per `README.md`; an older line in the plan said 340). Image display and save-safety were confirmed by hand in 0.4.0. Dragging blocks with a real pointer is still covered only indirectly.
4. Decision: continue in iterate below 1.0 until Amit decides what 1.0 means (prd Open).
