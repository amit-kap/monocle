import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import {
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { AddMarkStep, RemoveMarkStep, ReplaceStep } from "@tiptap/pm/transform";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { flushFolds, queueFolds, readFolds } from "../../lib/folds";
import * as chevronRight from "lucide-react/icons/chevron-right";
import * as chevronDown from "lucide-react/icons/chevron-down";
import { iconDataOf, lucideSvg } from "../lucideSvg";

// Collapsible headings and list items. Folding is display-only: the document
// is never touched, so the markdown round-trip stays byte-identical. Folded
// blocks get a `fold-hidden` node decoration; the fold state lives in this
// plugin and is mirrored to localStorage per note path (lib/folds.ts).
//
// While a note is open the state holds folded blocks by document position,
// mapped through every transaction, so editing, moving or undoing a folded line
// keeps it folded and same-text lines never swap folds. Content keys are only
// the storage format:
//   heading   h<level>|<text>|<n>      n-th heading with that level and text
//   list item l|<first line text>|<n>  n-th item with that first line

export type Foldable = {
  key: string;
  /** Position before the block, and the end of its own first line (caret spot). */
  from: number;
  lineEnd: number;
  /** Document ranges of the blocks that fold away, as [from, to). */
  hidden: Array<[number, number]>;
};

const LIST_TYPES = new Set(["bulletList", "orderedList", "taskList"]);

const foldablesCache = new WeakMap<PMNode, Foldable[]>();

export function computeFoldables(doc: PMNode): Foldable[] {
  const cached = foldablesCache.get(doc);
  if (cached) return cached;
  const out: Foldable[] = [];
  const seen = new Map<string, number>();
  const keyFor = (prefix: string): string => {
    const n = seen.get(prefix) ?? 0;
    seen.set(prefix, n + 1);
    return `${prefix}|${n}`;
  };

  // Headings fold the siblings after them up to the next heading of the same
  // or a higher level. Only top-level headings do; the document is the scope.
  const top: Array<{ node: PMNode; pos: number }> = [];
  doc.forEach((node, offset) => top.push({ node, pos: offset }));
  top.forEach(({ node, pos }, i) => {
    if (node.type.name !== "heading") return;
    const level = node.attrs.level as number;
    const hidden: Array<[number, number]> = [];
    for (let j = i + 1; j < top.length; j++) {
      const next = top[j];
      if (next.node.type.name === "heading" && (next.node.attrs.level as number) <= level) break;
      hidden.push([next.pos, next.pos + next.node.nodeSize]);
    }
    out.push({
      key: keyFor(`h${level}|${node.textContent}`),
      from: pos,
      lineEnd: pos + node.nodeSize - 1,
      hidden,
    });
  });

  // List items fold their nested lists, at any depth.
  doc.descendants((node, pos) => {
    if (node.type.name !== "listItem" && node.type.name !== "taskItem") return;
    const hidden: Array<[number, number]> = [];
    let firstText: string | null = null;
    let firstEnd = pos + 1;
    node.forEach((child, offset) => {
      const start = pos + 1 + offset;
      if (LIST_TYPES.has(child.type.name)) hidden.push([start, start + child.nodeSize]);
      else if (firstText === null) {
        firstText = child.textContent;
        firstEnd = start + child.nodeSize - 1;
      }
    });
    out.push({ key: keyFor(`l|${firstText ?? ""}`), from: pos, lineEnd: firstEnd, hidden });
  });
  foldablesCache.set(doc, out);
  return out;
}

/** `loads` counts note switches, so a load is never mistaken for an edit to save. */
type FoldState = { folded: ReadonlySet<number>; path: string | null; loads: number };

export const foldingKey = new PluginKey<FoldState>("folding");

type Meta =
  | { type: "toggle"; pos: number }
  | { type: "unfold"; positions: number[] }
  | { type: "set"; positions: number[] }
  | { type: "load"; path: string | null; keys: string[] }
  /** A copy of [from, to) was inserted at `at`; its folds are copied too. */
  | { type: "copy"; from: number; to: number; at: number };

export function foldState(state: EditorState): FoldState {
  return foldingKey.getState(state) ?? { folded: new Set(), path: null, loads: 0 };
}

export function foldedPositions(state: EditorState): number[] {
  return [...foldState(state).folded];
}

/** Fold keys currently folded: what is stored, and what tests read. */
export function foldedKeys(state: EditorState): string[] {
  const { folded } = foldState(state);
  if (folded.size === 0) return [];
  return computeFoldables(state.doc)
    .filter((f) => folded.has(f.from))
    .map((f) => f.key);
}

function positionsOf(doc: PMNode, keys: Iterable<string>): Set<number> {
  const wanted = new Set(keys);
  if (wanted.size === 0) return new Set();
  return new Set(computeFoldables(doc).filter((f) => wanted.has(f.key)).map((f) => f.from));
}

const isItem = (node: PMNode): boolean => node.type.name === "listItem" || node.type.name === "taskItem";

/** The heading or list item whose first line holds `pos`. */
function blockAtLine(doc: PMNode, pos: number): number | null {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (depth === 1 && node.type.name === "heading") return $pos.before(depth);
    if (isItem(node)) return $pos.index(depth) === 0 ? $pos.before(depth) : null;
  }
  return null;
}

