import { exists, readTextFile, rename, stat } from "@tauri-apps/plugin-fs";
import { invoke } from "@tauri-apps/api/core";
import { dirname, join } from "@tauri-apps/api/path";
import { open } from "@tauri-apps/plugin-dialog";
import type { GitNote, NoteFile, TreeNode } from "../types";

const MD_EXT = /\.(md|markdown)$/i;

export async function pickFolder(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: "Open notes folder",
  });
  return typeof selected === "string" ? selected : null;
}

/**
 * Files first, then folders, each A to Z ignoring case. Matches the Rust
 * tree scan's order (`src-tauri/src/tree.rs`): lowercased code-point order,
 * then original name, so accented names sort the same on both sides.
 */
export function sortNodes(nodes: TreeNode[]): TreeNode[] {
  return nodes.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "file" ? -1 : 1;
    const al = a.name.toLowerCase();
    const bl = b.name.toLowerCase();
    if (al !== bl) return al < bl ? -1 : 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
}

/**
 * Everything under `root`, read natively in one pass (`src-tauri/src/tree.rs`):
 * every folder, empty ones included, but only markdown files. Each folder says
 * whether it holds a note at any depth. Dependency, cache and build folders are
 * skipped, and so are hidden folders other than agents' (`.claude`, …) unless
 * `showHidden` is on.
 */
export function readTree(root: string, showHidden = false): Promise<TreeNode[]> {
  return invoke<TreeNode[]>("scan_tree", { root, showHidden });
}

/** Every note in the tree, once each (nested Places hold some notes twice). */
export function listNotes(nodes: TreeNode[]): NoteFile[] {
  const seen = new Set<string>();
  return flattenTree(nodes).filter((note) => !seen.has(note.path) && Boolean(seen.add(note.path)));
}

export function flattenTree(nodes: TreeNode[]): NoteFile[] {
  const out: NoteFile[] = [];
  for (const node of nodes) {
    if (node.kind === "file") {
      out.push({ name: node.name, path: node.path });
    } else if (node.children) {
      out.push(...flattenTree(node.children));
    }
  }
  return out;
}

/** Search starts at this many characters: one letter matches nearly everything. */
export const SEARCH_MIN = 2;

/** How many matches a search shows; past this it says there are more. */
export const SEARCH_LIMIT = 200;

export type SearchResult = {
  /** The tree cut down to the matches and the folders that lead to them. */
  nodes: TreeNode[];
  /** Folders to show open: only those on the way to a matching file or folder. */
  open: Set<string>;
  /** Whether matches were left out to stay under the limit. */
  capped: boolean;
};

/**
 * Filter the tree by name. A file matches on its name; a folder whose own name
 * matches stays with everything in it, but shut, so one letter can't open the
 * whole disk. Only the folders leading to a matching file or folder open, and
 * at most `limit` matches are kept.
 */
export function searchTree(
  nodes: TreeNode[],
  query: string,
  limit = SEARCH_LIMIT,
): SearchResult {
  const q = query.trim().toLowerCase();
  const open = new Set<string>();
  if (!q) return { nodes, open, capped: false };
  let count = 0;
  let capped = false;

  function walk(list: TreeNode[]): TreeNode[] {
    const out: TreeNode[] = [];
    for (const node of list) {
      const hit = node.name.toLowerCase().includes(q);
      if (node.kind === "file" || (hit && !node.place)) {
        if (!hit) continue;
        if (count >= limit) {
          capped = true;
          continue;
        }
        count += 1;
        out.push(node);
        continue;
      }
      // A Place is a header, not a match; a folder that doesn't match by name
      // stays while anything in it does, and opens to show it.
      const children = walk(node.children ?? []);
      if (children.length > 0) {
        out.push({ ...node, children });
        open.add(node.path);
      }
    }
    return out;
  }

  return { nodes: walk(nodes), open, capped };
}

export function stripExt(name: string): string {
  return name.replace(MD_EXT, "");
}

export function readNote(path: string): Promise<string> {
  return readTextFile(path);
}

// What the file must still hold for the write being started, set by `ifStillHolds`.
let expected: string | undefined;

/**
 * Start a `writeNote` that replaces the file only while it still holds `text`.
 * The check is made natively, right before the file is replaced.
 */
export function ifStillHolds<T>(text: string, write: () => T): T {
  expected = text;
  try {
    return write();
  } finally {
    expected = undefined;
  }
}

/**
 * Writes through a temporary file and a rename, so a crash can't half-write.
 * Inside `ifStillHolds` it may write nothing, and then resolves to the text
 * found in the file instead.
 */
export function writeNote(path: string, content: string): Promise<string | null | void> {
  return invoke("write_file_atomic", { path, contents: content, expected });
}

async function uniqueNotePath(folder: string, base: string, ext = ".md"): Promise<string> {
  let candidate = await join(folder, `${base}${ext}`);
  let index = 2;
  while (await exists(candidate)) {
    candidate = await join(folder, `${base} ${index}${ext}`);
    await allowNote(candidate);
    index += 1;
  }
  return candidate;
}

export async function createNoteFile(folder: string): Promise<string> {
  const path = await uniqueNotePath(folder, "untitled");
  await invoke("write_file_atomic", { path, contents: "" });
  return path;
}

/** Makes `untitled folder` (or `untitled folder 2`, …) inside `parent`. */
export async function createDirectory(parent: string): Promise<string> {
  let candidate = await join(parent, "untitled folder");
  let index = 2;
  while (await exists(candidate)) {
    candidate = await join(parent, `untitled folder ${index}`);
    index += 1;
  }
  await invoke("create_dir", { path: candidate });
  return candidate;
}

