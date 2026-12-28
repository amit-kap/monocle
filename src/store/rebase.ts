import { parentDir, placeOf } from "../lib/treeView";
import type { Favorite, Tab } from "./state";
import { storeRecents, storeFavorites } from "./persisted";

/** Pure helpers for paths, and for what is keyed by path, when a folder or note moves. */

/** The tabs after `from` moved to `to`. */
export function rebaseTabs(tabs: Tab[], from: string, to: string): Tab[] {
  return tabs.map((t) => ({ ...t, path: rebase(t.path, from, to), folder: rebase(t.folder, from, to) }));
}

/**
 * The tabs with each note in one of them: the active tab keeps its note, then
 * the first tab does. The same array when nothing repeats.
 */
export function oneTabPerNote(tabs: Tab[], activeTab: number): Tab[] {
  const active = tabs.find((t) => t.id === activeTab);
  const seen = new Set<string>();
  const kept = tabs.filter((t) => {
    if (t === active || !t.path) return true;
    if (t.path === active?.path || seen.has(t.path)) return false;
    seen.add(t.path);
    return true;
  });
  return kept.length === tabs.length ? tabs : kept;
}

/** Mark these paths as changed for the Context section's per-file cache. */
export function bumpFileRevs(revs: Record<string, number>, paths: string[]): Record<string, number> {
  let next: Record<string, number> | null = null;
  for (const path of paths) {
    if (!next) next = { ...revs };
    next[path] = (next[path] ?? 0) + 1;
  }
  return next ?? revs;
}

/** `path` moved from `from` to `to`: where it is now. */
export function rebase(path: string | null, from: string, to: string): string | null {
  if (!path) return path;
  if (path === from) return to;
  return path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;
}

/** A path-keyed record (changes, file revisions) moved with a folder rename. */
export function rebaseRecord<T>(
  record: Record<string, T>,
  from: string,
  to: string,
): Record<string, T> {
  let changed = false;
  const next: Record<string, T> = {};
  for (const [path, value] of Object.entries(record)) {
    const moved = rebase(path, from, to)!;
    if (moved !== path) changed = true;
    next[moved] = value;
  }
  return changed ? next : record;
}

/** The starred notes after `from` moved to `to`, saved if any of them moved. */
export function rebaseFavorites(favorites: Favorite[], from: string, to: string): Favorite[] {
  let moved = false;
  const next = favorites.map((f) => {
    const path = rebase(f.path, from, to)!;
    if (path === f.path) return f;
    moved = true;
    return { ...f, path };
  });
  if (moved) storeFavorites(next);
  return moved ? next : favorites;
}

/** The recent notes after `from` moved to `to`, saved if any of them moved. */
export function rebaseRecents(recents: string[], from: string, to: string): string[] {
  const next = recents.map((p) => rebase(p, from, to)!);
  if (next.every((p, i) => p === recents[i])) return recents;
  storeRecents(next);
  return next;
}

export function isWithin(path: string | null, dir: string): boolean {
  return Boolean(path) && (path === dir || path!.startsWith(`${dir}/`));
}

export function noteLabel(path: string | null): string | null {
  if (!path) return null;
  return path.split(/[\\/]/).pop() || null;
}

/** `dir` and the folders above it that sit in a Place, nearest first. */
export function foldersUp(places: string[], dir: string): string[] {
  const out: string[] = [];
  for (let at = dir; placeOf(places, at); at = parentDir(at)) {
    out.push(at);
    if (at === parentDir(at)) break;
  }
  return out;
}