/** Whether a transaction swapped out the whole document (setContent). */
function replacesAll(tr: Transaction): boolean {
  return tr.mapping.maps.some((map, i) => {
    const size = tr.docs[i].content.size;
    let all = false;
    map.forEach((from, to) => {
      if (from === 0 && to === size) all = true;
    });
    return all;
  });
}

/**
 * Where a block went when its position was deleted: a move (or the undo of
 * one) and a list-kind change put the very same line node back somewhere. Only
 * newly inserted ranges are searched, so a fold never jumps to another line.
 */
function findMoved(tr: Transaction, line: PMNode): number | null {
  let found: number | null = null;
  tr.mapping.maps.forEach((map, i) => {
    const later = tr.mapping.slice(i + 1);
    map.forEach((_from, _to, start, end) => {
      const from = later.map(start, -1);
      const to = later.map(end, 1);
      if (found !== null || to <= from) return;
      tr.doc.nodesBetween(from, to, (node, pos) => {
        if (found === null && node === line && pos >= from) found = blockAtLine(tr.doc, pos + 1);
        return found === null;
      });
    });
  });
  return found;
}

/** Folded positions after a document change. */
function mapFolded(tr: Transaction, folded: ReadonlySet<number>): Set<number> {
  if (replacesAll(tr)) {
    // Nothing to map: find the same lines again by content.
    const keys = computeFoldables(tr.before)
      .filter((f) => folded.has(f.from))
      .map((f) => f.key);
    return positionsOf(tr.doc, keys);
  }
  const next = new Set<number>();
  for (const pos of folded) {
    const node = tr.before.nodeAt(pos);
    if (!node) continue;
    const item = isItem(node);
    const line = item ? node.firstChild : node;
    if (!line) continue;
    // Map the start of the block's line, not the block: wrapping, lifting and
    // retyping replace the tokens around the text but keep the text.
    const mapped = tr.mapping.mapResult(pos + (item && line.isTextblock ? 2 : 1), 1);
    const block = (mapped.deletedAcross ? null : blockAtLine(tr.doc, mapped.pos)) ?? findMoved(tr, line);
    if (block !== null) next.add(block);
  }
  return next;
}

function applyFolding(tr: Transaction, value: FoldState): FoldState {
  const meta = tr.getMeta(foldingKey) as Meta | undefined;
  if (meta?.type === "load") {
    return { path: meta.path, folded: positionsOf(tr.doc, meta.keys), loads: value.loads + 1 };
  }
  let folded = value.folded;
  if (tr.docChanged && folded.size > 0) {
    const mapped = mapFolded(tr, folded);
    if (mapped.size !== folded.size || [...mapped].some((pos) => !folded.has(pos))) folded = mapped;
  }
  if (meta) {
    const next = new Set(folded);
    if (meta.type === "toggle") {
      if (!next.delete(meta.pos)) next.add(meta.pos);
    } else if (meta.type === "unfold") {
      for (const pos of meta.positions) next.delete(pos);
    } else if (meta.type === "set") {
      next.clear();
      for (const pos of meta.positions) next.add(pos);
    } else {
      for (const pos of value.folded) {
        if (pos >= meta.from && pos < meta.to) next.add(meta.at + (pos - meta.from));
      }
    }
    folded = next;
  } else {
    carryDecorations(tr, value.folded, folded);
  }
  return folded === value.folded ? value : { ...value, folded };
}

