import { Extension, type Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { DOMParser, Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import type { EditorView } from "@tiptap/pm/view";
import { splitFrontmatter } from "../../lib/frontmatter";
import { pastesAsText } from "../../lib/pasteLink";
import { hasBlockSyntax } from "../../lib/pasteMarkdown";
import { linkAddresses } from "./MarkdownLink";

const LISTS = new Set(["bulletList", "orderedList", "taskList"]);
const ITEMS = new Set(["listItem", "taskItem"]);
const CELLS = new Set(["tableCell", "tableHeader"]);

type Parser = {
  parse: (markdown: string) => string;
  md: { parse: (markdown: string, env: object) => unknown };
};

/**
 * The text as blocks, read by the parser that opens a note. Frontmatter is not
 * Markdown, so it stays a line to a paragraph.
 */
function blocksFrom(editor: Editor, text: string): Fragment | null {
  const { frontmatter, body } = splitFrontmatter(text.replace(/^\uFEFF/, ""));
  if (!hasBlockSyntax(body)) return null;
  const { schema, storage } = editor;
  const { parser } = (storage as unknown as { markdown: { parser: Parser } }).markdown;
  const html = new window.DOMParser().parseFromString(`<body>${parser.parse(body)}</body>`, "text/html");
  const front = frontmatter
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => schema.nodes.paragraph.create(null, schema.text(line)));
  const blocks = Fragment.from(front).append(DOMParser.fromSchema(schema).parse(html.body).content);
  if (losesDefinitions(parser, body, blocks)) return null;
  return linkAddresses(blocks, schema.marks.link, undefined);
}

/**
 * A `[name]: url` line that nothing uses leaves no trace in the blocks, so such
 * a paste stays text.
 */
function losesDefinitions(parser: Parser, body: string, blocks: Fragment): boolean {
  const env: { references?: Record<string, { href: string }> } = {};
  if (!body.includes("]:")) return false;
  parser.md.parse(body, env);
  const used = new Set<string>();
  blocks.descendants((node) => {
    if (node.type.name === "image") used.add(node.attrs.src);
    for (const mark of node.marks) if (mark.type.name === "link") used.add(mark.attrs.href);
  });
  return Object.values(env.references ?? {}).some((ref) => !used.has(ref.href));
}

/** Lists of one kind that meet become one, keeping the first one's settings. */
function joinLists(nodes: PMNode[], own: Set<PMNode>): PMNode[] {
  const out: PMNode[] = [];
  for (const node of nodes) {
    const last = out[out.length - 1];
    if (last && LISTS.has(node.type.name) && last.type === node.type) {
      // The list already in the note says how it is written, not the paste.
      const keep = own.has(node) ? node : last;
      const joined = keep.copy(last.content.append(node.content));
      if (own.has(last) || own.has(node)) own.add(joined);
      out[out.length - 1] = joined;
    } else out.push(node);
  }
  return out;
}

/**
 * Put the blocks at the caret. The text around it is split: a first and a last
 * paragraph join it, other blocks stand between. A list pasted into a list item
 * becomes its siblings.
 */
function insertBlocks(tr: Transaction, blocks: Fragment): void {
  if (tr.selection instanceof TextSelection && !tr.selection.empty) tr.deleteSelection();
  const { selection } = tr;
  const $from = selection.$from;
  if (!(selection instanceof TextSelection) || !$from.parent.inlineContent) {
    tr.replaceSelection(new Slice(blocks, 0, 0));
    return;
  }
  const line = $from.parent;
  const before = line.content.cut(0, $from.parentOffset);
  const after = line.content.cut($from.parentOffset);
  const pasted = [...blocks.content];
  const joinsBefore = before.size > 0 && pasted[0].type.name === "paragraph";
  const joinsAfter = after.size > 0 && pasted[pasted.length - 1].type.name === "paragraph";

  // What the caret ends up after: this many characters from the end of `mark`.
  let mark = pasted[pasted.length - 1];
  let trim = 1;
  let head = before.size ? line.copy(before) : null;
  let tail = after.size ? line.copy(after) : null;
  if (joinsBefore) head = line.copy(before.append(pasted.shift()!.content));
  if (joinsAfter) {
    const last = pasted.pop();
    // One paragraph alone joins both sides.
    const text = (last ?? head!).content;
    const joined = line.copy(text.append(after));
    if (last) tail = joined;
    else [head, tail] = [null, joined];
    mark = joined;
    trim = after.size + 1;
  } else if (!pasted.length) {
    mark = head!;
  }

  const depth = $from.depth;
  const item = depth > 1 ? $from.node(depth - 1) : null;
  const inItem = !!item && ITEMS.has(item.type.name) && $from.index(depth - 1) === 0;
  const lines = [head, ...pasted, tail].filter((n): n is PMNode => !!n);
  const asList =
    inItem &&
    (pasted.some((n) => LISTS.has(n.type.name)) || !item.canReplace(0, 1, Fragment.from(lines)));

  let from = $from.before(depth);
  let to = $from.after(depth);
  let result = lines;
  if (asList) {
    const list = $from.node(depth - 2);
    const index = $from.index(depth - 2);
    const rest = item.content.content.slice(1);
    const items = list.content.content;
    // What hangs under the item goes with its text; with both halves, the second.
    const withRest = (text: PMNode, hangs: boolean) =>
      item.copy(Fragment.from([text, ...(hangs ? rest : [])]));
    const headItem = head ? withRest(head, !tail) : null;
    let tailItem = tail ? withRest(tail, true) : null;
    // An empty item gives its place to the paste, and its sublist to the last of it.
    if (!head && !tail && rest.length) {
      const last = pasted[pasted.length - 1];
      if (LISTS.has(last.type.name)) {
        const end = last.lastChild!;
        const filled = end.copy(end.content.append(Fragment.from(rest)));
        pasted[pasted.length - 1] = last.copy(last.content.replaceChild(last.childCount - 1, filled));
        mark = filled.firstChild!;
      } else {
        tailItem = withRest(line.copy(Fragment.empty), true);
      }
    }
    const pre = [...items.slice(0, index), ...(headItem ? [headItem] : [])];
    const post = [...(tailItem ? [tailItem] : []), ...items.slice(index + 1)];
    const start = pre.length ? list.copy(Fragment.from(pre)) : null;
    const end = post.length ? list.copy(Fragment.from(post)) : null;
    const own = new Set([start, end].filter((n): n is PMNode => !!n));
    result = joinLists([...(start ? [start] : []), ...pasted, ...(end ? [end] : [])], own);
    from = $from.before(depth - 2);
    to = $from.after(depth - 2);
  }
  // A list joins its neighbour, but its last item stays the same node.
  if (LISTS.has(mark.type.name)) mark = mark.lastChild!;

  const at = tr.doc.resolve(from);
  if (!at.parent.canReplace(at.index(), at.index() + 1, Fragment.from(result))) {
    tr.replaceSelection(new Slice(blocks, 0, 0));
    return;
  }
  tr.replaceWith(from, to, result);
  let found = -1;
  tr.doc.descendants((node, pos) => {
    if (node === mark) found = pos;
    return found < 0;
  });
  if (found < 0) return;
  // After a rule, a table or an HTML block the caret goes to the next line.
  if ((mark.isBlock && mark.isLeaf) || mark.type.name === "table") {
    const next = found + mark.nodeSize;
    const $next = tr.doc.resolve(next);
    if (!$next.nodeAfter?.isTextblock) tr.insert(next, line.type.schema.nodes.paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, next + 1));
    return;
  }
  tr.setSelection(Selection.near(tr.doc.resolve(found + mark.nodeSize - trim), -1));
}

