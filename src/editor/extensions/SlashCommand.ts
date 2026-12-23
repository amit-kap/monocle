import { Extension, type Editor } from "@tiptap/core";
import Suggestion from "@tiptap/suggestion";
import type { SuggestionProps } from "@tiptap/suggestion";
import { ReactRenderer } from "@tiptap/react";
import { SlashMenu, type SlashMenuHandle } from "../../components/SlashMenu";
import { slashItems, type SlashItem } from "../slashItems";
import { isCell } from "./TableCells";

// A table cell holds one line of text, so only inline things can go in it.
const IN_CELL = new Set(["Image", "Footnote"]);

export function slashItemsFor(editor: Editor, query: string): SlashItem[] {
  const { $from } = editor.state.selection;
  const inCell = $from.depth > 1 && isCell($from.node(-1));
  const q = query.toLowerCase();
  return slashItems.filter(
    (item) =>
      (!inCell || IN_CELL.has(item.title)) &&
      (item.title.toLowerCase().includes(q) ||
        item.keywords.some((keyword) => keyword.includes(q))),
  );
}

export const SlashCommand = Extension.create({
  name: "slashCommand",
  // While the menu is open its Return wins over folding's and the lists'.
  priority: 200,

  addProseMirrorPlugins() {
    return [
      Suggestion<SlashItem, SlashItem>({
        editor: this.editor,
        char: "/",
        allowSpaces: false,
        startOfLine: false,
        items: ({ editor, query }) => slashItemsFor(editor, query),
        command: ({ editor, range, props }) => props.run(editor, range),
        render: () => {
          let component: ReactRenderer<
            SlashMenuHandle,
            SuggestionProps<SlashItem, SlashItem>
          > | null = null;
          let unmount: (() => void) | null = null;

          return {
            onStart: (props) => {
              component = new ReactRenderer(SlashMenu, {
                props,
                editor: props.editor,
              });
              unmount = props.mount(component.element);
            },
            onUpdate: (props) => component?.updateProps(props),
            onKeyDown: (props) => {
              if (props.event.key === "Escape") return false;
              return component?.ref?.onKeyDown(props.event) ?? false;
            },
            onExit: () => {
              unmount?.();
              component?.destroy();
              component = null;
              unmount = null;
            },
          };
        },
      }),
    ];
  },
});