/**
 * A quick no for most carets: whether a folded item or section is around `pos`,
 * from its ancestors and the headings above it only.
 */
function mayBeHidden(doc: PMNode, folded: ReadonlySet<number>, pos: number): boolean {
  const $pos = doc.resolve(pos);
  if ($pos.depth === 0) return true;
  for (let depth = $pos.depth; depth > 1; depth -= 1) {
    if (isItem($pos.node(depth)) && folded.has($pos.before(depth))) return true;
  }
  const levelOf = (node: PMNode) => (node.type.name === "heading" ? (node.attrs.level as number) : Infinity);
  let owner = levelOf($pos.node(1));
  let start = $pos.before(1);
  for (let i = $pos.index(0) - 1; i >= 0 && owner > 1; i -= 1) {
    const node = doc.child(i);
    start -= node.nodeSize;
    if (levelOf(node) >= owner) continue;
    if (folded.has(start)) return true;
    owner = levelOf(node);
  }
  return false;
}

/** Folded blocks that hide `pos`. */
function hiding(state: EditorState, pos: number): Foldable[] {
  const { folded } = foldState(state);
  if (folded.size === 0 || !mayBeHidden(state.doc, folded, pos)) return [];
  return computeFoldables(state.doc).filter(
    (f) => folded.has(f.from) && f.hidden.some(([a, b]) => pos > a && pos < b),
  );
}

function setFoldingMeta(tr: Transaction, meta: Meta): Transaction {
  return tr.setMeta(foldingKey, meta).setMeta("addToHistory", false);
}

function toggleAt(view: EditorView, pos: number): void {
  const state = view.state;
  const tr = setFoldingMeta(state.tr, { type: "toggle", pos });
  const block = computeFoldables(state.doc).find((f) => f.from === pos);
  if (!block) return;
  if (!foldState(state).folded.has(pos)) {
    const head = state.selection.head;
    if (block.hidden.some(([a, b]) => head > a && head < b)) {
      tr.setSelection(Selection.near(tr.doc.resolve(block.lineEnd), -1));
    }
  }
  view.dispatch(tr);
  flushFolds();
}

/** Fold or unfold one block. Folding moves a caret it would hide to the block's line. */
export function toggleFold(view: EditorView, key: string): void {
  const block = computeFoldables(view.state.doc).find((f) => f.key === key);
  if (block) toggleAt(view, block.from);
}

/** Switch to a note's remembered folds (none for a note with no path). */
export function setFoldPath(view: EditorView, path: string | null): void {
  flushFolds();
  const keys = path ? readFolds(path) : [];
  view.dispatch(setFoldingMeta(view.state.tr, { type: "load", path, keys }));
}

/** Unfold whatever hides the n-th heading, so the outline can jump to it. */
export function revealHeading(view: EditorView, index: number): void {
  const { doc } = view.state;
  let seen = 0;
  let target = -1;
  doc.descendants((node, offset) => {
    if (node.type.name !== "heading") return;
    if (seen === index) target = offset;
    seen += 1;
  });
  if (target < 0) return;
  const { folded } = foldState(view.state);
  const positions = computeFoldables(doc)
    .filter((f) => folded.has(f.from) && f.hidden.some(([a, b]) => target >= a && target < b))
    .map((f) => f.from);
  if (positions.length === 0) return;
  view.dispatch(setFoldingMeta(view.state.tr, { type: "unfold", positions }));
  flushFolds();
}

