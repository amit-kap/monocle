import { useStore, type Favorite } from "../../store/useStore";
import { baseName, findNode } from "../../lib/treeView";
import type { TreeNode } from "../../types";
import { FileTextIcon, FolderIcon, StarIcon } from "../icons";
import type { RowMenu } from "./rowMenu";

type FavoritesBlockProps = {
  favorites: Favorite[];
  tree: TreeNode[];
  folderPage: string | null;
  activePath: string | null;
  setRowMenu: (menu: RowMenu) => void;
};

/** The starred notes and folders. */
export function FavoritesBlock({
  favorites,
  tree,
  folderPage,
  activePath,
  setRowMenu,
}: FavoritesBlockProps) {
  const openNote = useStore((s) => s.openNote);
  const openFolder = useStore((s) => s.openFolder);
  const toggleFavorite = useStore((s) => s.toggleFavorite);

  return (
    <div data-favorites className="shrink-0 px-2 pb-3">
      <div className="px-2 pb-2 pt-3 text-[11px] font-semibold uppercase leading-[14px] tracking-[0.06em] text-[var(--text-muted)]">
        Favorites
      </div>
      <div className="flex max-h-[30vh] flex-col gap-0.5 overflow-y-auto">
        {favorites.map(({ path, kind }) => {
          const isFolder = kind === "folder";
          const active = isFolder ? path === folderPage && !activePath : path === activePath;
          const found = findNode(tree, path);
          // A starred note or folder the tree no longer holds (deleted,
          // or its Place is gone) is dimmed and cannot be opened; the
          // star still works so it can be removed.
          const missing = !found;
          const node: TreeNode = isFolder
            ? (found ?? { name: baseName(path), path, kind: "dir", children: [] })
            : { name: baseName(path), path, kind: "file" };
          return (
            <div key={path} data-favorite-row className="group/row relative">
              <button
                type="button"
                data-favorite={path}
                data-favorite-kind={kind}
                data-active={active}
                data-missing={missing || undefined}
                title={missing ? `${path} (not found)` : path}
                disabled={missing}
                onClick={() => void (isFolder ? openFolder(path, false) : openNote(path))}
                onContextMenu={(event) => {
                  event.preventDefault();
                  if (missing) {
                    // Only unstarring makes sense for a folder that is gone.
                    toggleFavorite(path, kind);
                    return;
                  }
                  setRowMenu({ node, x: event.clientX, y: event.clientY });
                }}
                className={`flex h-8 w-full items-center gap-2 rounded-[var(--radius)] pl-2 pr-8 text-left text-[13px] disabled:text-[var(--text-faint)] ${
                  active
                    ? "bg-[var(--bg-active)] font-medium text-[var(--text)]"
                    : "text-[var(--text-muted)] group-hover/row:bg-[var(--bg-hover)] group-hover/row:text-[var(--text)]"
                }`}
              >
                {isFolder ? (
                  <FolderIcon className="size-3.5 shrink-0 text-[var(--text-faint)]" />
                ) : (
                  <FileTextIcon className="size-4 shrink-0 text-[var(--text-faint)]" />
                )}
                <span data-row-name className="min-w-0 flex-1 truncate">
                  {baseName(path)}
                </span>
              </button>
              {/* The star shows on hover, like a tree row's buttons; clicking it unstars. */}
              <button
                type="button"
                data-favorite-remove={path}
                title="Remove from favorites"
                aria-label={`Remove ${baseName(path)} from favorites`}
                onClick={() => toggleFavorite(path, kind)}
                className="absolute right-1 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-active)] hover:text-[var(--text)] focus-visible:opacity-100 group-hover/row:opacity-100"
              >
                {/* Brass marks a live favorite (T102); a missing one stays neutral. */}
                <span data-favorite-star={missing ? undefined : true} className="grid place-items-center">
                  <StarIcon className="size-3.5 fill-current" />
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
