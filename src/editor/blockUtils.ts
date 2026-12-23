import type { Editor } from "@tiptap/react";
import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import { Fragment } from "@tiptap/pm/model";
import { Selection, TextSelection, type EditorState } from "@tiptap/pm/state";
import { codeSource } from "./extensions/CodeBlock";
import { computeFoldables, foldedPositions, foldingKey, foldReach } from "./extensions/Folding";

export type BlockHover = {
  from: number;
  to: number;
  top: number;
  left: number;
  height: number;
  /** The vertical middle of the block's first line, where the handle centres. */
  center: number;
  label: string;
  depth: number;
};

/** A block the user can pick up: a top-level block, or a single list item. */
export type BlockRef = {
  from: number;
  to: number;
  depth: number;
  node: PMNode;
};

const LIST_TYPES = new Set(["bulletList", "orderedList", "taskList"]);

export function blockLabel(node: PMNode): string {
  switch (node.type.name) {
    case "heading":
      return `H${node.attrs.level}`;
    case "paragraph":
      // An image sits inline in its paragraph, so the image's own label can
      // only ever show through the paragraph that wraps it.
      if (node.childCount === 1 && node.firstChild?.type.name === "image") {
        return "Image";
      }
      return "Text";
    case "bulletList":
    case "orderedList":
      return "List";
    case "taskList":
      return "To-do";
    case "taskItem":
    case "listItem":
      return node.type.name === "taskItem" ? "To-do" : "List";
    case "blockquote":
      return "Quote";
    case "codeBlock":
      return "Code";
    case "horizontalRule":
      return "Divider";
    case "table":
      return "Table";
    case "tableRow":
      return "Row";
    case "tableCell":
    case "tableHeader":
      return "Cell";
    case "image":
      return "Image";
    case "footnoteDef":
      return "Footnote";
    case "rawHtmlBlock":
      return "HTML";
    default:
      return node.type.name;
  }
}

export type TurnIntoKind =
  | "paragraph"
  | 1
  | 2
  | 3
  | 4
  | 5
  | 6
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "blockquote"
  | "codeBlock"
  | "divider";

export type TurnIntoOption = {
  kind: TurnIntoKind;
  label: string;
  /** The `blockForm()` of a block this option produces, to tick the current one. */
  form: string;
};

/** The block types the handle's menu shows outright. */
export const TURN_INTO: TurnIntoOption[] = [
  { kind: "paragraph", label: "Text", form: "paragraph" },
  { kind: 1, label: "Heading 1", form: "heading-1" },
  { kind: 2, label: "Heading 2", form: "heading-2" },
  { kind: 3, label: "Heading 3", form: "heading-3" },
];

/** The rest, behind the menu's submenu. */
export const TURN_INTO_MORE: TurnIntoOption[] = [
  { kind: 4, label: "Heading 4", form: "heading-4" },
  { kind: 5, label: "Heading 5", form: "heading-5" },
  { kind: 6, label: "Heading 6", form: "heading-6" },
  { kind: "bulletList", label: "Bullet List", form: "bulletList" },
  { kind: "orderedList", label: "Numbered List", form: "orderedList" },
  { kind: "taskList", label: "To-do List", form: "taskList" },
  { kind: "blockquote", label: "Quote", form: "blockquote" },
  { kind: "codeBlock", label: "Code Block", form: "codeBlock" },
  { kind: "divider", label: "Divider", form: "horizontalRule" },
];

/**
 * The block's shape for the menu's tick. Headings keep their level, and a list
 * item reports the list around it, so `•` and `1.` are never both ticked.
 */
export function blockForm(editor: Editor, from: number): string | null {
  const node = editor.state.doc.nodeAt(from);
  if (!node) return null;
  switch (node.type.name) {
    case "heading":
      return `heading-${node.attrs.level}`;
    case "listItem":
    case "taskItem":
      return editor.state.doc.resolve(from).parent.type.name;
    default:
      return node.type.name;
  }
}

/** Blocks whose content cannot survive a conversion are left alone by the menu. */
const NO_TURN_INTO = new Set(["horizontalRule", "rawHtmlBlock", "footnoteDef", "table"]);

const LIST_KINDS = new Set<TurnIntoKind>(["bulletList", "orderedList", "taskList"]);

function containsImage(node: PMNode): boolean {
  let found = false;
  node.descendants((child) => {
    if (child.type.name === "image") found = true;
    return !found;
  });
  return found;
}