/** The folded block whose visible text holds the selection, if it hides anything. */
function foldAtCaret(state: EditorState) {
  const { $from, $to } = state.selection;
  const { folded } = foldState(state);
  if (folded.size === 0 || !$from.sameParent($to)) return null;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return null;
  const depth = $from.depth;
  const inItem = depth > 1 && isItem($from.node(depth - 1));
  if (!inItem && !(depth === 1 && $from.parent.type.name === "heading")) return null;
  const pos = $from.before(inItem ? depth - 1 : depth);
  if (!folded.has(pos)) return null;
  const block = computeFoldables(state.doc).find((f) => f.from === pos);
  if (!block || block.hidden.length === 0) return null;
  // `isLine`: the block's own first line, not a later paragraph of an item.
  return { block, inItem, isLine: !inItem || $from.index(depth - 1) === 0 };
}

/**
 * Return in a folded block. The fold and what it hides stay with the first
 * part; anything new goes before the block or after everything it hides.
 */
function splitFolded(state: EditorState): Transaction | null {
  const found = foldAtCaret(state);
  if (!found) return null;
  const { block, inItem, isLine } = found;
  const tr = state.tr;
  if (!tr.selection.empty) tr.deleteSelection();
  const $at = tr.selection.$from;
  const line = $at.parent;
  const offset = $at.parentOffset;
  const node = tr.doc.nodeAt(block.from);
  if (!node) return null;
  const { nodes } = state.schema;

  if (isLine && offset === 0 && line.content.size > 0) {
    const empty = inItem ? node.type.createAndFill() : nodes.paragraph.create();
    if (!empty) return null;
    tr.insert(block.from, empty);
    // A folded section that ends here would swallow the new line.
    const positions = inItem ? [] : hiding(state, block.from - 1).map((f) => f.from);
    if (positions.length > 0) tr.setMeta(foldingKey, { type: "unfold", positions } satisfies Meta);
    return tr.scrollIntoView();
  }

  const atEnd = offset === line.content.size;
  // Splitting a later paragraph of an item stays inside the item.
  if (!atEnd && !isLine) return tr.split($at.pos).scrollIntoView();

  const rest = line.content.cut(offset);
  let at: number;
  if (inItem) {
    at = block.from + node.nodeSize;
  } else {
    const [lastFrom, lastTo] = block.hidden[block.hidden.length - 1];
    const last = tr.doc.nodeAt(tr.mapping.map(lastFrom));
    // Stay ahead of the empty line the editor keeps at the end of a note.
    const trailing = lastTo === state.doc.content.size && last?.type.name === "paragraph" && !last.content.size;
    at = tr.mapping.map(trailing ? lastFrom : lastTo);
  }
  if (!atEnd) {
    tr.delete($at.pos, $at.end());
    at -= rest.size;
  }
  let added: PMNode | null;
  if (!inItem) added = nodes.heading.create({ level: line.attrs.level }, rest);
  else if (atEnd) added = node.type.createAndFill();
  else {
    const type = node.type.name === "listItem" ? line.type : nodes.paragraph;
    added = node.type.create(null, type.create(type === line.type ? line.attrs : null, rest));
  }
  if (!added) return null;
  tr.insert(at, added);
  return tr.setSelection(TextSelection.create(tr.doc, at + (inItem ? 2 : 1))).scrollIntoView();
}

/**
 * How far left of a block's own box its fold arrow starts, in px: just past the
 * marker it sits beside (bullet, one to three digit number, checkbox, heading
 * text). The block handle sits outside this, so it reads the same numbers.
 */
export function foldReach(doc: PMNode, pos: number): number {
  if (doc.nodeAt(pos)?.type.name !== "listItem") return 24;
  const $pos = doc.resolve(pos);
  if ($pos.parent.type.name !== "orderedList") return 40;
  const digits = String((($pos.parent.attrs.start as number) ?? 1) + $pos.index()).length;
  return digits < 2 ? 40 : digits === 2 ? 52 : 60;
}

/**
 * ⌘Return: fold or unfold the innermost foldable block around the caret, the
 * one on its line first, then the items and heading section it sits in.
 */
