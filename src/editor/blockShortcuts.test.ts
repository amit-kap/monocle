import { beforeEach, describe, expect, it, vi } from "vitest";
import { AllSelection, NodeSelection } from "@tiptap/pm/state";
import { toMarkdown } from "../lib/markdown";
import { computeFoldables, foldedKeys, toggleFold } from "./extensions/Folding";
import { makeTestEditor, onDisk } from "./testEditor";

// The keymaps read the platform as they load: as on a Mac, ⌘ is "Mod".
vi.hoisted(() => Object.defineProperty(navigator, "platform", { value: "MacIntel" }));

type TestEditor = ReturnType<typeof makeTestEditor>;

beforeEach(() => localStorage.clear());

/** Position of `offset` in the first textblock reading `text` (its end by default). */
function at(editor: TestEditor, text: string, offset = text.length): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.isTextblock && node.textContent === text) found = pos + 1 + offset;
  });
  if (found < 0) throw new Error(`no line ${text}`);
  return found;
}

function open(markdown: string, line?: string, offset?: number): TestEditor {
  const editor = makeTestEditor(markdown);
  if (line !== undefined) editor.commands.setTextSelection(at(editor, line, offset));
  return editor;
}

function select(editor: TestEditor, from: string, to: string): void {
  editor.commands.setTextSelection({ from: at(editor, from, 1), to: at(editor, to, 1) });
}

function press(editor: TestEditor, init: KeyboardEventInit): boolean {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  editor.view.dom.dispatchEvent(event);
  return event.defaultPrevented;
}

const duplicate = (e: TestEditor) => press(e, { key: "d", code: "KeyD", metaKey: true });
const up = (e: TestEditor) => press(e, { key: "ArrowUp", metaKey: true, shiftKey: true });
const down = (e: TestEditor) => press(e, { key: "ArrowDown", metaKey: true, shiftKey: true });
const tick = (e: TestEditor) => press(e, { key: "Enter", metaKey: true });
const selectAll = (e: TestEditor) => press(e, { key: "a", code: "KeyA", metaKey: true });

/** The caret's line and offset in it. */
function caret(editor: TestEditor): [string, number] {
  const { $head } = editor.state.selection;
  return [$head.parent.textContent, $head.parentOffset];
}

const selected = (e: TestEditor) =>
  e.state.doc.textBetween(e.state.selection.from, e.state.selection.to, "|");

const md = (e: TestEditor) => toMarkdown(e);

/** One shortcut, one undo step, even straight after typing. */
function undoes(markdown: string, line: string, run: (e: TestEditor) => unknown): void {
  const editor = open(markdown, line);
  editor.commands.insertContent("!");
  const typed = md(editor);
  run(editor);
  expect(md(editor)).not.toBe(typed);
  editor.commands.undo();
  expect(md(editor)).toBe(typed);
}

describe("⌘D", () => {
  it("duplicates the block below, the caret in the copy at the same offset", () => {
    const editor = open("one\n\ntwo\n", "one", 2);
    expect(duplicate(editor)).toBe(true);
    expect(md(editor)).toBe(onDisk("one\n\none\n\ntwo"));
    expect(caret(editor)).toEqual(["one", 2]);
    expect(editor.state.selection.head).toBeGreaterThan(at(editor, "one", 2));
  });

  it("copies a list item with its children", () => {
    const editor = open("- a\n  - b\n- c\n", "a");
    duplicate(editor);
    expect(md(editor)).toBe(onDisk("- a\n  - b\n- a\n  - b\n- c"));
  });

  it("copies every block the selection touches", () => {
    const editor = open("one\n\ntwo\n\nthree\n");
    select(editor, "one", "two");
    duplicate(editor);
    expect(md(editor)).toBe(onDisk("one\n\ntwo\n\none\n\ntwo\n\nthree"));
    expect(selected(editor)).toBe("ne|t");
  });

  it("leaves out a block the selection only reaches the start of", () => {
    const editor = open("one\n\ntwo\n");
    editor.commands.setTextSelection({ from: at(editor, "one", 0), to: at(editor, "two", 0) });
    duplicate(editor);
    expect(md(editor)).toBe(onDisk("one\n\none\n\ntwo"));
  });

  it("copies a folded heading with its section, folds and all", () => {
    const editor = open("# A\n\nbody\n\n# B\n");
    toggleFold(editor.view, "h1|A|0");
    editor.commands.setTextSelection(at(editor, "A"));
    duplicate(editor);
    expect(md(editor)).toBe(onDisk("# A\n\nbody\n\n# A\n\nbody\n\n# B"));
    expect(foldedKeys(editor.state)).toEqual(["h1|A|0", "h1|A|1"]);
    expect(caret(editor)).toEqual(["A", 1]);
  });

  it("copies a whole table", () => {
    const table = "| h |\n| --- |\n| c |";
    const editor = open(`${table}\n\nend\n`, "c");
    duplicate(editor);
    expect(md(editor)).toBe(onDisk(`${table}\n\n${table}\n\nend`));
    expect(caret(editor)).toEqual(["c", 1]);
  });

  it("is one undo step", () => undoes("one\n\ntwo\n", "one", duplicate));
});