/**
 * The options the handle menu offers for a block. A rule, raw HTML, footnote
 * definition or table has no markdown-preserving conversion, so it gets none.
 * A paragraph (or heading) holding an image cannot become code, since a code
 * block can only hold text and the image would be lost. A list item that opens
 * with a table, raw HTML or the like moves out whole, so it is not offered what
 * could not hold that block: a heading, or a divider in its place.
 */
export function turnIntoOptions(node: PMNode | null | undefined): TurnIntoOption[] {
  if (!node) return [];
  if (NO_TURN_INTO.has(node.type.name)) return [];
  if (LIST_TYPES.has(node.type.name)) {
    return [...TURN_INTO, ...TURN_INTO_MORE].filter((o) => LIST_KINDS.has(o.kind));
  }
  if (isListItem(node) && node.firstChild && !lineOf(node.firstChild)) {
    return [...TURN_INTO, ...TURN_INTO_MORE].filter(
      (o) =>
        typeof o.kind !== "number" &&
        o.kind !== "divider" &&
        !(o.kind === "codeBlock" && containsImage(node)),
    );
  }
  if (containsImage(node)) {
    return [...TURN_INTO, ...TURN_INTO_MORE].filter((o) => o.kind !== "codeBlock");
  }
  return [...TURN_INTO, ...TURN_INTO_MORE];
}

/**
 * The one line of text a block is, or null for a block that is more than that
 * (a table, raw HTML, a rule, a list, a longer quote) and has to stay whole.
 */
function lineOf(block: PMNode): PMNode | null {
  if (block.isTextblock) return block;
  if (block.type.name === "blockquote" && block.childCount === 1) return lineOf(block.firstChild!);
  return null;
}

/** Inline content to carry over when a block becomes a text block. */
function inlineContentFor(node: PMNode): Fragment {
  if (node.isTextblock) {
    if (node.type.name === "codeBlock") {
      const text = node.textContent;
      return text ? Fragment.from(node.type.schema.text(text)) : Fragment.empty;
    }
    return node.content;
  }
  if (node.type.name === "blockquote" || isListItem(node) || node.type.name === "footnoteDef") {
    const first = node.firstChild;
    if (first) return inlineContentFor(first);
  }
  const text = node.textContent;
  return text ? Fragment.from(node.type.schema.text(text)) : Fragment.empty;
}

function restOfItem(item: PMNode): PMNode[] {
  const rest: PMNode[] = [];
  item.forEach((child, _offset, index) => {
    if (index > 0) rest.push(child);
  });
  return rest;
}

function itemContentFor(item: PMNode, targetName: string): Fragment {
  if (targetName !== "taskItem" || item.firstChild?.type.name === "paragraph") {
    return item.content;
  }
  // A task item must start with a paragraph. A heading or code block becomes
  // it; any other block stays whole, below an empty one.
  const first = item.firstChild;
  const { paragraph } = item.type.schema.nodes;
  if (first?.isTextblock) {
    return Fragment.fromArray([paragraph.create(null, inlineContentFor(first)), ...restOfItem(item)]);
  }
  return Fragment.fromArray([paragraph.create(), ...item.content.content]);
}

/** Converts a whole list (or the list around an item) to another list kind. */
function convertListKind(editor: Editor, listPos: number, list: PMNode, kind: TurnIntoKind): void {
  const targetName = kind as string;
  if (list.type.name === targetName) return;
  const schema = editor.state.doc.type.schema;
  const targetList = schema.nodes[targetName];
  const targetItem = schema.nodes[targetName === "taskList" ? "taskItem" : "listItem"];
  if (!targetList || !targetItem) return;
  const items: PMNode[] = [];
  let valid = true;
  list.forEach((item) => {
    try {
      items.push(targetItem.create(null, itemContentFor(item, targetItem.name)));
    } catch {
      valid = false;
    }
  });
  if (!valid || items.length === 0) return;
  const converted = targetList.create(null, items);
  const tr = editor.state.tr.replaceWith(listPos, listPos + list.nodeSize, converted);
  editor.view.dispatch(tr);
  editor.commands.focus();
}

