## Inbox

- **T109** `ux` **Fold arrow next to the line it folds**

  Hovering a nested list line shows an arrow for every level above it, up to three at once, each about 80px left of its bullet, so it is hard to tell which one folds what. To reproduce: hover the third level of a nested list. There is also no fold shortcut. Notion shows one arrow, right beside the toggle's text, and folds with `⌘Return`, or everything with `⌘⌥T`.

  Done when: hover shows only the arrow of the line under the pointer, beside its bullet or number, folded lines keep theirs, `⌘Return` folds and unfolds the current line, one shortcut folds or unfolds everything, and the block handle still fits.

- **T110** `feat` **Pasted Markdown becomes formatting**

  Pasting Markdown text keeps the signs instead of the format: `# Title`, `- a`, `- [ ] one`, code fences and tables arrive as literal text and are saved with backslashes (`\# Title`). Bold and links inside a line do convert. To reproduce: copy a few lines of a README as plain text and paste them into an empty note. Agents and terminals give plain Markdown, so this comes up often. Notion turns it into blocks.

  Done when: pasted headings, lists, tasks, quotes, code fences and tables become those blocks, also inside a list, plain sentences paste as before, a paste into code stays literal, `⌘⇧V` pastes the text as is, and one undo removes the paste.

- **T112** `feat` **Open, edit and remove links in place**

  With the caret in a link, nothing shows where it goes, and changing or removing it means selecting the text first. `⌘K` does nothing. Links to other notes (`[x](./other.md)`) and to headings (`#h`) do nothing when clicked, while wiki links open. Text typed at the end of a link always joins it (`[x](…)` then ` more` gives `[x more](…)`). Notion shows the address on hover with copy and edit, and adds a link with `⌘K`.

  Done when: hovering or entering a link shows its address with open, copy, edit and remove, `⌘K` adds or edits a link, a click on a relative link opens the note and on a heading link scrolls to it, and a space typed at the end of a link leaves it.

- **T113** `ux` **Faster typing in long notes**

  Measured on 2026-12-23 in the development build in a browser, on a note of 81 KB and 4,100 lines: opening takes 224 to 238 ms (a small note 37 ms), one keystroke 14.5 ms (22 ms at the slow end), one caret move 8.9 ms, and folding 58 ms. About half of the keystroke and caret time is rebuilding every fold arrow. After typing stops there are three pauses of 89 to 135 ms, when the panel, the source text and the save each catch up, and a key pressed then waits. To reproduce: generate 300 sections with nested lists and type in the middle.

  Done when: on the same note a keystroke takes under 8 ms and a caret move under 3 ms, no pause after typing is over 50 ms, opening is no slower, and the before and after times come from the built app.

- **T114** `feat` **Notion's block shortcuts**

  Blocks can be duplicated and moved only from the block menu or by dragging. Notion has `⌘D` to duplicate, `⌘⇧↑` and `⌘⇧↓` to move, `⌘Return` to tick a task, and `⌘A` to select the block first and the whole note second. None of these work in Monocle today.

  Done when: these shortcuts work on any block and on nested list items, a folded section moves whole, each is one undo, and the menus show them.

- **T115** `bug` **Small typing slips**

  Four things typed in the editor do not do what they should. `- [ ] ` makes a task inside a bullet (`- - [ ] t`). `1) ` is saved as `1.`. Tab in a code block jumps to the block handle instead of indenting. Backspace at the start of a heading joins it to the line above, while Notion first turns it into text.

  Done when: `- [ ] ` and `- [x] ` make a plain task, `1) ` keeps its bracket, Tab and `⇧Tab` indent and outdent code, Backspace at the start of a heading makes it text first, and tests cover all four.

- **T116** `bug` **Copied lists keep their bullets as text**

  Copying from the editor into a plain text field or a terminal drops all formatting signs and adds blank lines: a two-level list arrives as `a`, five blank lines, `b`. Pasting back into Monocle works, because it uses the rich copy.

  Done when: the plain text of a copy is the Markdown of the selection, part of one line copies as just its words, and pasting into rich text apps still works.

