import type { NoteFile } from "../types";
import { stripNoteExt } from "./noteName";
import { baseName, parentDir } from "./treeView";

/** The name a tab shows for a note, folded for comparing: no extension, no case. */
function nameKey(path: string): string {
  return stripNoteExt(baseName(path)).toLowerCase();
}

/** Note paths by the name their tab shows. */
export type NameIndex = Map<string, string[]>;

const indexes = new WeakMap<NoteFile[], NameIndex>();

/** The index of `notes`, built once for each list. */
export function nameIndex(notes: NoteFile[]): NameIndex {
  let index = indexes.get(notes);
  if (!index) {
    index = new Map();
    for (const { path } of notes) {
      const key = nameKey(path);
      const same = index.get(key);
      if (same) same.push(path);
      else index.set(key, [path]);
    }
    indexes.set(notes, index);
  }
  return index;
}

/**
 * The folder to show on a note's tab: null when no other note (in `index`, or
 * open in a tab) has its name, else the shortest run of parent folders that no
 * other one ends with.
 */
export function folderHint(path: string, index: NameIndex, open: string[] = []): string | null {
  const key = nameKey(path);
  const others = [...(index.get(key) ?? []), ...open.filter((p) => nameKey(p) === key)].filter(
    (p) => p !== path,
  );
  if (others.length === 0) return null;

  const dir = parentDir(path);
  const parts = dir.split("/").filter(Boolean);
  if (parts.length === 0) return "/";
  // A namesake in this same folder (`a.md`, `a.markdown`) can't be told apart
  // by folder, so it doesn't lengthen the run.
  const own = dir.toLowerCase();
  const dirs = others.map((p) => parentDir(p).toLowerCase()).filter((d) => d !== own);
  if (dirs.length === 0) return parts[parts.length - 1];

  for (let count = 1; count < parts.length; count++) {
    const run = parts.slice(-count).join("/");
    const end = `/${run.toLowerCase()}`;
    if (!dirs.some((d) => d.endsWith(end))) return run;
  }
  return parts.join("/");
}