/** Replaces a list item with a block at its list's level, keeping its siblings. */
function convertListItemOut(
  editor: Editor,
  from: number,
  node: PMNode,
  kind: TurnIntoKind,
): void {
  const doc = editor.state.doc;
  const $from = doc.resolve(from);
  const list = $from.parent;
  const listPos = $from.before();
  const listEnd = $from.after();
  const index = $from.index();
  const schema = doc.type.schema;
  const first = node.firstChild;
  const rest = restOfItem(node);
  const whole = first && !lineOf(first) ? first : null;

  let target: PMNode;
  switch (kind) {
    case "paragraph":
      target = whole ?? schema.nodes.paragraph.create(null, first ? inlineContentFor(first) : null);
      break;
    case "blockquote":
      if (whole?.type.name === "blockquote") {
        target = whole;
        break;
      }
      target = schema.nodes.blockquote.create(
        null,
        whole ?? schema.nodes.paragraph.create(null, first ? inlineContentFor(first) : null),
      );
      break;
    case "codeBlock": {
      const text = first ? codeSource(editor, first) : "";
      target = schema.nodes.codeBlock.create(
        { language: null },
        text ? schema.text(text) : null,
      );
      break;
    }
    case "divider":
      target = schema.nodes.horizontalRule.create();
      break;
    default:
      if (typeof kind === "number") {
        target = schema.nodes.heading.create(
          { level: kind },
          first ? inlineContentFor(first) : null,
        );
      } else {
        return;
      }
  }

  const before: PMNode[] = [];
  const after: PMNode[] = [];
  list.forEach((child, _offset, i) => {
    if (i < index) before.push(child);
    else if (i > index) after.push(child);
  });

  const replacement: PMNode[] = [];
  if (before.length) replacement.push(list.type.create(list.attrs, before));
  replacement.push(target, ...rest);
  if (after.length) replacement.push(list.type.create(list.attrs, after));

  const tr = editor.state.tr.replaceWith(listPos, listEnd, replacement);
  // A task item must open with a paragraph; keep that invariant when a nested
  // block was inserted as its first child.
  const parentType = $from.node($from.depth - 1)?.type.name;
  if (parentType === "taskItem") {
    const parentPos = $from.before($from.depth - 1);
    const parentNode = tr.doc.nodeAt(parentPos);
    if (parentNode && parentNode.firstChild?.type.name !== "paragraph") {
      tr.insert(parentPos + 1, schema.nodes.paragraph.create());
    }
  }
  editor.view.dispatch(tr);
  editor.commands.focus();
}

/**
 * Convert one block in place. Lists and quotes wrap a text block, so the block
 * is normalised to a paragraph first. A list item converted to a text block or
 * divider leaves its list (splitting the list around it); a list item changed
 * to another list kind changes the list it belongs to.
 */
export function turnIntoBlock(
  editor: Editor,
  from: number,
  kind: TurnIntoKind,
): void {
  const node = editor.state.doc.nodeAt(from);
  if (!node) return;
  if (!turnIntoOptions(node).some((option) => option.kind === kind)) return;

  if (LIST_TYPES.has(node.type.name)) {
    if (LIST_KINDS.has(kind)) convertListKind(editor, from, node, kind);
    return;
  }

  if (isListItem(node)) {
    if (LIST_KINDS.has(kind)) {
      const $from = editor.state.doc.resolve(from);
      convertListKind(editor, $from.before(), $from.parent, kind);
      return;
    }
    convertListItemOut(editor, from, node, kind);
    return;
  }

  const chain = editor.chain().focus();

  if (kind === "paragraph") {
    chain.setNodeSelection(from).setParagraph().run();
    return;
  }
  if (typeof kind === "number") {
    chain.setNodeSelection(from).setNode("heading", { level: kind }).run();
    return;
  }
  if (kind === "divider") {
    // `setNode` is for text blocks only; a rule replaces the block outright.
    chain
      .deleteRange({ from, to: from + node.nodeSize })
      .insertContentAt(from, { type: "horizontalRule" })
      .run();
    return;
  }
  if (kind === "codeBlock") {
    // A quote is unwrapped first, so its text becomes the code, not a code
    // block inside the quote.
    if (node.type.name === "blockquote") {
      chain.setTextSelection(from + 2).clearNodes().setCodeBlock().run();
      return;
    }
    chain.setNodeSelection(from).setCodeBlock().run();
    return;
  }
  if (node.type.name !== "listItem" && node.type.name !== "taskItem") {
    chain.setNodeSelection(from).setParagraph();
  }
  chain.setTextSelection(from + 1);
  switch (kind) {
    case "bulletList":
      chain.toggleBulletList().run();
      break;
    case "orderedList":
      chain.toggleOrderedList().run();
      break;
    case "taskList":
      chain.toggleTaskList().run();
      break;
    case "blockquote":
      chain.toggleBlockquote().run();
      break;
  }
}

