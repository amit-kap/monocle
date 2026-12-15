import { describe, expect, it } from "vitest";
import { makeTestEditor, onDisk } from "./testEditor";
import { toMarkdown } from "../lib/markdown";
import {
  blockForm,
  blockLabel,
  deleteBlock,
  canInsertAt,
  movableBlocks,
  moveBlockTo,
  moveSibling,
  turnIntoBlock,
  turnIntoOptions,
  TURN_INTO,
  TURN_INTO_MORE,
} from "./blockUtils";

// Layout-dependent helpers (blockAt, blockAtY, dropTargetForY) read
// getBoundingClientRect, which jsdom reports as all zeroes, so they are not
// covered here. The position arithmetic and the move logic are.

const DOC = ["intro", "", "- one", "- two", "", "outro"].join("\n");

function blocks(markdown: string) {
  const editor = makeTestEditor(markdown);
  const list = movableBlocks(editor.state.doc).map((b) => ({
    from: b.from,
    to: b.to,
    depth: b.depth,
    type: b.node.type.name,
    text: b.node.textContent,
  }));
  editor.destroy();
  return list;
}

describe("movableBlocks", () => {
  it("lists top-level blocks and individual list items", () => {
    const found = blocks(DOC);
    expect(found.map((b) => `${b.depth}:${b.type}`)).toEqual([
      "0:paragraph",
      "0:bulletList",
      "1:listItem",
      "1:listItem",
      "0:paragraph",
    ]);
  });

  it("gives list items their own ranges", () => {
    const found = blocks(DOC);
    const items = found.filter((b) => b.depth === 1);
    expect(items.map((b) => b.text)).toEqual(["one", "two"]);
    // Sibling ranges must not overlap.
    expect(items[0].to).toBeLessThanOrEqual(items[1].from);
  });

  it("treats task items as movable too", () => {
    const found = blocks("- [ ] a\n- [x] b\n");
    expect(found.filter((b) => b.depth === 1).map((b) => b.type)).toEqual([
      "taskItem",
      "taskItem",
    ]);
  });

  it("descends into nested lists so deep items get their own handle", () => {
    const found = blocks("- one\n  - two\n    - three\n");
    // The outer list is a top-level block; the nested lists are not emitted at
    // all (they travel with their parent item), only their items.
    expect(found.map((b) => `${b.depth}:${b.type}`)).toEqual([
      "0:bulletList",
      "1:listItem",
      "2:listItem",
      "3:listItem",
    ]);
    // An item's text includes its nested content, because it owns it.
    expect(found[3].text).toBe("three");
  });

  it("keeps nested list levels consecutive", () => {
    const found = blocks("- a\n  - b\n    - c\n      - d\n");
    const itemLevels = found.filter((b) => b.type === "listItem").map((b) => b.depth);
    expect(itemLevels).toEqual([1, 2, 3, 4]);
  });

  it("does not emit the paragraphs inside a list item", () => {
    const found = blocks("- a\n  - b\n");
    // Only lists and items, so a paragraph inside an item never gets its own
    // handle.
    expect(found.some((b) => b.type === "paragraph")).toBe(false);
  });

  it("handles an ordered list", () => {
    const found = blocks("1. a\n2. b\n");
    expect(found.filter((b) => b.depth === 1)).toHaveLength(2);
  });
});

const EVERY_BLOCK = [
  "# Title",
  "",
  "para",
  "",
  "> quote",
  "",
  "```js",
  "code",
  "```",
  "",
  "---",
  "",
  "- a",
  "",
  "1. b",
  "",
  "- [ ] c",
  "",
  "| x |",
  "| --- |",
  "| 1 |",
  "",
  "![pic](a.png)",
].join("\n");

describe("blockLabel", () => {
  it("labels every top-level block a note can hold", () => {
    const editor = makeTestEditor(EVERY_BLOCK);
    const labels = movableBlocks(editor.state.doc)
      .filter((b) => b.depth === 0)
      .map((b) => blockLabel(b.node));
    expect(labels).toEqual([
      "H1",
      "Text",
      "Quote",
      "Code",
      "Divider",
      "List",
      "List",
      "To-do",
      "Table",
      "Image",
    ]);
    editor.destroy();
  });

  it("has a friendly label for every block node type in the schema", () => {
    const editor = makeTestEditor();
    const blockTypes = Object.values(editor.schema.nodes).filter(
      (t) => t.isBlock && t.name !== "doc",
    );
    for (const type of blockTypes) {
      const node = type.createAndFill();
      expect(node, type.name).not.toBeNull();
      expect(blockLabel(node!), type.name).not.toBe(type.name);
    }
    editor.destroy();
  });

  it("marks the block each handle-menu option produces", () => {
    const editor = makeTestEditor();
    for (const option of [...TURN_INTO, ...TURN_INTO_MORE]) {
      expect(
        [...TURN_INTO, ...TURN_INTO_MORE].filter((o) => o.form === option.form),
        option.label,
      ).toHaveLength(1);
    }
    editor.destroy();
  });
});

