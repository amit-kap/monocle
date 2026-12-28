// `[[wiki links]]`: what counts as one, and which note it points at. Shared by
// the editor, the link scanner and the backlinks index so they cannot disagree.

import { stripNoteExt } from "./noteName";

/** `[[inner]]` at `pos`: no nested brackets, newline or backtick inside. */
const WIKI = /\[\[([^\[\]\n`]+)\]\]/y;

export type WikiParts = {
  /** The note named, without heading or alias: `folder/Note.md`. */
  target: string;
  /** The text after `#`, or "". */
  heading: string;
  /** What the link shows: the alias, else the target as written. */
  label: string;
};

/** The parts of a whole `[[…]]` as written. */
export function parseWiki(source: string): WikiParts {
  const inner = source.slice(2, -2);
  const bar = inner.indexOf("|");
  // In a table cell the bar is written `\|`; the backslash is not the target's.
  const written = bar < 0 ? inner : inner.slice(0, bar).replace(/\\$/, "");
  const alias = bar < 0 ? "" : inner.slice(bar + 1);
  const hash = written.indexOf("#");
  return {
    target: (hash < 0 ? written : written.slice(0, hash)).trim(),
    heading: hash < 0 ? "" : written.slice(hash + 1).trim(),
    label: alias.trim() ? alias : written,
  };
}

/**
 * The wiki link starting at `pos`, as written, or null. `![[x]]` is not one,
 * and neither is a `[[x]]` that a following `(…)` or `[…]` makes an ordinary
 * Markdown link.
 */
export function matchWiki(src: string, pos: number): string | null {
  if (src[pos] !== "[" || src[pos + 1] !== "[") return null;
  if (src[pos - 1] === "!") {
    let slashes = 0;
    while (src[pos - 2 - slashes] === "\\") slashes++;
    if (slashes % 2 === 0) return null;
  }
  WIKI.lastIndex = pos;
  const match = WIKI.exec(src);
  if (!match || match[1].endsWith("\\")) return null;
  const next = src[pos + match[0].length];
  if (next === "(") return null;
  if (next === "[" && src[pos + match[0].length + 1] !== "[") return null;
  return parseWiki(match[0]).target ? match[0] : null;
}

/** A file or folder name as compared: no case, NFC. */
const fold = (name: string) => name.normalize("NFC").toLowerCase();
const noteKey = (name: string) => stripNoteExt(fold(name));

const lastPart = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Every note by its base name, and the answers already worked out. */
export class NoteIndex {
  private byBase = new Map<string, string[]>();
  private answers = new Map<string, string | null>();

  constructor(paths: Iterable<string>) {
    for (const path of paths) {
      const key = noteKey(lastPart(path));
      const same = this.byBase.get(key);
      if (same) same.push(path);
      else this.byBase.set(key, [path]);
    }
  }

  /**
   * The note `target` means when written in the note at `from`: the one in the
   * closest folder (most shared leading folders), then the shallower path, then
   * the first alphabetically.
   */
  resolve(target: string, from: string): string | null {
    const dir = from.slice(0, from.lastIndexOf("/"));
    const memo = `${dir}\n${target}`;
    const known = this.answers.get(memo);
    if (known !== undefined) return known;
    const answer = this.find(target, dir);
    this.answers.set(memo, answer);
    return answer;
  }

  private find(target: string, dir: string): string | null {
    const parts = target.split("/").filter((p) => p !== "" && p !== ".");
    const base = parts.pop();
    if (base === undefined) return null;
    const candidates = this.byBase.get(noteKey(base));
    if (!candidates) return null;
    const folders = parts.map(fold);
    const here = dir.split("/").map(fold);
    let best: { path: string; shared: number; depth: number } | null = null;
    for (const path of candidates) {
      const own = path.split("/");
      own.pop();
      const offset = own.length - folders.length;
      if (offset < 0 || folders.some((f, i) => fold(own[offset + i]) !== f)) continue;
      let shared = 0;
      while (shared < own.length && shared < here.length && fold(own[shared]) === here[shared]) {
        shared++;
      }
      const depth = own.length;
      if (
        !best ||
        shared > best.shared ||
        (shared === best.shared && (depth < best.depth || (depth === best.depth && path < best.path)))
      ) {
        best = { path, shared, depth };
      }
    }
    return best?.path ?? null;
  }
}

/** The name `resolve` looks a target up by. */
export function targetKey(target: string): string {
  const parts = target.split("/").filter((p) => p !== "" && p !== ".");
  return noteKey(parts[parts.length - 1] ?? "");
}

/** The name a note is looked up by. */
export function pathKey(path: string): string {
  return noteKey(lastPart(path));
}

const indexes = new WeakMap<readonly { path: string }[], NoteIndex>();

/** The index of a notes array, built once for each array. */
export function noteIndex(notes: readonly { path: string }[]): NoteIndex {
  let index = indexes.get(notes);
  if (!index) indexes.set(notes, (index = new NoteIndex(notes.map((n) => n.path))));
  return index;
}

/** The note a wiki target written in `from` points at, or null. */
export function resolveWiki(target: string, from: string, paths: readonly string[]): string | null {
  return new NoteIndex(paths).resolve(target, from);
}
