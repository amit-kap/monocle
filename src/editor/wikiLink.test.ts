import { describe, expect, it, vi } from "vitest";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { DOMParser } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/core";
import { composeNote, loadNote } from "../lib/compose";
import { toMarkdown } from "../lib/markdown";
import { makeTestEditor, onDisk } from "./testEditor";
import { setWikiContext } from "./extensions/WikiLink";

const links = (editor: Editor) => {
  const out: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === "wikiLink") out.push(node.attrs.source);
  });
  return out;
};

/** Load a note, type a word at the end of its first paragraph or cell, save. */
function editNear(text: string, at?: (editor: Editor) => number) {
  const editor = makeTestEditor();
  const note = loadNote(text, (body) => {
    editor.commands.setContent(body, { emitUpdate: false });
    return toMarkdown(editor);
  });
  expect(composeNote(note, toMarkdown(editor))).toBe(text);
  let end = 0;
  editor.state.doc.descendants((node, pos) => {
    if (!end && node.isTextblock) end = pos + node.nodeSize - 1;
  });
  editor.commands.insertContentAt(at?.(editor) ?? end, " more");
  return { editor, saved: composeNote(note, toMarkdown(editor)) };
}

const FORMS = [
  "[[Note]]",
  "[[folder/Note]]",
  "[[Note.md]]",
  "[[Note|shown text]]",
  "[[Note#Heading]]",
  "[[folder/Note.md#A heading|shown *text*]]",
  "[[snake_case_note]]",
  "[[a<b>]]",
  "[[Note\\|in a table's spelling]]",
];

describe("wiki link round-trip", () => {
  it.each(FORMS)("keeps %s, untouched and beside an edit", (form) => {
    const { editor, saved } = editNear(`See ${form} here\n`);
    expect(links(editor)).toEqual([form]);
    expect(saved).toBe(`See ${form} here more\n`);
  });

  it.each([
    "**[[a]]** and *[[b]]* and ~~[[c]]~~.",
    "[[a]][[b]]",
    "[[a]], [[b]].",
    "# Head [[a]]",
    "- item [[a]]",
    "- [ ] task [[a]]",
    "> quote [[a]]",
    "Text[^1] [[a]]\n\n[^1]: Note [[b]]",
    "\\![[a]] not an embed",
    "[[a]]\\(beside)",
    "\\\\[[a]]",
    "<kbd>K</kbd> [[a]]",
  ])("keeps %s after an edit", (line) => {
    const { saved } = editNear(`${line}\n`);
    expect(saved).toBe(`${line.replace(/^[^\n]*/, "$& more")}\n`);
  });

  it("keeps the escaped bar inside a table cell", () => {
    const text = "| a [[n\\|alias]] | b |\n| --- | --- |\n| [[m]] | [[k#h\\|z]] |\n";
    const { editor, saved } = editNear(text);
    expect(links(editor)).toEqual(["[[n|alias]]", "[[m]]", "[[k#h|z]]"]);
    expect(saved).toBe(text.replace("[[n\\|alias]]", "[[n\\|alias]] more"));
  });

  it.each([
    "`[[code]]`",
    "```\n[[fenced]]\n```",
    "\\[\\[escaped]]",
    "\\[[escaped]]",
    "[[]]",
    "[[two\nlines]]",
    "[[a [nested] b]]",
    "![[embed]]",
    "<!-- [[comment]] -->",
    "<div>\n[[block]]\n</div>",
    '<span title="[[attr]]">x</span>',
    "[[x]](https://example.com)",
    "[[x]][ref]\n\n[ref]: https://example.com",
    "[see [[x]] here](https://example.com)",
    "![alt [[x]]](p.png)",
  ])("%s is not a wiki link", (text) => {
    const editor = makeTestEditor(`${text}\n`);
    expect(links(editor)).toEqual([]);
  });

  it("parses [[x]](url) and [[x]][ref] as links, as before", () => {
    for (const text of ["[[x]](https://e.com)", "[[x]][r]\n\n[r]: https://e.com"]) {
      const editor = makeTestEditor(text);
      expect(editor.getHTML()).toContain('href="https://e.com">[x]</a>');
    }
  });

  it("keeps an image's alt text that looks like a wiki link", () => {
    const editor = makeTestEditor("![alt [[x]]](p.png)");
    expect(editor.getHTML()).toContain('alt="alt [[x]]"');
  });

  it("survives copy and paste inside the editor", () => {
    const editor = makeTestEditor("a [[Note|n]] b");
    editor.commands.selectAll();
    const { dom, text } = editor.view.serializeForClipboard(
      editor.state.doc.slice(0, editor.state.doc.content.size),
    );
    expect(text).toBe("a [[Note|n]] b");
    const pasted = DOMParser.fromSchema(editor.schema).parse(dom);
    editor.commands.setContent("", { emitUpdate: false });
    editor.view.dispatch(editor.state.tr.replaceWith(0, editor.state.doc.content.size, pasted.content));
    expect(toMarkdown(editor)).toBe(onDisk("a [[Note|n]] b"));
  });

  it("escapes a `!` or `(` that comes to sit against a link", () => {
    const editor = makeTestEditor("wow [[a]] (b)");
    editor.commands.deleteRange({ from: 6, to: 7 });
    editor.commands.deleteRange({ from: 4, to: 5 });
    editor.commands.insertContentAt(4, "!");
    const saved = toMarkdown(editor);
    expect(saved).toBe(onDisk("wow\\![[a]]\\(b)"));
    expect(links(makeTestEditor(saved))).toEqual(["[[a]]"]);
  });
});

