import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from "react";
import { useStore } from "../../store/useStore";
import { rowKey, stepRow, type TreeRow } from "../../lib/treeNav";
import { placeOf } from "../../lib/treeView";
import type { TreeNode } from "../../types";
import { renameTarget } from "../FileTree";
import { rowElementByKey, scrollToRow } from "./rowDom";
import type { RowMenu } from "./rowMenu";

type TreeKeys = {
  rows: TreeRow[];
  shown: TreeNode[];
  navRef: RefObject<HTMLElement | null>;
  focusedKey: string | null;
  setFocusedKey: (key: string | null) => void;
  setRowMenu: (menu: RowMenu) => void;
  toggleRow: (path: string) => void;
};

/** What the keys do on the tree's focused row. */
export function useTreeKeys({
  rows,
  shown,
  navRef,
  focusedKey,
  setFocusedKey,
  setRowMenu,
  toggleRow,
}: TreeKeys) {
  const places = useStore((s) => s.places);
  const openNote = useStore((s) => s.openNote);
  const openFolder = useStore((s) => s.openFolder);
  const startRename = useStore((s) => s.startRename);
  const trashEntry = useStore((s) => s.trashEntry);

  /** Find a row's node in the folded tree, inside the given Place copy. */
  function nodeAt(path: string, place: string | null): TreeNode | null {
    function walk(nodes: TreeNode[]): TreeNode | null {
      for (const node of nodes) {
        if (node.path === path) return node;
        if (node.kind === "dir" && node.children) {
          const hit = walk(node.children);
          if (hit) return hit;
        }
      }
      return null;
    }
    if (place) {
      const top = shown.find((node) => node.path === place);
      if (!top) return null;
      if (top.path === path) return top;
      return walk(top.children ?? []);
    }
    return walk(shown);
  }

  /** Open a note from the tree, keeping the focus where the keyboard is. */
  async function openFromTree(path: string) {
    const before = useStore.getState().activePath;
    if (path === before) return;
    await openNote(path);
    // A dismissed unsaved-changes prompt leaves the old note open: send the
    // focus back to it, so the tree and the editor don't disagree.
    if (useStore.getState().activePath !== path) {
      const beforePlace = before ? placeOf(places, before) : null;
      const beforeKey = before && beforePlace ? rowKey(beforePlace, before) : null;
      setFocusedKey(beforeKey);
      if (beforeKey) rowElementByKey(navRef.current, beforeKey)?.focus({ preventScroll: true });
    }
  }

  async function openFolderRow(node: TreeNode) {
    // The name shows the folder's page and leaves the tree as it is; the
    // chevron (or a double-click) is what expands.
    await openFolder(node.openPath ?? node.path, false);
  }

  function moveTo(row: TreeRow) {
    setFocusedKey(row.key);
    const el = rowElementByKey(navRef.current, row.key);
    el?.focus({ preventScroll: true });
    scrollToRow(navRef.current, el);
  }

  function onTreeKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    const target = event.target as HTMLElement;
    // A row can hold a control of its own — the rename field — and its keys
    // are its own.
    if (target.closest("input, textarea")) return;
    // The key came from the focused row, so that is the row to move from. (The
    // focus state cannot be relied on for this: a window that isn't frontmost
    // still moves the caret but fires no focus events.)
    const from =
      target.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey ??
      focusedKey;
    const focused = rows.find((row) => row.key === from);
    const node = focused ? nodeAt(focused.path, focused.place) : null;

    // The context-menu key (or Shift+F10) opens the row's menu.
    if (
      (event.key === "ContextMenu" || event.key === "F10") &&
      node &&
      focused
    ) {
      event.preventDefault();
      const row = target.closest<HTMLElement>("[data-row-key]");
      const box = row?.getBoundingClientRect();
      setRowMenu({ node, x: (box?.left ?? 0) + 24, y: (box?.bottom ?? 0) + 2 });
      return;
    }

    // F2 renames the selected row; ⌘⌫ moves it to the Trash. A Place header
    // is neither renamed nor trashed from here.
    if ((event.key === "F2" || event.key === "Backspace") && node?.place) return;
    if (event.key === "F2" && !event.repeat && node) {
      event.preventDefault();
      startRename(renameTarget(node));
      return;
    }
    if (
      event.key === "Backspace" &&
      event.metaKey &&
      !event.ctrlKey &&
      !event.repeat &&
      node
    ) {
      event.preventDefault();
      void trashEntry(
        node.kind === "dir" ? (node.openPath ?? node.path) : node.path,
      );
      return;
    }

    // Enter opens: a file in the editor, a folder as its page.
    if (event.key === "Enter" || event.key === " ") {
      if (!focused || !node) return;
      event.preventDefault();
      if (focused.kind === "dir") void openFolderRow(node);
      else void openFromTree(focused.path);
      return;
    }

    const index = rows.findIndex((row) => row.key === from);
    const step = stepRow(rows, index, event.key, { canToggle: true });
    if (!step) return;
    const row = rows[step.index];
    if (!row) return;
    event.preventDefault();
    if (step.toggle) {
      toggleRow(row.path);
      return;
    }
    // Arrows move; they never open.
    moveTo(row);
  }

  return { onTreeKeyDown, openFolderRow };
}
