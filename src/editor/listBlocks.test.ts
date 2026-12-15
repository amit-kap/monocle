import { describe, expect, it } from "vitest";
import type { Editor } from "@tiptap/core";
import { toMarkdown } from "../lib/markdown";
import { composeNote, loadNote } from "../lib/compose";
import { makeTestEditor } from "./testEditor";

// A list item whose first block is not a paragraph is still one item in
// CommonMark. The editor used to open it as an empty bullet plus a lifted
// block, and editing the block lost the `- ` marker, fences and quote markers.

const FIXTURES: Array<{
  name: string;
  input: string;
  block: string;
  edit: { from: string; to: string };
  saved: string;
}> = [
  {
    name: "heading",
    input: "- ### In list\n",
    block: "heading",
    edit: { from: "In list", to: "In list!" },
    saved: "- ### In list!\n",
  },
  {
    name: "fenced code",
    input: "- ```js\n  code\n  ```\n",
    block: "codeBlock",
    edit: { from: "code", to: "codes" },
    saved: "- ```js\n  codes\n  ```\n",
  },
  {
    name: "quote",
    input: "- > quote\n",
    block: "blockquote",
    edit: { from: "quote", to: "quotes" },
    saved: "- > quotes\n",
  },
  {
    name: "table",
    input: "- | a | b |\n  |---|---|\n  | 1 | 2 |\n",
    block: "table",
    edit: { from: "1", to: "9" },
    saved: "- | a | b |\n  |---|---|\n  | 9 | 2 |\n",
  },
  {
    name: "rule",
    input: "- ***\n\nnext\n",
    block: "horizontalRule",
    edit: { from: "next", to: "next!" },
    saved: "- ***\n\nnext!\n",
  },
  {
    name: "raw HTML",
    input: "- <div>raw</div>\n\nnext\n",
    block: "rawHtmlBlock",
    edit: { from: "next", to: "next!" },
    saved: "- <div>raw</div>\n\nnext!\n",
  },
];

function replaceWord(editor: Editor, from: string, to: string): void {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found >= 0 || !node.isText) return;
    const at = node.text?.indexOf(from) ?? -1;
    if (at >= 0) found = pos + at;
  });
  if (found < 0) throw new Error(`"${from}" not found in the document`);
  editor.chain().setTextSelection({ from: found, to: found + from.length }).insertContent(to).run();
}

describe("a list item that starts with a block", () => {
  it.each(FIXTURES)("$name opens as one item, without a stray bullet", ({ input, block }) => {
    const editor = makeTestEditor();
    editor.commands.setContent(input, { emitUpdate: false });
    const first = editor.state.doc.firstChild;
    expect(first?.type.name).toBe("bulletList");
    const item = first?.firstChild;
    expect(item?.type.name).toBe("listItem");
    expect(item?.firstChild?.type.name).toBe(block);
    // No synthetic empty paragraph before the block.
    expect(item?.firstChild?.type.name).not.toBe("paragraph");
    expect(toMarkdown(editor)).not.toContain("- \n");
  });

  it.each(FIXTURES)("$name keeps its marker after an edit", ({ input, edit, saved }) => {
    const editor = makeTestEditor();
    const note = loadNote(input, (body) => {
      editor.commands.setContent(body, { emitUpdate: false });
      return toMarkdown(editor);
    });
    replaceWord(editor, edit.from, edit.to);
    expect(composeNote(note, toMarkdown(editor))).toBe(saved);
  });
});
