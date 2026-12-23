import { Node, PasteRule } from "@tiptap/core";
import type { MarkdownSerializerState } from "prosemirror-markdown";
import type { Node as PMNode } from "@tiptap/pm/model";
import type MarkdownIt from "markdown-it";
import { closeHistory } from "@tiptap/pm/history";
import { NodeSelection, Plugin, TextSelection } from "@tiptap/pm/state";
import { matchWiki, noteIndex, parseWiki } from "../../lib/wikiLink";

// `[[Note]]`: an inline atom that keeps the author's exact text and writes it
// back. What it shows (the alias, whether the note exists) is display only and
// never reaches the document.

export type WikiContext = {
  notes: readonly { path: string }[];
  /** The open note: links resolve from its folder. */
  path: string | null;
  /** `anchor` says the heading is a `#…` link's, so a slug matches too. */
  open: ((path: string, heading: string, newTab: boolean, anchor?: boolean) => void) | null;
};

let context: WikiContext = { notes: [], path: null, open: null };
const views = new Set<() => void>();

/** Tell the links which notes exist and where they are being read from. */
export function setWikiContext(next: WikiContext): void {
  context = next;
  for (const repaint of views) repaint();
}

/** Where links are being read from, for Markdown links too. */
export const linkContext = (): Readonly<WikiContext> => context;

const resolve = (source: string): string | null =>
  noteIndex(context.notes).resolve(parseWiki(source).target, context.path ?? "");

const escapeAttr = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

type MdWithFlag = MarkdownIt & { __monocleWiki?: boolean };

function setup(md: MdWithFlag) {
  if (md.__monocleWiki) return;
  md.__monocleWiki = true;
  md.inline.ruler.before("link", "wikilink", (state, silent) => {
    // Silent runs only look for where a `[label]` ends; leaving them alone
    // keeps every ordinary link parsing as before. Inside a link's label the
    // text stays text.
    if (silent || (state as unknown as { linkLevel: number }).linkLevel > 0) return false;
    const source = matchWiki(state.src, state.pos);
    if (!source || state.pos + source.length > state.posMax) return false;
    const token = state.push("wikilink", "", 0);
    token.content = source;
    state.pos += source.length;
    return true;
  });
  // An image's alt text is only ever text.
  md.core.ruler.push("wikilink_in_alt", (state) => {
    for (const block of state.tokens) {
      for (const child of block.children ?? []) {
        if (child.type !== "image") continue;
        for (const inner of child.children ?? []) {
          if (inner.type === "wikilink") inner.type = "text";
        }
      }
    }
  });
  md.renderer.rules.wikilink = (tokens, idx) =>
    `<span data-wiki-link="${escapeAttr(tokens[idx].content)}"></span>`;
}

