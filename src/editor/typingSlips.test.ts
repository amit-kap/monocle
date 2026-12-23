import { describe, expect, it } from "vitest";
import type { Editor } from "@tiptap/core";
import { toMarkdown } from "../lib/markdown";
import { foldedKeys, toggleFold, computeFoldables } from "./extensions/Folding";
import { makeTestEditor, onDisk } from "./testEditor";

/** Types as the view does: input rules are asked before the text goes in. */
function type(editor: Editor, text: string) {
  for (const char of text) {
    const { from, to } = editor.view.state.selection;
    const insert = () => editor.view.state.tr.insertText(char);
    const handled = editor.view.someProp("handleTextInput", (handler) =>
      handler(editor.view, from, to, char, insert),
    );
    if (!handled) editor.view.dispatch(insert());
  }
}

/** A real key event through the view's handlers; true when one took it. */
function press(editor: Editor, key: string, shift = false): boolean {
  const event = new KeyboardEvent("keydown", { key, shiftKey: shift, bubbles: true, cancelable: true });
  return !!editor.view.someProp("handleKeyDown", (handler) => handler(editor.view, event));
}

/** Puts the caret just before `text`, or after it with `after`. */
function caret(editor: Editor, text: string, after = false) {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text!.includes(text)) {
      found = pos + node.text!.indexOf(text) + (after ? text.length : 0);
    }
  });
  if (found < 0) throw new Error(`no "${text}"`);
  editor.commands.setTextSelection(found);
}

const reopened = (editor: Editor) => toMarkdown(makeTestEditor(toMarkdown(editor)));
const types = (editor: Editor) => editor.state.doc.content.content.map((node) => node.type.name);

describe("a task typed into a bullet", () => {
  it.each([
    ["- [ ] ", "- [ ] t"],
    ["- [] ", "- [ ] t"],
    ["- [x] ", "- [x] t"],
    ["* [ ] ", "- [ ] t"],
    ["+ [ ] ", "- [ ] t"],
    ["[ ] ", "- [ ] t"],
  ])("`%s` makes a plain task", (typed, saved) => {
    const editor = makeTestEditor();
    type(editor, `${typed}t`);
    expect(types(editor)[0]).toBe("taskList");
    expect(toMarkdown(editor)).toBe(onDisk(saved));
    expect(reopened(editor)).toBe(onDisk(saved));
  });

  it.each([
    ["a", "- [ ] a\n- b\n- c"],
    ["b", "- a\n- [ ] b\n- c"],
    ["c", "- a\n- b\n- [ ] c"],
  ])("splits the list around item %s", (word, saved) => {
    const editor = makeTestEditor("- a\n- b\n- c\n");
    caret(editor, word);
    type(editor, "[ ] ");
    expect(toMarkdown(editor)).toBe(onDisk(saved));
    expect(reopened(editor)).toBe(onDisk(saved));
    type(editor, "!");
    expect(toMarkdown(editor)).toBe(onDisk(saved.replace(`] ${word}`, `] !${word}`)));
  });

  it("joins the task lists around it", () => {
    const editor = makeTestEditor("- [ ] a\n- b\n- [x] c\n");
    caret(editor, "b");
    type(editor, "[x] ");
    expect(types(editor).filter((name) => name === "taskList")).toHaveLength(1);
    expect(toMarkdown(editor)).toBe(onDisk("- [ ] a\n- [x] b\n- [x] c"));
    type(editor, "!");
    expect(toMarkdown(editor)).toContain("- [x] !b");
  });

  it("keeps the nested children", () => {
    const editor = makeTestEditor("- a\n- b\n  - child\n- c\n");
    caret(editor, "b");
    type(editor, "[ ] ");
    const saved = "- a\n- [ ] b\n  - child\n- c";
    expect(toMarkdown(editor)).toBe(onDisk(saved));
    expect(reopened(editor)).toBe(onDisk(saved));
  });

  it("works on a nested bullet", () => {
    const editor = makeTestEditor("- a\n  - b\n");
    caret(editor, "b");
    type(editor, "[ ] ");
    expect(toMarkdown(editor)).toBe(onDisk("- a\n  - [ ] b"));
  });

  it("is undone by Backspace", () => {
    const editor = makeTestEditor();
    type(editor, "- [ ] ");
    press(editor, "Backspace");
    expect(types(editor)[0]).toBe("bulletList");
    expect(editor.state.doc.textContent).toBe("[ ] ");
  });

  it("leaves an ordered item as before", () => {
    const editor = makeTestEditor();
    type(editor, "1. [ ] t");
    expect(types(editor)[0]).toBe("orderedList");
  });

  it("stays text in a table cell", () => {
    const editor = makeTestEditor("| a |\n| --- |\n| b |\n");
    caret(editor, "b");
    type(editor, "[ ] ");
    expect(toMarkdown(editor)).toContain("\\[ \\] b");
  });
});

