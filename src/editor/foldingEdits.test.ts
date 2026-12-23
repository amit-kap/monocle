import { beforeEach, describe, expect, it, vi } from "vitest";
import { toMarkdown } from "../lib/markdown";
import { FOLDS_KEY, moveFolds, readFolds } from "../lib/folds";
import { computeFoldables, foldedKeys, revealHeading, setFoldPath, toggleFold } from "./extensions/Folding";
import { loadDocument } from "./loadDocument";
import { makeTestEditor, onDisk } from "./testEditor";
import { deleteBlock, duplicateBlock, moveBlockTo, moveSibling, turnIntoBlock } from "./blockUtils";

// No React view is mounted here, so stand in for the slash menu's component.
const menuKeys = vi.hoisted(() => [] as string[]);
vi.mock("@tiptap/react", async (original) => ({
  ...(await original<typeof import("@tiptap/react")>()),
  ReactRenderer: class {
    element = document.createElement("div");
    ref = { onKeyDown: (event: KeyboardEvent) => menuKeys.push(event.key) > 0 };
    updateProps() {}
    destroy() {}
  },
}));

type TestEditor = ReturnType<typeof makeTestEditor>;

const LIST = "- one\n  - kid\n- two\n";
const SECTIONS = "# A\n\nbody\n\n# B\n\ntail\n";

beforeEach(() => localStorage.clear());

function blockOf(editor: TestEditor, key: string) {
  const found = computeFoldables(editor.state.doc).find((f) => f.key === key);
  if (!found) throw new Error(`no foldable ${key}`);
  return found;
}

function folded(markdown: string, ...keys: string[]): TestEditor {
  const editor = makeTestEditor(markdown);
  for (const key of keys) toggleFold(editor.view, key);
  return editor;
}

/** Put the caret at `offset` of the block's own line; the line's end by default. */
function caret(editor: TestEditor, key: string, offset?: number): void {
  const { lineEnd } = blockOf(editor, key);
  const start = editor.state.doc.resolve(lineEnd).start();
  editor.commands.setTextSelection(offset === undefined ? lineEnd : start + offset);
}

function press(editor: TestEditor, key: string, shiftKey = false): void {
  const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
  editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, event));
}

function type(editor: TestEditor, text: string): void {
  editor.view.dispatch(editor.state.tr.insertText(text));
}

function hidden(editor: TestEditor): string[] {
  return [...editor.view.dom.querySelectorAll(".fold-hidden")].map((el) =>
    [...el.querySelectorAll("p")].map((p) => p.textContent).join() || (el.textContent ?? "").trim(),
  );
}

describe("editing a folded line", () => {
  it.each([
    ["list item", LIST, "l|one|0", ["kid"]],
    ["heading", SECTIONS, "h1|A|0", ["body"]],
  ])("typing, deleting and formatting keep a %s folded", (_name, md, key, inside) => {
    const editor = folded(md, key);
    caret(editor, key);
    type(editor, "xy");
    expect(hidden(editor)).toEqual(inside);
    const head = editor.state.selection.head;
    editor.commands.deleteRange({ from: head - 1, to: head });
    editor.commands.setTextSelection({ from: head - 2, to: head - 1 });
    editor.commands.toggleBold();
    expect(hidden(editor)).toEqual(inside);
  });

  it("typing at the start and retyping the whole line keep it folded", () => {
    const editor = folded(LIST, "l|one|0");
    caret(editor, "l|one|0", 0);
    type(editor, "a ");
    const { lineEnd } = blockOf(editor, "l|a one|0");
    editor.commands.setTextSelection({ from: lineEnd - 5, to: lineEnd });
    type(editor, "new");
    expect(foldedKeys(editor.state)).toEqual(["l|new|0"]);
  });

  it("a heading level change keeps it folded", () => {
    const editor = folded(SECTIONS, "h1|A|0");
    turnIntoBlock(editor, blockOf(editor, "h1|A|0").from, 2);
    expect(foldedKeys(editor.state)).toEqual(["h2|A|0"]);
  });

  it("a heading turned into text is forgotten, not passed to another block", () => {
    const editor = folded("- x\n\n  # not top\n\n  - k\n", "l|x|0");
    const top = folded(SECTIONS, "h1|A|0");
    turnIntoBlock(top, 0, "paragraph");
    expect(foldedKeys(top.state)).toEqual([]);
    expect(foldedKeys(editor.state)).toEqual(["l|x|0"]);
  });

  it("changing the list kind keeps it folded", () => {
    const editor = folded(LIST, "l|one|0");
    turnIntoBlock(editor, blockOf(editor, "l|one|0").from, "orderedList");
    expect(hidden(editor)).toEqual(["kid"]);
  });

  it("undo and redo of an edit keep it folded", () => {
    const editor = folded(LIST, "l|one|0");
    caret(editor, "l|one|0");
    type(editor, "x");
    editor.commands.undo();
    expect(foldedKeys(editor.state)).toEqual(["l|one|0"]);
    editor.commands.redo();
    expect(foldedKeys(editor.state)).toEqual(["l|onex|0"]);
  });

  it("undoing the deletion of a folded block folds nothing else", () => {
    const editor = folded("- same\n  - a\n- same\n  - b\n", "l|same|0");
    const { from } = blockOf(editor, "l|same|0");
    deleteBlock(editor, from, from + editor.state.doc.nodeAt(from)!.nodeSize);
    expect(foldedKeys(editor.state)).toEqual([]);
    editor.commands.undo();
    expect(hidden(editor).join()).not.toContain("b");
  });
});

