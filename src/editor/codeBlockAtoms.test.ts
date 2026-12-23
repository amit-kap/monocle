import { describe, expect, it } from "vitest";
import { toMarkdown } from "../lib/markdown";
import { makeTestEditor } from "./testEditor";
import { movableBlocks, turnIntoBlock, turnIntoOptions } from "./blockUtils";
import { slashItems } from "./slashItems";

type TestEditor = ReturnType<typeof makeTestEditor>;

const markdown = (editor: TestEditor) => toMarkdown(editor).trimEnd();
const fenced = (code: string, info = "") => `\`\`\`${info}\n${code}\n\`\`\``;

/** Type one character at a time, the way the input rules see it. */
function type(editor: TestEditor, text: string) {
  for (const char of text) {
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp("handleTextInput", (f) =>
      f(editor.view, from, to, char, () => editor.state.tr.insertText(char, from, to)),
    );
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(char, from, to));
  }
}

/** A real ⌘⌥C keydown (Ctrl here: jsdom is not a Mac). */
function shortcut(editor: TestEditor) {
  const event = new KeyboardEvent("keydown", { key: "c", ctrlKey: true, altKey: true });
  editor.view.someProp("handleKeyDown", (f) => f(editor.view, event));
}

const ATOMS: [name: string, source: string, code: string][] = [
  ["a wiki link", "see [[Note]] here", "see [[Note]] here"],
  ["a wiki link with a heading and alias", "see [[a/Note#Head|alias]] here", "see [[a/Note#Head|alias]] here"],
  ["an image", "see ![pic](a.png) here", "see ![pic](a.png) here"],
  ["an image with a title and spaces", '![a pic](<my pic.png> "T")', '![a pic](<my pic.png> "T")'],
  ["a footnote mark", "see[^1] here\n\n[^1]: One.", "see[^1] here"],
  ["inline HTML", "press <kbd>K</kbd> now", "press <kbd>K</kbd> now"],
  ["a hard break", "one\\\ntwo", "one\ntwo"],
];

const expected = (source: string, code: string, info = "") => {
  const rest = source.indexOf("\n\n[^1]");
  return fenced(code, info) + (rest < 0 ? "" : source.slice(rest));
};

const WAYS: [name: string, run: (editor: TestEditor) => void, info?: string][] = [
  ["setCodeBlock", (e) => void e.chain().setTextSelection(1).setCodeBlock().run()],
  ["⌘⌥C", (e) => {
    e.commands.setTextSelection(1);
    shortcut(e);
  }],
  ["a typed backtick fence", (e) => {
    e.commands.setTextSelection(1);
    type(e, "``` ");
  }],
  ["a typed tilde fence with a language", (e) => {
    e.commands.setTextSelection(1);
    type(e, "~~~js ");
  }, "js"],
  ["the slash menu", (e) => {
    e.commands.setTextSelection(1);
    type(e, "/");
    slashItems.find((i) => i.title === "Code block")!.run(e, { from: 1, to: 2 });
  }],
  ["the selection toolbar", (e) => {
    e.commands.setTextSelection({ from: 1, to: e.state.doc.firstChild!.nodeSize - 1 });
    e.chain().clearNodes().setCodeBlock().run();
  }],
];

describe.each(WAYS)("a code block made by %s", (_way, run, info) => {
  it.each(ATOMS)("keeps %s", (_name, source, code) => {
    const editor = makeTestEditor(source);
    run(editor);
    expect(markdown(editor)).toBe(expected(source, code, info));
  });
});

describe("the block menu", () => {
  it.each(ATOMS.filter(([name]) => !name.includes("image")))("keeps %s", (_name, source, code) => {
    const editor = makeTestEditor(source);
    turnIntoBlock(editor, 0, "codeBlock");
    expect(markdown(editor)).toBe(expected(source, code));
  });

  it.each(ATOMS.filter(([name]) => name.includes("image")))("refuses %s", (_name, source) => {
    const editor = makeTestEditor(source);
    const kinds = turnIntoOptions(editor.state.doc.firstChild).map((o) => o.kind);
    expect(kinds).not.toContain("codeBlock");
    turnIntoBlock(editor, 0, "codeBlock");
    expect(markdown(editor)).toBe(source);
  });

  it.each([
    ["inline atoms", "- [[Note]][^1] <b>x</b>\\\n  two\n- b\n\n[^1]: One.", "[[Note]][^1] <b>x</b>\ntwo"],
    ["an HTML block", "- <div>x</div>\n- b", "<div>x</div>"],
    ["a quote with two paragraphs", "- > [[A]]\n  >\n  > [[B]]\n- b", "[[A]]\n[[B]]"],
  ])("keeps %s in a list item", (_name, source, code) => {
    const editor = makeTestEditor(source);
    const item = movableBlocks(editor.state.doc).find((b) => b.node.type.name === "listItem")!;
    turnIntoBlock(editor, item.from, "codeBlock");
    expect(markdown(editor).startsWith(`${fenced(code)}\n\n- b`)).toBe(true);
  });
});

describe("code blocks over several blocks", () => {
  it.each([
    ["paragraphs and a heading", "## [[A]]\n\nb [[C]]", `${fenced("[[A]]")}\n\n${fenced("b [[C]]")}`],
    ["list items", "- [[A]]\n- [[C]]", `- ${fenced("[[A]]").replace(/\n/g, "\n  ")}\n- ${fenced("[[C]]").replace(/\n/g, "\n  ")}`],
  ])("keeps the atoms of %s", (_name, source, result) => {
    const editor = makeTestEditor(source);
    // From inside the first block to inside the last.
    let end = 1;
    editor.state.doc.descendants((node, pos) => {
      if (node.isTextblock && node.childCount) end = pos + node.nodeSize - 1;
    });
    editor.commands.setTextSelection({ from: 1, to: end });
    editor.commands.setCodeBlock();
    expect(markdown(editor)).toBe(result);
  });

  it("lifts a to-do out of its list and keeps its link", () => {
    const editor = makeTestEditor("- [ ] see [[Note]]");
    editor.commands.setTextSelection(4);
    shortcut(editor);
    expect(markdown(editor)).toBe(fenced("see [[Note]]"));
  });

  it("leaves a to-do alone when a fence is typed in it", () => {
    const editor = makeTestEditor("- [ ] see [[Note]]");
    editor.commands.setTextSelection(3);
    type(editor, "``` ");
    expect(editor.state.doc.firstChild?.type.name).toBe("taskList");
    expect(markdown(editor)).toContain("[[Note]]");
  });
});

describe("after making a code block", () => {
  const source = "see [[Note]] ![p](a.png) here";

  it("one undo gives the original back", () => {
    const editor = makeTestEditor(source);
    editor.commands.setTextSelection(1);
    shortcut(editor);
    editor.commands.undo();
    expect(markdown(editor)).toBe(source);
  });

  it("toggling again gives the text back", () => {
    const editor = makeTestEditor(source);
    editor.commands.setTextSelection(1);
    shortcut(editor);
    shortcut(editor);
    expect(editor.state.doc.firstChild?.type.name).toBe("paragraph");
    expect(editor.state.doc.firstChild?.textContent).toBe(source);
  });

  it("drops mark signs as before", () => {
    const editor = makeTestEditor("A **bold** [link](u.md)");
    editor.commands.setTextSelection(1);
    editor.commands.setCodeBlock();
    expect(markdown(editor)).toBe(fenced("A bold link"));
  });
});
