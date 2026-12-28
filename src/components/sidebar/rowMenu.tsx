import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { useStore, type Favorite } from "../../store/useStore";
import { copyPathReference } from "../../lib/agentActions";
import type { TreeNode } from "../../types";
import type { MenuItem } from "../ContextMenu";
import { renameTarget } from "../FileTree";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CopyIcon,
  FolderPlusIcon,
  MinusCircleIcon,
  PlusIcon,
  RevealGlyph,
  StarIcon,
  StarOffIcon,
  TrashGlyph,
  TypeIcon,
} from "../icons";

/** The row whose menu is open, and where to draw it. */
export type RowMenu = {
  node: TreeNode;
  x: number;
  y: number;
};

/** The menu items for a row: a Place header, a folder or a note. */
export function useRowMenuItems() {
  const places = useStore((s) => s.places);
  const favorites = useStore((s) => s.favorites);
  const home = useStore((s) => s.home);
  const createNote = useStore((s) => s.createNote);
  const createFolder = useStore((s) => s.createFolder);
  const startRename = useStore((s) => s.startRename);
  const trashEntry = useStore((s) => s.trashEntry);
  const addPlace = useStore((s) => s.addPlace);
  const removePlace = useStore((s) => s.removePlace);
  const movePlace = useStore((s) => s.movePlace);
  const toggleFavorite = useStore((s) => s.toggleFavorite);

  function favoriteItem(path: string, kind: Favorite["kind"]): MenuItem {
    const starred = favorites.some((f) => f.path === path);
    return {
      label: starred ? "Remove from favorites" : "Add to favorites",
      icon: starred ? <StarOffIcon className="size-4" /> : <StarIcon className="size-4" />,
      onSelect: () => toggleFavorite(path, kind),
    };
  }

  function menuItems(node: TreeNode): MenuItem[] {
    const target = renameTarget(node);
    if (node.place) {
      const index = places.indexOf(node.path);
      return [
        {
          label: "New file here",
          icon: <PlusIcon className="size-4" />,
          onSelect: () => void createNote(node.path),
        },
        {
          label: "New folder here",
          icon: <FolderPlusIcon className="size-4" />,
          onSelect: () => void createFolder(node.path),
        },
        {
          label: "Reveal in Finder",
          icon: <RevealGlyph className="size-4" />,
          onSelect: () => void revealItemInDir(node.path),
        },
        { separator: true },
        ...(index > 0
          ? [{ label: "Move up", icon: <ArrowUpIcon className="size-4" />, onSelect: () => movePlace(node.path, -1) }]
          : []),
        ...(index < places.length - 1
          ? [{ label: "Move down", icon: <ArrowDownIcon className="size-4" />, onSelect: () => movePlace(node.path, 1) }]
          : []),
        {
          label: "Remove from sidebar",
          icon: <MinusCircleIcon className="size-4" />,
          onSelect: () => removePlace(node.path),
        },
      ];
    }
    if (node.kind === "dir") {
      // A folded `a / b / c` row stars the folder it opens, not the outer one.
      const dir = node.openPath ?? node.path;
      return [
        favoriteItem(dir, "folder"),
        { separator: true },
        {
          label: "New file here",
          icon: <PlusIcon className="size-4" />,
          onSelect: () => void createNote(dir),
        },
        {
          label: "New folder here",
          icon: <FolderPlusIcon className="size-4" />,
          onSelect: () => void createFolder(dir),
        },
        { separator: true },
        {
          label: "Rename",
          icon: <TypeIcon className="size-4" />,
          onSelect: () => startRename(target),
        },
        {
          label: "Add as place",
          icon: <FolderPlusIcon className="size-4" />,
          onSelect: () => void addPlace(dir),
        },
        { separator: true },
        {
          label: "Move to Trash",
          icon: <TrashGlyph className="size-4" />,
          danger: true,
          onSelect: () => void trashEntry(dir),
        },
      ];
    }
    return [
      favoriteItem(node.path, "note"),
      { separator: true },
      {
        label: "Rename",
        icon: <TypeIcon className="size-4" />,
        onSelect: () => startRename(target),
      },
      {
        label: "Copy path for agent",
        icon: <CopyIcon className="size-4" />,
        onSelect: () => {
          if (home) void copyPathReference(node.path, home);
        },
      },
      { separator: true },
      {
        label: "Move to Trash",
        icon: <TrashGlyph className="size-4" />,
        danger: true,
        onSelect: () => void trashEntry(node.path),
      },
    ];
  }

  return menuItems;
}
