# Monocle: changelog
Finished items, newest first. Agents add to it and search it; they never read it whole.

## Unreleased
- **Direct download link** `chore` The site's Download buttons link to `releases/latest/download/Monocle_aarch64.dmg`, a copy each release now uploads under a fixed name, so a GitHub API rate limit no longer sends visitors to the releases page. (`.github/workflows/release.yml`, `site/index.html`, `site/llms.txt`)

## 1.0.0 (2026-12-08)
- **M1** v1: Amit called 1.0 on 2026-12-08, once the open backlog was cleared.
- **Settings in the app menu** `ux` Monocle › Settings… (⌘,) opens Settings, so it can be found without knowing the shortcut.
- **N1** `feat` Build full settings modal: Settings gains an About section with the version and build, and GitHub and Releases links; scope agreed with Amit (About only). 66be745
- **I1** `chore` Hand-check untested tab behaviors: checked in the browser build on 2026-12-08; ⌘-click, scroll/caret/undo restore, ⌘1–9, ⌘⇧[ ], middle-click close and reopen after relaunch all work.
- **I4** `chore` Hand-check block drag and column resize: block drag with a real pointer, column drag and double-click reset all work (browser build, 2026-12-08).
- **I5** `chore` Custom app icon: already shipped (`src-tauri/icons/`, the monocle lens); entry closed 2026-12-08.
- **F1** `feat` Collapsible headings and list items: a chevron folds a heading's section or a list item's nested list; display only, remembered per note outside the file. 7625599
- **F2** `feat` Recent files and tokens in ⌘P: an empty ⌘P lists starred notes, then up to 10 recent ones; every note row shows its token estimate. 4556b94
- **I3** `ux` Placeholder for images that fail: an image that fails to load shows a quiet box with an image-off icon and its alt text or file name (full source on hover), display only. 9dc1053
- **V1** `feat` Show version and build in the app: Settings and the About box read "Monocle 0.8 (build N)", N being the commit count at build time. 0c1f21c
- **I2** `bug` Properties keep previous note's values: switching to a note with the same header layout no longer shows, or saves on blur, the previous note's property values. 9077f46
- **Landing page llms.txt and canonical** `chore` monocle.amitkap.com/llms.txt describes Monocle for agents, and the page declares its canonical URL. (`site/llms.txt`, `site/index.html`)
- **Landing page robots, sitemap and 404** `chore` `site/` has a real `robots.txt` (with the sitemap), `sitemap.xml` and a `404.html`, so Cloudflare Pages stops serving the home page for every path. (`site/robots.txt`, `site/sitemap.xml`, `site/404.html`)
- **Landing page analytics** `chore` Umami counts monocle.amitkap.com visits and clicks on Download, GitHub and Releases. (`site/index.html`)

## 0.8.0 (2026-12-02)
- **Tabs** `feat` A tab is a view: a tree click changes the selected tab, `+` or `⌘T` opens one, `⌘`-click opens in a new one, `⌘W` closes (the last closes the window); a note shows in one tab at most, each tab keeps its scroll, selection and undo, and tabs reopen on launch. (`TabStrip.tsx`, `PathLine.tsx`, `useStore.ts`, `src-tauri/src/menu.rs`)

## 0.7.1 (2026-11-30)
- Released 2026-11-30.

## 0.7.0 (2026-11-29)
- **Code signing and notarization** `chore` Developer ID signing and notarization in CI since this release. #11 (`.github/workflows/release.yml`)

## 0.6.0 (2026-11-23)
- Released 2026-11-23.

## 0.3.0 (2026-09-23)
- Released 2026-09-23.

## 0.2.0 (2026-09-18)
- Released 2026-09-18.

## Before 0.8.0 (version not recorded)
- **Landing page demo shows tabs** `ux` The Live UI has the tab row and the path line, and behaves like the app. (`site/demo.js`, `site/demo.css`)
- **Code block box around every line** `bug` `.tiptap pre code` now clears the inline-code ring and radius. (`styles.css`)
- **Right pane tab order** `ux` Outline, Changes, Context. (`types.ts`)
- **Changes tab count** `ux` The tab reads `Changes (n)`, n = hunks. (`RightPanel.tsx`)
- **Changes tab fixed header and footer** `ux` Summary and Keep all / Revert all stay pinned; only the hunks scroll. (`RightPanel.tsx`)
- **Changes tab per-change keep / revert** `feat` Collapsible, via `groupHunks` and `mergeHunks` in `diff.ts` and `keepHunk` / `revertHunk` in the store; hidden while the editor has unsaved edits, Keep all / Revert all still work. (`diff.ts`, `useStore.ts`)
- **Center note view scrollbar** `ux` The editor sets `is-hovered` / `is-scrolling` classes that show the thumb. (`EditorPane.tsx`, `styles.css`)
- **Notion-style code blocks** `feat` Syntax highlighting plus a searchable language picker that reads and writes the fence's info string. (`CodeBlockLanguage.tsx`)
- **Selection text styling** `feat` Floating toolbar: bold, italic, strikethrough, code, link, turn into heading. (`SelectionToolbar.tsx`)
- **Outline** `feat` Headings in the right pane's Outline tab; a click jumps to the section. (`RightPanel.tsx`)
- **Inserting images** `feat` Pick from the slash menu, paste or drop; the file is copied beside the note and a relative `![]()` inserted. (`imagePaste.ts`)
- **External file-change watching** `feat` Native watcher, rescan on outside edits, our own saves ignored. (`src-tauri/src/lib.rs`, `useStore.ts`)
- **Brief gap work G0 to G7** `feat` Three-pane shell, root and tree, source and split views, editing, tokens and right panel, Changes, trash, New folder, copy menu, Settings modal; built on `feature/ui-improvements`, one test per item in `src/plan.test.tsx`. (`brief-gap-plan.md`)
- **File tree steps 1 and 2** `feat` Native tree scan with every folder listed, then Places replacing the single root. (`src-tauri/src/tree.rs`, `feature/file-tree`)
- **Editor complete** `feat` Every GitHub markdown element plus footnotes loads, edits and saves; `demo/` and `demoFolder.test.ts` added. (`extensions/Footnotes.ts`, `feature/editor`)
