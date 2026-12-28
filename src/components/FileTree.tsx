import { useEffect, useRef, type MouseEvent as ReactMouseEvent } from "react";
import type { ChangeNotice, TreeNode } from "../types";
import { useStore } from "../store/useStore";
import { formatTokens, tokensFromBytes } from "../lib/tokens";
import { isEmptyDir, isHiddenDir, rowLabel } from "../lib/treeView";
import { rowKey as makeRowKey } from "../lib/treeNav";
import { noteExt } from "../lib/noteName";
import {
  ChevronDown,
  ChevronRight,
  EllipsisIcon,
  FileTextIcon,
  FolderDotIcon,
  FolderIcon,
  FolderOpenIcon,
  FolderRootIcon,
  PlusIcon,
} from "./icons";

type Handlers = {
  activePath: string | null;
  /** The folder whose page is open. */
  folderPage: string | null;
  expanded: Set<string>;
  /** The row Tab reaches (Place + path), so the tree is keyboard-reachable at all. */
  tabbableKey: string | null;
  /** The Place owning the open note and folder page, for selected rows. */
  activePlace: string | null;
  folderPlace: string | null;
  /** The row the ⌘P search is on, highlighted while the search box has focus. */
  highlightPath: string | null;
  /** Search results: show each note's token estimate at the right of its row. */
  showTokens?: boolean;
  /** Only the keyboard earns the brass ring; a click just selects. */
  keyboardRing: boolean;
  /** The row being renamed (by its rename target path). */
  renamingPath: string | null;
  /** Files changed on disk and not yet reviewed. */
  changes: Record<string, ChangeNotice>;
  /** The chevron: fold or unfold, nothing else. */
  onToggle: (path: string) => void;
  /** The folder's name: show its page, leaving the tree as it is. */
  onOpenFolder: (node: TreeNode) => void;
  onOpen: (path: string) => void;
  onMenu: (node: TreeNode, x: number, y: number) => void;
  onRename: (path: string, name: string) => void;
  onCancelRename: () => void;
  onFocusRow: (key: string) => void;
  /** A Place header's plus: a new note at the top of that Place. */
  onNewNote: (dir: string) => void;
};

/** What a rename acts on: a folded folder row renames its innermost folder. */
export function renameTarget(node: TreeNode): string {
  return node.kind === "dir" ? (node.openPath ?? node.path) : node.path;
}

/**
 * Rows are containers, so they opt into focus with a tabindex; a click on one
 * of their own controls must not pull focus away from that control.
 */
/** Whether any path in `paths` sits inside the folder `dir`. */
export function holdsAny(paths: Set<string>, dir: string): boolean {
  const prefix = dir.endsWith("/") ? dir : `${dir}/`;
  for (const path of paths) if (path.startsWith(prefix)) return true;
  return false;
}

function focusUnlessControl(event: ReactMouseEvent<HTMLDivElement>) {
  const target = event.target as HTMLElement;
  if (target.closest("input, button")) return;
  event.currentTarget.focus();
}

function RenameInput({
  initial,
  selectAll,
  onCommit,
  onCancel,
}: {
  initial: string;
  selectAll?: boolean;
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    // A note selects its name, not the extension; a folder has no extension,
    // so a dotted folder name like notes.v2 is selected whole.
    if (selectAll) {
      el.select();
      return;
    }
    const dot = initial.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial, selectAll]);

  function finish(commit: boolean, value: string) {
    if (done.current) return;
    done.current = true;
    if (commit) onCommit(value);
    else onCancel();
  }

  return (
    <input
      ref={ref}
      defaultValue={initial}
      aria-label="Name"
      data-apply="name"
      onClick={(event) => event.stopPropagation()}
      onBlur={(event) => finish(true, event.currentTarget.value)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") finish(true, event.currentTarget.value);
        if (event.key === "Escape") finish(false, "");
      }}
      spellCheck={false}
      autoCorrect="off"
      autoCapitalize="off"
      autoComplete="off"
      className="min-w-0 flex-1 rounded border border-[var(--accent)] bg-[var(--bg)] px-1 py-0.5 text-[13px] text-[var(--text)] outline-none"
    />
  );
}

