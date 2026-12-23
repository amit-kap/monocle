import { BulletList, ListItem, TaskList } from "@tiptap/extension-list";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { MarkdownSerializerState } from "prosemirror-markdown";

// CommonMark lets a list item start with any block: `- ### Heading`,
// `- ```code``` `, `- > quote`, `- | table |`, `- ***` or raw HTML. Tiptap's
// list items require a paragraph first, so the DOM parser drops the block out
// of the list (or keeps an empty bullet) and the next save loses the marker.
// Accepting any block keeps the item whole, and the serializer writes its
// marker in front of that block.
export const ListItemBlocks = ListItem.extend({
  content: "block+",
});

// A bullet list and a task list side by side are one list in the file
// (`- a` above `- [ ] b`), split in two here. While both are tight, no blank
// line goes between them: it would make the whole list loose on reopen.
function serializeList(
  state: MarkdownSerializerState,
  node: PMNode,
  parent: PMNode,
  index: number,
): void {
  const before = index > 0 ? parent.child(index - 1) : null;
  const partner = node.type.name === "taskList" ? "bulletList" : "taskList";
  if (before?.type.name === partner && before.attrs.tight && node.attrs.tight) {
    // In prosemirror-markdown, but not in its types.
    (state as unknown as { flushClose: (size: number) => void }).flushClose(1);
  }
  state.renderList(node, "  ", () => "- ");
}

export const BulletListBlocks = BulletList.extend({
  addStorage() {
    return { markdown: { serialize: serializeList } };
  },
});

export const TaskListBlocks = TaskList.extend({
  addStorage() {
    return { markdown: { serialize: serializeList } };
  },
});
