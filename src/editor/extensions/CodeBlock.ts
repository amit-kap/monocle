import { common, createLowlight } from "lowlight";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import type { MarkdownSerializerState } from "prosemirror-markdown";
import type { Node as PMNode } from "@tiptap/pm/model";

// Only the common grammars: a markdown editor highlighting every language
// would add megabytes to the bundle for little practical gain. Token colours
// come from CSS custom properties (see styles.css) so highlighting follows the
// app's light/dark themes instead of shipping two JS themes.
export const lowlight = createLowlight(common);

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