describe("a file with bullets and tasks in one list", () => {
  it.each(["- a\n- [ ] b\n- c", "- [x] a\n- b\n  - c\n  - [ ] d"])("opens %j with no empty task", (md) => {
    const editor = makeTestEditor(`${md}\n`);
    expect(toMarkdown(editor)).toBe(onDisk(md));
    editor.state.doc.descendants((node) => {
      if (node.type.name === "taskItem") expect(node.textContent).not.toBe("");
    });
  });
});

describe("`1)` lists keep their marker", () => {
  it("saves what was typed, through Return", () => {
    const editor = makeTestEditor();
    type(editor, "1) one");
    press(editor, "Enter");
    type(editor, "two");
    expect(toMarkdown(editor)).toBe(onDisk("1) one\n2) two"));
    expect(reopened(editor)).toBe(onDisk("1) one\n2) two"));
  });

  it("keeps it when a list from a file is edited and split", () => {
    const editor = makeTestEditor("1) a\n2) b\n3) c\n");
    expect(toMarkdown(editor)).toBe(onDisk("1) a\n2) b\n3) c"));
    caret(editor, "b", true);
    press(editor, "Enter");
    press(editor, "Enter");
    type(editor, "mid");
    expect(toMarkdown(editor)).toContain("1) a\n2) b");
    expect(toMarkdown(editor)).toMatch(/\) c\n/);
    expect(toMarkdown(editor)).not.toContain(". ");
  });

  it.each([
    ["1. a", "1) ", "1. a\n\n\n1) b"],
    ["1. a", "2) ", "1. a\n\n\n2) b"],
    ["1) a", "2. ", "1) a\n\n\n2. b"],
  ])("`%s` then `%s` rewrites neither list", (first, typed, saved) => {
    const editor = makeTestEditor(`${first}\n`);
    editor.commands.insertContentAt(editor.state.doc.content.size, { type: "paragraph" });
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    type(editor, `${typed}b`);
    expect(toMarkdown(editor).replace(/\n\n+/g, "\n\n\n")).toBe(onDisk(saved));
    expect(reopened(editor)).toBe(toMarkdown(editor));
  });

  it("continues a list with the same marker", () => {
    const editor = makeTestEditor();
    type(editor, "1) a");
    press(editor, "Enter");
    press(editor, "Enter");
    type(editor, "2) b");
    expect(toMarkdown(editor)).toBe(onDisk("1) a\n2) b"));
  });

  it("stays text in a table cell", () => {
    const editor = makeTestEditor("| a |\n| --- |\n| b |\n");
    caret(editor, "b");
    type(editor, "1) ");
    expect(toMarkdown(editor)).toContain("1) b");
  });
});