describe("lines with the same text", () => {
  const TWINS = "- same\n  - a\n- same\n  - b\n";

  it("renaming, inserting and deleting one never moves the fold", () => {
    const editor = folded(TWINS, "l|same|1");
    caret(editor, "l|same|0");
    type(editor, "r");
    expect(hidden(editor)).toEqual(["b"]);
    editor.commands.insertContentAt(0, {
      type: "bulletList",
      content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "same" }] }] }],
    });
    expect(hidden(editor)).toEqual(["b"]);
    const { from } = blockOf(editor, "l|samer|0");
    deleteBlock(editor, from, from + editor.state.doc.nodeAt(from)!.nodeSize);
    expect(hidden(editor)).toEqual(["b"]);
  });

  it("deleting a duplicate's original leaves the copy as it was", () => {
    const editor = folded("- same\n  - a\n- other\n", "l|same|0");
    const { from } = blockOf(editor, "l|same|0");
    const to = from + editor.state.doc.nodeAt(from)!.nodeSize;
    duplicateBlock(editor, from, to);
    expect(hidden(editor)).toEqual(["a", "a"]);
    deleteBlock(editor, from, to);
    expect(hidden(editor)).toEqual(["a"]);
  });
});

describe("Return in a folded block", () => {
  it("at the end of a list item adds an empty item after what it hides", () => {
    const editor = folded(LIST, "l|one|0");
    caret(editor, "l|one|0");
    press(editor, "Enter");
    expect(hidden(editor)).toEqual(["kid"]);
    type(editor, "new");
    expect(toMarkdown(editor)).toBe(onDisk("- one\n  - kid\n- new\n- two"));
    editor.commands.undo();
    editor.commands.undo();
    expect(foldedKeys(editor.state)).toEqual(["l|one|0"]);
  });

  it("at the end of a checked task adds an unchecked one", () => {
    const editor = folded("- [x] one\n  - [x] kid\n", "l|one|0");
    caret(editor, "l|one|0");
    press(editor, "Enter");
    type(editor, "new");
    expect(toMarkdown(editor)).toBe(onDisk("- [x] one\n  - [x] kid\n- [ ] new"));
    expect(hidden(editor)).toEqual(["kid"]);
  });

  it("in the middle of a list item moves the rest after what it hides", () => {
    const editor = folded(LIST, "l|one|0");
    caret(editor, "l|one|0", 1);
    press(editor, "Enter");
    type(editor, "_");
    expect(toMarkdown(editor)).toBe(onDisk("- o\n  - kid\n- \\_ne\n- two"));
    expect(foldedKeys(editor.state)).toEqual(["l|o|0"]);
  });

  it("at the start of a list item adds a line above and keeps the fold", () => {
    const editor = folded("- [x] one\n  - [ ] kid\n", "l|one|0");
    caret(editor, "l|one|0", 0);
    press(editor, "Enter");
    expect(toMarkdown(editor)).toContain("- [x] one");
    expect(hidden(editor)).toEqual(["kid"]);
    expect(editor.state.selection.$head.parent.textContent).toBe("one");
  });

  it("at the end of a heading adds a heading after its section", () => {
    const editor = folded(SECTIONS, "h1|A|0");
    caret(editor, "h1|A|0");
    press(editor, "Enter");
    type(editor, "new");
    expect(toMarkdown(editor)).toBe(onDisk("# A\n\nbody\n\n# new\n\n# B\n\ntail"));
    expect(hidden(editor)).toEqual(["body"]);
  });

  it("at the end of the last folded heading leaves no blank line behind", () => {
    const editor = folded(SECTIONS, "h1|B|0");
    caret(editor, "h1|B|0");
    press(editor, "Enter");
    type(editor, "new");
    expect(toMarkdown(editor)).toBe(onDisk("# A\n\nbody\n\n# B\n\ntail\n\n# new"));
    expect(foldedKeys(editor.state)).toEqual(["h1|B|0"]);
  });

  it("in the middle of a heading moves the rest after its section", () => {
    const editor = folded("# AB\n\nbody\n\n# C\n", "h1|AB|0");
    caret(editor, "h1|AB|0", 1);
    press(editor, "Enter");
    expect(toMarkdown(editor)).toBe(onDisk("# A\n\nbody\n\n# B\n\n# C"));
    expect(foldedKeys(editor.state)).toEqual(["h1|A|0"]);
  });

  it("at the start of a heading adds a visible line above", () => {
    const editor = folded("# X\n\nx\n\n# A\n\nbody\n", "h1|X|0", "h1|A|0");
    caret(editor, "h1|A|0", 0);
    press(editor, "Enter");
    expect(foldedKeys(editor.state)).toEqual(["h1|A|0"]);
    expect(editor.state.selection.$head.parent.textContent).toBe("A");
  });

  it("leaves Return to the slash menu while it is open", async () => {
    const editor = folded(LIST, "l|one|0");
    caret(editor, "l|one|0");
    type(editor, " /code");
    await new Promise((resolve) => setTimeout(resolve, 50));
    const before = toMarkdown(editor);
    press(editor, "Enter");
    expect(menuKeys).toEqual(["Enter"]);
    expect(toMarkdown(editor)).toBe(before);
  });
});

