import { beforeEach, describe, expect, it } from "vitest";
import { toMarkdown } from "../lib/markdown";
import { dropFolds, moveFolds, readFolds } from "../lib/folds";
import { computeFoldables, foldedKeys, revealHeading, setFoldPath, toggleFold } from "./extensions/Folding";
import { makeTestEditor } from "./testEditor";
import { deleteBlock, duplicateBlock, moveSibling } from "./blockUtils";

const NOTE = [
  "# One",
  "",
  "intro",
  "",
  "## Sub",
  "",
  "deep",
  "",
  "# Two",
  "",
  "after",
  "",
  "- parent",
  "  - child",
  "- other",
  "",
].join("\n");

type TestEditor = ReturnType<typeof makeTestEditor>;

function hiddenTexts(editor: TestEditor): string[] {
  const out: string[] = [];
  editor.view.dom.querySelectorAll(".fold-hidden").forEach((el) => out.push((el.textContent ?? "").trim()));
  return out;
}

function keyOf(editor: TestEditor, prefix: string): string {
  const found = computeFoldables(editor.state.doc).find((f) => f.key.startsWith(prefix));
  if (!found) throw new Error(`no foldable ${prefix}`);
  return found.key;
}

beforeEach(() => localStorage.clear());

describe("folding", () => {
  it("caches foldables per document across selection transactions", () => {
    const editor = makeTestEditor(NOTE);
    const first = computeFoldables(editor.state.doc);
    expect(computeFoldables(editor.state.doc)).toBe(first);
  });

  it("shows a toggle only on blocks that have content under them", () => {
    const editor = makeTestEditor(NOTE);
    const toggles = editor.view.dom.querySelectorAll(".fold-toggle");
    // # One, ## Sub, # Two, and the "parent" item; not "child" or "other".
    expect(toggles).toHaveLength(4);
    expect(toggles[0].querySelector("svg")).not.toBeNull();
    expect(toggles[0].textContent).toBe("");
  });

  it("a heading hides every block up to the next heading of the same or higher level", () => {
    const editor = makeTestEditor(NOTE);
    toggleFold(editor.view, keyOf(editor, "h1|One"));
    // The sub-heading and its body fold with it; "# Two" does not.
    expect(hiddenTexts(editor)).toEqual(["intro", "Sub", "deep"]);
    expect(editor.view.dom.querySelector("h1.is-folded")).not.toBeNull();
  });

  it("a deeper heading hides only its own section", () => {
    const editor = makeTestEditor(NOTE);
    toggleFold(editor.view, keyOf(editor, "h2|Sub"));
    expect(hiddenTexts(editor)).toEqual(["deep"]);
  });

  it("a list item hides its nested list", () => {
    const editor = makeTestEditor(NOTE);
    toggleFold(editor.view, keyOf(editor, "l|parent"));
    const hidden = hiddenTexts(editor);
    expect(hidden).toHaveLength(1);
    expect(hidden[0]).toContain("child");
  });

  it("writes byte-identical markdown folded and unfolded", () => {
    const editor = makeTestEditor(NOTE);
    const before = toMarkdown(editor);
    toggleFold(editor.view, keyOf(editor, "h1|One"));
    toggleFold(editor.view, keyOf(editor, "l|parent"));
    expect(foldedKeys(editor.state)).toHaveLength(2);
    expect(toMarkdown(editor)).toBe(before);
  });

  it("unfolds when the caret moves into the folded range", () => {
    const editor = makeTestEditor(NOTE);
    const key = keyOf(editor, "h1|One");
    toggleFold(editor.view, key);
    const intro = computeFoldables(editor.state.doc).find((f) => f.key === key)!.hidden[0];
    editor.commands.setTextSelection(intro[0] + 2);
    expect(foldedKeys(editor.state)).not.toContain(key);
  });

  it("folding moves a caret that would be hidden onto the heading", () => {
    const editor = makeTestEditor(NOTE);
    const key = keyOf(editor, "h1|One");
    const intro = computeFoldables(editor.state.doc).find((f) => f.key === key)!.hidden[0];
    editor.commands.setTextSelection(intro[0] + 2);
    toggleFold(editor.view, key);
    expect(foldedKeys(editor.state)).toContain(key);
    expect(editor.state.selection.$head.parent.type.name).toBe("heading");
  });

  it("the outline jump unfolds a heading hidden inside a fold", () => {
    const editor = makeTestEditor(NOTE);
    const key = keyOf(editor, "h1|One");
    toggleFold(editor.view, key);
    revealHeading(editor.view, 1); // ## Sub
    expect(foldedKeys(editor.state)).not.toContain(key);
  });

  it("remembers folds per path and restores them", () => {
    const editor = makeTestEditor(NOTE);
    setFoldPath(editor.view, "/notes/a.md");
    toggleFold(editor.view, keyOf(editor, "h1|Two"));
    expect(readFolds("/notes/a.md")).toEqual(["h1|Two|0"]);
    expect(readFolds("/notes/b.md")).toEqual([]);

    const again = makeTestEditor(NOTE);
    setFoldPath(again.view, "/notes/a.md");
    expect(foldedKeys(again.state)).toEqual(["h1|Two|0"]);
    expect(hiddenTexts(again)).toContain("after");

    setFoldPath(again.view, "/notes/b.md");
    expect(foldedKeys(again.state)).toEqual([]);
  });

  it("carries folds across a rename and drops them on delete", () => {
    const editor = makeTestEditor(NOTE);
    setFoldPath(editor.view, "/notes/a.md");
    toggleFold(editor.view, keyOf(editor, "h1|Two"));
    moveFolds("/notes/a.md", "/notes/c.md");
    expect(readFolds("/notes/c.md")).toEqual(["h1|Two|0"]);
    expect(readFolds("/notes/a.md")).toEqual([]);
    dropFolds("/notes");
    expect(readFolds("/notes/c.md")).toEqual([]);
  });

  it("tells repeated headings apart by occurrence", () => {
    const editor = makeTestEditor("# A\n\nx\n\n# A\n\ny\n");
    const keys = computeFoldables(editor.state.doc).map((f) => f.key);
    expect(keys).toEqual(["h1|A|0", "h1|A|1"]);
    toggleFold(editor.view, "h1|A|1");
    expect(hiddenTexts(editor)).toEqual(["y"]);
  });
});