/** Makes this one folder; the one above it must exist. */
export function makeDirectory(path: string): Promise<void> {
  return invoke("create_dir", { path });
}

/** Whether two paths name the same entry, including a case-only rename. */
async function sameEntry(path: string, target: string): Promise<boolean> {
  if (path.toLowerCase() !== target.toLowerCase()) return false;
  try {
    const [a, b] = await Promise.all([stat(path), stat(target)]);
    if (a.ino != null && b.ino != null && a.dev != null && b.dev != null) {
      return a.ino === b.ino && a.dev === b.dev;
    }
  } catch {
    // No stat to confirm; a case-only name on a case-insensitive volume is the same entry.
  }
  return true;
}

/** Renames a folder. Notes go through `renameNoteFile`, which keeps `.md`. */
export async function renameDirectory(
  path: string,
  newName: string,
): Promise<string> {
  const target = await join(await dirname(path), newName.trim());
  if (target === path) return path;
  // A case-only rename on APFS sees its own new name as existing; rename
  // straight to it so the typed capitalization is kept.
  if (!(await sameEntry(path, target)) && (await exists(target))) {
    throw new Error(`"${newName}" already exists`);
  }
  await rename(path, target);
  return target;
}

export async function renameNoteFile(
  path: string,
  newName: string,
): Promise<string> {
  const folder = await dirname(path);
  const base = stripExt(newName.trim());
  // Keep the file's own extension: a `.markdown` note stays one.
  const ext = MD_EXT.exec(path)?.[0] ?? ".md";
  const target = await join(folder, `${base}${ext}`);
  if (target === path) return path;
  // A note outside every Place is readable alone, so its new name is let in too.
  await allowNote(target);
  const uniqueTarget = (await sameEntry(path, target))
    ? target
    : await uniqueNotePath(folder, base, ext);
  await rename(path, uniqueTarget);
  return uniqueTarget;
}

/** Moves a file or folder to the system Trash. Nothing is deleted for good. */
export async function trashPath(path: string): Promise<void> {
  await invoke("trash_path", { path });
}

function bytesToBase64(bytes: Uint8Array | number[]): string {
  const view = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < view.length; i += chunk) {
    binary += String.fromCharCode(...view.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function saveAsset(
  filePath: string,
  bytes: Uint8Array | number[],
  ext: string,
): Promise<string> {
  return invoke<string>("save_asset", { filePath, data: bytesToBase64(bytes), ext });
}

/**
 * Watch every Place at once; one change event covers them all. Asking again
 * for the same Places that are all still the same folders does nothing.
 */
export function startWatch(roots: string[]): Promise<void> {
  return invoke("start_watch", { roots });
}

/**
 * The Places whose tree must be read again because the watch can't vouch for
 * them: not watched, on another volume, replaced, or events were lost. Every
 * other Place is current as the watcher left it.
 */
export function checkWatch(roots: string[]): Promise<string[]> {
  return invoke<string[]>("check_watch", { roots });
}

/** A file's size in bytes (a link's target), or null when it can't be read. */
export async function fileSize(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size;
  } catch {
    return null;
  }
}

/** Open the runtime file and image scopes for the picked Places. */
export function setPlaces(places: string[]): Promise<void> {
  return invoke("set_places", { places, notes: [] });
}

/** Let one note outside every Place be read, without opening up its folder. */
export async function allowNote(path: string): Promise<void> {
  try {
    await invoke("set_places", { places: [], notes: [path] });
  } catch {
    // Not running under Tauri: there is no native scope to open.
  }
}

/** Name the window after the open note. */
export function setWindowTitle(title: string): Promise<void> {
  return invoke("set_window_title", { title });
}

/** What git knows about a note, or null when it is not in a repository. */
export async function gitNote(path: string): Promise<GitNote | null> {
  const found = await invoke<Omit<GitNote, "path"> | null>("git_note", { path });
  return found ? { ...found, path } : null;
}

/** For each path, whether git tracks it (in a repository and not ignored). */
export function gitInRepo(paths: string[]): Promise<boolean[]> {
  return invoke<boolean[]>("git_in_repo", { paths });
}

export interface GitDirty {
  /** Notes with uncommitted changes, from every repository that answered. */
  notes: string[];
  /** Git's message from the first repository that could not be read. */
  problem: string | null;
}

/** Notes with uncommitted changes in the repositories holding these folders. */
export function gitDirty(paths: string[]): Promise<GitDirty> {
  return invoke<GitDirty>("git_dirty", { paths });
}

/** Commit this one note; other staged files are left as they are. */
export function gitCommit(path: string, message: string): Promise<void> {
  return invoke("git_commit", { path, message });
}

/** Put the note back to its last commit, on disk and in the index. */
export function gitDiscard(path: string): Promise<void> {
  return invoke("git_discard", { path });
}

/** Bring the remote's commits up to date so `behind` counts them. Changes no file. */
export function gitFetch(path: string): Promise<void> {
  return invoke("git_fetch", { path });
}

/** Bring the remote's new commits into the note's branch, or change nothing. */
export function gitPull(path: string): Promise<void> {
  return invoke("git_pull", { path });
}

/** Push the note's branch to its remote. */
export function gitPush(path: string): Promise<void> {
  return invoke("git_push", { path });
}

export async function pathExists(path: string): Promise<boolean> {
  try {
    return await exists(path);
  } catch {
    return false;
  }
}