function DotsButton({
  node,
  visible,
  onMenu,
}: {
  node: TreeNode;
  visible: boolean;
  onMenu: Handlers["onMenu"];
}) {
  return (
    <button
      type="button"
      title="More"
      aria-label="More actions"
      aria-haspopup="menu"
      tabIndex={visible ? 0 : -1}
      onClick={(event) => {
        event.stopPropagation();
        const box = event.currentTarget.getBoundingClientRect();
        onMenu(node, box.left, box.bottom + 2);
      }}
      className={`grid size-6 shrink-0 place-items-center rounded text-[var(--text-faint)] hover:bg-[var(--bg-active)] hover:text-[var(--text)] ${
        visible ? "opacity-100" : "opacity-0 group-hover/row:opacity-100"
      }`}
    >
      <EllipsisIcon className="size-3.5" />
    </button>
  );
}

function Row({
  node,
  rowPlace,
  identity,
  open,
  selected,
  focused,
  highlighted,
  depth,
  handlers,
}: {
  node: TreeNode;
  rowPlace: string;
  identity: string;
  depth: number;
  open: boolean;
  selected: boolean;
  focused: boolean;
  highlighted: boolean;
  handlers: Handlers;
}) {
  const isDir = node.kind === "dir";
  const target = renameTarget(node);
  const renaming = handlers.renamingPath === target;
  const outside = !isDir && Boolean(handlers.changes[node.path]);
  // A closed folder carries the dot of any uncommitted note inside it, so a
  // change deep in a project still shows.
  const uncommitted = useStore((s) =>
    isDir ? !open && holdsAny(s.gitDirty, node.path) : s.gitDirty.has(node.path),
  );
  const changed = outside || uncommitted;
  const tone = selected
    ? "bg-[var(--bg-active)] text-[var(--text)]"
    : `text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]${
        highlighted ? " bg-[var(--bg-hover)] text-[var(--text)]" : ""
      }`;
  // A folder with no note anywhere inside is dimmed: it is still a folder you
  // can open, name, or make a note in, it just has nothing to read yet.
  const dim = isDir && node.hasNotes === false && !selected;
  const innerName = isDir ? (node.label?.[node.label.length - 1] ?? node.name) : node.name;
  // The open note's title, as it is being typed in the editor.
  const draft = useStore((s) =>
    !isDir && s.titleDraft?.path === node.path ? s.titleDraft.name : null,
  );
  const fileName = draft ? draft + (noteExt(node.name) ?? ".md") : node.name;

  return (
    <div
      data-tree-row={node.path}
      data-row-key={identity}
      data-row-place={rowPlace}
      data-kind={node.kind}
      data-active={selected}
      data-dim={dim || undefined}
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={selected}
      aria-expanded={isDir ? open : undefined}
      tabIndex={focused ? 0 : -1}
      onMouseDown={focusUnlessControl}
      onFocus={() => handlers.onFocusRow(identity)}
      onClick={() => {
        if (renaming) return;
        if (isDir) handlers.onOpenFolder(node);
        else handlers.onOpen(node.path);
      }}
      // A click shows a folder's page; a double-click also expands it.
      onDoubleClick={(event) => {
        if (renaming || !isDir || isEmptyDir(node)) return;
        if ((event.target as HTMLElement).closest("button, input")) return;
        handlers.onToggle(node.path);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        handlers.onMenu(node, event.clientX, event.clientY);
      }}
      // The row spans the pane, so its hover and selection do too; the indent
      // is padding on the left, which moves only the content.
      style={{ paddingLeft: (isDir ? 5 : 8) + depth * 18 }}
      className={`group/row relative flex h-8 cursor-default items-center gap-2 rounded-[var(--radius)] pr-2 text-[13px] outline-none ${
        focused && handlers.keyboardRing ? "tree-ring" : ""} ${tone}`}
    >
      {isDir && isEmptyDir(node) && (
        // Nothing inside to show: a blank the chevron's width keeps the icon
        // in line with its siblings.
        <span aria-hidden className="h-6 w-[18px] shrink-0" />
      )}
      {isDir && !isEmptyDir(node) && (
        <button
          type="button"
          tabIndex={-1}
          title={open ? "Collapse" : "Expand"}
          aria-label={open ? "Collapse folder" : "Expand folder"}
          onClick={(event) => {
            event.stopPropagation();
            handlers.onToggle(node.path);
          }}
          className="grid h-6 w-[18px] shrink-0 place-items-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-active)] hover:text-[var(--text)]"
        >
          {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
        </button>
      )}
      {isDir ? (
        isHiddenDir(node) ? (
          <FolderDotIcon className={`size-3.5 shrink-0${dim ? " text-[var(--text-faint)]" : ""}`} />
        ) : open ? (
          <FolderOpenIcon className={`size-3.5 shrink-0${dim ? " text-[var(--text-faint)]" : ""}`} />
        ) : (
          <FolderIcon className={`size-3.5 shrink-0${dim ? " text-[var(--text-faint)]" : ""}`} />
        )
      ) : (
        <FileTextIcon className="size-4 shrink-0 text-[var(--text-faint)]" />
      )}
      {renaming ? (
        <RenameInput
          initial={innerName}
          selectAll={isDir}
          onCommit={(name) => handlers.onRename(target, name)}
          onCancel={handlers.onCancelRename}
        />
      ) : (
        <span
          // Search results keep their neutral names (T102).
          data-row-name={handlers.showTokens ? undefined : true}
          className={`min-w-0 flex-1 truncate ${
            isDir || selected ? "font-medium" : ""
          } ${dim ? "text-[var(--text-faint)]" : isDir ? "text-[var(--text)]" : ""}`}
        >
          {node.label ? rowLabel(node) : fileName}
        </span>
      )}
      {handlers.showTokens && !isDir && !renaming && (
        <span
          data-row-tokens
          className="shrink-0 text-[12px] tabular-nums text-[var(--text-faint)]"
        >
          {formatTokens(tokensFromBytes(node.size ?? 0))}
        </span>
      )}
      {changed && !renaming && (
        <span
          className="size-1.5 shrink-0 rounded-full bg-[var(--accent)]"
          title={
            outside ? "Changed on disk" : isDir ? "Uncommitted changes inside" : "Uncommitted changes"
          }
          data-changed-dot
        />
      )}
      {!renaming && (
        <DotsButton node={node} visible={selected || focused} onMenu={handlers.onMenu} />
      )}
    </div>
  );
}

/**
 * A Place's header: the folder's name in bold, a plus for a new note in it, and
 * its menu. What is inside it sits at the same indent below, like a section.
 */
function PlaceRow({
  node,
  rowPlace,
  identity,
  depth,
  open,
  selected,
  focused,
  highlighted,
  handlers,
}: {
  node: TreeNode;
  rowPlace: string;
  identity: string;
  depth: number;
  open: boolean;
  selected: boolean;
  focused: boolean;
  highlighted: boolean;
  handlers: Handlers;
}) {
  const empty = isEmptyDir(node);
  const uncommitted = useStore((s) => !open && holdsAny(s.gitDirty, node.path));
  const tone = selected
    ? "bg-[var(--bg-active)]"
    : `hover:bg-[var(--bg-hover)]${highlighted ? " bg-[var(--bg-hover)]" : ""}`;
  return (
    <div
      data-tree-row={node.path}
      data-row-key={identity}
      data-row-place={rowPlace}
      data-kind="dir"
      data-place
      data-active={selected}
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={selected}
      aria-expanded={open}
      tabIndex={focused ? 0 : -1}
      onMouseDown={focusUnlessControl}
      onFocus={() => handlers.onFocusRow(identity)}
      onClick={() => handlers.onOpenFolder(node)}
      onDoubleClick={(event) => {
        if (empty || (event.target as HTMLElement).closest("button")) return;
        handlers.onToggle(node.path);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        handlers.onMenu(node, event.clientX, event.clientY);
      }}
      style={{ paddingLeft: 5 }}
      className={`group/row relative flex h-8 cursor-default items-center gap-2 rounded-[var(--radius)] pr-2 text-[13px] text-[var(--text-muted)] outline-none ${
        focused && handlers.keyboardRing ? "tree-ring" : ""} ${tone}`}
    >
      {empty ? (
        <span aria-hidden className="h-6 w-[18px] shrink-0" />
      ) : (
        <button
          type="button"
          tabIndex={-1}
          title={open ? "Collapse" : "Expand"}
          aria-label={open ? "Collapse place" : "Expand place"}
          onClick={(event) => {
            event.stopPropagation();
            handlers.onToggle(node.path);
          }}
          className="grid h-6 w-[18px] shrink-0 place-items-center rounded hover:bg-[var(--bg-active)] hover:text-[var(--text)]"
        >
          {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
        </button>
      )}
      <FolderRootIcon className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">
        <span
          data-row-name={handlers.showTokens ? undefined : true}
          className="font-semibold text-[var(--text)]"
        >
          {node.name}
        </span>
        {node.hint && <span className="ml-1.5 text-[var(--text-faint)]">{node.hint}</span>}
        {node.missing && (
          <span data-place-missing className="ml-1.5 text-[var(--text-faint)]">
            Not found
          </span>
        )}
      </span>
      {uncommitted && (
        <span
          className="size-1.5 shrink-0 rounded-full bg-[var(--accent)]"
          title="Uncommitted changes inside"
          data-changed-dot
        />
      )}
      {!node.missing && (
        <button
          type="button"
          tabIndex={-1}
          title={`New file in ${node.name}`}
          aria-label={`New file in ${node.name}`}
          data-place-new
          onClick={(event) => {
            event.stopPropagation();
            handlers.onNewNote(node.path);
          }}
          className="grid size-6 shrink-0 place-items-center rounded text-[var(--text-faint)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text)] group-hover/row:opacity-100"
        >
          <PlusIcon className="size-3.5" />
        </button>
      )}
      <DotsButton node={node} visible={selected || focused} onMenu={handlers.onMenu} />
    </div>
  );
}

export function FileTree({
  nodes,
  depth = 0,
  place = null,
  ...handlers
}: { nodes: TreeNode[]; depth?: number; place?: string | null } & Handlers) {
  return (
    <div
      role={depth === 0 ? "tree" : "group"}
      aria-label={depth === 0 ? "Places" : undefined}
      className="flex flex-col gap-0.5"
    >
      {nodes.map((node) => {
        const rowPlace = place ?? node.path;
        const identity = makeRowKey(rowPlace, node.path);
        const focused = identity === handlers.tabbableKey;
        const highlighted = node.path === handlers.highlightPath;
        if (node.kind === "dir") {
          const open =
            !isEmptyDir(node) && handlers.expanded.has(node.path);
          const selected =
            handlers.folderPage !== null &&
            handlers.folderPlace === rowPlace &&
            (handlers.folderPage === node.path ||
              handlers.folderPage === node.openPath);
          if (node.place) {
            // What is inside a Place indents under its header, with the same
            // guide line a folder's contents have, so the Place reads as the
            // root of what is below it.
            return (
              <div key={identity} data-place-group data-place={node.path}>
                <PlaceRow
                  node={node}
                  rowPlace={rowPlace}
                  identity={identity}
                  depth={depth}
                  open={open}
                  selected={selected}
                  focused={focused}
                  highlighted={highlighted}
                  handlers={handlers}
                />
                {open && node.children && (
                  <div
                    className="tree-children mt-0.5"
                    style={{ "--depth": depth + 1 } as React.CSSProperties}
                  >
                    <FileTree
                      nodes={node.children}
                      depth={depth + 1}
                      place={rowPlace}
                      {...handlers}
                    />
                  </div>
                )}
              </div>
            );
          }
          return (
            <div key={identity}>
              <Row
                node={node}
                rowPlace={rowPlace}
                identity={identity}
                open={open}
                selected={selected}
                focused={focused}
                highlighted={highlighted}
                depth={depth}
                handlers={handlers}
              />
              {open && node.children && (
                <div
                  className="tree-children mt-0.5"
                  style={{ "--depth": depth + 1 } as React.CSSProperties}
                >
                  <FileTree
                    nodes={node.children}
                    depth={depth + 1}
                    place={rowPlace}
                    {...handlers}
                  />
                </div>
              )}
            </div>
          );
        }
        return (
          <Row
            key={identity}
            node={node}
            rowPlace={rowPlace}
            identity={identity}
            open={false}
            selected={
              node.path === handlers.activePath && rowPlace === handlers.activePlace
            }
            focused={focused}
            highlighted={highlighted}
            depth={depth}
            handlers={handlers}
          />
        );
      })}
    </div>
  );
}