describe("a folded heading acts as its whole section", () => {
  it("deletes the heading and its hidden section together", () => {
    const editor = makeTestEditor(NOTE);
    const key = keyOf(editor, "h1|One");
    toggleFold(editor.view, key);
    const fold = computeFoldables(editor.state.doc).find((f) => f.key === key)!;
    const node = editor.state.doc.nodeAt(fold.from)!;
    deleteBlock(editor, fold.from, fold.from + node.nodeSize);
    const md = toMarkdown(editor);
    expect(md).not.toContain("One");
    expect(md).not.toContain("intro");
    expect(md).not.toContain("Sub");
    expect(md).not.toContain("deep");
    expect(md).toContain("# Two");
  });

  it("duplicates the heading and its hidden section together", () => {
    const editor = makeTestEditor(NOTE);
    const key = keyOf(editor, "h1|One");
    toggleFold(editor.view, key);
    const fold = computeFoldables(editor.state.doc).find((f) => f.key === key)!;
    const node = editor.state.doc.nodeAt(fold.from)!;
    duplicateBlock(editor, fold.from, fold.from + node.nodeSize);
    const md = toMarkdown(editor);
    expect(md.match(/# One/g)).toHaveLength(2);
    expect(md.match(/intro/g)).toHaveLength(2);
    expect(md.match(/## Sub/g)).toHaveLength(2);
    expect(md.match(/deep/g)).toHaveLength(2);
    expect(md.indexOf("intro")).toBeLessThan(md.lastIndexOf("intro"));
    expect(md.lastIndexOf("deep")).toBeLessThan(md.indexOf("# Two"));
  });

  it("moves a folded heading down past the next visible sibling with its section", () => {
    const editor = makeTestEditor("# A\n\nbody\n\n# B\n");
    toggleFold(editor.view, keyOf(editor, "h1|A"));
    const block = computeFoldables(editor.state.doc).find((f) => f.key.startsWith("h1|A"))!;
    moveSibling(editor, block.from, block.lineEnd, 1);
    expect(toMarkdown(editor)).toBe("# B\n\n# A\n\nbody\n");
  });
});
