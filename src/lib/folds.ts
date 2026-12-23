// Which blocks of each note are folded. Folding is display-only, so the state
// is kept here, never in the note (the file stays byte-identical). One JSON
// object: note path -> fold keys (see editor/extensions/Folding.ts).

export const FOLDS_KEY = "monocle:folds";

type Folds = Record<string, string[]>;

function readAll(): Folds {
  try {
    const raw = localStorage.getItem(FOLDS_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Folds = {};
    for (const [path, keys] of Object.entries(parsed)) {
      if (Array.isArray(keys)) out[path] = keys.filter((k): k is string => typeof k === "string");
    }
    return out;
  } catch {
    return {};
  }
}

function writeAll(all: Folds): void {
  try {
    if (Object.keys(all).length === 0) localStorage.removeItem(FOLDS_KEY);
    else localStorage.setItem(FOLDS_KEY, JSON.stringify(all));
  } catch {
    // Not remembered; folding still works for this session.
  }
}

// Edits to a folded line change its key on every keystroke, so those writes
// wait a moment. Everything that reads or moves folds flushes first.
const DELAY = 300;
const pending = new Map<string, () => string[]>();
let timer: ReturnType<typeof setTimeout> | null = null;

/** `keys` is asked for when the write happens, not on every keystroke. */
export function queueFolds(path: string, keys: () => string[]): void {
  pending.set(path, keys);
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(flushFolds, DELAY);
}

export function flushFolds(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  for (const [path, keys] of pending) writeFolds(path, keys());
  pending.clear();
}

if (typeof window !== "undefined") {
  window.addEventListener("blur", flushFolds);
  window.addEventListener("pagehide", flushFolds);
}

export function readFolds(path: string): string[] {
  flushFolds();
  return readAll()[path] ?? [];
}

/** Remember a note's folds; an empty list forgets the note. */
function writeFolds(path: string, keys: string[]): void {
  const all = readAll();
  if (keys.length === 0) delete all[path];
  else all[path] = keys;
  writeAll(all);
}

/** A note or folder moved: its folds (and those of notes under it) move too. */
export function moveFolds(from: string, to: string): void {
  flushFolds();
  const all = readAll();
  let moved = false;
  const next: Folds = {};
  for (const [path, keys] of Object.entries(all)) {
    if (path === from || path.startsWith(`${from}/`)) {
      next[to + path.slice(from.length)] = keys;
      moved = true;
    } else {
      next[path] = keys;
    }
  }
  if (moved) writeAll(next);
}

/** A note or folder was trashed: forget its folds. */
export function dropFolds(path: string): void {
  flushFolds();
  const all = readAll();
  const next = Object.fromEntries(
    Object.entries(all).filter(([p]) => p !== path && !p.startsWith(`${path}/`)),
  );
  if (Object.keys(next).length !== Object.keys(all).length) writeAll(next);
}
