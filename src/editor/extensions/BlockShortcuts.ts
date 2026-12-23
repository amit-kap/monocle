import { Extension, type Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import { Plugin, TextSelection, type EditorState } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { duplicateBlock, moveSibling, selectedBlocks } from "../blockUtils";

// Notion's block shortcuts. They are the editor's own keys, so they are off
// wherever the focus is elsewhere: the title, properties, the source view, a
// menu, a dialog or the link field.

/** The task the caret is in, or every task whose own lines the selection touches. */
function selectedTasks(state: EditorState): Array<{ node: PMNode; pos: number }> {
  const { $from, from, to, empty } = state.selection;
  if (empty) {
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      const node = $from.node(depth);
      if (node.type.name === "taskItem") return [{ node, pos: $from.before(depth) }];
      if (node.type.name === "listItem") break;
    }
    return [];
  }
  const tasks: Array<{ node: PMNode; pos: number }> = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name !== "taskItem") return true;
    let touched = false;
    node.forEach((child, offset) => {
      const start = pos + 1 + offset;
      if (child.isTextblock && from < start + child.nodeSize && to > start + 1) touched = true;
    });
    if (touched) tasks.push({ node, pos });
    return true;
  });
  return tasks;
}

function toggleTasks(editor: Editor): boolean {
  const tasks = selectedTasks(editor.state);
  if (tasks.length === 0) return false;
  const checked = tasks.some(({ node }) => !node.attrs.checked);
  const tr = editor.state.tr;
  for (const { pos } of tasks) tr.setNodeAttribute(pos, "checked", checked);
  ownUndoStep(editor, () => editor.view.dispatch(tr));
  return true;
}

/** Keeps one shortcut's change apart from the typing around it in the history. */
function ownUndoStep(editor: Editor, change: () => void): void {
  // The first close only moves history metadata, so `change` may still use a
  // transaction built before it.
  editor.view.dispatch(closeHistory(editor.state.tr));
  change();
  editor.view.dispatch(closeHistory(editor.state.tr));
}

/** ⌘A: the text of the caret's block first, then the whole note. */
function selectBlockThenAll(editor: Editor): void {
  const { selection, tr } = editor.state;
  const { $from, $to } = selection;
  if (!(selection instanceof CellSelection) && $from.parent.isTextblock && $from.sameParent($to)) {
    const start = $from.start();
    const end = $from.end();
    if (selection.from > start || selection.to < end) {
      editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, start, end)));
      return;
    }
  }
  editor.commands.selectAll();
}

/** ⌘D: a copy of the selected blocks below them. */
export function duplicateSelection(editor: Editor): void {
  const blocks = selectedBlocks(editor.state);
  if (blocks) ownUndoStep(editor, () => duplicateBlock(editor, blocks.from, blocks.to, true));
}

/** ⌘⇧↑ and ⌘⇧↓: the selected blocks one place up or down. */
export function moveSelection(editor: Editor, direction: 1 | -1): void {
  const blocks = selectedBlocks(editor.state);
  if (blocks) ownUndoStep(editor, () => moveSibling(editor, blocks.from, blocks.to, direction, true));
}

function actionFor(event: KeyboardEvent): ((editor: Editor) => boolean | void) | null {
  // ⌘ only, never Ctrl, which edits text on macOS.
  if (!event.metaKey || event.ctrlKey || event.altKey) return null;
  if (event.shiftKey) {
    const direction = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : null;
    if (!direction) return null;
    return (editor) => moveSelection(editor, direction);
  }
  if (event.key === "Enter") return toggleTasks;
  if (event.key.toLowerCase() === "a") return selectBlockThenAll;
  if (event.key.toLowerCase() === "d") return duplicateSelection;
  return null;
}

export const BlockShortcuts = Extension.create({
  name: "blockShortcuts",
  // Ahead of folding's ⌘Return, which a task takes first; below the slash menu.
  priority: 160,

  addProseMirrorPlugins() {
    const { editor } = this;
    return [
      new Plugin({
        props: {
          handleKeyDown(_view, event) {
            const action = actionFor(event);
            if (!action) return false;
            // A held key does not repeat, and must not fall through to macOS.
            if (event.repeat) return true;
            // `false`: not a task, so ⌘Return goes on to fold.
            return action(editor) !== false;
          },
        },
      }),
    ];
  },
});
