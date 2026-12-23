import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Editor } from "@tiptap/core";
import { EditorContent } from "@tiptap/react";
import type { Node as PMNode } from "@tiptap/pm/model";
import { toMarkdown } from "../lib/markdown";
import { composeNote, loadNote } from "../lib/compose";
import { setImagePicker } from "./slashItems";
import { slashItemsFor } from "./extensions/SlashCommand";
import { makeTestEditor } from "./testEditor";

const TABLE = "| h | b |\n| --- | --- |\n| one | two |\n";

const tick = () => new Promise((done) => setTimeout(done, 20));

const open = (markdown = TABLE) => makeTestEditor(markdown);

const serialize = (editor: Editor, doc: PMNode): string =>
  (
    editor.storage as unknown as { markdown: { serializer: { serialize(node: PMNode): string } } }
  ).markdown.serializer.serialize(doc);

function caretAfter(editor: Editor, word: string): void {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text!.includes(word))
      at = pos + node.text!.indexOf(word) + word.length;
  });
  editor.commands.setTextSelection(at);
}

/** The caret in the first cell of a row. */
function caretIn(editor: Editor, row: number): void {
  const table = editor.state.doc.firstChild!;
  let pos = 1;
  for (let i = 0; i < row; i++) pos += table.child(i).nodeSize;
  editor.commands.setTextSelection(pos + 3);
}

function press(editor: Editor, key: string): void {
  editor.view.someProp("handleKeyDown", (handle) =>
    handle(editor.view, new KeyboardEvent("keydown", { key })),
  );
}

function type(editor: Editor, char: string): void {
  const { from, to } = editor.state.selection;
  const insert = () => editor.state.tr.insertText(char, from, to);
  const handled = editor.view.someProp("handleTextInput", (handle) =>
    handle(editor.view, from, to, char, insert),
  );
  if (!handled) editor.view.dispatch(insert());
}

function paste(editor: Editor, data: { text?: string; html?: string }): void {
  const event = new Event("paste") as ClipboardEvent;
  if (data.html) editor.view.pasteHTML(data.html, event);
  else editor.view.pasteText(data.text!, event);
}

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

describe("Return in a cell", () => {
  it.each([
    ["header", "h", "| h<br>new | b |\n| --- | --- |\n| one | two |\n"],
    ["body", "one", "| h | b |\n| --- | --- |\n| one<br>new | two |\n"],
  ])("breaks the line inside a %s cell", (_, word, saved) => {
    const editor = open();
    caretAfter(editor, word);
    press(editor, "Enter");
    editor.commands.insertContent("new");
    expect(toMarkdown(editor)).toBe(saved);
    expect(toMarkdown(open(saved))).toBe(saved);
    expect(open(saved).state.doc.firstChild!.toJSON()).toEqual(editor.state.doc.firstChild!.toJSON());
  });

  it("breaks before a space without leaving it at the start of the line", () => {
    const editor = open("| h |\n| --- |\n| one two |\n");
    caretAfter(editor, "one");
    press(editor, "Enter");
    const saved = "| h |\n| --- |\n| one<br>two |\n";
    expect(toMarkdown(editor)).toBe(saved);
    expect(open(saved).state.doc.firstChild!.child(1).firstChild!.firstChild!.child(1).type.name).toBe(
      "hardBreak",
    );
  });

  it.each(["x <br> y", "a<br>", "<br>", "`a<br>b`", "<br><br>b", "**a**<br>_b_"])(
    "leaves a written %j as it was after an edit elsewhere",
    (written) => {
      const source = `| h |\n| --- |\n| ${written.replace("_b_", "*b*")} |\n`;
      expect(toMarkdown(open(source))).toBe(source);
    },
  );

  it("keeps Tab moving between cells", () => {
    const editor = open();
    caretAfter(editor, "one");
    press(editor, "Tab");
    expect(editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to)).toBe("two");
  });

  it("still splits a paragraph outside a table", () => {
    const editor = open("ab\n");
    caretAfter(editor, "a");
    press(editor, "Enter");
    expect(toMarkdown(editor)).toBe("a\n\nb\n");
  });

  it("leaves Return to the slash menu when it is open", async () => {
    const editor = open();
    // The menu is a React component: it needs the editor's React mount.
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    root.render(createElement(EditorContent, { editor }));
    await tick();
    caretAfter(editor, "one");
    const picked = vi.fn();
    setImagePicker(picked);
    for (const char of " /image") type(editor, char);
    await tick();
    press(editor, "Enter");
    expect(picked).toHaveBeenCalled();
    setImagePicker(null);
    root.unmount();
  });
});

