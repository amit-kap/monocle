import { beforeEach, describe, expect, it, vi } from "vitest";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { Editor } from "@tiptap/core";
import { makeTestEditor, onDisk } from "./testEditor";
import { setWikiContext } from "./extensions/WikiLink";
import { toMarkdown } from "../lib/markdown";
import { editLink, insertLink, linkRangeAt, linkSelection, removeLink } from "../lib/linkEdit";
import { findAnchor } from "../lib/wikiOpen";
import { openHref } from "../lib/linkOpen";
import { parseHeadings } from "../lib/outline";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(async () => {}) }));

const open = vi.fn();
const notes = [{ path: "/p/a.md" }, { path: "/p/sub/b c.md" }, { path: "/p/d.markdown" }];

beforeEach(() => {
  open.mockClear();
  vi.mocked(openUrl).mockClear();
  setWikiContext({ notes, path: "/p/a.md", open });
});

/** Type as the DOM would report it, one character at a time. */
function type(editor: Editor, text: string) {
  for (const ch of text) {
    const { from, to } = editor.state.selection;
    const insert = () => editor.state.tr.insertText(ch, from, to);
    const handled = editor.view.someProp("handleTextInput", (f) =>
      f(editor.view, from, to, ch, insert),
    );
    if (!handled) editor.view.dispatch(insert());
  }
}

/** The position just after the first `text` in the note. */
function after(editor: Editor, text: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    const at = node.isText ? node.text!.indexOf(text) : -1;
    if (found < 0 && at >= 0) found = pos + at + text.length;
  });
  return found;
}

function at(content: string, text: string) {
  const editor = makeTestEditor(content);
  editor.commands.setTextSelection(after(editor, text));
  return editor;
}

describe("typing at a link's edges", () => {
  it("a space at the end leaves the link, and so does what follows; undo works", () => {
    const editor = at("see [x](other.md)\n", "x");
    type(editor, " more");
    expect(toMarkdown(editor)).toBe(onDisk("see [x](other.md) more"));
    editor.commands.undo();
    expect(toMarkdown(editor)).toBe(onDisk("see [x](other.md)"));
  });

  it("letters at the end extend it, and typing inside is unchanged", () => {
    const editor = at("[ab](other.md)\n", "ab");
    type(editor, "c");
    editor.commands.setTextSelection(2);
    type(editor, " ");
    expect(toMarkdown(editor)).toBe(onDisk("[a bc](other.md)"));
  });

  it("the start stays outside, at the start of a block too", () => {
    const editor = makeTestEditor("[x](other.md)\n");
    editor.commands.setTextSelection(1);
    type(editor, "a ");
    expect(toMarkdown(editor)).toBe(onDisk("a [x](other.md)"));
  });

  it("leaves an autolink as it was", () => {
    const editor = at("<https://x.com>\n", "x.com");
    type(editor, " y");
    expect(toMarkdown(editor)).toBe(onDisk("<https://x.com> y"));
  });
});

