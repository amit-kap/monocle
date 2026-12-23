import type { Editor } from "@tiptap/core";
import type { Node as PMNode, Mark } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import { linkHref } from "./linkInput";

/** Sent to the editor's DOM to open the selection toolbar's link field. */
export const LINK_FIELD_EVENT = "monocle:link-field";

/** Sent to the editor's DOM to do what ⌘K does. */
export const EDIT_LINK_EVENT = "monocle:edit-link";

export type LinkRange = { from: number; to: number; mark: Mark };

/** The whole link at `pos`, its end included; null outside one. */
export function linkRangeAt(doc: PMNode, pos: number): LinkRange | null {
  const $pos = doc.resolve(pos);
  const type = doc.type.schema.marks.link;
  const mark =
    ($pos.nodeBefore && type.isInSet($pos.nodeBefore.marks)) ||
    ($pos.nodeAfter && type.isInSet($pos.nodeAfter.marks));
  if (!mark) return null;
  let from = $pos.start();
  let found: LinkRange | null = null;
  let start: number | null = null;
  // Runs of the same link: bold or italic inside it splits its text.
  $pos.parent.forEach((child) => {
    const end = from + child.nodeSize;
    if (mark.isInSet(child.marks)) {
      start ??= from;
      if (start <= pos && end >= pos) found = { from: start, to: end, mark };
    } else start = null;
    from = end;
  });
  return found;
}

/** A scheme that runs code is never written into a note from here. */
const unsafe = (href: string) => /^\s*(javascript|data|vbscript):/i.test(href);

/** The link field's answer for the selection: link it, or unlink if empty. */
export function linkSelection(editor: Editor, value: string): void {
  const before = editor.getAttributes("link").href as string | undefined;
  // Unchanged is unchanged: `pic.png` must not come back as a web address.
  const href = value === before ? before : linkHref(value);
  if (!href) editor.chain().focus().unsetLink().run();
  else if (href === before || unsafe(href)) editor.commands.focus();
  else {
    // `autolink: false`: `<url>` is written from its text, not its address.
    const attrs = { href, autolink: false } as { href: string };
    editor.chain().focus().extendMarkRange("link").setLink(attrs).run();
  }
}

/** Give the link over `range` the address typed; an empty one removes it. */
export function editLink(editor: Editor, range: LinkRange, value: string): void {
  const { mark, from, to } = range;
  const old = String(mark.attrs.href);
  if (value === old) return;
  const href = linkHref(value);
  if (!href) return removeLink(editor, range);
  if (href === old || unsafe(href)) return;
  const { state } = editor;
  const tr = closeHistory(state.tr);
  // A link that shows its own address goes on showing it.
  const shows = state.doc.textBetween(from, to) === old;
  const next = mark.type.create({
    ...mark.attrs,
    href,
    autolink: shows && mark.attrs.autolink && /^\w+:/.test(href),
  });
  if (shows) {
    const marks = state.doc.nodeAt(from)!.marks.filter((m) => m.type !== mark.type);
    tr.replaceWith(from, to, state.schema.text(href, next.addToSet(marks)));
  } else {
    tr.removeMark(from, to, mark).addMark(from, to, next);
  }
  editor.view.dispatch(tr);
}

/** Take the link off and keep its text. */
export function removeLink(editor: Editor, range: LinkRange): void {
  editor.view.dispatch(closeHistory(editor.state.tr).removeMark(range.from, range.to, range.mark));
}

/** Insert the address typed as linked text at `pos`. */
export function insertLink(editor: Editor, pos: number, value: string): void {
  const href = linkHref(value);
  if (!href || unsafe(href)) return;
  const { state } = editor;
  const type = state.schema.marks.link;
  const marks = type.create({ href }).addToSet(state.doc.resolve(pos).marks());
  const tr = closeHistory(state.tr).replaceWith(pos, pos, state.schema.text(href, marks));
  editor.view.dispatch(tr.scrollIntoView());
}