function isListItem(node: PMNode): boolean {
  return node.type.name === "listItem" || node.type.name === "taskItem";
}

/**
 * Every movable block: a direct child of the document, or a list item at any
 * nesting depth. Everything else — the paragraphs inside a list item, a nested
 * list itself — belongs to the item that contains it and travels with it.
 *
 * Output is document order, outermost first.
 */
export function movableBlocks(doc: PMNode): BlockRef[] {
  const blocks: BlockRef[] = [];

  doc.descendants((node, pos, parent) => {
    if (!parent) return;
    const topLevel = parent.type.name === "doc";
    if (!topLevel && !isListItem(node)) return;

    blocks.push({
      from: pos,
      to: pos + node.nodeSize,
      depth: topLevel ? 0 : listDepth(doc, pos),
      node,
    });
  });

  return blocks;
}

/**
 * How many lists enclose the node at `pos`. Counting list ancestors rather than
 * using the resolved depth keeps the levels consecutive (1, 2, 3) so the drag
 * handle indents evenly at each level of nesting.
 */
function listDepth(doc: PMNode, pos: number): number {
  const $pos = doc.resolve(pos);
  let levels = 0;
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if (LIST_TYPES.has($pos.node(depth).type.name)) levels += 1;
  }
  return levels;
}

/** The movable block containing `pos`, preferring the deepest one. */
export function blockContainingPos(doc: PMNode, pos: number): BlockRef | null {
  // Inside a line, as on every key typed, only the blocks around it can hold
  // it: no need to look through the whole note.
  const $pos = doc.resolve(pos);
  if ($pos.parent.isTextblock) {
    for (let depth = $pos.depth; depth > 0; depth -= 1) {
      const node = $pos.node(depth);
      if (depth > 1 && !isListItem(node)) continue;
      const from = $pos.before(depth);
      return { from, to: from + node.nodeSize, depth: depth === 1 ? 0 : listDepth(doc, from), node };
    }
  }
  let best: BlockRef | null = null;
  for (const block of movableBlocks(doc)) {
    if (pos < block.from || pos > block.to) continue;
    if (!best || block.depth > best.depth || block.to - block.from < best.to - best.from) {
      best = block;
    }
  }
  return best;
}

function rectFor(editor: Editor, block: BlockRef): DOMRect | null {
  const dom = editor.view.nodeDOM(block.from) as HTMLElement | null;
  if (!dom) return null;
  const rect = dom.getBoundingClientRect();
  // A folded-away block (display: none) has no box and no handle.
  return rect.width === 0 && rect.height === 0 ? null : rect;
}

/**
 * The middle of a block's first line. A heading, paragraph or list item centres
 * on its first line of text, so the handle lines up with the words beside it
 * however tall the block grows; a block with no line of its own (a rule, an
 * image, raw HTML) centres on its whole box, and a table on its header row.
 */
export function firstLineCenter(dom: HTMLElement | null, rect: DOMRect): number {
  if (!dom) return rect.top + rect.height / 2;
  if (dom.matches("hr, img, .raw-html-block") || dom.querySelector(":scope > img:only-child")) {
    return rect.top + rect.height / 2;
  }
  const row = dom.matches("table, .tableWrapper") ? dom.querySelector("tr") : null;
  if (row) {
    const r = row.getBoundingClientRect();
    return r.top + r.height / 2;
  }
  const line = dom.matches("p, h1, h2, h3, h4, h5, h6, pre")
    ? dom
    : (dom.querySelector("p, h1, h2, h3, h4, h5, h6, pre") as HTMLElement | null) ?? dom;
  const style = getComputedStyle(line);
  const fontSize = parseFloat(style.fontSize) || 16;
  const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.5;
  const top = line.getBoundingClientRect().top + (parseFloat(style.paddingTop) || 0);
  return top + lineHeight / 2;
}

