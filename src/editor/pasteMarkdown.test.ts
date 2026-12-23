import { describe, expect, it } from "vitest";
import { undo } from "@tiptap/pm/history";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/core";
import { toMarkdown } from "../lib/markdown";
import { makeTestEditor, onDisk } from "./testEditor";

const event = (data?: Record<string, string>) => {
  const e = new Event("paste") as ClipboardEvent; // jsdom has no ClipboardEvent
  if (data) {
    Object.defineProperty(e, "clipboardData", {
      value: { getData: (type: string) => data[type] ?? "", files: [] },
    });
  }
  return e;
};

/** Put the caret `offset` characters into the first text holding `word`, or at the end of it. */
function caret(editor: Editor, word: string, offset = word.length) {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text!.includes(word)) found = pos + node.text!.indexOf(word);
  });
  editor.commands.setTextSelection(found + offset);
}

function paste(text: string, doc = "", place?: (editor: Editor) => void) {
  const editor = makeTestEditor(doc);
  if (place) place(editor);
  else editor.commands.focus("end");
  editor.view.pasteText(text, event());
  return toMarkdown(editor);
}

/** ⌘⇧V: ProseMirror knows it by the Shift it saw go down. */
function literal(editor: Editor, text: string) {
  (editor.view as unknown as { input: { shiftKey: boolean } }).input.shiftKey = true;
  editor.view.pasteText(text, event());
  return toMarkdown(editor);
}

