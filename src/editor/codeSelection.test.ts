import { describe, expect, it } from "vitest";
import { toMarkdown } from "../lib/markdown";
import { makeTestEditor } from "./testEditor";

type TestEditor = ReturnType<typeof makeTestEditor>;
const markdown = (editor: TestEditor) => toMarkdown(editor).trimEnd();
const fenced = (code: string, fence = "```") => `${fence}\n${code}\n${fence}`;

function select(editor: TestEditor, first: string, last: string) {
  let from = 0;
  let to = 0;
  editor.state.doc.descendants((node, pos) => {
    if (node.isText && node.text!.includes(first) && !from) from = pos + node.text!.indexOf(first);
    if (node.isText && node.text!.includes(last)) to = pos + node.text!.indexOf(last) + last.length;
  });
  editor.commands.setTextSelection({ from, to });
}

describe("code from a whole note", () => {
  it.each([
    ["text and a list", "text\n\n- a\n- b"],
    ["a numbered and a task list", "3. a\n4. b\n\n- [ ] c\n- [x] d"],
    ["nested lists", "- a\n  - b\n    - c\n- d"],
    ["a quote, a table and HTML", "> q\n\n| a |\n| --- |\n| 1 |\n\n<div>x</div>"],
    ["links, images and marks", "**b** [l](u.md)\n\n![i](a.png)\n\n[[Note]]"],
  ])("makes one block of %s", (_name, source) => {
    const editor = makeTestEditor(source);
    editor.commands.selectAll();
    editor.commands.toggleCodeBlock();
    expect(markdown(editor)).toBe(fenced(source));
    const blocks: string[] = [];
    editor.state.doc.forEach((node) => void blocks.push(node.type.name));
    expect(blocks.filter((name) => name === "codeBlock")).toHaveLength(1);
    editor.commands.undo();
    expect(markdown(editor)).toBe(source);
  });

  it("keeps a fence inside a longer one", () => {
    const editor = makeTestEditor("a\n\n```js\nx\n```\n\nb");
    editor.commands.selectAll();
    editor.commands.setCodeBlock();
    expect(markdown(editor)).toBe(fenced("a\n\n```js\nx\n```\n\nb", "````"));
  });

  it("leaves the empty last line alone when there is one line of text", () => {
    const editor = makeTestEditor("# one");
    editor.commands.insertContentAt(editor.state.doc.content.size, { type: "paragraph" });
    editor.commands.selectAll();
    editor.commands.setCodeBlock();
    expect(markdown(editor)).toBe(fenced("one"));
  });
});

describe("code from some blocks", () => {
  it.each([
    ["the middle of a list", "- a\n- b\n- c\n- d", "b", "c", "- a\n\n```\n- b\n- c\n```\n\n- d"],
    ["the middle of a numbered list", "1. a\n2. b\n3. c\n4. d", "b", "c", "1. a\n\n```\n2. b\n3. c\n```\n\n4. d"],
    ["items of a nested list", "- a\n  - b\n  - c\n- d", "b", "c", "- a\n\n  ```\n  - b\n  - c\n  ```\n- d"],
    ["lines of a quote", "> a\n>\n> b\n>\n> c", "a", "b", "> ```\n> a\n>\n> b\n> ```\n>\n> c"],
    ["text into a list", "x\n\n- a\n- b\n\ny", "x", "a", "```\nx\n\n- a\n- b\n```\n\ny"],
  ])("takes %s", (_name, source, first, last, result) => {
    const editor = makeTestEditor(source);
    select(editor, first, last);
    editor.commands.setCodeBlock();
    // A blank line in a quoted fence may be written `>` or `> `.
    expect(markdown(editor).replace(/^> $/gm, ">")).toBe(result);
    editor.commands.undo();
    expect(markdown(editor)).toBe(source);
  });

  it("does nothing across the cells of a table", () => {
    const source = "| a | b |\n| --- | --- |\n| 1 | 2 |";
    const editor = makeTestEditor(source);
    select(editor, "1", "2");
    editor.commands.setCodeBlock();
    expect(markdown(editor)).toBe(source);
  });
});
