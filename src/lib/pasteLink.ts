import { find } from "linkifyjs";
import { NOTE_EXT_SOURCE } from "./noteName";

// What a paste may turn into a link (T111). linkify alone takes any
// `name.tld`, and `.md` and `.rs` are TLDs, so only what says it is an address
// counts: an `http://`, `https://` or `mailto:` start, or an email.

export type Address = { start: number; end: number; href: string };

/** The addresses in pasted text, without the punctuation around them. */
export function addresses(text: string): Address[] {
  return find(text)
    .filter((l) => l.type === "email" || /^(https?:\/\/|mailto:)/i.test(l.value))
    .map(({ start, end, href }) => ({ start, end, href }));
}

/** A relative path to a note, kept as written. */
function notePath(text: string): boolean {
  // A scheme (`javascript:`), an absolute or home path, or markup is not one.
  if (/^([a-z][a-z0-9+.-]*:|[/\\~#])|[<>\u0000-\u001f]/i.test(text)) return false;
  const found = new RegExp(`^([^#]+${NOTE_EXT_SOURCE})(#.*)?$`, "i").exec(text);
  if (!found) return false;
  const path = found[1];
  if (!/\s/.test(text) || /^\.\.?\//.test(path)) return true;
  // With spaces it could be a sentence: there must be a folder, no space before
  // its slash, and no other file name on the way.
  return /^[^\s/]+\//.test(path) && !new RegExp(`${NOTE_EXT_SOURCE}\\s`, "i").test(path);
}

/** The href when this whole clipboard goes over selected text, or null. */
export function selectionHref(clip: string): string | null {
  const text = clip.trim();
  if (!text || /[\n\ufffc]/.test(text)) return null;
  const [address] = addresses(text);
  if (address && address.start === 0 && address.end === text.length) return address.href;
  return notePath(text) ? text : null;
}

/**
 * Make the next paste a "paste as text", as if ⌘⇧V had been pressed: a menu
 * click presses no Shift for ProseMirror to see.
 */
export function pasteNextAsText(view: { dom: HTMLElement }): void {
  const { input } = view as unknown as { input: { shiftKey: boolean; lastKeyCode: number | null } };
  input.shiftKey = true;
  input.lastKeyCode = null;
  const done = () => {
    window.clearTimeout(timer);
    view.dom.removeEventListener("paste", later);
    input.shiftKey = false;
  };
  // After ProseMirror's own handling of the paste, or soon if none comes.
  const later = () => window.setTimeout(done, 100);
  const timer = window.setTimeout(done, 1000);
  view.dom.addEventListener("paste", later);
}

/**
 * Whether this paste is "paste as text" (⌘⇧V): ProseMirror's own test, the
 * Shift it saw go down, without ⇧Insert.
 */
export function pastesAsText(view: unknown): boolean {
  const { input } = view as { input: { shiftKey: boolean; lastKeyCode: number | null } };
  return input.shiftKey && input.lastKeyCode !== 45;
}