function toHover(editor: Editor, block: BlockRef, rect: DOMRect): BlockHover {
  return {
    from: block.from,
    to: block.to,
    top: rect.top,
    // Where the fold arrow's column starts; the handle sits just left of it.
    left: rect.left - foldReach(editor.state.doc, block.from),
    height: rect.height,
    center: firstLineCenter(editor.view.nodeDOM(block.from) as HTMLElement | null, rect),
    label: blockLabel(block.node),
    depth: block.depth,
  };
}

export function blockAt(
  editor: Editor,
  clientX: number,
  clientY: number,
): BlockHover | null {
  if (!editor.isInitialized) return null;
  const view = editor.view;
  const coords = view.posAtCoords({ left: clientX, top: clientY });
  if (!coords) return null;

  const block = blockContainingPos(view.state.doc, coords.pos);
  if (!block) return null;

  // Prefer the smallest block whose box actually contains the pointer, so a
  // nested list item wins over the list that contains it.
  let best: BlockRef | null = null;
  let bestRect: DOMRect | null = null;
  for (const candidate of movableBlocks(view.state.doc)) {
    if (candidate.from !== block.from) continue;
    const rect = rectFor(editor, candidate);
    if (!rect) continue;
    if (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      best = candidate;
      bestRect = rect;
      break;
    }
  }

  if (!best || !bestRect) {
    const rect = rectFor(editor, block);
    if (!rect) return null;
    return toHover(editor, block, rect);
  }
  return toHover(editor, best, bestRect);
}

/** The movable block under the caret, for showing the handle from the keyboard. */
export function blockHoverAtPos(editor: Editor, pos: number): BlockHover | null {
  if (!editor.isInitialized) return null;
  const block = blockContainingPos(editor.state.doc, pos);
  if (!block) return null;
  const rect = rectFor(editor, block);
  if (!rect) return null;
  return toHover(editor, block, rect);
}

export function blockAtY(editor: Editor, clientY: number): BlockHover | null {
  if (!editor.isInitialized) return null;

  let deepest: BlockRef | null = null;
  let deepestRect: DOMRect | null = null;
  let nearest: BlockHover | null = null;
  let nearestDist = Infinity;

  for (const block of movableBlocks(editor.state.doc)) {
    const rect = rectFor(editor, block);
    if (!rect) continue;

    if (clientY >= rect.top && clientY <= rect.bottom) {
      // Nested items sit inside their parent's box, so the first hit is the
      // outermost one; the deepest match is the one under the pointer.
      if (!deepest || block.depth > deepest.depth) {
        deepest = block;
        deepestRect = rect;
      }
    }

    const dist = Math.abs(clientY - (rect.top + rect.height / 2));
    if (dist < nearestDist) {
      nearest = toHover(editor, block, rect);
      nearestDist = dist;
    }
  }

  if (deepest && deepestRect) return toHover(editor, deepest, deepestRect);
  return nearest;
}

const LIST_ITEM_FOR: Record<string, string> = {
  bulletList: "listItem",
  orderedList: "listItem",
  taskList: "taskItem",
};

/**
 * Reshapes a dragged node to fit the drop target's depth.
 *
 * A list item is not a legal child of the document, and a paragraph is not a
 * legal child of a list, so a drag across that boundary has to convert rather
 * than move: lifting an item out of its list promotes its content, and dropping
 * a block into a list wraps it in an item of the right kind.
 *
 * Returns null when the node cannot be converted.
 */
export function adaptForParent(
  node: PMNode,
  $target: ResolvedPos,
): PMNode | null {
  const parentType = $target.parent.type.name;

  // depth 0 means the parent is the document itself.
  if ($target.depth === 0 && isListItem(node)) {
    // Only a plain single-block item can be promoted; anything richer would
    // lose its structure.
    if (node.childCount !== 1) return null;
    return node.child(0);
  }

  const itemType = LIST_ITEM_FOR[parentType];
  if (itemType && !isListItem(node)) {
    return node.type.schema.nodes[itemType]?.create(null, node) ?? null;
  }

  return node;
}

