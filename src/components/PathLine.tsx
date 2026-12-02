import { useStore } from "../store/useStore";
import { crumbTrail, parentDir, placeOf } from "../lib/treeView";
import { FolderPlusIcon } from "./icons";

/**
 * Where the open note or folder page lives, as a quiet line above its title:
 * the folders from its Place down, each opening its folder page. The item's
 * own name is the title below, so it is left out. Outside every Place it
 * shows the last folders of the path, with a button to add the folder.
 */
export function PathLine({ path }: { path: string }) {
  const places = useStore((s) => s.places);
  const openFolder = useStore((s) => s.openFolder);
  const addPlace = useStore((s) => s.addPlace);

  const trail = crumbTrail(placeOf(places, path), path);
  const folders = trail.parts.slice(0, -1);
  const isNote = /\.(md|markdown)$/i.test(path);
  const outsideDir = !trail.inside && isNote ? parentDir(path) : null;
  if (folders.length === 0 && !outsideDir) return null;

  return (
    <nav
      aria-label="Breadcrumb"
      data-breadcrumb
      className="mb-2 flex h-6 min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap text-[12px] text-[var(--text-muted)]"
    >
      {folders.map((part, index) => (
        <span
          key={`${part.path}:${index}`}
          className="flex min-w-0 items-center gap-1"
        >
          {trail.inside ? (
            <button
              type="button"
              onClick={() => void openFolder(part.path)}
              className="truncate rounded px-1 hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
            >
              {part.name}
            </button>
          ) : (
            <span className="truncate">{part.name}</span>
          )}
          <span aria-hidden>/</span>
        </span>
      ))}
      {outsideDir && (
        <button
          type="button"
          data-add-place-crumb
          aria-label="Add folder to sidebar"
          title={`Add ${outsideDir} to the sidebar`}
          onClick={() => void addPlace(outsideDir)}
          className="grid size-6 shrink-0 place-items-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
        >
          <FolderPlusIcon className="size-3.5" />
        </button>
      )}
    </nav>
  );
}