function type(editor: Editor, text: string) {
  for (const ch of text) {
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp("handleTextInput", (f) =>
      f(editor.view, from, to, ch, () => editor.state.tr.insertText(ch, from, to)),
    );
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(ch, from, to));
  }
}

const press = (editor: Editor, key: string) =>
  editor.view.someProp("handleKeyDown", (f) => f(editor.view, new KeyboardEvent("keydown", { key })));

describe("typing a wiki link", () => {
  it("turns into a link on the last bracket, and one undo gives the text back", () => {
    const editor = makeTestEditor();
    type(editor, "see [[My note|mine]]");
    expect(links(editor)).toEqual(["[[My note|mine]]"]);
    expect(toMarkdown(editor)).toBe(onDisk("see [[My note|mine]]"));
    editor.commands.undo();
    expect(links(editor)).toEqual([]);
    expect(editor.state.doc.textContent).toBe("see [[My note|mine]]");
  });

  it("keeps the marks around it", () => {
    const editor = makeTestEditor("**bold**");
    editor.commands.setTextSelection(5);
    type(editor, " [[a]]");
    expect(toMarkdown(editor)).toBe(onDisk("**bold [[a]]**"));
  });

  it.each(["![[a]]", "\\[[a]]", "[[]]", "[[ ]]", "a]]"])("leaves %s as text", (text) => {
    const editor = makeTestEditor();
    type(editor, text);
    expect(links(editor)).toEqual([]);
    expect(editor.state.doc.textContent).toBe(text);
  });

  it("leaves code alone", () => {
    const block = makeTestEditor("```\nx\n```");
    block.commands.setTextSelection(2);
    type(block, "[[a]]");
    expect(links(block)).toEqual([]);
    const span = makeTestEditor("`code` end");
    span.commands.setTextSelection(3);
    type(span, "[[a]]");
    expect(links(span)).toEqual([]);
  });

  it("can be opened as text with Enter and closed again", () => {
    const editor = makeTestEditor("- see [[a]]");
    let at = 0;
    editor.state.doc.descendants((n, pos) => {
      if (n.type.name === "wikiLink") at = pos;
    });
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)));
    press(editor, "Enter");
    expect(links(editor)).toEqual([]);
    expect(editor.state.doc.textContent).toBe("see [[a");
    type(editor, "bc]]");
    expect(links(editor)).toEqual(["[[abc]]"]);
    expect(toMarkdown(editor)).toBe(onDisk("- see [[abc]]"));
  });

  it("is removed with Backspace when selected", () => {
    const editor = makeTestEditor("see [[a]] now");
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 5)));
    press(editor, "Backspace");
    expect(links(editor)).toEqual([]);
  });

  it("turns text that comes in at once into a link", () => {
    const editor = makeTestEditor();
    const { view } = editor;
    const text = "See [[06 Tables]]";
    const { from } = view.state.selection;
    expect(view.someProp("handleTextInput", (f) => f(view, from, from, text, () => view.state.tr))).toBe(true);
    expect(toMarkdown(editor).trim()).toBe(text);
    expect(links(editor)).toEqual(["[[06 Tables]]"]);
  });

  it("turns pasted text into links, except in code, and an embed stays as it was", () => {
    const event = () => new Event("paste") as ClipboardEvent; // jsdom has no ClipboardEvent
    const editor = makeTestEditor();
    editor.view.pasteText("See [[a]] and [[b|bee]]\n\nthen ![[c]]", event());
    expect(links(editor)).toEqual(["[[a]]", "[[b|bee]]"]);
    expect(toMarkdown(editor)).toContain("See [[a]] and [[b|bee]]");
    const code = makeTestEditor("```\nx\n```\n");
    code.view.pasteText("[[a]]", event());
    expect(links(code)).toEqual([]);
    const span = makeTestEditor();
    span.view.pasteHTML("<p><code>[[a]]</code> [[b]]</p>", event());
    expect(links(span)).toEqual(["[[b]]"]);
  });

  it("leaves Enter alone elsewhere", () => {
    const editor = makeTestEditor("see [[a]]");
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 2)));
    press(editor, "Enter");
    expect(links(editor)).toEqual(["[[a]]"]);
    expect(editor.state.doc.childCount).toBe(2);
  });
});

