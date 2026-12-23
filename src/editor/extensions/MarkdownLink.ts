import { Extension } from "@tiptap/core";
import { Link } from "@tiptap/extension-link";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Fragment, Slice } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import type { EditorView } from "@tiptap/pm/view";
import type { MarkdownSerializerState } from "prosemirror-markdown";
import type { Mark, MarkType } from "@tiptap/pm/model";
import type { Node as PMNode } from "@tiptap/pm/model";
import type MarkdownIt from "markdown-it";
import { addresses, pastesAsText, selectionHref } from "../../lib/pasteLink";
import { openHref } from "../../lib/linkOpen";

type MdWithFlag = MarkdownIt & { __monocleAutolink?: boolean };
type AutolinkState = { inAutolink?: boolean };

// Markdown-it percent-encodes link destinations and image paths by default,
// turning `[b](<http://x y.com>)` into `[b](http://x%20y.com)`. Keeping the
// raw destination lets the serializer write the angle-bracket form back.
//
// The autolink check is prosemirror-markdown's: a link whose whole text is its
// URL and whose mark covers only that text stays `<url>`.
function isPlainURL(link: Mark, parent: PMNode, index: number): boolean {
  if (link.attrs.title || !/^\w+:/.test(link.attrs.href)) return false;
  const content = parent.child(index);
  if (!content.isText || content.text !== link.attrs.href) return false;
  if (content.marks[content.marks.length - 1] !== link) return false;
  return index === parent.childCount - 1 || !link.isInSet(parent.child(index + 1).marks);
}

function writesAsAutolink(link: Mark, parent: PMNode, index: number): boolean {
  if (isPlainURL(link, parent, index)) return true;
  if (!link.attrs.autolink) return false;
  const content = parent.child(index);
  return content.isText && content.marks[content.marks.length - 1] === link;
}

