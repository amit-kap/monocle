---
name: Monocle
status: develop
version: 1.0
open: 6
track: personal
platform: macos
interest: 
next: Pick the next milestone (Amit)
repo: https://github.com/amit-kap/monocle
updated: 2026-12-03
---

# Monocle

> A simple macOS markdown editor with a Notion-style block editor over plain .md files.

## About
Open any folder and edit its markdown files in a block editor, with a file tree, search (⌘P) and plain .md files on disk, so the notes stay usable by any other tool or agent. Built with Tauri v2, React, TypeScript, TipTap and Tailwind. See README.md for development and build steps, and backlog.md for what's next.

## Decisions
- 2026-10-29: Built the appearance popover from the Paper design — one titlebar button (sliders glyph) opening Theme / Page tint / Page width, replacing the standalone 3-way theme control. Page tint is app-wide (`monocle:pageTint`), and `contentWidth` moved from `EditorPane` local state into the store so the slider and the column's drag handles drive one value. The page is a full-bleed tinted band with a tint-aware hairline, and the deep tints get a darker faint/muted ink pair so text stays above 4.5:1. The slider is the previous panel design: bone pill, 1px border, 10px dark thumb, five ticks inside the track.
- 2026-10-29: Dropped the editor's save-status label to match the frames, which have no toast and put the popover where the label used to sit. Save failures still surface in the bottom-right error toast; there is now no visible "unsaved changes" indicator, since autosave closes that window in under a second.
- 2026-10-29: Rebuilt the window shell to the frame's layout: the sidebar runs to the top edge (traffic lights over it), each column carries its own top row, and the note's title moved out of a centred titlebar into a left-aligned 40px toolbar above the page. The sidebar's search/refresh/more moved up to the window row, leaving the root folder its own row. Toolbar height is 40px rather than the frame's 36, at Amit's request.
- 2026-10-30: The appearance panel disables Page tint and Page width while no note is open — they have nothing to act on — and leaves Theme live, since it dresses the window. Its enter/exit was also rebuilt so the open state is the resting style; a missed cue can now cost the motion but never the panel.
- 2026-11-05: Landing page (site/, monocle.amitkap.com) positioned as "a Markdown editor for your agents' files", the simplest way to keep track of agent files, "just a Markdown editor". AMIT SAYS: "a md editor for simple interaction with your agents ... Just a md editor - thats it". Hosting plan: GitHub Releases for the DMG, Cloudflare Pages for the site; Apple silicon only; signing undecided.
- 2026-11-22: Editor scope set for `feature/editor`. AMIT SAYS: all markdown features supported, the selection toolbar and block drag/change must work fully, and a demo folder to inspect. Chosen: GitHub markdown plus footnotes (no math, Mermaid or callouts), raw HTML kept but never rendered, and the slash menu offers every block type again (reverses the brief's cut to three).
- 2026-11-23: Delivery set. AMIT SAYS: "Unsigned for now". Tagged builds go to GitHub Releases via Actions (ad-hoc signed, Open Anyway on first launch); the site deploys from `main` on Cloudflare Pages to monocle.amitkap.com.
- 2026-12-03: Moved to the Projects develop flow: product, iterate phase, version 0.8.0. `plan.md` was split into `prd.md` (what Monocle does), `plan.md` (the build record to 0.8.0, frozen) and `decisions.md`; `brief-gap-plan.md` folded into them; `BACKLOG.md` became `backlog.md` (open items) and `changelog.md` (done items by release). Added `AGENTS.md` and `CLAUDE.md`.
- 2026-12-06: Version 0.8 (build 137): every develop item has a version and shows it with the build number (`_process/develop.md` section 6).
- 2026-12-08: Version 1.0. AMIT SAYS: "lets bump to v1.0 at last". M1 ends with the open backlog cleared (I2, V1, I3, F2, F1, N1, I1, I4); the prd's "what is 1.0" question is closed.
