import type { Editor } from "@tiptap/core";
import { EditorState, TextSelection } from "@tiptap/pm/state";

// Replaces the document and starts a fresh undo history, so ⌘Z can't step
// back into the previously open note. `keepHistory` is for catching the rich
// view up with the source view, where the same note stays open.
export function loadDocument(
  editor: Editor,
  markdown: string,
  options: { keepHistory?: boolean } = {},
): void {
  editor.commands.setContent(markdown, { emitUpdate: false });
  if (options.keepHistory) return;
  const { doc, plugins } = editor.state;
  editor.view.updateState(EditorState.create({ doc, plugins }));
}

/**
 * Put the caret back after a reload, clamped to the new text: a position past
 * the end lands at the end, and a valid one lands on the same character.
 */
export function restoreSelection(
  editor: Editor,
  selection: { from: number; to: number },
): void {
  const { doc } = editor.state;
  const size = doc.content.size;
  const from = Math.min(selection.from, size);
  const to = Math.min(selection.to, size);
  const next = TextSelection.between(doc.resolve(from), doc.resolve(Math.max(from, to)));
  editor.view.dispatch(
    editor.state.tr.setSelection(next).setMeta("addToHistory", false),
  );
}