describe("⌘⇧↑ and ⌘⇧↓", () => {
  it("move the block, the caret with it", () => {
    const editor = open("one\n\ntwo\n", "two", 1);
    expect(up(editor)).toBe(true);
    expect(md(editor)).toBe(onDisk("two\n\none"));
    expect(caret(editor)).toEqual(["two", 1]);
    expect(down(editor)).toBe(true);
    expect(md(editor)).toBe(onDisk("one\n\ntwo"));
    expect(caret(editor)).toEqual(["two", 1]);
  });

  it("move a list item with its children, and stop at the list's edge", () => {
    const editor = open("- a\n- b\n  - c\n", "b");
    up(editor);
    expect(md(editor)).toBe(onDisk("- b\n  - c\n- a"));
    expect(up(editor)).toBe(true);
    expect(md(editor)).toBe(onDisk("- b\n  - c\n- a"));
    editor.commands.setTextSelection(at(editor, "c"));
    up(editor);
    down(editor);
    expect(md(editor)).toBe(onDisk("- b\n  - c\n- a"));
    expect(caret(editor)).toEqual(["c", 1]);
  });

  it("move every selected item together, keeping the selection", () => {
    const editor = open("- a1\n- b1\n- c1\n");
    select(editor, "b1", "c1");
    up(editor);
    expect(md(editor)).toBe(onDisk("- b1\n- c1\n- a1"));
    expect(selected(editor)).toBe("1|c");
    down(editor);
    expect(md(editor)).toBe(onDisk("- a1\n- b1\n- c1"));
  });

  const SECTIONS = "intro\n\n# A\n\nbody\n\n# B\n\ntail\n";

  function withFoldedA(line: string): TestEditor {
    const editor = open(SECTIONS);
    toggleFold(editor.view, "h1|A|0");
    editor.commands.setTextSelection(at(editor, line));
    return editor;
  }

  it("jump a paragraph over a whole folded section, both ways", () => {
    const editor = withFoldedA("intro");
    down(editor);
    expect(md(editor)).toBe(onDisk("# A\n\nbody\n\nintro\n\n# B\n\ntail"));
    expect(caret(editor)).toEqual(["intro", 5]);
    // It is now part of A's section, so A opens rather than hide the caret.
    expect(foldedKeys(editor.state)).toEqual([]);
    const back = withFoldedA("B");
    up(back);
    expect(md(back)).toBe(onDisk("intro\n\n# B\n\n# A\n\nbody\n\ntail"));
  });

  it("move a folded heading with its section, still folded", () => {
    const editor = open("# Z\n\n# A\n\nbody\n", "A");
    toggleFold(editor.view, "h1|A|0");
    up(editor);
    expect(md(editor)).toBe(onDisk("# A\n\nbody\n\n# Z"));
    expect(foldedKeys(editor.state)).toEqual(["h1|A|0"]);
    expect(caret(editor)).toEqual(["A", 1]);
  });

  it("open a folded section that a move would put a visible block under", () => {
    const editor = open("text\n\n## A\n\nhidden\n", "A");
    toggleFold(editor.view, computeFoldables(editor.state.doc)[0].key);
    up(editor);
    expect(md(editor)).toBe(onDisk("## A\n\nhidden\n\ntext"));
    expect(foldedKeys(editor.state)).toEqual([]);
    editor.commands.undo();
    expect(md(editor)).toBe(onDisk("text\n\n## A\n\nhidden"));
  });

  it("swap two folded sections and keep the note's last line at the end", () => {
    const editor = open("# A\n\none\n\n# B\n\n- two\n");
    toggleFold(editor.view, "h1|A|0");
    toggleFold(editor.view, "h1|B|0");
    editor.commands.setTextSelection(at(editor, "B"));
    up(editor);
    expect(md(editor)).toBe(onDisk("# B\n\n- two\n\n# A\n\none"));
    expect(foldedKeys(editor.state)).toEqual(["h1|B|0", "h1|A|0"]);
    down(editor);
    expect(md(editor)).toBe(onDisk("# A\n\none\n\n# B\n\n- two"));
    expect(foldedKeys(editor.state)).toEqual(["h1|A|0", "h1|B|0"]);
    expect(editor.state.doc.lastChild?.type.name).toBe("paragraph");
  });

  it("move a whole table from any cell", () => {
    const table = "| h |\n| --- |\n| c |";
    const editor = open(`one\n\n${table}\n`, "c");
    up(editor);
    expect(md(editor)).toBe(onDisk(`${table}\n\none`));
    expect(caret(editor)).toEqual(["c", 1]);
  });

  it("move a selected divider and keep it selected", () => {
    const editor = open("one\n\n---\n");
    editor.commands.setNodeSelection(editor.state.doc.firstChild!.nodeSize);
    up(editor);
    expect(md(editor)).toBe(onDisk("---\n\none"));
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
  });

  it("are one undo step", () => {
    undoes("one\n\ntwo\n", "two", up);
    undoes("- a\n- b\n", "a", down);
  });

  it("swallow the keys even where nothing can move", () => {
    const editor = open("one\n", "one");
    expect(up(editor)).toBe(true);
    expect(selected(editor)).toBe("");
  });
});