describe("pasted Markdown", () => {
  it.each([
    "# Title",
    "## Two\n\ntext",
    "- a",
    "- a\n- b\n  - c",
    "1. x",
    "3. c\n4. d",
    "- [ ] one\n- [x] two",
    "> quoted\n> again",
    "```js\nlet a;\n\nlet b;\n```",
    "~~~\nx\n~~~",
    "| a | b |\n| --- | ---: |\n| 1 | 2 |",
    "a\n\n---\n\nb",
    "text[^1]\n\n[^1]: note",
    "<details>\n<summary>s</summary>\n</details>",
  ])("becomes blocks, as %j does in a file", (md) => {
    const loaded = toMarkdown(makeTestEditor(md));
    expect(paste(md)).toBe(loaded);
  });

  it("parses inline syntax as in a file", () => {
    const md = "# **b** `c` ![i](a.png) [[Note]] [x](y.md) \\[no\\](link)";
    expect(paste(md)).toBe(toMarkdown(makeTestEditor(md)));
  });

  it("takes CRLF line ends", () => {
    expect(paste("# T\r\n\r\n- a\r\n- b\r\n")).toBe(onDisk("# T\n\n- a\n- b"));
  });

  it.each(["#tag", "-5 degrees", "3.5 km", "a - b", "it is 1. here", "2024. A year.", "**b**\nc"])(
    "pastes %j as before, a line to a paragraph",
    (text) => {
      const editor = makeTestEditor();
      editor.view.pasteText(text, event());
      expect(editor.state.doc.textContent).not.toBe("");
      editor.state.doc.forEach((node) => expect(node.type.name).toBe("paragraph"));
      expect(editor.state.doc.childCount).toBe(text.split("\n").length);
    },
  );

  it("links addresses inside it, and no file names", () => {
    expect(paste("- https://a.com.\n- AGENTS.md\n\n```\nhttps://b.com\n```\n\n`https://c.com`")).toBe(
      onDisk("- <https://a.com>.\n- AGENTS.md\n\n```\nhttps://b.com\n```\n\n`https://c.com`"),
    );
  });

  it("replaces an empty paragraph", () => {
    expect(paste("- a\n- b", "one\n\ntwo", (e) => {
      caret(e, "one");
      e.commands.splitBlock();
    })).toBe(onDisk("one\n\n- a\n- b\n\ntwo"));
  });

  it("joins its first and last paragraphs to the text around the caret", () => {
    expect(paste("x\n\n## H\n\ny", "abcd", (e) => caret(e, "abcd", 2))).toBe(
      onDisk("abx\n\n## H\n\nycd"),
    );
  });

  it("splits a paragraph around blocks, losing nothing", () => {
    expect(paste("# H\n\n- x", "abcd", (e) => caret(e, "abcd", 2))).toBe(
      onDisk("ab\n\n# H\n\n- x\n\ncd"),
    );
    expect(paste("> q", "abcd", (e) => caret(e, "abcd", 0))).toBe(onDisk("> q\n\nabcd"));
    expect(paste("> q", "abcd")).toBe(onDisk("abcd\n\n> q"));
  });

  it("goes on typing after what was pasted", () => {
    const editor = makeTestEditor("abcd");
    caret(editor, "abcd", 2);
    editor.view.pasteText("- x\n- y", event());
    editor.commands.insertContent("!");
    expect(toMarkdown(editor)).toBe(onDisk("ab\n\n- x\n- y!\n\ncd"));
  });

  it.each(["---", "| a |\n| --- |\n| 1 |", "<div>x</div>"])(
    "puts the caret on a new line after a closing %j",
    (md) => {
      const editor = makeTestEditor();
      editor.view.pasteText(md, event());
      editor.commands.insertContent("next");
      expect(toMarkdown(editor)).toBe(onDisk(`${toMarkdown(makeTestEditor(md))}\nnext`));
    },
  );

  it("inlines the reference links it uses, and stays text rather than lose an unused one", () => {
    expect(paste("# T\n\n[a][r]\n\n[r]: http://q.com")).toBe(onDisk("# T\n\n[a](http://q.com)"));
    expect(paste("- x\n\n[z]: http://q.com")).toContain("z");
    expect(paste("- [a]: b")).toContain("a");
  });

  it.each([
    ["at the end of an item", "one", 3, "- one\n- a\n- b\n- two"],
    ["at its start", "one", 0, "- a\n- b\n- one\n- two"],
    ["in its middle", "one", 2, "- on\n- a\n- b\n- e\n- two"],
  ])("merges a list as sibling items %s", (_name, word, offset, out) => {
    expect(paste("- a\n- b", "- one\n- two", (e) => caret(e, word, offset))).toBe(onDisk(out));
  });

  it("merges a list into an empty item", () => {
    const editor = makeTestEditor("- one\n- two");
    caret(editor, "one");
    editor.commands.splitListItem("listItem");
    editor.view.pasteText("- a\n- b", event());
    expect(toMarkdown(editor)).toBe(onDisk("- one\n- a\n- b\n- two"));
  });

  it("keeps an item's own sublist, also in a nested list", () => {
    expect(paste("- a", "- one\n  - sub\n- two", (e) => caret(e, "one"))).toBe(
      onDisk("- one\n  - sub\n- a\n- two"),
    );
    expect(paste("- a\n  - b", "- one\n  - sub\n- two", (e) => caret(e, "sub"))).toBe(
      onDisk("- one\n  - sub\n  - a\n    - b\n- two"),
    );
  });

  it("keeps the numbering of the list it joins", () => {
    expect(paste("7. a", "1. one\n2. two", (e) => caret(e, "one"))).toBe(
      onDisk("1. one\n2. a\n3. two"),
    );
  });

  it("merges tasks into a task list and keeps another kind of list its own", () => {
    expect(paste("- [x] a", "- [ ] one", (e) => caret(e, "one"))).toBe(onDisk("- [ ] one\n- [x] a"));
    const editor = makeTestEditor("- [ ] one");
    caret(editor, "one");
    editor.view.pasteText("- a", event());
    const types: string[] = [];
    editor.state.doc.forEach((n) => types.push(n.type.name));
    expect(types.slice(0, 2)).toEqual(["taskList", "bulletList"]);
  });

  it("puts a block that is no list inside a bullet, and after a task", () => {
    expect(paste("```\nx\n```", "- one", (e) => caret(e, "one"))).toBe(
      toMarkdown(makeTestEditor("- one\n  ```\n  x\n  ```")),
    );
    expect(paste("> q", "- [ ] one", (e) => {
      caret(e, "one");
      e.commands.splitListItem("taskItem");
    })).toBe(onDisk("- [ ] one\n\n> q"));
  });

  it("replaces selected text, and a selected block", () => {
    const editor = makeTestEditor("abXXcd");
    editor.commands.setTextSelection({ from: 3, to: 5 });
    editor.view.pasteText("- x", event());
    expect(toMarkdown(editor)).toBe(onDisk("ab\n\n- x\n\ncd"));
    const other = makeTestEditor("a\n\n---\n\nb");
    other.view.dispatch(other.state.tr.setSelection(NodeSelection.create(other.state.doc, 3)));
    other.view.pasteText("# H", event());
    expect(toMarkdown(other)).toBe(onDisk("a\n\n# H\n\nb"));
  });

  it("keeps frontmatter at its top as ordinary text", () => {
    const front = "---\ntitle: x\n---\n";
    const out = paste(`${front}\n# H`);
    expect(out).toContain("title: x");
    expect(out.match(/---/g)).toHaveLength(2);
    expect(out).not.toContain("## title");
    expect(out).toContain("# H");
  });

  it("comes back out with one undo", () => {
    const editor = makeTestEditor("- one");
    editor.commands.focus("end");
    editor.commands.insertContent("!");
    editor.view.pasteText("- a\n\n# H\n\n[x](y) **b**", event());
    undo(editor.state, editor.view.dispatch);
    expect(toMarkdown(editor)).toBe(onDisk("- one!"));
  });

  it("leaves a table cell as before", () => {
    const table = "| a | b |\n| --- | --- |\n| 1 | 2 |";
    const out = paste("# H", table, (e) => caret(e, "1"));
    expect(out).not.toContain("\n# H");
    expect(out).toContain("1# H");
  });

  it("comes before the ordered-list paste of the stock list extension", () => {
    const editor = makeTestEditor();
    editor.view.pasteText("1. a\n\n# H", event({ "text/plain": "1. a\n\n# H" }));
    expect(toMarkdown(editor)).toBe(onDisk("1. a\n\n# H"));
    const other = makeTestEditor();
    (other.view as unknown as { input: { shiftKey: boolean } }).input.shiftKey = true;
    other.view.pasteText("1. a", event({ "text/plain": "1. a" }));
    expect(other.state.doc.firstChild!.type.name).toBe("paragraph");
  });

  it("stays literal in a code block and in inline code", () => {
    expect(paste("- a\n1. b", "```\nx\n```")).toBe(onDisk("```\nx- a\n1. b\n```"));
    expect(paste("# h", "`code`", (e) => caret(e, "code", 2))).toBe(onDisk("`co# hde`"));
    const editor = makeTestEditor("```\nx\n```");
    editor.commands.focus("end");
    editor.view.pasteText("1. b", event({ "text/plain": "1. b" }));
    expect(toMarkdown(editor)).toBe(onDisk("```\nx1. b\n```"));
  });

  it("reads VS Code's copy of a Markdown file as Markdown, and its code as code", () => {
    const vscode = (mode: string, text: string) => {
      const editor = makeTestEditor();
      editor.view.pasteHTML(
        `<div style="font-family: Menlo"><div><span>${text}</span></div></div>`,
        event({ "text/plain": text, "vscode-editor-data": JSON.stringify({ mode }) }),
      );
      return toMarkdown(editor);
    };
    expect(vscode("markdown", "# H")).toBe(onDisk("# H"));
    expect(vscode("python", "# H")).toBe(onDisk("```python\n# H\n```"));
  });

  it("leaves HTML from a web page as HTML", () => {
    const editor = makeTestEditor();
    editor.view.pasteHTML("<p># not a heading</p>", event({ "text/plain": "# not a heading" }));
    expect(toMarkdown(editor)).toBe(onDisk("\\# not a heading"));
  });

  it("takes 5,000 lines without hanging", () => {
    const md = Array.from(
      { length: 700 },
      (_, i) => `## S${i}\n\ntext **b** https://e.com/${i}\n\n- a\n- b\n  - c\n\n`,
    ).join("");
    expect(md.split("\n").length).toBeGreaterThan(4999);
    const editor = makeTestEditor();
    const start = performance.now();
    editor.view.pasteText(md, event());
    const ms = performance.now() - start;
    console.log(`5,000 lines pasted in ${Math.round(ms)} ms`);
    expect(editor.state.doc.childCount).toBeGreaterThan(1500);
    // jsdom under a loaded test run; the target in the app is one second.
    expect(ms).toBeLessThan(5000);
  });
});

