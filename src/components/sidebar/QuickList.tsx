import { Fragment } from "react";
import { useStore } from "../../store/useStore";
import { baseName, parentDir } from "../../lib/treeView";
import { formatTokens, tokensFromBytes } from "../../lib/tokens";
import type { TreeNode } from "../../types";
import { FileTextIcon, FolderIcon } from "../icons";

type QuickListProps = {
  quick: TreeNode[];
  starred: TreeNode[];
  highlight: string | null;
  setHighlight: (path: string) => void;
  activePath: string | null;
};

/** What ⌘P lists with nothing typed: the favorites, then the recents. */
export function QuickList({ quick, starred, highlight, setHighlight, activePath }: QuickListProps) {
  const openNote = useStore((s) => s.openNote);
  const openFolder = useStore((s) => s.openFolder);

  return (
    <ul data-search-favorites role="listbox" aria-label={starred.length > 0 ? "Favorites" : "Recent"} className="flex flex-col gap-0.5">
      {quick.map((node, index) => {
        const recent = index >= starred.length;
        return (
          <Fragment key={node.path}>
            {recent && index === starred.length && starred.length > 0 && (
              <li
                role="presentation"
                data-search-recent-label
                className="px-2 pb-1 pt-3 text-[11px] font-semibold uppercase leading-[14px] tracking-[0.06em] text-[var(--text-muted)]"
              >
                Recent
              </li>
            )}
            <li
              role="option"
              aria-selected={node.path === highlight}
              data-search-favorite={recent ? undefined : node.path}
              data-search-recent={recent ? node.path : undefined}
              data-kind={node.kind}
              data-active={node.path === activePath}
              // The search box keeps the focus, so a click mustn't take it.
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setHighlight(node.path)}
              onClick={() => {
                if (node.kind === "dir") void openFolder(node.path, false);
                else void openNote(node.path);
              }}
              className={`flex h-8 cursor-default items-center gap-2 rounded-[var(--radius)] px-2 text-[13px] ${
                node.path === highlight
                  ? "bg-[var(--bg-hover)] text-[var(--text)]"
                  : "text-[var(--text-muted)]"
              }${node.path === activePath ? " font-medium" : ""}`}
            >
              {node.kind === "dir" ? (
                <FolderIcon className="size-3.5 shrink-0" />
              ) : (
                <FileTextIcon className="size-4 shrink-0 text-[var(--text-faint)]" />
              )}
              <span className="min-w-0 shrink truncate">{node.name}</span>
              <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--text-faint)]">
                {baseName(parentDir(node.path))}
              </span>
              {node.kind === "file" && (
                <span
                  data-row-tokens
                  className="shrink-0 text-[12px] tabular-nums text-[var(--text-faint)]"
                >
                  {formatTokens(tokensFromBytes(node.size ?? 0))}
                </span>
              )}
            </li>
          </Fragment>
        );
      })}
    </ul>
  );
}