export const WikiLink = Node.create({
  name: "wikiLink",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  // Its Enter must win over the list and paragraph ones.
  priority: 1000,

  addAttributes() {
    return {
      source: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-wiki-link") ?? "",
        renderHTML: (attrs) => ({ "data-wiki-link": attrs.source }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-wiki-link]" }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return ["span", { ...HTMLAttributes, class: "wiki-link" }, parseWiki(node.attrs.source).label];
  },
  renderText({ node }) {
    return node.attrs.source;
  },

  addNodeView() {
    return ({ node }) => {
      let source: string = node.attrs.source;
      const dom = document.createElement("span");
      dom.setAttribute("role", "link");
      const paint = () => {
        const { label } = parseWiki(source);
        const missing = resolve(source) === null;
        dom.className = missing ? "wiki-link wiki-link-missing" : "wiki-link";
        dom.setAttribute("data-wiki-link", source);
        dom.textContent = label;
        if (missing) {
          dom.title = "No note with this name";
          dom.setAttribute("aria-label", `${label} (no note with this name)`);
        } else {
          dom.removeAttribute("title");
          dom.removeAttribute("aria-label");
        }
      };
      paint();
      views.add(paint);
      return {
        dom,
        update(next) {
          if (next.type.name !== "wikiLink") return false;
          source = next.attrs.source;
          paint();
          return true;
        },
        ignoreMutation: () => true,
        destroy: () => void views.delete(paint),
      };
    };
  },

  // Enter on a selected link opens it up as text again, without its closing
  // brackets: typing them turns it back.
  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { state, view } = this.editor;
        const { selection } = state;
        if (!(selection instanceof NodeSelection) || selection.node.type !== this.type) return false;
        const text = String(selection.node.attrs.source).slice(0, -2);
        const tr = state.tr.replaceWith(
          selection.from,
          selection.to,
          state.schema.text(text, selection.node.marks),
        );
        tr.setSelection(TextSelection.create(tr.doc, selection.from + text.length));
        view.dispatch(closeHistory(tr).scrollIntoView());
        return true;
      },
    };
  },

  // Pasted text holding `[[…]]` becomes links too, except in code or a link.
  addPasteRules() {
    const type = this.type;
    return [
      new PasteRule({
        find: (text) => {
          const found = [];
          for (let at = text.indexOf("[["); at >= 0; ) {
            const source = text[at - 1] === "\\" ? null : matchWiki(text, at);
            if (source) found.push({ index: at, text: source });
            at = text.indexOf("[[", at + (source?.length ?? 1));
          }
          return found;
        },
        handler: ({ state, range, match }) => {
          let blocked = false;
          state.tr.doc.nodesBetween(range.from, range.to, (node) => {
            if (node.marks.some((m) => m.type.name === "code" || m.type.name === "link")) blocked = true;
          });
          if (blocked) return;
          const marks = state.tr.doc.resolve(range.from + 1).marks();
          state.tr.replaceWith(range.from, range.to, type.create({ source: match[0] }, null, marks));
        },
      }),
    ];
  },

  addProseMirrorPlugins() {
    const type = this.type;
    return [
      new Plugin({
        props: {
          // Typing the last `]` turns `[[…]]` into a link, also when the text
          // comes in at once (dictation, a text shortcut). It goes in first, so one undo gives back exactly what was typed.
          handleTextInput(view, from, to, text) {
            if (!text.endsWith("]") || view.composing) return false;
            const { state } = view;
            const $from = state.doc.resolve(from);
            if ($from.parent.type.spec.code) return false;
            const before =
              $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc") + text;
            const found = /\[\[[^\[\]\n`\ufffc]+\]\]$/.exec(before);
            if (!found || before[found.index - 1] === "\\") return false;
            const source = matchWiki(before, found.index);
            if (!source) return false;
            const start = from + text.length - source.length;
            const marks = state.storedMarks ?? $from.marks();
            const blocked = (name: string) => name === "code" || name === "link";
            if (marks.some((m) => blocked(m.type.name))) return false;
            let marked = false;
            state.doc.nodesBetween(Math.min(start, from), from, (node) => {
              if (node.marks.some((m) => blocked(m.type.name))) marked = true;
            });
            if (marked) return false;
            view.dispatch(state.tr.insertText(text, from, to));
            view.dispatch(
              closeHistory(view.state.tr).replaceWith(
                start,
                from + text.length,
                type.create({ source }, null, marks),
              ),
            );
            return true;
          },
          // A click opens the note, ⌘-click in a new tab; no match, nothing.
          handleClickOn(_view, _pos, node, _nodePos, event, direct) {
            if (node.type !== type || !direct) return false;
            if (event.button !== 0 || event.shiftKey || event.altKey || event.ctrlKey) return false;
            event.preventDefault();
            const path = resolve(node.attrs.source);
            if (path) context.open?.(path, parseWiki(node.attrs.source).heading, event.metaKey);
            return true;
          },
        },
      }),
    ];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: PMNode) {
          state.write();
          const out = state as unknown as { out: string };
          // A `!` typed or left before a link would read back as an embed.
          const bang = /(\\*)!$/.exec(out.out);
          if (bang && bang[1].length % 2 === 0) out.out = `${out.out.slice(0, -1)}\\!`;
          state.write(node.attrs.source);
        },
        parse: { setup },
      },
    };
  },
});