describe("a wiki link on screen", () => {
  const notes = [{ path: "/p/Note.md" }, { path: "/p/a.md" }];
  const dom = (editor: Editor) => [...editor.view.dom.querySelectorAll<HTMLElement>(".wiki-link")];

  it("shows the alias or the target, and marks a missing note without changing the document", () => {
    setWikiContext({ notes, path: "/p/a.md", open: null });
    const editor = makeTestEditor("[[note#Top]] [[Note|alias]] [[gone]]");
    const [a, b, gone] = dom(editor);
    expect([a.textContent, b.textContent, gone.textContent]).toEqual(["note#Top", "alias", "gone"]);
    expect(a.classList.contains("wiki-link-missing")).toBe(false);
    expect(gone.classList.contains("wiki-link-missing")).toBe(true);
    expect(gone.getAttribute("aria-label")).toBe("gone (no note with this name)");
    const before = editor.state.doc;
    setWikiContext({ notes: [...notes, { path: "/p/gone.md" }], path: "/p/a.md", open: null });
    expect(gone.classList.contains("wiki-link-missing")).toBe(false);
    expect(gone.hasAttribute("aria-label")).toBe(false);
    expect(editor.state.doc).toBe(before);
  });

  it("opens on click, in a new tab with ⌘, and does nothing without a match", () => {
    const open = vi.fn();
    setWikiContext({ notes, path: "/p/a.md", open });
    const editor = makeTestEditor("[[Note#Top]] [[gone]]");
    const click = (pos: number, init: MouseEventInit = {}) => {
      const node = editor.state.doc.nodeAt(pos)!;
      return editor.view.someProp("handleClickOn", (f) =>
        f(editor.view, pos, node, pos, new MouseEvent("click", { button: 0, ...init }), true),
      );
    };
    click(1);
    click(1, { metaKey: true });
    click(3);
    click(1, { shiftKey: true });
    expect(open.mock.calls).toEqual([
      ["/p/Note.md", "Top", false],
      ["/p/Note.md", "Top", true],
    ]);
  });
});