/** Where the paste must stay plain characters. */
function inCode(view: EditorView): boolean {
  const { $from, from, to, empty } = view.state.selection;
  if ($from.parent.type.spec.code) return true;
  const code = (node: PMNode | null) => !!node?.marks.some((m) => m.type.spec.code);
  if (empty) return code($from.nodeBefore) && code($from.nodeAfter);
  let found = false;
  view.state.doc.nodesBetween(from, to, (node) => {
    if (code(node)) found = true;
  });
  return found;
}

function inCell(view: EditorView): boolean {
  const { $from } = view.state.selection;
  for (let d = $from.depth; d > 0; d--) if (CELLS.has($from.node(d).type.name)) return true;
  return false;
}

export const MarkdownPaste = Extension.create({
  name: "markdownPaste",
  // Ahead of the other paste handlers: the VS Code one, the ordered list one
  // and pasteLinks would each read text that is meant as written.
  priority: 1100,

  addProseMirrorPlugins() {
    const editor = this.editor;
    // The clipboard's text, when the paste is read from it and not from HTML.
    let pasted: string | null = null;

    // Dispatched without `uiEvent: paste`, so no paste rule rewrites it.
    const dispatch = (view: EditorView, change: (tr: Transaction) => void) => {
      const tr = closeHistory(view.state.tr);
      change(tr);
      view.dispatch(tr.scrollIntoView().setMeta("paste", true));
      return true;
    };

    return [
      new Plugin({
        key: new PluginKey("markdownPaste"),
        props: {
          transformPastedText(text) {
            pasted = text;
            return text;
          },
          transformPastedHTML(html) {
            pasted = null;
            return html;
          },
          handlePaste(view, event, slice) {
            if (view.state.selection instanceof CellSelection) return false;
            const asText = pastesAsText(view);
            const cell = inCell(view);
            // As ProseMirror would, one node in place of the selection.
            const plain = (tr: Transaction) => {
              const { content, openStart, openEnd } = slice;
              if (!openStart && !openEnd && content.childCount === 1) {
                tr.replaceSelectionWith(content.firstChild!, asText);
              } else tr.replaceSelection(slice);
            };
            if (inCode(view) && (pasted !== null || view.state.selection.$from.parent.type.spec.code)) {
              return dispatch(view, plain);
            }
            // Several lines in a cell are left to the table's own handling.
            if (asText) return !(cell && slice.content.childCount > 1) && dispatch(view, plain);
            if (cell) return false;
            let text = pasted;
            if (text === null) {
              // VS Code sends a Markdown file with HTML that only colours it.
              const vscode = event.clipboardData?.getData("vscode-editor-data");
              if (!vscode) return false;
              if ((JSON.parse(vscode) as { mode?: string }).mode !== "markdown") return false;
              text = event.clipboardData!.getData("text/plain");
            }
            const blocks = blocksFrom(editor, text);
            if (!blocks?.childCount) return false;
            return dispatch(view, (tr) => insertBlocks(tr, blocks));
          },
        },
      }),
    ];
  },
});