describe("Backspace and Delete beside hidden content", () => {
  it("Backspace after a folded section unfolds rather than merging out of sight", () => {
    const editor = folded(SECTIONS, "h1|A|0");
    editor.commands.setTextSelection(blockOf(editor, "h1|B|0").from + 1);
    press(editor, "Backspace");
    expect(hidden(editor)).toEqual([]);
  });

  it("Delete at the end of a folded line unfolds first", () => {
    const editor = folded(SECTIONS, "h1|A|0");
    caret(editor, "h1|A|0");
    press(editor, "Delete");
    expect(hidden(editor)).toEqual([]);
    expect(toMarkdown(editor)).toBe(onDisk("# A\n\nbody\n\n# B\n\ntail"));
  });
});

describe("moving a folded block", () => {
  it("Tab and Shift-Tab keep it folded", () => {
    const editor = folded("- zero\n- one\n  - kid\n", "l|one|0");
    caret(editor, "l|one|0");
    press(editor, "Tab");
    expect(hidden(editor)).toEqual(["kid"]);
    press(editor, "Tab", true);
    expect(hidden(editor)).toEqual(["kid"]);
  });

  it("move, its undo and drag keep a list item folded", () => {
    const editor = folded(LIST, "l|one|0");
    const { from } = blockOf(editor, "l|one|0");
    moveSibling(editor, from, from + editor.state.doc.nodeAt(from)!.nodeSize, 1);
    expect(toMarkdown(editor)).toBe(onDisk("- two\n- one\n  - kid"));
    expect(hidden(editor)).toEqual(["kid"]);
    editor.commands.undo();
    expect(hidden(editor)).toEqual(["kid"]);
    const item = blockOf(editor, "l|one|0").from;
    const end = item + editor.state.doc.nodeAt(item)!.nodeSize;
    moveBlockTo(editor, item, end, editor.state.doc.firstChild!.nodeSize - 1);
    expect(hidden(editor)).toEqual(["kid"]);
  });

  it("moving a folded section keeps it and the folds inside it", () => {
    const editor = folded("# A\n\n## S\n\ndeep\n\n# B\n", "h2|S|0", "h1|A|0");
    const block = blockOf(editor, "h1|A|0");
    moveSibling(editor, block.from, block.lineEnd, 1);
    expect(foldedKeys(editor.state).sort()).toEqual(["h1|A|0", "h2|S|0"]);
  });

  it("a duplicated folded section is folded too", () => {
    const editor = folded(SECTIONS, "h1|A|0");
    const block = blockOf(editor, "h1|A|0");
    duplicateBlock(editor, block.from, block.lineEnd + 1);
    expect(foldedKeys(editor.state)).toEqual(["h1|A|0", "h1|A|1"]);
  });
});

