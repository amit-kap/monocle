import { Fragment } from "react";
import { useStore } from "../store/useStore";
import { baseName, crumbTrail, parentDir, placeOf } from "../lib/treeView";
import { FolderPlusIcon, XIcon } from "./icons";

const NOTE_EXTENSION = /\.(md|markdown)$/i;

/** The folders above an item, and the folder to offer adding when outside every Place. */
function useTrail(path: string) {
  const places = useStore((s) => s.places);
  const trail = crumbTrail(placeOf(places, path), path);
  return {
    inside: trail.inside,
    folders: trail.parts.slice(0, -1),
    outsideDir: !trail.inside && NOTE_EXTENSION.test(path) ? parentDir(path) : null,
  };
}

/**
 * The folders from the item's Place down, each opening its folder page.
 * Outside every Place they are the last folders of the path, with a button to
 * add the folder. Folders give up their room before anything else in the row.
 */
function Crumbs({ inside, folders, outsideDir }: ReturnType<typeof useTrail>) {
  const openFolder = useStore((s) => s.openFolder);
  const addPlace = useStore((s) => s.addPlace);

  return (
    <>
      {folders.map((part, index) => (
        <Fragment key={`${part.path}:${index}`}>
          {inside ? (
            <button
              type="button"
              onClick={() => void openFolder(part.path)}
              className="min-w-0 shrink-[1000000] truncate rounded px-1 outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:shadow-[0_0_0_2px_var(--accent)]"
            >
              {part.name}
            </button>
          ) : (
            <span className="min-w-0 shrink-[1000000] truncate">{part.name}</span>
          )}
          <span aria-hidden className="shrink-0">/</span>
        </Fragment>
      ))}
      {outsideDir && (
        <button
          type="button"
          data-add-place-crumb
          aria-label="Add folder to sidebar"
          title={`Add ${outsideDir} to the sidebar`}
          onClick={() => void addPlace(outsideDir)}
          className="grid size-6 shrink-0 place-items-center rounded text-[var(--text-muted)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:shadow-[0_0_0_2px_var(--accent)]"
        >
          <FolderPlusIcon className="size-3.5" />
        </button>
      )}
    </>
  );
}

/**
 * Above the title of a note outside every Place while the path bar, which holds
 * the same button, is hidden. The path itself is in the tab.
 */
export function AddFolderLine({ path }: { path: string }) {
  const barOpen = useStore((s) => s.pathBarOpen);
  const addPlace = useStore((s) => s.addPlace);
  const { outsideDir } = useTrail(path);
  if (barOpen || !outsideDir) return null;

  return (
    <div className="mb-2 flex h-6 items-center">
      <button
        type="button"
        data-add-place-crumb
        title={`Add ${outsideDir} to the sidebar`}
        onClick={() => void addPlace(outsideDir)}
        className="-ml-1 flex h-6 items-center gap-1.5 rounded px-1 text-[12px] text-[var(--text-muted)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:shadow-[0_0_0_2px_var(--accent)]"
      >
        <FolderPlusIcon className="size-3.5" />
        Add folder to sidebar
      </button>
    </div>
  );
}

function Bar({ path, isFolder }: { path: string; isFolder: boolean }) {
  const titleDraft = useStore((s) => s.titleDraft);
  const togglePathBar = useStore((s) => s.togglePathBar);
  const trail = useTrail(path);
  const name = isFolder
    ? baseName(path)
    : titleDraft?.path === path
      ? titleDraft.name
      : baseName(path).replace(NOTE_EXTENSION, "");

  return (
    <div
      data-path-bar
      className="flex h-8 shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 text-[12px] text-[var(--text-muted)]"
    >
      {/* The side padding keeps a focus ring from being clipped. */}
      <nav
        aria-label="Breadcrumb"
        className="flex h-full min-w-0 flex-1 items-center gap-1 overflow-hidden whitespace-nowrap px-1"
      >
        <Crumbs {...trail} />
        <span aria-current="page" className="min-w-0 truncate text-[var(--text)]">
          {name}
        </span>
      </nav>
      <button
        type="button"
        aria-label="Hide path bar"
        title="Hide path bar"
        onClick={togglePathBar}
        className="grid size-6 shrink-0 place-items-center rounded outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus-visible:shadow-[0_0_0_2px_var(--accent)]"
      >
        <XIcon className="size-3.5" />
      </button>
    </div>
  );
}

/** The fixed path bar under the tabs: the folders, then the open item's name. */
export function PathBar() {
  const open = useStore((s) => s.pathBarOpen);
  const folderPage = useStore((s) => s.folderPage);
  const activePath = useStore((s) => s.activePath);
  const path = folderPage ?? activePath;
  if (!open || !path) return null;
  return <Bar path={path} isFolder={folderPage !== null} />;
}
