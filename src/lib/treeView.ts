import type { TreeNode } from "../types";

const SKILL = "SKILL.md";

/**
 * The tree as the sidebar draws it. Two folds:
 *
 * - A folder whose only child is one folder merges with it into one row
 *   (`Research / _feeds / 2026`).
 * - A folder whose only child is `SKILL.md` shows as one file row
 *   (`pipeline / SKILL.md`).
 *
 * A folded row keeps the outermost folder's path (what the chevron expands) and
 * names the innermost one in `openPath` (what the folder page opens).
 */
export function foldTree(nodes: TreeNode[]): TreeNode[] {
  return nodes.map((node) => {
    if (node.kind === "file") return node;
    // A Place is a header: it never merges with what is inside it.
    if (node.place) return { ...node, children: foldTree(node.children ?? []) };

    const label = [node.name];
    let current = node;
    let children = current.children ?? [];
    while (children.length === 1 && children[0].kind === "dir") {
      current = children[0];
      label.push(current.name);
      children = current.children ?? [];
    }

    if (children.length === 1 && children[0].name === SKILL) {
      return { ...children[0], label: [...label, SKILL], size: children[0].size };
    }

    return {
      ...node,
      label: label.length > 1 ? label : undefined,
      openPath: current.path,
      children: foldTree(children),
    };
  });
}

/** A folder with nothing inside at all: no chevron, nothing to expand. */
export function isEmptyDir(node: TreeNode): boolean {
  return node.kind === "dir" && (node.children?.length ?? 0) === 0;
}

/** A hidden (dot-named) folder, or a folded row with one in its trail. */
export function isHiddenDir(node: TreeNode): boolean {
  return node.kind === "dir" && (node.label ?? [node.name]).some((n) => n.startsWith("."));
}

/** The row's text: folded names joined, outermost first. */
export function rowLabel(node: TreeNode): string {
  return node.label ? node.label.join(" / ") : node.name;
}

export function findNode(nodes: TreeNode[], path: string): TreeNode | null {
  for (const node of nodes) {
    if (node.path === path) return node;
    if (node.kind === "dir" && node.children && path.startsWith(`${node.path}/`)) {
      const hit = findNode(node.children, path);
      if (hit) return hit;
    }
  }
  return null;
}

/** Markdown files inside a folder, at any depth. */
export function countFiles(node: TreeNode): number {
  if (node.kind === "file") return 1;
  return (node.children ?? []).reduce((sum, child) => sum + countFiles(child), 0);
}

/** Every folder from `root` down to `path`, outermost first, for expanding a trail. */
export function trailTo(root: string, path: string): string[] {
  const rest = path.slice(root.length).split("/").filter(Boolean);
  const out: string[] = [];
  let current = root;
  for (const part of rest) {
    current = `${current}/${part}`;
    out.push(current);
  }
  return out;
}

export function baseName(path: string): string {
  const trimmed = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
  return trimmed.split("/").pop() || trimmed;
}

export function parentDir(path: string): string {
  const cut = path.lastIndexOf("/");
  return cut > 0 ? path.slice(0, cut) : "/";
}

/** Every ancestor folder of `path` up to and including `home`, nearest first. */
export function ancestorsUpToHome(path: string, home: string): string[] {
  const out: string[] = [];
  let current = path;
  while (current !== home && current.length > 1 && current.startsWith(`${home}/`)) {
    current = parentDir(current);
    out.push(current);
  }
  return out;
}

/** What the breadcrumb shows for an item: root to item, or the last three parts. */
export function crumbTrail(
  root: string | null,
  path: string,
): { inside: boolean; parts: { name: string; path: string }[] } {
  const inside = root !== null && (path === root || path.startsWith(`${root}/`));
  if (root !== null && inside) {
    const parts = [{ name: baseName(root), path: root }];
    for (const step of trailTo(root, path)) {
      parts.push({ name: baseName(step), path: step });
    }
    return { inside, parts };
  }
  const names = path.split("/").filter(Boolean).slice(-3);
  return { inside, parts: names.map((name) => ({ name, path: "" })) };
}

/** Whether a folder's contents hold a note at any depth. */
function holdsNotes(children: TreeNode[]): boolean {
  return children.some((c) => c.kind === "file" || c.hasNotes === true);
}

/**
 * The tree with `dir`'s contents replaced by `children`, and `hasNotes`
 * recomputed on every folder from there up to the top. Returns null when
 * `dir` is not in the tree, so the caller can try its parent instead.
 */
export function replaceDir(
  nodes: TreeNode[],
  dir: string,
  children: TreeNode[],
): TreeNode[] | null {
  // Every copy is replaced: with nested Places (`~` and `~/.claude`) one
  // folder sits in the tree twice.
  let found = false;
  const next = nodes.map((node) => {
    if (node.kind !== "dir") return node;
    if (node.path === dir) {
      found = true;
      // Re-reading it succeeded, so a stale "Not found" goes.
      const { missing: _missing, ...rest } = node;
      return { ...rest, children, hasNotes: holdsNotes(children) };
    }
    if (node.children && dir.startsWith(`${node.path}/`)) {
      const inner = replaceDir(node.children, dir, children);
      if (inner) {
        found = true;
        return { ...node, children: inner, hasNotes: holdsNotes(inner) };
      }
    }
    return node;
  });
  return found ? next : null;
}

/** The UTF-8 byte length of `text`, as a file of it would measure. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * The tree with the file at `path` given `size`, in every copy (nested Places).
 * Returns `nodes` itself when no copy changes, so nothing downstream reacts to
 * a save that left the size as it was.
 */
