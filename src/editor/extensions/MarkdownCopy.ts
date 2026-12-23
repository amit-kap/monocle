import { Extension, type Editor } from "@tiptap/core";
import { Fragment, type Node as PMNode, type Slice } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { codeSource } from "./CodeBlock";

// The plain text of a copy, a cut or a drag is the Markdown of what is taken.
// The rich copy (text/html) is ProseMirror's own and is not touched.

const LISTS = new Set(["bulletList", "orderedList", "taskList"]);
const ITEMS = new Set(["listItem", "taskItem"]);

/** The textblock the whole slice sits inside, if it is only a part of one line. */
function partOfLine(slice: Slice): PMNode | null {
  let content = slice.content;
  for (let depth = 1; content.childCount === 1; depth++) {
    const node = content.firstChild!;
    if (slice.openStart < depth || slice.openEnd < depth) return null;
    if (node.isTextblock) return node;
    content = node.content;
  }
  return null;
}

/**
 * A selection that starts in a nested item carries its parent items without
 * their text. They are dropped, or each would add a bare marker.
 */
function lift(node: PMNode, open: number): PMNode[] {
  if (open <= 0 || node.isTextblock || !node.childCount) return [node];
  const kids = [...lift(node.firstChild!, open - 1), ...node.content.content.slice(1)];
  if (ITEMS.has(node.type.name) && kids.every((k) => LISTS.has(k.type.name))) {
    return kids.flatMap((list) => list.content.content);
  }
  return [node.copy(Fragment.from(kids))];
}

/** Items taken without their list get one back, so they keep their markers. */
function inList(view: EditorView, content: Fragment): Fragment {
  const first = content.firstChild!;
  if (!ITEMS.has(first.type.name)) return content;
  const { selection, schema } = view.state;
  if (selection instanceof NodeSelection && selection.node === first) {
    const list = selection.$from.parent;
    const attrs =
      list.type.name === "orderedList"
        ? { ...list.attrs, start: list.attrs.start + selection.$from.index() }
        : list.attrs;
    return Fragment.from(list.type.create(attrs, content));
  }
  const type = first.type.name === "taskItem" ? "taskList" : "bulletList";
  return Fragment.from(schema.nodes[type].create(null, content));
}

export function copiedText(editor: Editor, view: EditorView, slice: Slice): string {
  let content = slice.content;
  const first = content.firstChild;
  if (!first) return "";
  // Some cells of a table (all of it arrives as a table): tab-separated.
  if (first.type.name === "tableRow") {
    return content.content
      .map((row) =>
        row.content.content
          .map((cell) => codeSource(editor, cell).replace(/\n/g, " "))
          .join("\t"),
      )
      .join("\n");
  }
  if (first.isInline) return content.content.map((n) => codeSource(editor, n)).join("");
  const line = partOfLine(slice);
  if (line) return codeSource(editor, line);
  content = Fragment.from([...lift(first, slice.openStart), ...content.content.slice(1)]);
  const storage = editor.storage as unknown as {
    markdown: { serializer: { serialize: (content: Fragment) => string } };
  };
  return storage.markdown.serializer.serialize(inList(view, content)).replace(/^\n+|\n+$/g, "");
}

export const MarkdownCopy = Extension.create({
  name: "markdownCopy",
  // Ahead of the core plain-text serializer, which drops every marker.
  priority: 1100,

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey("markdownCopy"),
        props: {
          clipboardTextSerializer: (slice, view) => copiedText(editor, view, slice),
        },
      }),
    ];
  },
});
