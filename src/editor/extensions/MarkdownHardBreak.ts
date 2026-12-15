import { HardBreak } from "@tiptap/extension-hard-break";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { MarkdownSerializerState } from "prosemirror-markdown";

type TableState = MarkdownSerializerState & { inTable?: boolean };

// A backslash newline cannot survive inside a markdown table row: the newline
// ends the row and the backslash stays behind as literal text. A hard break in
// a cell is written as `<br>` instead.
export const MarkdownHardBreak = HardBreak.extend({
  addStorage() {
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: PMNode, parent: PMNode, index: number) {
          for (let i = index + 1; i < parent.childCount; i++) {
            if (parent.child(i).type !== node.type) {
              state.write((state as TableState).inTable ? "<br>" : "\\\n");
              return;
            }
          }
        },
        parse: {},
      },
    };
  },
});