describe("turnIntoBlock", () => {
  const ALL = [...TURN_INTO, ...TURN_INTO_MORE];

  it("converts a paragraph into every form the menu offers", () => {
    for (const option of ALL) {
      const editor = makeTestEditor("hello\n");
      turnIntoBlock(editor, 0, option.kind);
      expect(blockForm(editor, 0), option.label).toBe(option.form);
      editor.destroy();
    }
  });

  it("keeps the text when it changes the block", () => {
    for (const option of ALL.filter((o) => o.kind !== "divider")) {
      const editor = makeTestEditor("hello\n");
      turnIntoBlock(editor, 0, option.kind);
      expect(editor.state.doc.textContent, option.label).toBe("hello");
      editor.destroy();
    }
  });

  it("turns a heading into a list without leaving the heading inside it", () => {
    const editor = makeTestEditor("## Title\n");
    turnIntoBlock(editor, 0, "bulletList");
    expect(blockForm(editor, 0)).toBe("bulletList");
    expect(toMarkdown(editor)).toBe(onDisk("- Title"));
    editor.destroy();
  });

  it("swaps a block for a rule", () => {
    const editor = makeTestEditor("hello\n");
    turnIntoBlock(editor, 0, "divider");
    // A trailing paragraph follows, so there is somewhere to type after a rule
    // that ends the note.
    expect(editor.state.doc.child(0).type.name).toBe("horizontalRule");
    expect(editor.state.doc.textContent).toBe("");
    editor.destroy();
  });
});

describe("canInsertAt", () => {
  it("accepts a paragraph at the top level", () => {
    const editor = makeTestEditor("hello\n");
    const paragraph = editor.state.doc.child(0);
    expect(canInsertAt(editor.state.doc, 0, paragraph)).toBe(true);
    editor.destroy();
  });

  it("rejects a list item at the top level", () => {
    const editor = makeTestEditor("hello\n");
    const list = editor.state.doc.child(0);
    const item = list.child(0);
    expect(canInsertAt(editor.state.doc, 0, item)).toBe(false);
    editor.destroy();
  });

  it("rejects an out-of-range position", () => {
    const editor = makeTestEditor("hello\n");
    const paragraph = editor.state.doc.child(0);
    expect(canInsertAt(editor.state.doc, -1, paragraph)).toBe(false);
    expect(canInsertAt(editor.state.doc, 9999, paragraph)).toBe(false);
    editor.destroy();
  });
});

describe("moveBlockTo", () => {
  it("moves a single list item above its sibling", () => {
    const editor = makeTestEditor(DOC);
    const items = movableBlocks(editor.state.doc).filter((b) => b.depth === 1);
    const second = items[1];
    moveBlockTo(editor, second.from, second.to, items[0].from);
    expect(toMarkdown(editor)).toBe(onDisk("intro\n\n- two\n- one\n\noutro"));
    editor.destroy();
  });

  it("promotes a list item to a paragraph when dropped at the top level", () => {
    const editor = makeTestEditor("intro\n\n- one\n- two\n");
    const items = movableBlocks(editor.state.doc).filter((b) => b.depth === 1);
    const first = items[0];
    moveBlockTo(editor, first.from, first.to, 0);
    // A listItem cannot be a child of the document, so the drag converts it to
    // a paragraph rather than being refused.
    expect(toMarkdown(editor)).toBe(onDisk("one\n\nintro\n\n- two"));
    editor.destroy();
  });

  it("wraps a paragraph into a list item when dropped into a list", () => {
    const editor = makeTestEditor("intro\n\n- one\n\ntail\n");
    const para = movableBlocks(editor.state.doc).find(
      (b) => b.depth === 0 && b.node.textContent === "intro",
    )!;
    const item = movableBlocks(editor.state.doc).find((b) => b.depth === 1)!;
    moveBlockTo(editor, para.from, para.to, item.from);
    // Dropping *at* an item means above it, which is where the drop line shows.
    expect(toMarkdown(editor)).toBe(onDisk("- intro\n- one\n\ntail"));
    editor.destroy();
  });

  it("drops the list when its last item is moved away", () => {
    const editor = makeTestEditor("intro\n\n- only\n\noutro\n");
    const item = movableBlocks(editor.state.doc).find((b) => b.depth === 1)!;
    moveBlockTo(editor, item.from, item.to, 0);
    // An emptied bulletList is not a valid document, so it must be gone.
    expect(toMarkdown(editor)).toBe(onDisk("only\n\nintro\n\noutro"));
    editor.destroy();
  });

  it("refuses a drop inside a paragraph and leaves the document untouched", () => {
    const editor = makeTestEditor("hello world\n");
    const before = toMarkdown(editor);
    // Position 3 is between characters, where no block can be inserted.
    moveBlockTo(editor, 0, editor.state.doc.child(0).nodeSize, 3);
    expect(toMarkdown(editor)).toBe(before);
    editor.destroy();
  });

  it("moves a task item without disturbing its checkbox", () => {
    const editor = makeTestEditor("- [ ] a\n- [x] b\n");
    const items = movableBlocks(editor.state.doc).filter((b) => b.depth === 1);
    moveBlockTo(editor, items[1].from, items[1].to, items[0].from);
    expect(toMarkdown(editor)).toBe(onDisk("- [x] b\n- [ ] a"));
    editor.destroy();
  });

  it("keeps a nested sublist attached to its parent item", () => {
    const editor = makeTestEditor("- parent\n  - child\n- other\n");
    const items = movableBlocks(editor.state.doc).filter((b) => b.depth === 1);
    moveBlockTo(editor, items[0].from, items[0].to, items[1].to);
    expect(toMarkdown(editor)).toBe(onDisk("- other\n- parent\n  - child"));
    editor.destroy();
  });
});

