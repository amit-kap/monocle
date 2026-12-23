import { describe, expect, it } from "vitest";
import { undo } from "@tiptap/pm/history";
import type { Editor } from "@tiptap/core";
import { toMarkdown } from "../lib/markdown";
import { makeTestEditor, onDisk } from "./testEditor";

const event = () => new Event("paste") as ClipboardEvent; // jsdom has no ClipboardEvent

/** Paste at the end of a note (or into an empty one) and give what saves. */
function paste(text: string, doc = "") {
  const editor = makeTestEditor(doc);
  editor.commands.focus("end");
  editor.view.pasteText(text, event());
  return toMarkdown(editor);
}

function pasteHtml(html: string) {
  const editor = makeTestEditor();
  editor.view.pasteHTML(html, event());
  return toMarkdown(editor);
}

/** Select `word` in a loaded note. */
function select(editor: Editor, word: string) {
  let from = 0;
  editor.state.doc.descendants((node, pos) => {
    if (!from && node.isText && node.text!.includes(word)) from = pos + node.text!.indexOf(word);
  });
  editor.commands.setTextSelection({ from, to: from + word.length });
}

function over(clip: string, doc = "read this now", word = "this") {
  const editor = makeTestEditor(doc);
  select(editor, word);
  editor.view.pasteText(clip, event());
  return toMarkdown(editor);
}

describe("pasted plain text", () => {
  it.each([
    "see AGENTS.md",
    "see docs/prd.md here",
    "see example.com and www.example.com",
    "main.rs and README.md:12",
    "ftp://example.com/a",
  ])("keeps %s as text", (text) => {
    expect(paste(text)).toBe(onDisk(text));
  });

  it("links web, mailto and email addresses, without the punctuation after them", () => {
    expect(paste("a https://e.com/a. b (http://e.com/b), c mailto:a@b.co d x@y.com.")).toBe(
      onDisk(
        "a <https://e.com/a>. b (<http://e.com/b>), c <mailto:a@b.co> d [x@y.com](mailto:x@y.com).",
      ),
    );
  });

  it("saves a bare address as an autolink", () => {
    expect(paste("https://e.com/a_(b)?c=1&d=2#e")).toBe(onDisk("<https://e.com/a_(b)?c=1&d=2#e>"));
  });

  it("links addresses in every pasted line and list item", () => {
    expect(paste("one https://a.com\n\ntwo AGENTS.md")).toBe(
      onDisk("one <https://a.com>\n\ntwo AGENTS.md"),
    );
  });

  it("still turns a pasted Markdown link into a link", () => {
    expect(paste("[x](https://e.com) and [notes](docs/prd.md) then https://f.com")).toBe(
      onDisk("[x](https://e.com) and [notes](docs/prd.md) then <https://f.com>"),
    );
  });

  it("adds no link inside inline code, a code block or an existing link", () => {
    expect(paste("https://e.com", "`code`")).toBe(onDisk("`codehttps://e.com`"));
    expect(paste("https://e.com", "```\nx\n```")).toBe(onDisk("```\nxhttps://e.com\n```"));
    const editor = makeTestEditor("[abcdef](https://o.com)");
    editor.commands.setTextSelection(4);
    editor.view.pasteText("https://e.com", event());
    expect(toMarkdown(editor)).toBe(onDisk("[abchttps://e.comdef](https://o.com)"));
  });

  it("links an address pasted right after a link", () => {
    const editor = makeTestEditor("[abc](https://o.com)");
    editor.commands.focus("end");
    editor.view.pasteText("https://e.com", event());
    expect(toMarkdown(editor)).toBe(onDisk("[abc](https://o.com)<https://e.com>"));
  });

  it("comes back out with one undo", () => {
    const editor = makeTestEditor("before");
    editor.commands.focus("end");
    editor.view.pasteText(" https://e.com", event());
    undo(editor.state, editor.view.dispatch);
    expect(toMarkdown(editor)).toBe(onDisk("before"));
  });
});

