import { beforeEach, describe, expect, it, vi } from "vitest";
import { toMarkdown } from "../lib/markdown";
import { computeFoldables, foldedKeys, foldReach } from "./extensions/Folding";
import { makeTestEditor } from "./testEditor";

// The keymaps read the platform as they load: as on a Mac, ⌘ is "Mod".
vi.hoisted(() => Object.defineProperty(navigator, "platform", { value: "MacIntel" }));

type TestEditor = ReturnType<typeof makeTestEditor>;

const NOTE = "# One\n\nintro\n\n- parent\n  - child\n- leaf\n\n## Sub\n\ndeep\n\n# Two\n\nafter\n";

beforeEach(() => localStorage.clear());

/** Put the caret at the end of the first textblock reading `text`. */
function caretAt(editor: TestEditor, text: string): void {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isTextblock && node.textContent === text) at = pos + node.nodeSize - 1;
  });
  if (at < 0) throw new Error(`no line ${text}`);
  editor.commands.setTextSelection(at);
}

function press(editor: TestEditor, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  editor.view.dom.dispatchEvent(event);
  return event;
}

const fold = (editor: TestEditor) => press(editor, { key: "Enter", code: "Enter", metaKey: true });
// With Option held macOS reports "†", so only `code` says T.
const foldAll = (editor: TestEditor) =>
  press(editor, { key: "†", code: "KeyT", metaKey: true, altKey: true });

describe("⌘Return", () => {
  it.each([
    ["a heading", "One", ["h1|One|0"]],
    ["a list item", "parent", ["l|parent|0"]],
    ["a nested leaf, its parent item", "child", ["l|parent|0"]],
    ["a paragraph, its section", "intro", ["h1|One|0"]],
    ["a leaf item, its section", "leaf", ["h1|One|0"]],
    ["a paragraph in a sub-section, the innermost section", "deep", ["h2|Sub|0"]],
  ])("on %s folds", (_name, line, keys) => {
    const editor = makeTestEditor(NOTE);
    const before = toMarkdown(editor);
    caretAt(editor, line);
    expect(fold(editor).defaultPrevented).toBe(true);
    expect(foldedKeys(editor.state)).toEqual(keys);
    // The caret is left on a visible line, and the note is as it was.
    expect(editor.view.dom.querySelector(".fold-hidden")).not.toBeNull();
    expect(toMarkdown(editor)).toBe(before);
    fold(editor);
    expect(foldedKeys(editor.state)).toEqual([]);
  });

  it("does nothing, and breaks no line, with nothing to fold", () => {
    const editor = makeTestEditor("plain\n");
    caretAt(editor, "plain");
    expect(fold(editor).defaultPrevented).toBe(true);
    expect(toMarkdown(editor)).toBe("plain\n");
    expect(foldedKeys(editor.state)).toEqual([]);
  });

  it("leaves Shift-Return as the line break", () => {
    const editor = makeTestEditor("plain\n");
    caretAt(editor, "plain");
    press(editor, { key: "Enter", code: "Enter", shiftKey: true });
    expect(editor.state.doc.firstChild?.lastChild?.type.name).toBe("hardBreak");
  });

  it("is not an undo step", () => {
    const editor = makeTestEditor(NOTE);
    caretAt(editor, "One");
    fold(editor);
    expect(editor.can().undo()).toBe(false);
  });
});

describe("⌘⌥T", () => {
  it("folds everything, then unfolds everything", () => {
    const editor = makeTestEditor(NOTE);
    const before = toMarkdown(editor);
    caretAt(editor, "child");
    expect(foldAll(editor).defaultPrevented).toBe(true);
    expect(foldedKeys(editor.state)).toEqual(["h1|One|0", "h2|Sub|0", "h1|Two|0", "l|parent|0"]);
    // The caret moved to the outermost line that hid it.
    expect(editor.state.selection.$head.parent.textContent).toBe("One");
    foldAll(editor);
    expect(foldedKeys(editor.state)).toEqual([]);
    expect(toMarkdown(editor)).toBe(before);
  });

  it("unfolds when anything at all is folded", () => {
    const editor = makeTestEditor(NOTE);
    caretAt(editor, "Sub");
    fold(editor);
    foldAll(editor);
    expect(foldedKeys(editor.state)).toEqual([]);
  });
});

describe("where the arrow sits", () => {
  it("is set by the width of the block's marker", () => {
    const editor = makeTestEditor(
      "# H\n\ntext\n\n- a\n  - b\n\n1. one\n   - x\n\nx\n\n9. nine\n10. ten\n    - x\n\nx\n\n100. hundred\n     - x\n\n- [ ] task\n  - x\n",
    );
    const reach: Record<string, number> = {};
    for (const block of computeFoldables(editor.state.doc)) {
      reach[block.key.split("|")[1]] = foldReach(editor.state.doc, block.from);
    }
    expect(reach).toMatchObject({ H: 24, a: 40, one: 40, nine: 40, ten: 52, hundred: 60, task: 24 });
    expect(editor.view.dom.querySelector<HTMLElement>("li.has-fold")!.style.getPropertyValue("--fold-x")).toBe("40px");
  });
});
