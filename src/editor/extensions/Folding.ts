import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, Selection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { readFolds, writeFolds } from "../../lib/folds";
import * as chevronRight from "lucide-react/icons/chevron-right";
import * as chevronDown from "lucide-react/icons/chevron-down";
import { iconDataOf, lucideSvg } from "../lucideSvg";

// Collapsible headings and list items. Folding is display-only: the document
// is never touched, so the markdown round-trip stays byte-identical. Folded
// blocks get a `fold-hidden` node decoration; the fold state lives in this
// plugin and is mirrored to localStorage per note path (lib/folds.ts).
//
// A block is identified by content, not position, so edits elsewhere in the
// note do not shift which block is folded:
//   heading   h<level>|<text>|<n>      n-th heading with that level and text
//   list item l|<first line text>|<n>  n-th item with that first line
// Retitling a folded heading forgets its fold (it unfolds); that is the cost.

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

type FoldState = { folded: Set<string>; path: string | null };

export const foldingKey = new PluginKey<FoldState>("folding");

type Meta =
  | { type: "toggle"; key: string }
  | { type: "unfold"; keys: string[] }
  | { type: "load"; path: string | null; keys: string[] };

export function foldState(state: EditorState): FoldState {
  return foldingKey.getState(state) ?? { folded: new Set(), path: null };
}

/** Fold keys currently folded, for tests. */
export function foldedKeys(state: EditorState): string[] {
  return [...foldState(state).folded];
}

function persist(state: EditorState, prune = false): void {
  const { folded, path } = foldState(state);
  if (!path) return;
  // On a deliberate toggle keep only keys that still name a block, so
  // retitled headings don't pile up. Other saves never prune: the document
  // may be mid-swap between notes.
  const live = prune ? new Set(computeFoldables(state.doc).map((f) => f.key)) : null;
  writeFolds(path, live ? [...folded].filter((k) => live.has(k)) : [...folded]);
}

/** Fold or unfold one block. Folding moves a caret it would hide to the block's line. */
export function toggleFold(view: EditorView, key: string): void {
  const state = view.state;
  const tr = state.tr.setMeta(foldingKey, { type: "toggle", key } satisfies Meta).setMeta("addToHistory", false);
  const folding = !foldState(state).folded.has(key);
  const block = computeFoldables(state.doc).find((f) => f.key === key);
  if (folding && block) {
    const head = state.selection.head;
    if (block.hidden.some(([a, b]) => head > a && head < b)) {
      tr.setSelection(Selection.near(tr.doc.resolve(block.lineEnd), -1));
    }
  }
  view.dispatch(tr);
  persist(view.state, true);
}

/** Switch to a note's remembered folds (none for a note with no path). */
export function setFoldPath(view: EditorView, path: string | null): void {
  const keys = path ? readFolds(path) : [];
  view.dispatch(
    view.state.tr.setMeta(foldingKey, { type: "load", path, keys } satisfies Meta).setMeta("addToHistory", false),
  );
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
  const keys = computeFoldables(doc)
    .filter((f) => folded.has(f.key) && f.hidden.some(([a, b]) => target >= a && target < b))
    .map((f) => f.key);
  if (keys.length === 0) return;
  view.dispatch(
    view.state.tr.setMeta(foldingKey, { type: "unfold", keys } satisfies Meta).setMeta("addToHistory", false),
  );
  persist(view.state);
}

const CHEVRON_RIGHT = iconDataOf(chevronRight);
const CHEVRON_DOWN = iconDataOf(chevronDown);

// A ProseMirror widget is plain DOM, so lucide's chevron is built as an SVG
// element from its icon data rather than rendered through React.
function toggleButton(view: EditorView, key: string, folded: boolean): HTMLElement {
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
    toggleFold(view, key);
  });
  return button;
}

function buildDecorations(state: EditorState): DecorationSet {
  const { folded } = foldState(state);
  const decorations: Decoration[] = [];
  for (const block of computeFoldables(state.doc)) {
    if (block.hidden.length === 0) continue;
    const isFolded = folded.has(block.key);
    const node = state.doc.nodeAt(block.from);
    if (!node) continue;
    decorations.push(
      Decoration.node(block.from, block.from + node.nodeSize, {
        class: isFolded ? "has-fold is-folded" : "has-fold",
      }),
      Decoration.widget(block.from + 1, (view) => toggleButton(view, block.key, isFolded), {
        side: -1,
        key: `fold:${block.key}:${isFolded}`,
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    );
    if (isFolded) {
      for (const [a, b] of block.hidden) decorations.push(Decoration.node(a, b, { class: "fold-hidden" }));
    }
  }
  return DecorationSet.create(state.doc, decorations);
}

export const Folding = Extension.create({
  name: "folding",

  addProseMirrorPlugins() {
    return [
      new Plugin<FoldState>({
        key: foldingKey,
        state: {
          init: () => ({ folded: new Set<string>(), path: null }),
          apply(tr, value) {
            const meta = tr.getMeta(foldingKey) as Meta | undefined;
            if (!meta) return value;
            if (meta.type === "load") return { path: meta.path, folded: new Set(meta.keys) };
            const folded = new Set(value.folded);
            if (meta.type === "toggle") {
              if (folded.has(meta.key)) folded.delete(meta.key);
              else folded.add(meta.key);
            } else {
              for (const key of meta.keys) folded.delete(key);
            }
            return { ...value, folded };
          },
        },
        // A caret that lands inside a folded range (arrow keys, a click, a
        // search hit, typing after Enter) opens the fold instead of hiding it.
        appendTransaction(transactions, _old, state) {
          if (transactions.some((tr) => tr.getMeta(foldingKey))) return null;
          if (!transactions.some((tr) => tr.selectionSet || tr.docChanged)) return null;
          const { folded } = foldState(state);
          if (folded.size === 0) return null;
          const head = state.selection.head;
          const keys = computeFoldables(state.doc)
            .filter((f) => folded.has(f.key) && f.hidden.some(([a, b]) => head > a && head < b))
            .map((f) => f.key);
          if (keys.length === 0) return null;
          return state.tr.setMeta(foldingKey, { type: "unfold", keys } satisfies Meta).setMeta("addToHistory", false);
        },
        props: {
          decorations: (state) => buildDecorations(state),
        },
        view: () => ({
          update(view, prev) {
            // Persist an unfold that appendTransaction made.
            const before = foldState(prev).folded;
            const after = foldState(view.state).folded;
            if (before !== after && before.size !== after.size) persist(view.state);
          },
        }),
      }),
    ];
  },
});