describe("⌘Return on a task", () => {
  it("ticks and unticks it", () => {
    const editor = open("- [ ] one\n", "one");
    expect(tick(editor)).toBe(true);
    expect(md(editor)).toBe(onDisk("- [x] one"));
    tick(editor);
    expect(md(editor)).toBe(onDisk("- [ ] one"));
  });

  it("ticks rather than folds a task with children", () => {
    const editor = open("- [ ] one\n  - [ ] kid\n", "one");
    tick(editor);
    expect(md(editor)).toBe(onDisk("- [x] one\n  - [ ] kid"));
    expect(foldedKeys(editor.state)).toEqual([]);
  });

  it("ticks all selected tasks, then unticks them all", () => {
    const editor = open("- [x] one\n- [ ] two\n- [ ] three\n");
    select(editor, "one", "two");
    tick(editor);
    expect(md(editor)).toBe(onDisk("- [x] one\n- [x] two\n- [ ] three"));
    tick(editor);
    expect(md(editor)).toBe(onDisk("- [ ] one\n- [ ] two\n- [ ] three"));
  });

  it("folds a plain item inside a task's list", () => {
    const editor = open("- [ ] one\n  - a\n    - b\n", "a");
    tick(editor);
    expect(foldedKeys(editor.state)).toHaveLength(1);
    expect(md(editor)).toContain("- [ ] one");
  });

  it("is one undo step", () => undoes("- [ ] one\n", "one", tick));
});

describe("⌘A", () => {
  it("selects the line first, then the note", () => {
    const editor = open("one\n\ntwo\n", "two", 1);
    expect(selectAll(editor)).toBe(true);
    expect(selected(editor)).toBe("two");
    selectAll(editor);
    expect(editor.state.selection).toBeInstanceOf(AllSelection);
    selectAll(editor);
    expect(editor.state.selection).toBeInstanceOf(AllSelection);
  });

  it.each([
    ["a table cell", "| h |\n| --- |\n| cell |\n", "cell", "cell"],
    ["a code block", "```\nx = 1\ny = 2\n```\n", "x = 1\ny = 2", "x = 1\ny = 2"],
    ["a list item", "- a\n  - kid\n", "a", "a"],
  ])("selects the text of %s first", (_name, markdown, line, text) => {
    const editor = open(markdown, line, 0);
    selectAll(editor);
    expect(selected(editor)).toBe(text);
  });

  it("goes straight to the note from an empty block or across blocks", () => {
    const empty = open("one\n\ntwo\n", "one");
    empty.commands.splitBlock();
    selectAll(empty);
    expect(empty.state.selection).toBeInstanceOf(AllSelection);
    const across = open("one\n\ntwo\n");
    select(across, "one", "two");
    selectAll(across);
    expect(across.state.selection).toBeInstanceOf(AllSelection);
  });
});

describe("the other ⌘ keys", () => {
  it("leave ⌘B as it was", () => {
    const editor = open("one\n");
    editor.commands.setTextSelection({ from: 1, to: 4 });
    press(editor, { key: "b", code: "KeyB", metaKey: true });
    expect(md(editor)).toBe(onDisk("**one**"));
    expect(computeFoldables(editor.state.doc)).toEqual([]);
  });
});