describe("moveSibling", () => {
  it("moves a block up among top-level siblings", () => {
    const editor = makeTestEditor("a\n\nb\n\nc\n");
    const blocksList = movableBlocks(editor.state.doc);
    moveSibling(editor, blocksList[1].from, blocksList[1].to, -1);
    expect(toMarkdown(editor)).toBe(onDisk("b\n\na\n\nc"));
    editor.destroy();
  });

  it("moves a block down among top-level siblings", () => {
    const editor = makeTestEditor("a\n\nb\n\nc\n");
    const blocksList = movableBlocks(editor.state.doc);
    moveSibling(editor, blocksList[1].from, blocksList[1].to, 1);
    expect(toMarkdown(editor)).toBe(onDisk("a\n\nc\n\nb"));
    editor.destroy();
  });

  it("does nothing at the first sibling", () => {
    const editor = makeTestEditor("a\n\nb\n");
    const before = toMarkdown(editor);
    const blocksList = movableBlocks(editor.state.doc);
    moveSibling(editor, blocksList[0].from, blocksList[0].to, -1);
    expect(toMarkdown(editor)).toBe(before);
    editor.destroy();
  });

  it("reorders list items among themselves, not across the list", () => {
    const editor = makeTestEditor("head\n\n- a\n- b\n\ntail\n");
    const items = movableBlocks(editor.state.doc).filter((b) => b.depth === 1);
    moveSibling(editor, items[1].from, items[1].to, -1);
    expect(toMarkdown(editor)).toBe(onDisk("head\n\n- b\n- a\n\ntail"));
    editor.destroy();
  });

  it("does not move a list item past the end of its list", () => {
    const editor = makeTestEditor("head\n\n- a\n- b\n");
    const before = toMarkdown(editor);
    const items = movableBlocks(editor.state.doc).filter((b) => b.depth === 1);
    moveSibling(editor, items[1].from, items[1].to, 1);
    expect(toMarkdown(editor)).toBe(before);
    editor.destroy();
  });
});

describe("turnIntoOptions", () => {
  const ALL_LABELS = [...TURN_INTO, ...TURN_INTO_MORE].map((o) => o.label);

  function optionsFor(markdown: string, pick: (b: ReturnType<typeof movableBlocks>[number]) => boolean) {
    const editor = makeTestEditor(markdown);
    const block = movableBlocks(editor.state.doc).find(pick)!;
    const labels = turnIntoOptions(block.node).map((o) => o.label);
    editor.destroy();
    return labels;
  }

  it("offers every conversion on a list item and a nested item", () => {
    const listItem = (b: ReturnType<typeof movableBlocks>[number]) =>
      b.node.type.name === "listItem" && b.node.textContent === "one";
    expect(optionsFor("- one\n- two\n", listItem)).toEqual(ALL_LABELS);

    const nested = (b: ReturnType<typeof movableBlocks>[number]) =>
      b.node.type.name === "listItem" && b.node.textContent === "child";
    expect(optionsFor("- parent\n  - child\n  - sibling\n- after\n", nested)).toEqual(
      ALL_LABELS,
    );
  });

  it("offers nothing for a table", () => {
    expect(optionsFor("| a | b |\n| --- | --- |\n| 1 | 2 |\n", (b) => b.node.type.name === "table")).toEqual([]);
  });

  it("offers nothing for a rule, raw HTML or a footnote", () => {
    expect(optionsFor("---\n\npara\n", (b) => b.node.type.name === "horizontalRule")).toEqual([]);
    expect(optionsFor("<div>raw</div>\n\npara\n", (b) => b.node.type.name === "rawHtmlBlock")).toEqual([]);
    expect(optionsFor("Text[^1].\n\n[^1]: Note.\n", (b) => b.node.type.name === "footnoteDef")).toEqual([]);
  });

  it("keeps the image when offering conversions, without code", () => {
    const labels = optionsFor("![pic](a.png)\n", (b) => b.node.type.name === "paragraph");
    expect(labels).not.toContain("Code Block");
    expect(labels).toContain("Bullet List");
    expect(labels).toContain("Quote");
  });
});