export function toggleFoldAtCaret(view: EditorView): void {
  const { doc, selection } = view.state;
  const head = selection.head;
  let found: Foldable | null = null;
  for (const block of computeFoldables(doc)) {
    if (block.hidden.length === 0 || (found && block.from < found.from)) continue;
    const node = doc.nodeAt(block.from);
    const around = node && head > block.from && head < block.from + node.nodeSize;
    if (around || block.hidden.some(([a, b]) => head > a && head < b)) found = block;
  }
  if (found) toggleAt(view, found.from);
}

/** ⌘⌥T: unfold everything if anything is folded, else fold everything. */
export function toggleAllFolds(view: EditorView): void {
  const { state } = view;
  const all = computeFoldables(state.doc).filter((f) => f.hidden.length > 0);
  const { folded } = foldState(state);
  const open = all.some((f) => folded.has(f.from));
  const positions = open ? [] : all.map((f) => f.from);
  const tr = setFoldingMeta(state.tr, { type: "set", positions });
  if (!open) {
    // A caret about to be hidden goes to the outermost line that hides it.
    const head = state.selection.head;
    const hider = all
      .filter((f) => f.hidden.some(([a, b]) => head > a && head < b))
      .sort((a, b) => a.from - b.from)[0];
    if (hider) tr.setSelection(Selection.near(tr.doc.resolve(hider.lineEnd), -1));
  }
  view.dispatch(tr);
  flushFolds();
}

/** The fold shortcuts. ⌘ only, never Ctrl; a held key does not repeat. */
function foldShortcut(view: EditorView, event: KeyboardEvent): boolean {
  if (!event.metaKey || event.ctrlKey || event.shiftKey) return false;
  // `code`: with Option held, macOS reports "†" for T.
  const all = event.altKey && event.code === "KeyT";
  if (!all && (event.altKey || event.key !== "Enter")) return false;
  if (!event.repeat) (all ? toggleAllFolds : toggleFoldAtCaret)(view);
  return true;
}

const CHEVRON_RIGHT = iconDataOf(chevronRight);
const CHEVRON_DOWN = iconDataOf(chevronDown);

// A ProseMirror widget is plain DOM, so lucide's chevron is built as an SVG
// element from its icon data rather than rendered through React.
function toggleButton(view: EditorView, getPos: () => number | undefined, folded: boolean): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = folded ? "fold-toggle is-folded" : "fold-toggle";
  button.contentEditable = "false";
  button.setAttribute("aria-label", folded ? "Unfold" : "Fold");
  button.setAttribute("aria-expanded", String(!folded));
  button.append(lucideSvg(folded ? CHEVRON_RIGHT : CHEVRON_DOWN, 16, 2));
  // Keep the caret where it is; the click is all the toggle does.
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", (event) => {
    event.preventDefault();
    // The widget sits just inside its block, wherever edits have moved it.
    const pos = getPos();
    if (pos !== undefined) toggleAt(view, pos - 1);
  });
  return button;
}

// Reused while neither the document nor the folds changed (a caret move).
const decorationCache = new WeakMap<PMNode, { folded: ReadonlySet<number>; set: DecorationSet }>();

/** Whether every step only changed what is written inside one line. */
function editsLinesOnly(tr: Transaction): boolean {
  return tr.steps.every((step, i) => {
    if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) return true;
    if (!(step instanceof ReplaceStep) || step.slice.openStart || step.slice.openEnd) return false;
    const $from = tr.docs[i].resolve(step.from);
    if (!$from.parent.isTextblock || step.to > $from.end()) return false;
    return step.slice.content.content.every((node) => node.isInline);
  });
}

/**
 * Typing in a line leaves every arrow on its block, so they are moved along
 * instead of all being built again, which cost most of a keystroke in a long
 * note.
 */
function carryDecorations(tr: Transaction, before: ReadonlySet<number>, after: ReadonlySet<number>): void {
  if (!tr.docChanged) return;
  const cached = decorationCache.get(tr.before);
  if (cached?.folded !== before || before.size !== after.size || !editsLinesOnly(tr)) return;
  decorationCache.set(tr.doc, { folded: after, set: cached.set.map(tr.mapping, tr.doc) });
}

