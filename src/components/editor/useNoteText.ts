import { useRef } from "react";
import type { Editor } from "@tiptap/react";
import type { Node as PMNode } from "@tiptap/pm/model";
import { toMarkdown } from "../../lib/markdown";
import { composeNote } from "../../lib/compose";

/**
 * What the open note is, as the editor sees it. The file's own text is the
 * source of truth: edits are applied to it as small patches rather than by
 * writing the editor's own serialisation, so lines the author never touched
 * stay byte-for-byte as they were.
 */
export type Doc = {
  /** The file's text when it was loaded (or when the source view last took over). */
  original: string;
  /** Frontmatter and body of `original`. */
  frontmatter: string;
  body: string;
  /** What the rich editor serialises the body to, untouched. */
  baseline: string;
  /** Set while the source view holds edits the rich view has not caught up with. */
  sourceText: string | null;
};

/** The open note's text: what it was loaded from, and what it reads as now. */
export function useNoteText(getEditor: () => Editor | null) {
  const doc = useRef<Doc>({
    original: "",
    frontmatter: "",
    body: "",
    baseline: "",
    sourceText: null,
  });

  /** The note's text as it should be on disk right now. */
  const composed = useRef<{
    body: PMNode;
    baseline: string;
    original: string;
    frontmatter: string;
    text: string;
  } | null>(null);

  function composeText(): string {
    const editor = getEditor();
    const d = doc.current;
    if (d.sourceText !== null) return d.sourceText;
    if (!editor) return d.original;
    // The outline, the source view and the save each ask for the same text.
    const last = composed.current;
    const body = editor.state.doc;
    if (last?.body === body && last.baseline === d.baseline && last.original === d.body && last.frontmatter === d.frontmatter) {
      return last.text;
    }
    const text = composeNote(d, toMarkdown(editor));
    composed.current = { body, baseline: d.baseline, original: d.body, frontmatter: d.frontmatter, text };
    return text;
  }

  return { doc, composeText };
}