describe("pasting as text (⌘⇧V)", () => {
  it.each(["# H", "- a", "1. x", "**b** [x](y) [[Note]] https://e.com"])(
    "keeps %j as written",
    (text) => {
      const editor = makeTestEditor();
      literal(editor, text);
      expect(editor.state.doc.childCount).toBe(1);
      expect(editor.state.doc.firstChild!.type.name).toBe("paragraph");
      expect(editor.state.doc.textContent).toBe(text);
      editor.state.doc.descendants((n) => void expect(n.marks).toHaveLength(0));
    },
  );

  it("adds no link over a selection", () => {
    const editor = makeTestEditor("read this now");
    editor.commands.setTextSelection({ from: 6, to: 10 });
    expect(editor.state.selection).toBeInstanceOf(TextSelection);
    expect(literal(editor, "docs/prd.md")).toBe(onDisk("read docs/prd.md now"));
  });

  it("gives Monocle's own copy back as its Markdown", () => {
    const from = makeTestEditor("- a\n  - b");
    from.commands.selectAll();
    const { text } = from.view.serializeForClipboard(from.state.selection.content());
    const editor = makeTestEditor();
    literal(editor, text);
    const lines: string[] = [];
    editor.state.doc.forEach((n) => lines.push(n.textContent));
    expect(lines).toEqual(["- a", "  - b"]);
  });

  it("comes back out with one undo", () => {
    const editor = makeTestEditor("x");
    editor.commands.focus("end");
    literal(editor, "# a\n# b");
    undo(editor.state, editor.view.dispatch);
    expect(toMarkdown(editor)).toBe(onDisk("x"));
  });
});

describe("the webview's own paste event", () => {
  function fire(editor: Editor, text: string) {
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", {
      value: { getData: (type: string) => (type === "text/plain" ? text : ""), files: [] },
    });
    editor.view.dom.dispatchEvent(e);
    return toMarkdown(editor);
  }

  it("reads Markdown, leaving escaped signs as they are", () => {
    const md = "1. a\n\n\\*\\*not bold\\*\\*";
    expect(fire(makeTestEditor(), md)).toBe(toMarkdown(makeTestEditor(md)));
  });

  it("keeps the text as written after ⇧ went down", () => {
    const editor = makeTestEditor();
    editor.view.dom.dispatchEvent(
      new KeyboardEvent("keydown", { key: "V", keyCode: 86, shiftKey: true, metaKey: true }),
    );
    fire(editor, "1. **a**");
    expect(editor.state.doc.firstChild!.type.name).toBe("paragraph");
    expect(editor.state.doc.textContent).toBe("1. **a**");
  });
});
