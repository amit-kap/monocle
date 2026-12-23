import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";

type State = { out: string };
type Render = (state: State, node: PMNode, parent: PMNode, index: number) => void;
type Serializer = { nodes: Record<string, Render>; serialize: (content: PMNode) => string };

const ITEMS = new Set(["listItem", "taskItem"]);

/**
 * tiptap-markdown's serializer, without the cost it adds for every piece it
 * writes: it looks at the end of all the text so far, and WebKit reads the
 * whole of it to do so, which came to 130 ms on an 80 KB note. Text that is
 * finished is put aside whenever a block or a list item starts. The last
 * character stays, because it says whether a new line has begun.
 */
export function serializeInPieces(serializer: Serializer, content: PMNode): string {
  const done: string[] = [];
  let tables = 0;
  const nodes = Object.fromEntries(
    Object.entries(serializer.nodes).map(([name, render]): [string, Render] => [
      name,
      (state, node, parent, index) => {
        // A table reads back what it wrote for a cell, so it is left whole.
        if (tables === 0 && (parent === content || ITEMS.has(name)) && state.out.length > 1) {
          done.push(state.out.slice(0, -1));
          state.out = state.out.slice(-1);
        }
        if (name === "table") tables += 1;
        render(state, node, parent, index);
        if (name === "table") tables -= 1;
      },
    ]),
  );
  const pieces = Object.create(serializer, { nodes: { value: nodes } }) as Serializer;
  const rest = pieces.serialize(content);
  return done.join("") + rest;
}

/**
 * The note as it should be written to disk: markdown with a trailing newline.
 *
 * The serializer drops it, but nearly every markdown file ends in one, and both
 * POSIX and git treat its absence as a change to the last line — so without this
 * every save shows a spurious "\ No newline at end of file" diff.
 */
export function toMarkdown(editor: Editor): string {
  const { serializer } = (editor.storage as unknown as { markdown: { serializer: Serializer } }).markdown;
  const markdown = serializeInPieces(serializer, editor.state.doc);
  if (markdown.length === 0 || markdown.endsWith("\n")) return markdown;
  return `${markdown}\n`;
}
