import { Extension, InputRule, type Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";

// Small slips while typing: a task typed into a bullet, Tab in a code block,
// and Backspace at the start of a heading.

/** `[ ] `, `[] ` or `[x] ` at the start of a line. */
const TASK = /^\[([ xX]?)\]\s$/;
const INDENT = "  ";

// `- ` has already made a bullet by the time `[ ] ` is typed, so the stock task
// rule would nest a task list inside the item. The item itself becomes the
// task, and the bullets above and below it stay a list of their own.
function taskFromBullet(editor: Editor): InputRule {
  return new InputRule({
    find: TASK,
    handler: ({ state, range, match }) => {
      const $from = state.doc.resolve(range.from);
      const depth = $from.depth - 1;
      if (depth < 2 || $from.node(depth).type.name !== "listItem" || $from.index(depth) !== 0) {
        return null;
      }
      const list = $from.node(depth - 1);
      if (list.type.name !== "bulletList") return null;

      const { taskList, taskItem } = editor.schema.nodes;
      const index = $from.index(depth - 1);
      const tr = state.tr.delete(range.from, range.to);
      const listPos = $from.before(depth - 1);
      const current = tr.doc.nodeAt(listPos)!;
      const items = current.content.content;
      const task = taskItem.create({ checked: match[1].toLowerCase() === "x" }, items[index].content);
      const above = items.slice(0, index);
      const below = items.slice(index + 1);

      // A task list next door takes the new task in, so they stay one list.
      const $list = tr.doc.resolve(listPos);
      const parent = $list.parent;
      const at = $list.index();
      let from = listPos;
      let to = listPos + current.nodeSize;
      let tasks = [task];
      const previous = above.length ? null : at > 0 ? parent.child(at - 1) : null;
      const next = below.length ? null : at + 1 < parent.childCount ? parent.child(at + 1) : null;
      let caretOffset = 0;
      if (previous?.type === taskList) {
        from -= previous.nodeSize;
        caretOffset = previous.content.size;
        tasks = [...previous.content.content, ...tasks];
      }
      if (next?.type === taskList) {
        to += next.nodeSize;
        tasks = [...tasks, ...next.content.content];
      }

      const attrs = { tight: current.attrs.tight };
      const before = above.length ? current.copy(Fragment.from(above)) : null;
      const made = taskList.create(attrs, tasks);
      const after = below.length ? current.copy(Fragment.from(below)) : null;
      tr.replaceWith(from, to, [before, made, after].filter((node) => node !== null));
      // Into the task list, past the tasks ahead, then into item and paragraph.
      const caret = from + (before?.nodeSize ?? 0) + 1 + caretOffset + 2;
      tr.setSelection(TextSelection.create(tr.doc, caret));
    },
  });
}

/** Tab and Shift-Tab inside a code block. False anywhere else. */
function indentCode(editor: Editor, outdent: boolean): boolean {
  const { state, view } = editor;
  const { $from, $to, empty } = state.selection;
  const inCode = $from.parent.type.spec.code;
  if (!inCode && !$to.parent.type.spec.code) return false;
  // A selection running out of the block: nothing to indent, and focus stays.
  if (!inCode || !$from.sameParent($to)) return true;

  const text = $from.parent.textContent;
  const unit = /^\t/m.test(text) ? "\t" : INDENT;
  const base = $from.start();
  const tr = state.tr;
  if (empty && !outdent) {
    tr.insertText(unit);
  } else {
    const first = text.lastIndexOf("\n", $from.parentOffset - 1) + 1;
    // A selection that ends at the start of a line does not touch that line.
    const last = empty ? $to.parentOffset : Math.max($from.parentOffset, $to.parentOffset - 1);
    const starts = [$from.parentOffset === 0 ? 0 : first];
    for (let i = text.indexOf("\n", starts[0]); i >= 0 && i < last; i = text.indexOf("\n", i + 1)) {
      starts.push(i + 1);
    }
    // Back to front, so the earlier positions still hold.
    for (const start of starts.reverse()) {
      if (outdent) {
        const found = /^(?:\t| {1,2})/.exec(text.slice(start));
        if (found) tr.delete(base + start, base + start + found[0].length);
      } else if (starts.length === 1 || (text[start] !== undefined && text[start] !== "\n")) {
        tr.insertText(unit, base + start);
      }
    }
  }
  if (tr.docChanged) {
    // One undo step of its own, apart from the typing before and after.
    view.dispatch(closeHistory(tr).scrollIntoView());
    view.dispatch(closeHistory(editor.state.tr));
  }
  return true;
}

/** Backspace at the start of a heading makes it text before anything joins. */
function headingToText(editor: Editor): boolean {
  const { $from, empty } = editor.state.selection;
  if (!empty || $from.parentOffset !== 0 || $from.parent.type.name !== "heading") return false;
  // Backspace right after typing `# ` still gives the typed text back.
  if (editor.commands.undoInputRule()) return true;
  const { paragraph } = editor.schema.nodes;
  editor.view.dispatch(editor.state.tr.setNodeMarkup($from.before(), paragraph).scrollIntoView());
  return true;
}

export const TypingSlips = Extension.create({
  name: "typingSlips",
  // Above the list and base keymaps and the stock task rule, below the slash
  // menu. Table cells hold no list, heading or code block.
  priority: 160,

  addInputRules() {
    return [taskFromBullet(this.editor)];
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => indentCode(this.editor, false),
      "Shift-Tab": () => indentCode(this.editor, true),
      Backspace: () => headingToText(this.editor),
    };
  },
});
