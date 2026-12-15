import { Image } from "@tiptap/extension-image";
import type { MarkdownSerializerState } from "prosemirror-markdown";
import type { Node as PMNode } from "@tiptap/pm/model";
import * as imageOff from "lucide-react/icons/image-off";
import { iconDataOf, lucideSvg } from "../lucideSvg";

const IMAGE_OFF = iconDataOf(imageOff);

/** The text a placeholder shows: the alt text, else the file name. */
export function imageLabel(alt: string | null, src: string | null): string {
  const trimmed = alt?.trim();
  if (trimmed) return trimmed;
  const source = src ?? "";
  if (source.startsWith("data:")) return "Image";
  const name = source.split(/[?#]/)[0].split("/").filter(Boolean).pop();
  return name ? decodeSafe(name) : "Image";
}

function decodeSafe(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * The image node, drawn as `<span class="image-node"><img><span placeholder>`.
 * The placeholder is display-only DOM beside the <img>: it never enters the
 * document, so the markdown round-trip is untouched. LocalImages toggles
 * `data-failed` on the wrapper when the <img> reports an error (CSS cannot see
 * a failed load) and clears it when the image loads again.
 */
export const ImageWithPlaceholder = Image.extend({
  addStorage() {
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: PMNode) {
          const src = String(node.attrs.src ?? "");
          const destination = /\s/.test(src) ? `<${src}>` : src.replace(/[\(\)]/g, "\\$&");
          const title = node.attrs.title
            ? ` "${String(node.attrs.title).replace(/"/g, '\\"')}"`
            : "";
          state.write(`![${state.esc(node.attrs.alt || "")}](${destination}${title})`);
        },
      },
    };
  },

  addNodeView() {
    return ({ node: initial }) => {
      const dom = document.createElement("span");
      dom.className = "image-node";

      const img = document.createElement("img");
      const placeholder = document.createElement("span");
      placeholder.className = "image-placeholder";
      placeholder.contentEditable = "false";
      const icon = document.createElement("span");
      icon.className = "image-placeholder-icon";
      icon.append(lucideSvg(IMAGE_OFF));
      const label = document.createElement("span");
      label.className = "image-placeholder-label";
      placeholder.append(icon, label);
      dom.append(img, placeholder);

      let current = initial;
      const apply = (node: typeof initial, srcChanged: boolean) => {
        const { src, alt, title } = node.attrs;
        // LocalImages owns the rendered src; only reset it when the author's
        // source changed, then let its next pass re-resolve from scratch.
        if (srcChanged) {
          img.removeAttribute("data-src");
          img.removeAttribute("data-local-src");
          dom.removeAttribute("data-failed");
          img.setAttribute("src", src);
        }
        if (alt) img.setAttribute("alt", alt);
        else img.removeAttribute("alt");
        if (title) img.setAttribute("title", title);
        else img.removeAttribute("title");
        label.textContent = imageLabel(alt, src);
        // The full source on hover, so a typo'd path is still findable.
        placeholder.title = src ?? "";
      };
      apply(initial, true);

      return {
        dom,
        update(node) {
          if (node.type !== current.type) return false;
          const srcChanged = node.attrs.src !== current.attrs.src;
          current = node;
          apply(node, srcChanged);
          return true;
        },
      };
    };
  },
});