/** Whether `node` can be dropped at `pos`, converting it if that is what it takes. */
export function canDropAt(doc: PMNode, pos: number, node: PMNode): boolean {
  if (canInsertAt(doc, pos, node)) return true;
  if (pos < 0 || pos > doc.content.size) return false;
  try {
    const adapted = adaptForParent(node, doc.resolve(pos));
    return adapted ? canInsertAt(doc, pos, adapted) : false;
  } catch {
    return false;
  }
}
export function canInsertAt(doc: PMNode, pos: number, node: PMNode): boolean {
  if (pos < 0 || pos > doc.content.size) return false;
  try {
    const $pos = doc.resolve(pos);
    const index = $pos.index();
    // Wrap in a Fragment: canReplace reads its third argument as a Fragment, so
    // a bare Node is walked as though its inline children were block nodes and
    // every legal position reports false.
    return $pos.parent.canReplace(index, index, Fragment.from(node));
  } catch {
    return false;
  }
}

/**
 * The insertion point for a drop at `clientY`.
 *
 * The block under the cursor is found the same way hover finds it — deepest
 * block whose box contains the point — and the drop lands at its start or end
 * depending on which half the pointer is in. Iterating in document order
 * instead would resolve nested items in the top half of a list to the top of
 * the whole list, because a parent's box spans its children and the parent is
 * visited first.
 *
 * Only positions that can legally hold the dragged node are offered, so a drop
 * never produces a document that does not match the schema. Returns null when
 * nothing is a legal target.
 */
export function dropTargetForY(
  editor: Editor,
  clientY: number,
  dragged?: PMNode | null,
): number | null {
  const doc = editor.state.doc;

  const measured = movableBlocks(doc)
    .map((block) => ({ block, rect: rectFor(editor, block) }))
    .filter((entry): entry is { block: BlockRef; rect: DOMRect } => entry.rect !== null);

  if (measured.length === 0) return null;

  let chosen: { block: BlockRef; rect: DOMRect } | null = null;
  for (const entry of measured) {
    const { rect, block } = entry;
    if (clientY < rect.top || clientY > rect.bottom) continue;
    if (!chosen || block.depth > chosen.block.depth) chosen = entry;
  }

  if (!chosen) {
    // Pointer is in a gap; use whichever block's middle is closest.
    let best = measured[0];
    let bestDist = Infinity;
    for (const entry of measured) {
      const dist = Math.abs(clientY - (entry.rect.top + entry.rect.height / 2));
      if (dist < bestDist) {
        best = entry;
        bestDist = dist;
      }
    }
    chosen = best;
  }

  const { block, rect } = chosen;
  const after = clientY >= rect.top + rect.height / 2;
  const candidates = after ? [block.to, block.from] : [block.from, block.to];

  if (!dragged) return candidates[0];
  for (const pos of candidates) {
    if (canDropAt(doc, pos, dragged)) return pos;
  }
  return null;
}

/** The end of a folded heading's hidden section, or null when not folded. */
function foldedSectionEnd(editor: Editor, from: number, node: PMNode): number | null {
  if (node.type.name !== "heading" || !foldedPositions(editor.state).includes(from)) return null;
  const fold = computeFoldables(editor.state.doc).find((candidate) => candidate.from === from);
  if (!fold || fold.hidden.length === 0) return null;
  return fold.hidden[fold.hidden.length - 1][1];
}

/**
 * A folded section that runs to the end of the note holds the empty line the
 * editor keeps there. That line stays put when the section moves or is copied.
 */
function beforeTrailingLine(doc: PMNode, end: number): number {
  const last = doc.lastChild;
  if (end !== doc.content.size || last?.type.name !== "paragraph" || last.content.size) return end;
  return end - last.nodeSize;
}

/** Where the sibling blocks [from, to) end, counting what folded headings hide. */
function sectionsEnd(editor: Editor, from: number, to: number): number {
  const { doc } = editor.state;
  let end = to;
  for (let pos = from; pos < end; ) {
    const node = doc.nodeAt(pos);
    if (!node) break;
    end = Math.max(end, foldedSectionEnd(editor, pos, node) ?? end);
    pos += node.nodeSize;
  }
  return end > to ? beforeTrailingLine(doc, end) : end;
}

/** `selection` as it sits once the blocks [from, end) are at `at` in `doc`. */
function carriedSelection(selection: Selection, doc: PMNode, from: number, end: number, at: number): Selection {
  const carry = (pos: number) => Math.min(Math.max(pos, from), end) - from + at;
  const anchor = carry(selection.anchor);
  const head = carry(selection.head);
  if (selection instanceof TextSelection) return TextSelection.between(doc.resolve(anchor), doc.resolve(head));
  return Selection.fromJSON(doc, { ...selection.toJSON(), anchor, head, pos: head });
}