describe("storing folds", () => {
  it("saves the new key after an edit, without writing on every keystroke", () => {
    const editor = makeTestEditor(LIST);
    setFoldPath(editor.view, "/a.md");
    toggleFold(editor.view, "l|one|0");
    caret(editor, "l|one|0");
    type(editor, "x");
    expect(localStorage.getItem(FOLDS_KEY)).toContain("l|one|0");
    expect(readFolds("/a.md")).toEqual(["l|onex|0"]);
  });

  it("writes the pending keys under the old note when switching", () => {
    const editor = makeTestEditor(LIST);
    setFoldPath(editor.view, "/a.md");
    toggleFold(editor.view, "l|one|0");
    caret(editor, "l|one|0");
    type(editor, "x");
    setFoldPath(editor.view, null);
    loadDocument(editor, SECTIONS);
    setFoldPath(editor.view, "/b.md");
    expect(readFolds("/a.md")).toEqual(["l|onex|0"]);
    expect(readFolds("/b.md")).toEqual([]);
  });

  it("an edit just before a rename follows the note", () => {
    const editor = makeTestEditor(LIST);
    setFoldPath(editor.view, "/a.md");
    toggleFold(editor.view, "l|one|0");
    caret(editor, "l|one|0");
    type(editor, "x");
    moveFolds("/a.md", "/c.md");
    expect(readFolds("/c.md")).toEqual(["l|onex|0"]);
    expect(readFolds("/a.md")).toEqual([]);
  });

  it("a restored tab state does not write under the path it was kept with", () => {
    const editor = makeTestEditor(LIST);
    setFoldPath(editor.view, "/a.md");
    toggleFold(editor.view, "l|one|0");
    const kept = editor.state;
    setFoldPath(editor.view, null);
    moveFolds("/a.md", "/c.md");
    editor.view.updateState(kept);
    expect(readFolds("/a.md")).toEqual([]);
  });

  it.each([false, true])("a reload keeps folds by content (source sync: %s)", (keepHistory) => {
    const editor = makeTestEditor(LIST);
    setFoldPath(editor.view, "/a.md");
    toggleFold(editor.view, "l|one|0");
    if (!keepHistory) setFoldPath(editor.view, null);
    loadDocument(editor, `intro\n\n${LIST}`, { keepHistory });
    if (!keepHistory) setFoldPath(editor.view, "/a.md");
    expect(hidden(editor)).toEqual(["kid"]);
    expect(readFolds("/a.md")).toEqual(["l|one|0"]);
  });

  it("a source sync whose end is inside a fold leaves it closed", () => {
    const editor = folded(SECTIONS, "h1|B|0");
    loadDocument(editor, `${SECTIONS}\n- z\n`, { keepHistory: true });
    expect(foldedKeys(editor.state)).toEqual(["h1|B|0"]);
  });

  it("outline jump still unfolds after an edit", () => {
    const editor = folded("# A\n\n## S\n", "h1|A|0");
    caret(editor, "h1|A|0");
    type(editor, "x");
    revealHeading(editor.view, 1);
    expect(foldedKeys(editor.state)).toEqual([]);
  });
});
