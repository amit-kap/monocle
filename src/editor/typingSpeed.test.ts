import { beforeEach, describe, expect, it } from "vitest";
import { EditorState } from "@tiptap/pm/state";
import type { DecorationSet } from "@tiptap/pm/view";
import { blockContainingPos, movableBlocks } from "./blockUtils";
import { computeFoldables, foldingKey, toggleFold } from "./extensions/Folding";
import { serializeInPieces } from "../lib/markdown";
import { makeTestEditor } from "./testEditor";

// T113: a key typed in a line must not redo work for the whole note, and must
// leave exactly what redoing it would.

const NOTE =
  "# One\n\ntext **bold**\n\n- item\n  - kid\n    - deep\n- last\n\n9. nine\n   - x\n10. ten\n    - y\n\n## Two\n\n> - quoted\n>   - in\n\n- [ ] task\n  - [ ] sub\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n";

type TestEditor = ReturnType<typeof makeTestEditor>;

beforeEach(() => localStorage.clear());

function arrowsOf(state: EditorState): string[] {
  const plugin = foldingKey.get(state)!;
  const set = plugin.props.decorations!.call(plugin, state) as DecorationSet;
  return set
    .find()
    .map((d) => `${d.from}-${d.to} ${JSON.stringify((d as unknown as { type: { attrs?: unknown } }).type.attrs ?? d.spec.key)}`)
    .sort();
}

const arrows = (editor: TestEditor) => arrowsOf(editor.state);

/** The arrows of the same document and folds, built from nothing. */
function rebuilt(editor: TestEditor): string[] {
  const { schema, plugins, doc } = editor.state;
  // A copy is another object, so nothing kept for the first one applies.
  const copy = schema.nodeFromJSON(doc.toJSON());
  const fresh = EditorState.create({ doc: copy, plugins });
  const positions = [...foldingKey.getState(editor.state)!.folded];
  return arrowsOf(fresh.apply(fresh.tr.setMeta(foldingKey, { type: "set", positions })));
}

function lines(editor: TestEditor): number[] {
  const found: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.isTextblock) found.push(pos + 1);
  });
  return found;
}

describe("fold arrows while typing", () => {
  for (const folded of [false, true]) {
    it(`stay as if built again${folded ? ", with folds" : ""}`, () => {
      const editor = makeTestEditor(NOTE);
      if (folded) {
        const blocks = computeFoldables(editor.state.doc);
        toggleFold(editor.view, blocks.find((f) => f.key.startsWith("h2|Two"))!.key);
        toggleFold(editor.view, blocks.find((f) => f.key.startsWith("l|nine"))!.key);
      }
      for (let n = 0; n < lines(editor).length; n += 1) {
        for (const edit of ["start", "end", "delete", "bold", "replace"]) {
          const start = lines(editor)[n];
          const end = start + editor.state.doc.resolve(start).parent.content.size;
          const { tr, schema } = editor.state;
          if (edit === "start") tr.insertText("ab", start);
          if (edit === "end") tr.insertText("c", end);
          if (edit === "delete") tr.delete(start, start + 1);
          if (edit === "bold") tr.addMark(start, end, schema.marks.bold.create());
          if (edit === "replace") tr.insertText("new", start, end);
          editor.view.dispatch(tr);
          expect(arrows(editor), `${edit} in line ${n}`).toEqual(rebuilt(editor));
        }
      }
      editor.destroy();
    });
  }

  it("follow a change of structure", () => {
    const editor = makeTestEditor(NOTE);
    arrows(editor);
    editor.commands.setTextSelection(lines(editor)[2] + 2);
    editor.commands.splitListItem("listItem");
    expect(arrows(editor)).toEqual(rebuilt(editor));
    editor.commands.setTextSelection(2);
    editor.commands.setParagraph();
    expect(arrows(editor)).toEqual(rebuilt(editor));
    editor.commands.undo();
    expect(arrows(editor)).toEqual(rebuilt(editor));
    editor.destroy();
  });
});

describe("the block at the caret", () => {
  it("is the innermost one the full list gives", () => {
    const editor = makeTestEditor(NOTE);
    const { doc } = editor.state;
    const all = movableBlocks(doc);
    for (const pos of lines(editor)) {
      const around = all.filter((b) => b.from < pos && b.to > pos);
      expect(blockContainingPos(doc, pos)).toEqual(around[around.length - 1]);
    }
    editor.destroy();
  });
});

describe("writing the note in pieces", () => {
  const demo = import.meta.glob<string>("../../demo/**/*.md", { query: "?raw", import: "default", eager: true });
  const extra = {
    typing: NOTE,
    "bold first": "**bold** one\n\n**two** end\n\n- **a** b\n- *c*\n",
    "marks at the ends": "wow!\n\n[link](a.md)\n\n- wow!\n- [link](a.md)\n- ![i](b.png)\n",
    "side by side": "- a\n\n* b\n\n1. c\n\n1) d\n\n- e\n- [ ] f\n",
    nested: "> - a\n>\n>   text\n>   - b\n>\n>     | x |\n>     | --- |\n>     | y |\n> - c\n",
    empty: "",
  };
  it.each(Object.entries({ ...demo, ...extra }))("%s is what the plain serializer writes", (_name, text) => {
    const editor = makeTestEditor(text);
    const { serializer } = (editor.storage as unknown as { markdown: { serializer: Parameters<typeof serializeInPieces>[0] } }).markdown;
    expect(serializeInPieces(serializer, editor.state.doc)).toBe(serializer.serialize(editor.state.doc));
    editor.destroy();
  });
});