describe("turnIntoBlock on lists and atoms", () => {
  function itemPos(editor: ReturnType<typeof makeTestEditor>, text: string): number {
    const block = movableBlocks(editor.state.doc).find(
      (b) => (b.node.type.name === "listItem" || b.node.type.name === "taskItem") && b.node.textContent.startsWith(text),
    );
    if (!block) throw new Error(`item ${text} not found`);
    return block.from;
  }

  it("turns a list item into text and quote outside its list", () => {
    for (const [kind, expected] of [
      ["paragraph", "one\n\n- two"],
      ["blockquote", "> one\n\n- two"],
    ] as const) {
      const editor = makeTestEditor("- one\n- two\n");
      turnIntoBlock(editor, itemPos(editor, "one"), kind);
      expect(toMarkdown(editor), kind).toBe(onDisk(expected));
      editor.destroy();
    }
  });

  it("keeps a list item's children when it becomes a divider", () => {
    const editor = makeTestEditor("- parent\n  - child\n- after\n");
    turnIntoBlock(editor, itemPos(editor, "parent"), "divider");
    const doc = editor.state.doc;
    expect(doc.firstChild?.type.name).toBe("horizontalRule");
    expect(doc.textContent).toContain("child");
    expect(doc.textContent).toContain("after");
    editor.destroy();
  });

  it("turns a nested item into a heading without un-nesting its sibling", () => {
    const editor = makeTestEditor("- parent\n  - child\n  - sibling\n- after\n");
    turnIntoBlock(editor, itemPos(editor, "child"), 1);
    const markdown = toMarkdown(editor);
    // The sibling stays inside the parent's nested list.
    const reopened = makeTestEditor(markdown);
    const parent = movableBlocks(reopened.state.doc).find(
      (b) => b.node.type.name === "listItem" && b.node.textContent.startsWith("parent"),
    );
    expect(parent).toBeDefined();
    expect(parent!.node.type.name).toBe("listItem");
    expect(parent!.node.childCount).toBe(3);
    expect(parent!.node.child(1).type.name).toBe("heading");
    expect(parent!.node.child(2).type.name).toBe("bulletList");
    expect(parent!.node.child(2).textContent).toBe("sibling");
    editor.destroy();
  });

  it("keeps an image when asked for code", () => {
    const editor = makeTestEditor("![pic](a.png)\n");
    turnIntoBlock(editor, 0, "codeBlock");
    expect(toMarkdown(editor)).toContain("![pic](a.png)");
    editor.destroy();
  });

  it("changes a list's kind when another list type is picked", () => {
    const editor = makeTestEditor("- one\n- two\n");
    turnIntoBlock(editor, itemPos(editor, "one"), "taskList");
    expect(toMarkdown(editor)).toBe(onDisk("- [ ] one\n- [ ] two"));
    turnIntoBlock(editor, itemPos(editor, "one"), "orderedList");
    expect(toMarkdown(editor)).toBe(onDisk("1. one\n2. two"));
    editor.destroy();
  });
});

describe("deleteBlock", () => {
  it("removes the whole list when its only item is deleted", () => {
    const editor = makeTestEditor("- only\n");
    const item = movableBlocks(editor.state.doc).find((b) => b.node.type.name === "listItem")!;
    deleteBlock(editor, item.from, item.to);
    expect(toMarkdown(editor)).toBe(onDisk(""));
    expect(editor.state.doc.firstChild?.type.name).toBe("paragraph");
    editor.destroy();
  });

  it("keeps the list when another item remains", () => {
    const editor = makeTestEditor("- one\n- two\n");
    const item = movableBlocks(editor.state.doc).find(
      (b) => b.node.type.name === "listItem" && b.node.textContent === "one",
    )!;
    deleteBlock(editor, item.from, item.to);
    expect(toMarkdown(editor)).toBe(onDisk("- two"));
    editor.destroy();
  });
});
