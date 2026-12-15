import { describe, expect, it } from "vitest";
import { toMarkdown } from "../lib/markdown";
import { composeNote, loadNote } from "../lib/compose";
import { makeTestEditor } from "./testEditor";

describe("table cells without text", () => {
  it("keeps an image-only and a footnote-ref-only cell when a neighbour is edited", () => {
    const input =
      "| a | b | c |\n| --- | --- | --- |\n| ![img](x.png) | [^1] | one |\n\n[^1]: Note.\n";
    const editor = makeTestEditor();
    const note = loadNote(input, (body) => {
      editor.commands.setContent(body, { emitUpdate: false });
      return toMarkdown(editor);
    });
    let found = -1;
    editor.state.doc.descendants((node, pos) => {
      if (found >= 0 || !node.isText) return;
      const at = node.text?.indexOf("one") ?? -1;
      if (at >= 0) found = pos + at;
    });
    editor.chain().setTextSelection({ from: found, to: found + 3 }).insertContent("two").run();
    expect(composeNote(note, toMarkdown(editor))).toBe(
      "| a | b | c |\n| --- | --- | --- |\n| ![img](x.png) | [^1] | two |\n\n[^1]: Note.\n",
    );
  });
});