describe("several lines pasted into a cell", () => {
  it("keeps plain lines, marks and wiki links", () => {
    const editor = open();
    caretAfter(editor, "one");
    paste(editor, { text: " a\n**b** [[N]]\n- c" });
    const saved = "| h | b |\n| --- | --- |\n| one a<br>**b** [[N]]<br>- c | two |\n";
    expect(toMarkdown(editor)).toBe(saved);
    expect(toMarkdown(open(saved))).toBe(saved);
  });

  it("keeps the lines of HTML blocks and lists, with links and images", () => {
    const editor = open();
    caretAfter(editor, "one");
    paste(editor, {
      html: '<p>a <a href="u">l</a></p><h2>head</h2><ul><li><p>x</p></li><li><p><img src="i.png" alt="i"></p></li></ul><ol start="3"><li>n</li></ol><blockquote><p>q</p></blockquote><pre><code>c1\nc|2</code></pre>',
    });
    const saved =
      "| h | b |\n| --- | --- |\n| onea [l](u)<br>head<br>- x<br>- ![i](i.png)<br>3. n<br>q<br>`c1`<br>`c\\|2` | two |\n";
    expect(toMarkdown(editor)).toBe(saved);
    expect(toMarkdown(open(saved))).toBe(saved);
  });

  it("leaves the caret after what was pasted, before the text that followed", () => {
    const editor = open();
    caretAfter(editor, "on");
    paste(editor, { html: "<ul><li>x</li><li>y</li></ul>" });
    editor.commands.insertContent("C");
    expect(toMarkdown(editor)).toContain("| onx<br>- yCe | two |");
  });

  it("goes into every selected cell without breaking the table", () => {
    const editor = open();
    const at: number[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "tableCell") at.push(pos);
    });
    editor.commands.setCellSelection({ anchorCell: at[0], headCell: at[1] });
    paste(editor, { text: "a\nb" });
    expect(toMarkdown(editor)).toBe("| h | b |\n| --- | --- |\n| a<br>b | a<br>b |\n");
  });

  it("still pastes copied cells as cells", () => {
    const editor = open();
    caretAfter(editor, "one");
    paste(editor, { html: "<table><tbody><tr><td><p>x</p><p>y</p></td><td>z</td></tr></tbody></table>" });
    expect(toMarkdown(editor)).toBe("| h | b |\n| --- | --- |\n| x<br>y | z |\n");
  });
});

describe("blocks that end up in a cell", () => {
  const cell = (content: object[]) => ({ type: "tableCell", content });
  const text = (value: string) => ({ type: "text", text: value });
  const p = (value: string) => ({ type: "paragraph", content: value ? [text(value)] : [] });
  const blocks = [
    p("a|b"),
    p(""),
    { type: "heading", attrs: { level: 2 }, content: [text("head")] },
    { type: "bulletList", content: [{ type: "listItem", content: [p("li")] }] },
    { type: "codeBlock", content: [text("x\ny")] },
    { type: "rawHtmlBlock", attrs: { html: "<div>\n</div>" } },
  ];
  const flat = "a\\|b<br>head<br>- li<br>`x`<br>`y`<br><div><br></div>";

  it("are flattened to lines as they are set", () => {
    const editor = open();
    editor.commands.setContent({
      type: "doc",
      content: [
        {
          type: "table",
          content: [
            { type: "tableRow", content: [{ type: "tableHeader", content: [p("h")] }] },
            { type: "tableRow", content: [cell(blocks)] },
          ],
        },
      ],
    });
    expect(toMarkdown(editor)).toBe(`| h |\n| --- |\n| ${flat} |\n`);
  });

  // Past the editor's own guard: the serializer alone must hold.
  it("never cost the file its delimiter row or any text", () => {
    const editor = open();
    const { schema } = editor.state;
    const doc = schema.nodeFromJSON({
      type: "doc",
      content: [
        {
          type: "table",
          content: [
            { type: "tableRow", content: [cell(blocks), cell([p("two")])] },
            {
              type: "tableRow",
              content: [{ type: "tableHeader", attrs: { colspan: 2 }, content: [p("wide")] }],
            },
            { type: "tableRow", content: [cell([p("")]), cell([p("end")])] },
          ],
        },
      ],
    });
    expect(serialize(editor, doc)).toBe(
      `| ${flat} | two |\n| --- | --- |\n| wide |  |\n|  | end |\n`,
    );
  });

  it.each(["- ", "1. ", "1) ", "# ", "> ", "[ ] ", "---", "``` "])(
    "are not made by typing %j",
    (typed) => {
      const editor = open("| h |\n| --- |\n|  |\n");
      caretIn(editor, 1);
      for (const char of typed) type(editor, char);
      expect(editor.state.doc.firstChild!.child(1).textContent).toBe(typed);
    },
  );

  it("are not made by typing a fence and Return", () => {
    const editor = open("| h |\n| --- |\n|  |\n");
    caretIn(editor, 1);
    for (const char of "```") type(editor, char);
    press(editor, "Enter");
    editor.commands.insertContent("z");
    expect(toMarkdown(editor)).toBe("| h |\n| --- |\n| \\`\\`\\`<br>z |\n");
  });

  it.each(["toggleBulletList", "toggleBlockquote", "toggleCodeBlock"] as const)(
    "are not made by %s",
    (command) => {
      const editor = open();
      caretAfter(editor, "one");
      editor.commands[command]();
      expect(toMarkdown(editor)).toBe(TABLE);
    },
  );

  it("are not offered by the slash menu", () => {
    const editor = open();
    caretAfter(editor, "one");
    expect(slashItemsFor(editor, "").map((item) => item.title)).toEqual(["Image", "Footnote"]);
  });
});