export function setFileSize(nodes: TreeNode[], path: string, size: number): TreeNode[] {
  let changed = false;
  const next = nodes.map((node) => {
    if (node.kind === "file") {
      if (node.path !== path || node.size === size) return node;
      changed = true;
      return { ...node, size };
    }
    if (node.children && path.startsWith(`${node.path}/`)) {
      const inner = setFileSize(node.children, path, size);
      if (inner !== node.children) {
        changed = true;
        return { ...node, children: inner };
      }
    }
    return node;
  });
  return changed ? next : nodes;
}

/**
 * The tree with the folder at `path` marked as the top of a repository, in
 * every copy. Returns `nodes` itself when there is nothing to mark. A Place
 * row is left alone: the Places are always asked about.
 */
export function markRepo(nodes: TreeNode[], path: string): TreeNode[] {
  let changed = false;
  const next = nodes.map((node) => {
    if (node.kind !== "dir") return node;
    if (node.path === path) {
      if (node.place || node.repo) return node;
      changed = true;
      return { ...node, repo: true };
    }
    if (node.children && path.startsWith(`${node.path}/`)) {
      const inner = markRepo(node.children, path);
      if (inner !== node.children) {
        changed = true;
        return { ...node, children: inner };
      }
    }
    return node;
  });
  return changed ? next : nodes;
}

/** The linked notes in the tree, once each, with the size the tree shows. */
export function linkedNotes(nodes: TreeNode[], out = new Map<string, number | undefined>()) {
  for (const node of nodes) {
    if (node.kind === "file") {
      if (node.link) out.set(node.path, node.size);
    } else if (node.children) linkedNotes(node.children, out);
  }
  return out;
}

/** The tree with the file at `from` moved to `to` in the same folder (every copy, for nested Places). */
export function renameFileNode(nodes: TreeNode[], from: string, to: string): TreeNode[] {
  const name = to.slice(to.lastIndexOf("/") + 1);
  return nodes.map((node) => {
    if (node.kind === "file") return node.path === from ? { ...node, path: to, name } : node;
    if (node.children && from.startsWith(`${node.path}/`)) {
      return { ...node, children: renameFileNode(node.children, from, to) };
    }
    return node;
  });
}

/** Hidden folders that show with hidden files off. Mirrors `AGENT_DIRS` in `src-tauri/src/tree.rs`. */
export const AGENT_DIRS = new Set([
  ".claude",
  ".codex",
  ".cursor",
  ".github",
  ".agents",
  ".gemini",
  ".windsurf",
  ".continue",
  ".aider",
]);

/** Whether `path` (under `root`) is somewhere the tree shows. */
export function isShown(root: string, path: string, showHidden: boolean): boolean {
  if (path !== root && !path.startsWith(`${root}/`)) return false;
  if (showHidden) return true;
  return path
    .slice(root.length)
    .split("/")
    .every((part) => !part.startsWith(".") || AGENT_DIRS.has(part));
}

/** The folders to rescan for a set of changed paths: each one's parent. */
export function dirsToRescan(paths: string[]): string[] {
  return outermost(paths.map(parentDir));
}

/** `dirs` without any that sit inside another one of them. */
export function outermost(dirs: string[]): string[] {
  const sorted = [...new Set(dirs)].sort((a, b) => a.length - b.length);
  const out: string[] = [];
  for (const dir of sorted) {
    if (!out.some((kept) => dir === kept || dir.startsWith(`${kept}/`))) out.push(dir);
  }
  return out;
}

/** The Place `path` belongs to: the deepest one that holds it, or null. */
export function placeOf(places: string[], path: string | null): string | null {
  if (!path) return null;
  let best: string | null = null;
  for (const place of places) {
    if ((path === place || path.startsWith(`${place}/`)) && (!best || place.length > best.length)) {
      best = place;
    }
  }
  return best;
}

/** The deepest other Place that holds `place`, or null when it sits in none. */
export function parentPlace(places: string[], place: string): string | null {
  return placeOf(
    places.filter((p) => p !== place),
    place,
  );
}

/**
 * A nested Place's contents taken from the scan of the Place that holds it, so
 * the folder is read once. Null when that scan can't stand in for a read of
 * its own: it failed, it left the folder out (a skipped, hidden, linked or
 * package folder), or it lists the folder as empty, which is also how the
 * native scan reports a subfolder it couldn't read. The array is shared with
 * the outer tree, never copied: nothing changes tree nodes in place.
 */
export function nestedContents(scan: TreeNode[] | null, place: string): TreeNode[] | null {
  if (!scan) return null;
  const node = findNode(scan, place);
  if (node?.kind !== "dir" || !node.children || node.children.length === 0) return null;
  return node.children;
}

/**
 * The top-level row for each Place. Two Places with the same name each carry
 * their parent folder as a hint, so they can be told apart.
 */
export function placeNodes(
  places: string[],
  contents: (TreeNode[] | null)[],
): TreeNode[] {
  const names = places.map(baseName);
  return places.map((path, i) => {
    const children = contents[i] ?? [];
    const twin = names.filter((n) => n === names[i]).length > 1;
    return {
      name: names[i],
      path,
      kind: "dir",
      place: true,
      children,
      hasNotes: holdsNotes(children),
      ...(twin ? { hint: baseName(parentDir(path)) } : {}),
      ...(contents[i] === null ? { missing: true } : {}),
    };
  });
}