function click(editor: Editor, init: MouseEventInit = {}) {
  const link = editor.view.dom.querySelector("a")!;
  const event = new MouseEvent("mouseup", { button: 0, bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, "target", { value: link });
  const handled = editor.view.someProp("handleClick", (f) => f(editor.view, 1, event));
  return { handled, prevented: event.defaultPrevented };
}

describe("clicking a link", () => {
  it("opens a relative note, decoded, with its heading; ⌘ asks for a new tab", () => {
    click(makeTestEditor("[x](sub/b%20c.md#Some-Part)\n"));
    expect(open).toHaveBeenLastCalledWith("/p/sub/b c.md", "Some-Part", false, true);
    click(makeTestEditor("[x](<./sub/b c.md>)\n"), { metaKey: true });
    expect(open).toHaveBeenLastCalledWith("/p/sub/b c.md", "", true, true);
    click(makeTestEditor("[x](d.markdown)\n"));
    expect(open).toHaveBeenLastCalledWith("/p/d.markdown", "", false, true);
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("goes to a heading of this note", () => {
    click(makeTestEditor("[x](#a-part)\n"));
    expect(open).toHaveBeenCalledWith("/p/a.md", "a-part", false, true);
  });

  it("does nothing for a missing note, another file, outside, or a scheme", () => {
    for (const href of ["gone.md", "img.png", "../else/a.md", "javascript:alert(1)", "file:///p/a.md", "//host/a.md"]) {
      const result = click(makeTestEditor(`[x](${href})\n`));
      // `javascript:` may not even parse as a link.
      if (result.handled) expect(result.prevented).toBe(true);
      openHref(href, false);
    }
    expect(open).not.toHaveBeenCalled();
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("opens web and mail links outside, and never lets the webview follow", () => {
    const editor = makeTestEditor("[x](https://x.com)\n");
    expect(click(editor).prevented).toBe(true);
    expect(openUrl).toHaveBeenCalledWith("https://x.com");
    openHref("mailto:a@b.co", false);
    expect(openUrl).toHaveBeenCalledWith("mailto:a@b.co");
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    editor.view.dom.querySelector("a")!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe("heading anchors", () => {
  const headings = parseHeadings("# Hello, World!\n\n## The `a_b` [c](d.md)\n\n## Twice\n\n## Twice\n\n## Ünï code\n");

  it("matches GitHub slugs and plain heading text", () => {
    expect(findAnchor(headings, "hello-world")?.index).toBe(0);
    expect(findAnchor(headings, "Hello, World!")?.index).toBe(0);
    expect(findAnchor(headings, "the-a_b-c")?.index).toBe(1);
    expect(findAnchor(headings, "twice-1")?.index).toBe(3);
    expect(findAnchor(headings, "ünï-code")?.index).toBe(4);
    expect(findAnchor(headings, "nothing")).toBeNull();
  });
});

describe("editing a link", () => {
  const range = (editor: Editor, text: string) => linkRangeAt(editor.state.doc, after(editor, text))!;

  it("finds the whole link, marks inside it included", () => {
    const editor = makeTestEditor("a [b **c** d](other.md) e\n");
    const found = range(editor, "c");
    expect(editor.state.doc.textBetween(found.from, found.to)).toBe("b c d");
    expect(linkRangeAt(editor.state.doc, 1)).toBeNull();
  });

  it("changes the address and keeps the text, in one undo", () => {
    const editor = makeTestEditor('[b **c**](old.md "T")\n');
    editLink(editor, range(editor, "b"), "new note.md");
    expect(toMarkdown(editor)).toBe(onDisk('[b **c**](<new note.md> "T")'));
    editor.commands.undo();
    expect(toMarkdown(editor)).toBe(onDisk('[b **c**](old.md "T")'));
  });

  it("an autolink's text follows its address", () => {
    const editor = makeTestEditor("<https://a.com>\n");
    editLink(editor, range(editor, "a.com"), "https://b.com");
    expect(toMarkdown(editor)).toBe(onDisk("<https://b.com>"));
  });

  it("an unchanged or code-running address changes nothing; an empty one removes", () => {
    const editor = makeTestEditor("[x](pic.png)\n");
    editLink(editor, range(editor, "x"), "pic.png");
    editLink(editor, range(editor, "x"), "javascript:alert(1)");
    expect(toMarkdown(editor)).toBe(onDisk("[x](pic.png)"));
    editLink(editor, range(editor, "x"), "https://");
    expect(toMarkdown(editor)).toBe(onDisk("x"));
  });

  it("remove keeps the text", () => {
    const editor = makeTestEditor("a [b](other.md) c\n");
    removeLink(editor, range(editor, "b"));
    expect(toMarkdown(editor)).toBe(onDisk("a b c"));
  });

  it("the selection's field links, relinks an autolink, and unlinks", () => {
    const editor = makeTestEditor("word\n");
    editor.commands.setTextSelection({ from: 1, to: 5 });
    linkSelection(editor, "other.md");
    expect(toMarkdown(editor)).toBe(onDisk("[word](other.md)"));
    const auto = makeTestEditor("<https://a.com>\n");
    auto.commands.setTextSelection({ from: 1, to: 3 });
    linkSelection(auto, "https://b.com");
    expect(toMarkdown(auto)).toBe(onDisk("[https://a.com](https://b.com)"));
    linkSelection(auto, "https://");
    expect(toMarkdown(auto)).not.toContain("b.com");
  });

  it("inserts the address as linked text", () => {
    const editor = at("go \n", "go");
    insertLink(editor, editor.state.selection.from, "other.md");
    expect(toMarkdown(editor)).toContain("go[other.md](other.md)");
    insertLink(editor, 1, "javascript:alert(1)");
    expect(toMarkdown(editor)).not.toContain("javascript");
  });
});