describe("Tab in a code block", () => {
  const code = (body: string) => makeTestEditor(`\`\`\`\n${body}\n\`\`\`\n`);
  const fenced = (body: string) => onDisk(`\`\`\`\n${body}\n\`\`\``);
  const select = (editor: Editor, from: string, to: string) => {
    caret(editor, from);
    const start = editor.state.selection.from;
    caret(editor, to, true);
    editor.commands.setTextSelection({ from: start, to: editor.state.selection.from });
  };

  it("inserts two spaces at the caret, in one undo", () => {
    const editor = code("ab");
    caret(editor, "b");
    type(editor, "x");
    expect(press(editor, "Tab")).toBe(true);
    type(editor, "y");
    expect(toMarkdown(editor)).toBe(fenced("ax  yb"));
    expect(reopened(editor)).toBe(fenced("ax  yb"));
    editor.commands.undo();
    editor.commands.undo();
    expect(toMarkdown(editor)).toBe(fenced("axb"));
  });

  it("indents every selected line, then outdents them", () => {
    const editor = code("one\ntwo\n\nthree\nfour");
    select(editor, "ne", "thr");
    press(editor, "Tab");
    expect(toMarkdown(editor)).toBe(fenced("  one\n  two\n\n  three\nfour"));
    press(editor, "Tab", true);
    expect(toMarkdown(editor)).toBe(fenced("one\ntwo\n\nthree\nfour"));
    editor.commands.undo();
    expect(toMarkdown(editor)).toBe(fenced("  one\n  two\n\n  three\nfour"));
  });

  it("leaves out a line the selection only reaches the start of", () => {
    const editor = code("one\ntwo");
    select(editor, "one", "one\n");
    press(editor, "Tab");
    expect(toMarkdown(editor)).toBe(fenced("  one\ntwo"));
  });

  it("uses a tab where the block does", () => {
    const editor = code("a\n\tb\nc");
    caret(editor, "c");
    press(editor, "Tab");
    expect(toMarkdown(editor)).toBe(fenced("a\n\tb\n\tc"));
    press(editor, "Tab", true);
    expect(toMarkdown(editor)).toBe(fenced("a\n\tb\nc"));
  });

  it("outdents up to two spaces or one tab, and keeps the key", () => {
    const editor = code("    a\n b\nc");
    select(editor, "    a", "c");
    press(editor, "Tab", true);
    expect(toMarkdown(editor)).toBe(fenced("  a\nb\nc"));
    caret(editor, "c");
    expect(press(editor, "Tab", true)).toBe(true);
  });

  it("indents code inside a list item instead of nesting the item", () => {
    const editor = makeTestEditor("- a\n- ```\n  x\n  ```\n");
    caret(editor, "x");
    press(editor, "Tab");
    expect(toMarkdown(editor)).toBe(onDisk("- a\n- ```\n    x\n  ```"));
  });
});

describe("Backspace at the start of a heading", () => {
  it.each([1, 2, 3, 4, 5, 6])("makes an H%s text first, then joins", (level) => {
    const editor = makeTestEditor(`above\n\n${"#".repeat(level)} title\n`);
    caret(editor, "title");
    press(editor, "Backspace");
    expect(toMarkdown(editor)).toBe(onDisk("above\n\ntitle"));
    expect(reopened(editor)).toBe(onDisk("above\n\ntitle"));
    press(editor, "Backspace");
    expect(toMarkdown(editor)).toBe(onDisk("abovetitle"));
  });

  it.each([
    ["# first\n", "first"],
    ["> a\n>\n> ## q\n", "> a\n>\n> q"],
    ["- a\n- ### b\n", "- a\n- b"],
  ])("works in %j", (input, saved) => {
    const editor = makeTestEditor(input);
    caret(editor, input.trim().slice(-1) === "t" ? "first" : saved.slice(-1));
    press(editor, "Backspace");
    expect(toMarkdown(editor)).toBe(onDisk(saved));
    expect(reopened(editor)).toBe(onDisk(saved));
  });

  it("unfolds a folded heading and keeps what it hid", () => {
    const editor = makeTestEditor("# top\n\nhidden\n");
    toggleFold(editor.view, computeFoldables(editor.state.doc)[0].key);
    caret(editor, "top");
    press(editor, "Backspace");
    expect(foldedKeys(editor.state)).toEqual([]);
    expect(editor.view.dom.querySelector(".fold-hidden")).toBeNull();
    expect(toMarkdown(editor)).toBe(onDisk("top\n\nhidden"));
  });

  it("does not hide the text under the folded heading above", () => {
    const editor = makeTestEditor("## a\n\none\n\n## b\n\ntwo\n");
    toggleFold(editor.view, computeFoldables(editor.state.doc)[0].key);
    caret(editor, "b");
    press(editor, "Backspace");
    expect(editor.view.dom.querySelector(".fold-hidden")).toBeNull();
    expect(toMarkdown(editor)).toBe(onDisk("## a\n\none\n\nb\n\ntwo"));
  });

  it("still gives back a typed `## `", () => {
    const editor = makeTestEditor("text\n\nmore\n");
    caret(editor, "text");
    type(editor, "## ");
    press(editor, "Backspace");
    expect(editor.state.doc.firstChild!.type.name).toBe("paragraph");
    expect(editor.state.doc.firstChild!.textContent).toBe("## text");
  });
});