function linkDestination(href: string): string {
  if (/\s/.test(href)) return `<${href}>`;
  return href.replace(/[\(\)"]/g, "\\$&");
}

// Pasted text where an address is already spoken for: Markdown link syntax,
// which the parent's paste rule turns into a link, and `[[wiki links]]`.
const SPOKEN_FOR = /(?<!!)\[[^[\]]+\]\((?:[^()]|\([^()]*\))*\)|\[\[[^[\]\n]*\]\]/g;

/**
 * The pasted content with its addresses linked. Code and links that came with
 * the paste are left alone; `edge` is a link the text only took on because it
 * was pasted next to one, so an address there gets its own.
 */
export function linkAddresses(fragment: Fragment, type: MarkType, edge: Mark | undefined): Fragment {
  const children: PMNode[] = [];
  fragment.forEach((child) => children.push(child));
  // One string per run of inline content, so an address split by bold is whole;
  // its offsets are the fragment's.
  const text = children.map((c) => (c.isText ? c.text : "\ufffc".repeat(c.nodeSize))).join("");
  const taken = [...text.matchAll(SPOKEN_FOR)].map((m) => [m.index, m.index + m[0].length]);
  const found = addresses(text).filter((a) => {
    if (taken.some(([from, to]) => a.start < to && from < a.end)) return false;
    let at = 0;
    return children.every((c) => {
      const from = at;
      at += c.nodeSize;
      if (at <= a.start || from >= a.end) return true;
      return c.marks.every((m) => !m.type.spec.code && (m.type !== type || (!!edge && m.eq(edge))));
    });
  });

  const out: PMNode[] = [];
  let at = 0;
  for (const child of children) {
    const from = at;
    at += child.nodeSize;
    if (!child.isText) {
      const inner = child.type.spec.code ? child.content : linkAddresses(child.content, type, edge);
      out.push(child.copy(inner));
      continue;
    }
    let done = 0;
    for (const a of found) {
      const start = Math.max(a.start - from, done);
      const end = Math.min(a.end - from, child.nodeSize);
      if (start >= end) continue;
      if (start > done) out.push(child.cut(done, start));
      const link = type.create({ href: a.href });
      out.push(child.cut(start, end).mark(link.addToSet(child.marks)));
      done = end;
    }
    if (done < child.nodeSize) out.push(child.cut(done));
  }
  return Fragment.fromArray(out);
}

/** Links pasted addresses, and links selected text to a pasted address or note. */
function pasteLinks(type: MarkType): Plugin {
  // A copy from the editor itself already holds the links it should.
  let internal = false;
  return new Plugin({
    key: new PluginKey("pasteLinks"),
    props: {
      transformPastedText(text) {
        internal = false;
        return text;
      },
      transformPastedHTML(html) {
        internal = html.includes("data-pm-slice");
        return html;
      },
      transformPasted(slice: Slice, view: EditorView) {
        const { $from } = view.state.selection;
        // `dragging` is set while the editor's own text is being moved.
        if (internal || view.dragging || $from.parent.type.spec.code) return slice;
        if (pastesAsText(view)) return slice;
        const link = type.isInSet($from.marks());
        const inside =
          link && $from.nodeBefore && link.isInSet($from.nodeBefore.marks) &&
          $from.nodeAfter && link.isInSet($from.nodeAfter.marks);
        const content = linkAddresses(slice.content, type, inside ? undefined : link);
        return new Slice(content, slice.openStart, slice.openEnd);
      },
      handlePaste(view, _event, slice) {
        const { selection, doc } = view.state;
        const { $from, $to, from, to } = selection;
        if (!(selection instanceof TextSelection) || selection.empty) return false;
        if (!$from.sameParent($to) || $from.parent.type.spec.code) return false;
        let code = false;
        doc.nodesBetween(from, to, (node) => {
          if (node.marks.some((m) => m.type.spec.code)) code = true;
        });
        if (code) return false;
        const href = selectionHref(
          slice.content.textBetween(0, slice.content.size, "\n", "\ufffc"),
        );
        if (!href) return false;
        view.dispatch(
          closeHistory(view.state.tr).addMark(from, to, type.create({ href })).scrollIntoView(),
        );
        return true;
      },
    },
  });
}

/**
 * The link is inclusive, so that letters typed at its end extend it. Two
 * keystrokes must stay out all the same: a space at its end, and anything at
 * its start (at the start of a block the caret takes the link's mark).
 */
function linkEdges(type: MarkType): Plugin {
  return new Plugin({
    key: new PluginKey("linkEdges"),
    props: {
      handleTextInput(view, from, to, text) {
        if (from !== to || view.composing) return false;
        const { state } = view;
        const $from = state.doc.resolve(from);
        const link = type.isInSet(state.storedMarks ?? $from.marks());
        if (!link) return false;
        const before = !!$from.nodeBefore && link.isInSet($from.nodeBefore.marks);
        const after = !!$from.nodeAfter && link.isInSet($from.nodeAfter.marks);
        // Inside the link, or a link stored for what is typed next.
        if (before === after) return false;
        if (before && !/^\s/.test(text)) return false;
        const tr = state.tr.insertText(text, from, to).removeMark(from, from + text.length, type);
        view.dispatch(tr.scrollIntoView());
        return true;
      },
    },
  });
}

export const MarkdownLink = Link.extend({
  name: "link",

  // Typing at the edge of an existing link stays inside it, as it did before
  // autolinking was turned off (Link ties inclusive to its autolink option).
  inclusive() {
    return true;
  },

  // The extension's own pasting goes through linkify, which reads file names
  // as addresses: its link-on-paste is off and its paste rule keeps only the
  // Markdown links. `pasteLinks` does the addresses.
  addOptions() {
    return { ...this.parent!(), linkOnPaste: false, shouldAutoLink: () => false };
  },

  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), pasteLinks(this.type), linkEdges(this.type)];
  },

  addAttributes() {
    return {
      ...this.parent?.(),
      // Set when the note used `<url>` syntax, so editing the URL text still
      // saves as an autolink instead of turning into `[text](url)`.
      autolink: {
        default: false,
        parseHTML: (el: HTMLElement) => el.hasAttribute("data-autolink"),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.autolink ? { "data-autolink": "true" } : {},
      },
    };
  },

  addStorage() {
    return {
      markdown: {
        parse: {
          setup(md: MdWithFlag) {
            md.normalizeLink = (url) => url;
            md.normalizeLinkText = (text) => text;
            if (md.__monocleAutolink) return;
            md.__monocleAutolink = true;
            const renderer = md.renderer;
            const base =
              renderer.rules.link_open ??
              ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
            renderer.rules.link_open = (tokens, idx, options, env, self) => {
              if (tokens[idx].markup === "autolink") tokens[idx].attrSet("data-autolink", "true");
              return base(tokens, idx, options, env, self);
            };
          },
        },
        serialize: {
          open(state: MarkdownSerializerState, mark: Mark, parent: PMNode, index: number) {
            const inAutolink = writesAsAutolink(mark, parent, index);
            (state as unknown as AutolinkState).inAutolink = inAutolink;
            return inAutolink ? "<" : "[";
          },
          close(state: MarkdownSerializerState, mark: Mark) {
            const s = state as unknown as AutolinkState;
            const inAutolink = s.inAutolink;
            s.inAutolink = undefined;
            if (inAutolink) return ">";
            const title = mark.attrs.title
              ? ` "${String(mark.attrs.title).replace(/"/g, '\\"')}"`
              : "";
            return `](${linkDestination(mark.attrs.href)}${title})`;
          },
          mixable: true,
        },
      },
    };
  },
});

/**
 * A click on a link opens it: web and mail addresses in the system browser,
 * notes and headings in Monocle, anything else not at all. The webview never
 * navigates.
 */
export const LinkClicks = Extension.create({
  name: "linkClicks",

  addProseMirrorPlugins() {
    const anchor = (view: EditorView, event: Event) => {
      const link = (event.target as Element | null)?.closest?.("a");
      return link && view.dom.contains(link) ? link : null;
    };
    const stay = (view: EditorView, event: Event) => {
      if (anchor(view, event)) event.preventDefault();
      return false;
    };
    return [
      new Plugin({
        key: new PluginKey("linkClicks"),
        props: {
          handleDOMEvents: { click: stay, auxclick: stay },
          handleClick(view, _pos, event) {
            if (event.button !== 0 || !view.editable) return false;
            if (event.shiftKey || event.altKey || event.ctrlKey) return false;
            const link = anchor(view, event);
            if (!link) return false;
            event.preventDefault();
            // A refused scheme is rendered with an empty href: it does nothing.
            openHref(link.getAttribute("href") ?? "", event.metaKey);
            return true;
          },
        },
      }),
    ];
  },
});
