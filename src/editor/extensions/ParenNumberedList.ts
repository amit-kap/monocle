import { wrappingInputRule } from "@tiptap/core";
import { OrderedList } from "@tiptap/extension-list";
import type MarkdownIt from "markdown-it";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { MarkdownSerializerState } from "prosemirror-markdown";

// markdown-it reads `1)` as an ordered-list marker as well as `1.`. The list
// keeps which one it was written or typed with. `null` is a list nobody chose a
// marker for (the menus, pasted HTML); it is written with a dot.
const INPUT = /^(\d+)([.)])\s$/;

type Delimiter = "." | ")";

/**
 * The marker each list is written with. Two numbered lists side by side with
 * the same one would reopen as one, so the second of them takes the other.
 */
function writtenDelimiter(node: PMNode, parent: PMNode, index: number): Delimiter {
  let first = index;
  while (first > 0 && parent.child(first - 1).type === node.type) first -= 1;
  let delimiter: Delimiter = parent.child(first).attrs.delimiter ?? ".";
  for (let i = first + 1; i <= index; i += 1) {
    const own: Delimiter = parent.child(i).attrs.delimiter ?? ".";
    delimiter = own !== delimiter ? own : delimiter === "." ? ")" : ".";
  }
  return delimiter;
}

// Replaces StarterKit's orderedList; the name stays, so tiptap-markdown finds it.
export const ParenNumberedList = OrderedList.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      delimiter: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-delimiter"),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.delimiter ? { "data-delimiter": attributes.delimiter } : {},
      },
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: PMNode, parent: PMNode, index: number) {
          const start = node.attrs.start || 1;
          const width = String(start + node.childCount - 1).length;
          const delimiter = writtenDelimiter(node, parent, index);
          state.renderList(node, " ".repeat(width + 2), (i) => {
            const number = String(start + i);
            return `${" ".repeat(width - number.length)}${number}${delimiter} `;
          });
        },
        parse: {
          setup(md: MarkdownIt) {
            md.core.ruler.push("ordered_list_delimiter", (state) => {
              for (const token of state.tokens) {
                if (token.type === "ordered_list_open") token.attrSet("data-delimiter", token.markup);
              }
            });
          },
        },
      },
    };
  },

  // Mirrors the stock rule for both markers: a typed number continues the list
  // above only when it is the next number with the same marker.
  addInputRules() {
    return [
      wrappingInputRule({
        find: INPUT,
        type: this.type,
        getAttributes: (match) => ({ start: +match[1], delimiter: match[2] }),
        joinPredicate: (match, node) =>
          (!node.attrs.type || node.attrs.type === "1") &&
          (!node.attrs.delimiter || node.attrs.delimiter === match[2]) &&
          node.childCount + node.attrs.start === +match[1],
      }),
    ];
  },
});
