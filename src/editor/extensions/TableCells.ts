import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, Selection, TextSelection } from "@tiptap/pm/state";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { ReplaceAroundStep } from "@tiptap/pm/transform";

// A markdown table cell is one line of inline text, so a cell in the editor is
// always one paragraph whose lines are hard breaks (`<br>` in the file).
// Whatever else arrives in a cell is flattened into that.

export function isCell(node: PMNode): boolean {
  const role = node.type.spec.tableRole;
  return role === "cell" || role === "header_cell";
}

const isFlat = (cell: PMNode) =>
  cell.childCount === 1 && cell.firstChild!.type.name === "paragraph";

/** A block as lines of inline content. No text is ever left out. */
function lines(node: PMNode): PMNode[][] {
  const { schema } = node.type;
  if (node.type.spec.code) {
    const marks = [schema.marks.code.create()];
    return node.textContent
      .split("\n")
      .filter(Boolean)
      .map((line) => [schema.text(line, marks)]);
  }
  if (node.isTextblock) return node.childCount ? [[...node.content.content]] : [];
  if (node.type.name === "rawHtmlBlock") {
    return String(node.attrs.html)
      .split("\n")
      .filter((line) => line.trim())
      .map((html) => [schema.nodes.rawHtmlInline.create({ html })]);
  }
  const inner = node.content.content.flatMap((child, index) => {
    const found = lines(child);
    const marker = listMarker(node, child, index);
    if (marker) found[0] = [schema.text(marker), ...(found[0] ?? [])];
    return found;
  });
  if (node.type.name === "footnoteDef") {
    inner[0] = [schema.text(`[^${node.attrs.label}]: `), ...(inner[0] ?? [])];
  }
  return inner;
}

// A list in a cell has no markdown form, so its markers stay as text.
function listMarker(list: PMNode, item: PMNode, index: number): string {
  if (list.type.name === "bulletList") return "- ";
  if (list.type.name === "orderedList") return `${(list.attrs.start ?? 1) + index}. `;
  if (list.type.name === "taskList") return item.attrs.checked ? "- [x] " : "- [ ] ";
  return "";
}

/** A cell's content as the one paragraph markdown can hold. */
export function cellParagraph(cell: PMNode): PMNode {
  if (isFlat(cell)) return cell.firstChild!;
  const { schema } = cell.type;
  const inline = cell.content.content
    .flatMap(lines)
    .flatMap((line, i) => (i ? [schema.nodes.hardBreak.create(), ...line] : line));
  return schema.nodes.paragraph.create(null, inline);
}

function unflatCells(doc: PMNode): { node: PMNode; pos: number }[] {
  const found: { node: PMNode; pos: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) return false;
    if (!isCell(node)) return true;
    if (!isFlat(node)) found.push({ node, pos });
    return false;
  });
  return found;
}

function flatten(state: EditorState): Transaction | null {
  const found = unflatCells(state.doc);
  if (!found.length) return null;
  const { tr, schema, selection } = state;
  for (const { node, pos } of found.reverse()) {
    const end = pos + node.nodeSize - 1;
    const paragraphs = node.content.content.every((child) => child.type.name === "paragraph");
    if (paragraphs) {
      // Join them where they meet, so the caret stays on its character.
      const joins: { at: number; bare: boolean }[] = [];
      let at = pos + 1;
      let written = node.firstChild!.childCount > 0;
      for (let i = 1; i < node.childCount; i++) {
        at += node.child(i - 1).nodeSize;
        const empty = node.child(i).childCount === 0;
        joins.push({ at, bare: !written || empty });
        written ||= !empty;
      }
      for (const join of joins.reverse()) {
        if (join.bare) tr.delete(join.at - 1, join.at + 1);
        else tr.replaceWith(join.at - 1, join.at + 1, schema.nodes.hardBreak.create());
      }
      continue;
    }
    const { $from } = selection;
    const inside = selection.from > pos && selection.to < end;
    // What follows the caret in the last block stays after it.
    const next = inside && Selection.findFrom(state.doc.resolve($from.after()), 1, true);
    const last = inside && (!next || next.from >= end);
    const tail = last ? $from.parent.content.size - $from.parentOffset : 0;
    tr.replaceWith(pos + 1, end, cellParagraph(node));
    if (inside) {
      const caret = tr.mapping.map(end) - 1 - tail;
      tr.setSelection(
        selection instanceof NodeSelection
          ? selection.map(tr.doc, tr.mapping)
          : TextSelection.create(tr.doc, caret),
      );
    }
  }
  return tr;
}

// Typed at the start of a line, these would make a block, which a cell can't
// hold: in a cell they stay the text that was typed.
const BLOCK_INPUT = /^\s*(?:[-+*]|\d+[.)]|>|#{1,6}|\[[ x]?\])\s$|^(?:---|—-|___\s|\*\*\*\s)$|^(?:```|~~~)[a-z]*\s$/;
const FENCE = /^(?:```|~~~)[a-z]*$/;

/** The caret's line up to it, when the caret is in a cell. */
function cellTextBefore(state: EditorState, from: number): string | null {
  const $from = state.doc.resolve(from);
  if ($from.depth < 2 || !isCell($from.node(-1))) return null;
  return $from.parent.textBetween(0, $from.parentOffset, undefined, (leaf) =>
    leaf.type.name === "hardBreak" ? "\n" : "\ufffc",
  );
}

// Runs after the paste rules, which still need each pasted line on its own.
export const TableCellLines = Extension.create({
  name: "tableCellLines",
  priority: 50,

  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction: (transactions, _, state) =>
          transactions.some((tr) => tr.docChanged) ? flatten(state) : null,
      }),
    ];
  },
});

export const TableCells = Extension.create({
  name: "tableCells",
  // Ahead of the input rules of the blocks it keeps out of cells.
  priority: 101,

  addProseMirrorPlugins() {
    return [
      new Plugin({
        // Turning a cell's line into a heading, list, quote or code block is
        // refused outright rather than flattened back afterwards.
        filterTransaction: (tr) =>
          !tr.steps.some((step) => step instanceof ReplaceAroundStep) ||
          tr.getMeta("uiEvent") !== undefined ||
          !unflatCells(tr.doc).length ||
          unflatCells(tr.before).length > 0,
        props: {
          handleTextInput(view, from, to, text) {
            const before = cellTextBefore(view.state, from);
            if (before === null || view.composing || !BLOCK_INPUT.test(before + text)) return false;
            view.dispatch(view.state.tr.insertText(text, from, to));
            return true;
          },
          handleKeyDown(view, event) {
            if (event.key !== "Enter") return false;
            const { selection } = view.state;
            const before = cellTextBefore(view.state, selection.from);
            if (before === null || !FENCE.test(before)) return false;
            const br = view.state.schema.nodes.hardBreak.create();
            view.dispatch(view.state.tr.replaceSelectionWith(br).scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});
