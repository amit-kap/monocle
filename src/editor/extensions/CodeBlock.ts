import { InputRule, type Editor } from "@tiptap/core";
import { setBlockType } from "@tiptap/pm/commands";
import { TextSelection, type Transaction } from "@tiptap/pm/state";
import { common, createLowlight } from "lowlight";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import type { MarkdownSerializerState } from "prosemirror-markdown";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { selectedBlocks } from "../blockUtils";

// Only the common grammars: a markdown editor highlighting every language
// would add megabytes to the bundle for little practical gain. Token colours
// come from CSS custom properties (see styles.css) so highlighting follows the
// app's light/dark themes instead of shipping two JS themes.
export const lowlight = createLowlight(common);

/** A typed fence, with its language: the stock backtick and tilde rules in one. */
const FENCE = /^(?:```|~~~)([a-z]+)?[\s\n]$/;

/** What an inline atom (link, image, footnote mark, HTML tag) reads as in the file. */
function atomSource(editor: Editor, atom: PMNode): string {
  if (atom.type.name === "hardBreak") return "\n";
  const { schema } = editor;
  const paragraph = schema.nodes.paragraph.create(null, atom.mark([]));
  const storage = editor.storage as unknown as {
    markdown: { serializer: { serialize: (doc: PMNode) => string } };
  };
  return storage.markdown.serializer.serialize(schema.topNodeType.create(null, paragraph));
}

const LISTS = new Set(["bulletList", "orderedList", "taskList"]);
const RUN_PARENTS = new Set([...LISTS, "blockquote"]);
const SIGNS = new Set([...LISTS, "table", "horizontalRule"]);

/** The Markdown of some blocks, as the file would hold them. */
export function markdownOf(editor: Editor, blocks: PMNode[]): string {
  const storage = editor.storage as unknown as {
    markdown: { serializer: { serialize: (doc: PMNode) => string } };
  };
  const doc = editor.schema.topNodeType.create(null, blocks);
  return storage.markdown.serializer.serialize(doc).replace(/^\n+|\n+$/g, "");
}

/**
 * A block's content as the text of a code block. A code block holds only text,
 * and ProseMirror deletes whatever else it finds, so atoms are spelled out.
 */
export function codeSource(editor: Editor, node: PMNode): string {
  if (node.isText) return node.text ?? "";
  if (node.type.name === "rawHtmlBlock") return node.attrs.html;
  if (node.isInline) return atomSource(editor, node);
  // A table, list or rule is only itself with its signs.
  if (SIGNS.has(node.type.name)) return markdownOf(editor, [node]);
  const parts: string[] = [];
  node.forEach((child) => parts.push(codeSource(editor, child)));
  return parts.join(node.isTextblock ? "" : "\n");
}

/**
 * The lines with something on them that a selection over several blocks takes
 * in, by position; null when it stays inside one line or one table.
 */
function selectedLines({ doc, selection }: Pick<Transaction, "doc" | "selection">): number[] | null {
  const { $from, $to, from, to } = selection;
  if ($from.parent.isTextblock && $from.sameParent($to)) return null;
  for (let depth = $from.sharedDepth(to); depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === "table") return null;
  }
  const lines: number[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    // A selection that stops at the very start of a line has not touched it.
    if (node.isTextblock ? node.content.size > 0 && pos + 1 < to : node.isBlock && node.isAtom) lines.push(pos);
    return !node.isTextblock;
  });
  return lines;
}

/** Whether turning the selection into code puts several lines into one block. */
export function spansLines(state: Pick<Transaction, "doc" | "selection">): boolean {
  return (selectedLines(state)?.length ?? 0) > 1;
}

/** Puts the selected blocks into one code block, as their Markdown. */
function mergeIntoCode(editor: Editor, tr: Transaction, attributes?: { language: string }): boolean {
  const run = selectedBlocks(tr, RUN_PARENTS);
  if (!run) return false;
  const $start = tr.doc.resolve(run.from);
  const parent = $start.parent;
  const first = $start.index();
  let last = tr.doc.resolve(run.to).index() - 1;
  // The empty line the editor keeps at the end of a note stays outside.
  while (last > first && parent.child(last).type.name === "paragraph" && !parent.child(last).content.size) last -= 1;
  const all = parent.content.content;
  const taken = all.slice(first, last + 1);

  const inList = LISTS.has(parent.type.name);
  // Items keep their list for their markers, and a numbered one its count.
  const part = (from: number, items: PMNode[]) =>
    parent.type.create(
      parent.type.name === "orderedList" ? { ...parent.attrs, start: (parent.attrs.start ?? 1) + from } : parent.attrs,
      Fragment.from(items),
    );
  const source = markdownOf(editor, inList ? [part(first, taken)] : taken);
  const code = editor.schema.nodes.codeBlock.create(attributes, source ? editor.schema.text(source) : null);

  let from = run.from;
  let to = run.from + taken.reduce((size, node) => size + node.nodeSize, 0);
  const put = [code];
  if (inList) {
    from = $start.before();
    to = $start.after();
    if (first > 0) put.unshift(part(0, all.slice(0, first)));
    if (last + 1 < all.length) put.push(part(last + 1, all.slice(last + 1)));
  }
  const $from = tr.doc.resolve(from);
  if (!$from.parent.canReplace($from.index(), tr.doc.resolve(to).index(), Fragment.from(put))) return false;
  tr.replaceWith(from, to, put);
  const start = from + (inList && first > 0 ? put[0].nodeSize : 0) + 1;
  tr.setSelection(TextSelection.create(tr.doc, start, start + source.length));
  return true;
}

/** Spells out the atoms of every block in the range that can turn into code. */
function spellOutAtoms(editor: Editor, tr: Transaction, from: number, to: number): void {
  const type = editor.schema.nodes.codeBlock;
  const atoms: { pos: number; node: PMNode }[] = [];
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    const $pos = tr.doc.resolve(pos);
    // A block that must stay as it is (a to-do's first line) keeps its atoms.
    if ($pos.parent.canReplaceWith($pos.index(), $pos.index() + 1, type)) {
      node.forEach((child, offset) => {
        if (!child.isText) atoms.push({ pos: pos + 1 + offset, node: child });
      });
    }
    return false;
  });
  // Back to front, so the earlier positions still hold.
  for (const { pos, node } of atoms.reverse()) {
    const source = atomSource(editor, node);
    if (source) tr.replaceWith(pos, pos + node.nodeSize, editor.schema.text(source));
    else tr.delete(pos, pos + node.nodeSize);
  }
}

// Replaces StarterKit's codeBlock. The name stays `codeBlock`, which is what
// tiptap-markdown looks up to find the fence serializer.
//
// A fence's tag stays on the node exactly as the author wrote it, so the file
// round-trips unchanged. Highlighting a tag is lowlight's own business: it
// knows the usual aliases (`js`, `ts`, `sh`), and a tag no grammar matches is
// auto-detected rather than left plain. `lib/languages.ts` holds the names and
// tags the picker offers.
export const CodeBlock = CodeBlockLowlight.extend({
  name: "codeBlock",

  // Every way of making a code block keeps inline atoms as their source: the
  // commands (⌘⌥C and the menus go through them) and the typed fences.
  addCommands() {
    return {
      ...this.parent?.(),
      setCodeBlock:
        (attributes) =>
        ({ chain, tr, dispatch }) => {
          if (spansLines(tr) && (!dispatch || mergeIntoCode(this.editor, tr, attributes))) return true;
          // Only one line has text: the empty ones around it stay as they are.
          const lines = selectedLines(tr);
          if (dispatch && lines?.length === 1 && tr.doc.nodeAt(lines[0])?.isTextblock) {
            const start = lines[0] + 1;
            tr.setSelection(TextSelection.create(tr.doc, start, start + tr.doc.nodeAt(lines[0])!.content.size));
          }
          return chain()
            // As `setNode` does: lift out of a list first where that is what it takes.
            .command(
              ({ state, commands }) =>
                setBlockType(this.type, attributes)(state) || commands.clearNodes(),
            )
            .command(({ tr }) => {
              for (const { $from, $to } of tr.selection.ranges) {
                spellOutAtoms(this.editor, tr, $from.pos, $to.pos);
              }
              return true;
            })
            .setNode(this.name, attributes)
            .run();
        },
      toggleCodeBlock:
        (attributes) =>
        ({ editor, commands }) =>
          editor.isActive(this.name, attributes)
            ? commands.setNode("paragraph")
            : commands.setCodeBlock(attributes),
    };
  },

  // The stock rules change the block's type directly, which drops the atoms
  // already on the line.
  addInputRules() {
    return [
      new InputRule({
        find: FENCE,
        handler: ({ state, range, match }) => {
          const $start = state.doc.resolve(range.from);
          if (!$start.node(-1).canReplaceWith($start.index(-1), $start.indexAfter(-1), this.type)) {
            return null;
          }
          const { tr } = state;
          tr.delete(range.from, range.to);
          spellOutAtoms(this.editor, tr, range.from, range.from);
          tr.setBlockType(range.from, range.from, this.type, { language: match[1] });
        },
      }),
    ];
  },

  // tiptap-markdown's default fence is always three backticks, so a block
  // holding a ``` fence (a markdown example) would close at that inner fence
  // on the next open. Make the fence longer than any backtick run it wraps.
  addStorage() {
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: PMNode) {
          const content = node.textContent;
          const runs = content.match(/`+/g) ?? [];
          const longest = runs.reduce((max, run) => Math.max(max, run.length), 0);
          const fence = "`".repeat(Math.max(3, longest + 1));
          state.write(fence + (node.attrs.language || "") + "\n");
          state.text(content, false);
          state.ensureNewLine();
          state.write(fence);
          state.closeBlock(node);
        },
      },
    };
  },
}).configure({ lowlight });