describe("pasted HTML", () => {
  it("keeps real links, also one whose text holds an address", () => {
    expect(pasteHtml('<p><a href="https://e.com/p">see https://f.com now</a></p>')).toBe(
      onDisk("[see https://f.com now](https://e.com/p)"),
    );
    expect(pasteHtml('<p><a href="https://e.com/p">see https://f.com</a></p>')).toBe(
      onDisk("[see https://f.com](https://e.com/p)"),
    );
  });

  it("adds no link to file names", () => {
    expect(pasteHtml("<p>see <b>AGENTS.md</b> and docs/prd.md</p>")).toBe(
      onDisk("see **AGENTS.md** and docs/prd.md"),
    );
  });
});

describe("pasting the editor's own copy", () => {
  it("leaves a typed address as text", () => {
    expect(pasteHtml('<p data-pm-slice="1 1 []">https://e.com</p>')).toBe(onDisk("https://e.com"));
  });
});

describe("pasting over a selection", () => {
  it.each([
    ["https://e.com/a", "[this](https://e.com/a)"],
    ["http://AGENTS.md", "[this](http://AGENTS.md)"],
    ["mailto:a@b.co", "[this](mailto:a@b.co)"],
    ["a@b.co", "[this](mailto:a@b.co)"],
    ["./other.md", "[this](./other.md)"],
    ["../a/b.md", "[this](../a/b.md)"],
    ["docs/prd.md", "[this](docs/prd.md)"],
    ["AGENTS.md", "[this](AGENTS.md)"],
    ["Notes.MARKDOWN", "[this](Notes.MARKDOWN)"],
    ["a.md#Some-heading", "[this](a.md#Some-heading)"],
    ["./My note.md", "[this](<./My note.md>)"],
    ["docs/My note.md#A part", "[this](<docs/My note.md#A part>)"],
    ["AGENTS.md\n", "[this](AGENTS.md)"],
  ])("links it to %j", (clip, linked) => {
    expect(over(clip)).toBe(onDisk(`read ${linked} now`));
  });

  it.each([
    "word",
    "example.com",
    "main.rs",
    "README.md:12",
    "/Users/a/b.md",
    "file:b.md",
    "javascript:alert(1)",
    "javascript:x.md",
    "see docs/prd.md",
  ])("replaces the selection with %s", (clip) => {
    expect(over(clip)).toBe(onDisk(`read ${clip} now`));
  });

  it("leaves a home path as text", () => {
    expect(over("~/b.md")).toBe(onDisk("read \\~/b.md now"));
  });

  it("is an ordinary paste in a code block and on inline code", () => {
    expect(over("docs/prd.md", "```\nread this now\n```")).toBe(
      onDisk("```\nread docs/prd.md now\n```"),
    );
    expect(over("https://e.com", "`read this now`")).toBe(onDisk("`read https://e.com now`"));
    expect(over("docs/prd.md", "a `this` b")).not.toContain("](");
  });

  it("comes back out with one undo", () => {
    const editor = makeTestEditor("read this now");
    select(editor, "this");
    editor.view.pasteText("docs/prd.md", event());
    undo(editor.state, editor.view.dispatch);
    expect(toMarkdown(editor)).toBe(onDisk("read this now"));
  });
});

describe("typed addresses", () => {
  it("stay plain text", () => {
    const editor = makeTestEditor();
    for (const char of "go https://e.com now") {
      const { from, to } = editor.state.selection;
      const typed = editor.view.someProp("handleTextInput", (f) =>
        f(editor.view, from, to, char, () => editor.state.tr.insertText(char, from, to)),
      );
      if (!typed) editor.view.dispatch(editor.state.tr.insertText(char, from, to));
    }
    expect(toMarkdown(editor)).toBe(onDisk("go https://e.com now"));
  });
});