/**
 * The blocks the caret or selection is on, as one run of siblings: list items
 * (each with its children) when it stays inside a list, else top-level blocks.
 */
export function selectedBlocks(
  state: Pick<EditorState, "doc" | "selection">,
  parents: ReadonlySet<string> = LIST_TYPES,
): { from: number; to: number } | null {
  const { doc, selection } = state;
  const { $from } = selection;
  let { $to } = selection;
  // A selection that stops at the very start of a line has not touched it.
  if (!selection.empty && $to.parent.isTextblock && $to.parentOffset === 0) {
    const before = Selection.findFrom(doc.resolve($to.before()), -1, true);
    if (before && before.to >= $from.pos) $to = before.$to;
  }
  const range = $from.blockRange($to, (node) => node === doc || parents.has(node.type.name));
  if (!range) return null;
  const to = range.end > range.start ? range.end : range.start + (doc.nodeAt(range.start)?.nodeSize ?? 0);
  return to > range.start ? { from: range.start, to } : null;
}

/**
 * Moves a block, or the run of sibling blocks [from, to), to `targetPos`.
 * `keepCaret` carries the selection along with it.
 *
 * Deleting first shifts every later position, so the target is corrected for
 * the removed range. An illegal move is abandoned rather than dispatched,
 * because ProseMirror would otherwise build a document that does not match the
 * schema. Deleting a list item can leave its list empty, which is not a valid
 * document either, so emptied lists are removed.
 */
export function moveBlockTo(
  editor: Editor,
  from: number,
  to: number,
  targetPos: number,
  keepCaret = false,
): void {
  const doc = editor.state.doc;
  const node = doc.nodeAt(from);
  if (!node) return;
  const moveTo = sectionsEnd(editor, from, to);
  const section = moveTo > from + node.nodeSize ? doc.slice(from, moveTo).content : null;

  // A list must contain at least one item, so deleting the last item cannot
  // leave the list behind: ProseMirror would keep it and leave an empty `- ` in
  // the note. Take the whole list out of the document instead.
  const $from = doc.resolve(from);
  const sourceIsList = section === null && LIST_TYPES.has($from.parent.type.name);
  const emptiesSourceList = sourceIsList && $from.parent.childCount === 1;

  const delFrom = emptiesSourceList ? from - 1 : from;
  const delTo = emptiesSourceList ? moveTo + 1 : moveTo;

  const tr = editor.state.tr;
  tr.delete(delFrom, delTo);

  let insertPos = targetPos > delFrom ? targetPos - (delTo - delFrom) : targetPos;
  insertPos = Math.max(0, Math.min(insertPos, tr.doc.content.size));

  if (section) {
    if (!canInsertAt(tr.doc, insertPos, node)) return;
    tr.insert(insertPos, section);
  } else {
    // Convert across a list boundary if the node cannot sit there as it is.
    let payload = node;
    if (!canInsertAt(tr.doc, insertPos, node)) {
      try {
        const adapted = adaptForParent(node, tr.doc.resolve(insertPos));
        if (!adapted || !canInsertAt(tr.doc, insertPos, adapted)) return;
        payload = adapted;
      } catch {
        return;
      }
    }
    tr.insert(insertPos, payload);
  }
  if (keepCaret) {
    tr.setSelection(carriedSelection(editor.state.selection, tr.doc, from, moveTo, insertPos)).scrollIntoView();
  }
  const before = new Set(hiddenByHeadings(editor.state).flatMap((fold) => fold.nodes));
  editor.view.dispatch(removeEmptyLists(tr));
  openOverNew(editor, before);
  editor.commands.focus();
}

/** The folded headings, each with the blocks it hides (not empty lines). */
function hiddenByHeadings(state: EditorState): Array<{ from: number; nodes: PMNode[] }> {
  const folded = new Set(foldedPositions(state));
  if (folded.size === 0) return [];
  return computeFoldables(state.doc)
    .filter((fold) => folded.has(fold.from) && state.doc.nodeAt(fold.from)?.type.name === "heading")
    .map((fold) => {
      const nodes: PMNode[] = [];
      state.doc.forEach((node, pos) => {
        const hidden = fold.hidden.some(([from, to]) => pos >= from && pos < to);
        if (hidden && node.content.size + (node.isLeaf ? 1 : 0) > 0) nodes.push(node);
      });
      return { from: fold.from, nodes };
    });
}

