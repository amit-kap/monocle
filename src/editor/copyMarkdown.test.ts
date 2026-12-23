import { describe, expect, it } from "vitest";
import type { Editor } from "@tiptap/core";
import { NodeSelection, AllSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { toMarkdown } from "../lib/markdown";
import { makeTestEditor, onDisk } from "./testEditor";

const clip = (editor: Editor) =>
  editor.view.serializeForClipboard(editor.state.selection.content());

/** The position of `word` in a note, at its start. */
function at(editor: Editor, word: string) {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text!.includes(word)) found = pos + node.text!.indexOf(word);
  });
  if (found < 0) throw new Error(`no ${word}`);
  return found;
}

/** The plain text copied from the start of `from` to the end of `to`. */
function copy(doc: string, from?: string, to = from) {
  const editor = makeTestEditor(doc);
  if (from === undefined) {
    editor.view.dispatch(editor.state.tr.setSelection(new AllSelection(editor.state.doc)));
  } else {
    editor.commands.setTextSelection({ from: at(editor, from), to: at(editor, to!) + to!.length });
  }
  return clip(editor).text;
}

/** Select the first node of a type, as the block handle does. */
function copyNode(doc: string, type: string) {
  const editor = makeTestEditor(doc);
  let pos = -1;
  editor.state.doc.descendants((node, p) => {
    if (pos < 0 && node.type.name === type) pos = p;
  });
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
  return clip(editor).text;
}

describe("plain text of a copy", () => {
  it.each([
    "- a\n  - b",
    "1. one\n2. two",
    "- [ ] one\n- [x] two",
    "# Title\n\nSome **bold** and [x](https://e.com).",
    "> quoted\n\n---\n\n```js\nlet a;\n\nlet b;\n```",
    "| a | b |\n| --- | --- |\n| 1 | 2 |",
  ])("is the Markdown of %j", (md) => {
    expect(copy(md)).toBe(md);
  });

  it("is Markdown for part of a list, without the other items", () => {
    expect(copy("- one\n- two\n- three", "ne", "tw")).toBe("- ne\n- tw");
  });

  it("does not add a bullet for a level the selection only passes through", () => {
    expect(copy("- a\n  - bee\n- c", "bee", "c")).toBe("- bee\n- c");
  });

  it.each([
    ["# Title here", "Title here", "Title here"],
    ["- a list item", "list", "list"],
    ["- [ ] a task", "a task", "a task"],
    ["> a quote", "a quote", "a quote"],
    ["some **bold** and *it* `x*y`", "bold", "bold"],
    ["snake_case \\# 2*3", "snake_case", "snake_case"],
  ])("is just the words inside one line of %j", (doc, word, text) => {
    expect(copy(doc, word)).toBe(text);
  });

  it("drops inline marks and keeps atoms as written", () => {
    expect(copy("a **b** [c](https://e.com) [[Note]] d", "a ", " d")).toBe("a b c [[Note]] d");
  });

  it("copies code in a code block raw", () => {
    expect(copy("```\nif (a) {\n  b();\n}\n```", "if", "}")).toBe("if (a) {\n  b();\n}");
  });

  it("fences a code block copied with others", () => {
    expect(copy("text\n\n```sh\nls\n```", "text", "ls")).toBe("text\n\n```sh\nls\n```");
  });

  it("is Markdown for a block picked by its handle", () => {
    expect(copyNode("## Head", "heading")).toBe("## Head");
    expect(copyNode("- a\n  - b\n- c", "listItem")).toBe("- a\n  - b");
    expect(copyNode("3. a\n4. b", "listItem")).toBe("3. a");
    expect(copyNode("- [x] a", "taskItem")).toBe("- [x] a");
    expect(copyNode("![alt](a.png)", "image")).toBe("![alt](a.png)");
  });

  it("is tab-separated for some cells of a table, and Markdown for all of them", () => {
    const md = "| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |";
    const editor = makeTestEditor(md);
    const cell = (word: string) => at(editor, word) - 2;
    const select = (a: string, b: string) =>
      editor.view.dispatch(
        editor.state.tr.setSelection(CellSelection.create(editor.state.doc, cell(a), cell(b))),
      );
    select("1", "4");
    expect(clip(editor).text).toBe("1\t2\n3\t4");
    select("2", "4");
    expect(clip(editor).text).toBe("2\n4");
    select("a", "4");
    expect(clip(editor).text).toBe(md);
  });

  it("leaves the rich copy as it was, so pasting back changes nothing", () => {
    const md = "# T\n\n- a\n  - b **c**";
    const editor = makeTestEditor(md);
    editor.view.dispatch(editor.state.tr.setSelection(new AllSelection(editor.state.doc)));
    const { dom } = clip(editor);
    expect(dom.innerHTML).toContain("<h1");
    const other = makeTestEditor();
    other.view.pasteHTML(dom.innerHTML, new Event("paste") as ClipboardEvent);
    expect(toMarkdown(other)).toBe(onDisk(md));
  });
});
