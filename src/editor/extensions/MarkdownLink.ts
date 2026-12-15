import { Extension } from "@tiptap/core";
import { Link } from "@tiptap/extension-link";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { MarkdownSerializerState } from "prosemirror-markdown";
import type { Mark } from "@tiptap/pm/model";
import type { Node as PMNode } from "@tiptap/pm/model";
import type MarkdownIt from "markdown-it";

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

export const MarkdownLink = Link.extend({
  name: "link",

  // Typing at the edge of an existing link stays inside it, as it did before
  // autolinking was turned off (Link ties inclusive to its autolink option).
  inclusive() {
    return true;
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

/** Open web and mail links with the system browser, never inside the webview. */
export const ExternalLinkClicks = Extension.create({
  name: "externalLinkClicks",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("externalLinkClicks"),
        props: {
          handleClick(view, _pos, event) {
            if (event.button !== 0 || !view.editable) return false;
            const target = event.target as HTMLElement | null;
            const link = target?.closest("a");
            if (!link || !view.dom.contains(link)) return false;
            const href = link.getAttribute("href") ?? link.getAttribute("href");
            if (!href) return false;
            event.preventDefault();
            if (/^(https?:|mailto:)/i.test(href)) {
              void openUrl(href).catch(() => {});
            }
            return true;
          },
        },
      }),
    ];
  },
});