- **T117** `bug` **Added lines readable in dark mode**

  Added lines in Changes use a fixed dark green (`#2f6b3a` in `RightPanel.tsx`) in both themes, so they are hard to read in dark mode. The theme already has a lighter green for this, `--diff-add`.

  Done when: added lines use `--diff-add`, their contrast is 4.5:1 or more in both themes, and light mode looks the same.

---

## Open items

- **T106** `bug` **Return in a table cell destroys the table**

  Pressing Return in a table cell, or pasting text with several lines into one, saves the whole table as plain text (`a | b` lines with no `| --- |` row), so the table is gone when the note is next opened. Autosave writes it within a second or so. To reproduce: open a note with a table, click in a cell, press Return, type a word, and look at the Markdown source. In Notion a cell takes several lines and stays a cell.

  Done when: Return and a several-line paste in a cell keep the lines inside it as `<br>`, header cells included, no edit inside a cell can save a table without its `| --- |` row, and tests cover both.

- **T107** `bug` **Turning text into code deletes links and images**

  `⌘⌥C` on a paragraph with a wiki link, an image or a footnote mark deletes them without a word: `see [[Note]] here` becomes a code block holding `see  here`. The block menu already refuses this conversion, but the shortcut does not.

  Done when: every way of making a code block keeps a wiki link, image or footnote as its Markdown text or refuses the change, and a test covers each of the three.

- **T108** `bug` **Keep folds in place while editing**

  A folded line unfolds as soon as it is edited, because a fold is remembered by the line's text. To reproduce: fold `- one` with a nested `- kid`, then type a letter in `one`; headings do the same. Return at the end of the folded line is worse: the new line lands above the hidden items and takes them over (`- one`, `- new`, then `- kid` under `new`). Two lines with the same text can also swap folds when one is renamed or deleted. In Notion a closed toggle stays closed while its title is edited, and Return adds a new line after it.

  Done when: a folded heading or list item stays folded while its text is edited, moved, or undone, Return at its end adds a line after the hidden part, lines with the same text never swap folds, and folds still come back after a restart.

- **T111** `bug` **Pasted file names stay text**

  Pasting text with a file name in it turns the name into a web link: `see AGENTS.md` is saved as `see [AGENTS.md](http://AGENTS.md)`, and `docs/prd.md` links only its second half. Pasting `AGENTS.md` over selected text links it to `http://AGENTS.md`, and pasting `./other.md` over it replaces the text.

  Done when: only text that starts with `http://`, `https://` or `mailto:`, or is an email address, becomes a link on paste, a pasted relative path to a note over selected text makes a relative link, and a web address over selected text still links it.

---

## Needs input

---

## Parked

- **T2** `feat` **Windows and Linux builds**

  (was P1) Blocked or out of scope: a platform port plus CI.

  Done when: Monocle builds and opens a real folder on Windows and on Linux.

- **T3** `feat` **Databases, kanban and embeds**

  (was P2) Out of scope: outside a markdown editor's model. Tables are supported, and anything richer would break round-trip fidelity.

  Done when: a database, a kanban board and an embed work in a note and the file still round-trips byte-identical.

- **T4** `feat` **Word autocomplete suggestions**

  (was P3) Parked by Amit 2026-12-08: IntelliSense-style suggestions as you type, from the words in the note and folder.

  Done when: typing a word shows suggestions taken from the note and its folder.

- **T6** `feat` **Support multiple windows**

  (was P5) Parked by Amit 2026-12-08: tabs cover most of it. The store is one module-level instance, so this starts with per-window state.

  Done when: two windows can be open on different notes at the same time.

- **T7** `feat` **Suggest Places from Spotlight**

  (was P6) Parked by Amit 2026-12-08: needs a new Rust command for the Spotlight query (AGENTS rule 8).

  Done when: the add-place dialog suggests folders found through Spotlight.

---