function buildDecorations(state: EditorState): DecorationSet {
  const value = foldState(state);
  const cached = decorationCache.get(state.doc);
  if (cached?.folded === value.folded) return cached.set;
  const decorations: Decoration[] = [];
  for (const block of computeFoldables(state.doc)) {
    if (block.hidden.length === 0) continue;
    const isFolded = value.folded.has(block.from);
    const node = state.doc.nodeAt(block.from);
    if (!node) continue;
    decorations.push(
      Decoration.node(block.from, block.from + node.nodeSize, {
        class: isFolded ? "has-fold is-folded" : "has-fold",
        style: `--fold-x: ${foldReach(state.doc, block.from)}px`,
      }),
      Decoration.widget(block.from + 1, (view, getPos) => toggleButton(view, getPos, isFolded), {
        side: -1,
        key: `fold:${isFolded}`,
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    );
    if (isFolded) {
      for (const [a, b] of block.hidden) decorations.push(Decoration.node(a, b, { class: "fold-hidden" }));
    }
  }
  const set = DecorationSet.create(state.doc, decorations);
  decorationCache.set(state.doc, { folded: value.folded, set });
  return set;
}

/** Queue the note's folds for storage when an edit or a toggle changed them. */
function persist(state: EditorState, prev: EditorState): void {
  const now = foldState(state);
  const before = foldState(prev);
  // Never across a load or a path change: the document may be mid-swap between
  // notes, and these folds would be written under the wrong one.
  if (!now.path || now.path !== before.path || now.loads !== before.loads) return;
  if (now === before && state.doc === prev.doc) return;
  if (now.folded.size === 0 && before.folded.size === 0) return;
  queueFolds(now.path, () => foldedKeys(state));
}

export const Folding = Extension.create({
  name: "folding",
  // Above the list and base keymaps, below the slash menu's Return.
  priority: 150,

  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const tr = splitFolded(this.editor.state);
        if (!tr) return false;
        this.editor.view.dispatch(tr);
        return true;
      },
      // Forward delete would pull a hidden line up into the folded one.
      Delete: () => {
        const { state, view } = this.editor;
        const found = foldAtCaret(state);
        const { $head, empty } = state.selection;
        if (!found || !empty || $head.parentOffset !== $head.parent.content.size) return false;
        view.dispatch(setFoldingMeta(state.tr, { type: "unfold", positions: [found.block.from] }));
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<FoldState>({
        key: foldingKey,
        state: {
          init: () => ({ folded: new Set<number>(), path: null, loads: 0 }),
          apply: applyFolding,
        },
        // A caret that lands inside a folded range (arrow keys, a click, a
        // search hit, Backspace) opens the fold instead of hiding it.
        appendTransaction(transactions, _old, state) {
          const metas = transactions.map((tr) => (tr.getMeta(foldingKey) as Meta | undefined)?.type);
          if (metas.some((type) => type === "toggle" || type === "set" || type === "load")) return null;
          if (!transactions.some((tr) => tr.selectionSet || tr.docChanged)) return null;
          const blocks = hiding(state, state.selection.head);
          if (blocks.length === 0) return null;
          // A reload from the source view leaves the caret wherever the new
          // text ends; that is not the user going there, so move it instead.
          if (transactions.some((tr) => tr.getMeta("preventUpdate") && replacesAll(tr))) {
            const tr = state.tr.setSelection(Selection.near(state.doc.resolve(blocks[0].lineEnd), -1));
            return tr.setMeta("addToHistory", false);
          }
          return setFoldingMeta(state.tr, { type: "unfold", positions: blocks.map((f) => f.from) });
        },
        props: {
          decorations: (state) => buildDecorations(state),
          handleKeyDown: foldShortcut,
        },
        view: () => ({
          update: (view, prev) => persist(view.state, prev),
          destroy: flushFolds,
        }),
      }),
    ];
  },
});