/**
 * A heading owns whatever follows it, so a move can put a visible block under
 * a folded one. That section opens, or the block would seem to vanish.
 */
function openOverNew(editor: Editor, before: Set<PMNode>): void {
  const positions = hiddenByHeadings(editor.state)
    .filter((fold) => fold.nodes.some((node) => !before.has(node)))
    .map((fold) => fold.from);
  if (positions.length === 0) return;
  const tr = editor.state.tr.setMeta(foldingKey, { type: "unfold", positions });
  editor.view.dispatch(tr.setMeta("addToHistory", false));
}

/** Drops lists left with no items, which no valid document may contain. */
function removeEmptyLists(
  tr: Parameters<Editor["view"]["dispatch"]>[0],
): typeof tr {
  tr.doc.descendants((node, pos) => {
    if (!LIST_TYPES.has(node.type.name) || node.childCount > 0) return;
    tr.delete(pos, pos + node.nodeSize);
  });
  return tr;
}

export function deleteBlock(editor: Editor, from: number, to: number): void {
  const node = editor.state.doc.nodeAt(from);
  const foldedEnd = node ? foldedSectionEnd(editor, from, node) : null;
  const $from = editor.state.doc.resolve(from);
  let delFrom = from;
  let delTo = foldedEnd ?? to;
  // Removing the last item would leave an empty list behind (`- `), so take
  // the list out with it.
  if (
    node &&
    isListItem(node) &&
    LIST_TYPES.has($from.parent.type.name) &&
    $from.parent.childCount === 1
  ) {
    delFrom = $from.before();
    delTo = $from.after();
  }
  editor.chain().focus().deleteRange({ from: delFrom, to: delTo }).run();
  if (editor.state.doc.childCount === 0) {
    editor.chain().focus().insertContentAt(0, { type: "paragraph" }).run();
  }
}

/** Copies a block, or the sibling blocks [from, to), right below itself. */
export function duplicateBlock(editor: Editor, from: number, to: number, keepCaret = false): void {
  const node = editor.state.doc.nodeAt(from);
  if (!node) return;
  const end = sectionsEnd(editor, from, to);
  const hasFolds = foldedPositions(editor.state).some((pos) => pos >= from && pos < end);
  if (!keepCaret && !hasFolds && end === from + node.nodeSize) {
    editor.chain().focus().insertContentAt(to, node.toJSON()).run();
    return;
  }
  // Unlike `insertContentAt`, this leaves the caret where it was, so it cannot
  // land in a folded copy and open it.
  const tr = editor.state.tr.insert(end, editor.state.doc.slice(from, end).content);
  if (keepCaret) {
    // The same place in the copy.
    tr.setSelection(carriedSelection(editor.state.selection, tr.doc, from, end, end)).scrollIntoView();
  }
  if (hasFolds) tr.setMeta(foldingKey, { type: "copy", from, to: end, at: end });
  editor.view.dispatch(tr);
  editor.commands.focus();
}

/**
 * Swaps a block, or the sibling blocks [from, to), with what is before or after
 * it in the same parent. A folded section counts as one block.
 */
export function moveSibling(
  editor: Editor,
  from: number,
  to: number,
  direction: -1 | 1,
  keepCaret = false,
): void {
  const doc = editor.state.doc;
  if (!movableBlocks(doc).some((b) => b.from === from)) return;
  const end = sectionsEnd(editor, from, to);
  const $from = doc.resolve(from);
  // $from.parent, not $from.nodeAfter: at depth 0 the node after the position
  // is the block itself, whose childCount is its inline content.
  const parent = $from.parent;

  // Moving down has to land *after* the next one: moveBlockTo shifts the target
  // back by the deleted range.
  let targetPos: number | null = null;
  for (let pos = $from.start(), i = 0; i < parent.childCount; ) {
    const start = pos;
    const own = start + parent.child(i).nodeSize;
    const unitEnd = foldedSectionEnd(editor, start, parent.child(i)) ?? own;
    while (pos < unitEnd) pos += parent.child(i++).nodeSize;
    if (direction === -1 && unitEnd === from) targetPos = start;
    if (direction === 1 && start === end) {
      targetPos = unitEnd > own ? beforeTrailingLine(doc, unitEnd) : unitEnd;
    }
  }
  if (targetPos === null) return;
  moveBlockTo(editor, from, to, targetPos, keepCaret);
}
