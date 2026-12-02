import { useEffect, useRef } from "react";
import { useStore, type Tab } from "../store/useStore";
import { PlusIcon, XIcon } from "./icons";

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** What a tab is called: the note without its extension, or the folder's name. */
export function tabLabel(
  tab: Tab,
  draft: { path: string; name: string } | null,
): string {
  if (tab.path) {
    if (draft && draft.path === tab.path) return draft.name;
    return baseName(tab.path).replace(/\.(md|markdown)$/i, "");
  }
  if (tab.folder) return baseName(tab.folder);
  return "Monocle";
}

/**
 * The open tabs and the button for a new one. A tab is a view: a click in the
 * tree changes what the selected tab shows. Empty space in the strip still
 * drags the window, so only the tabs themselves are positioned above the
 * bar's drag region.
 */
export function TabStrip() {
  const tabs = useStore((s) => s.tabs);
  const activeTab = useStore((s) => s.activeTab);
  const selectTab = useStore((s) => s.selectTab);
  const closeTab = useStore((s) => s.closeTab);
  const newTab = useStore((s) => s.newTab);
  const titleDraft = useStore((s) => s.titleDraft);
  const closable = tabs.length > 1;
  const list = useRef<HTMLDivElement>(null);

  // Tabs never shrink past a readable width; the rest scroll sideways, so the
  // selected one is brought into view.
  useEffect(() => {
    list.current
      ?.querySelector(`[data-tab-id="${activeTab}"]`)
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeTab, tabs.length]);

  return (
    <div data-tab-strip className="flex min-w-0 flex-1 items-center gap-1">
      <div
        ref={list}
        role="tablist"
        aria-label="Tabs"
        className="tab-scroll flex min-w-24 items-center gap-1 overflow-x-auto"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeTab;
          const label = tabLabel(tab, titleDraft);
          return (
            <div
              key={tab.id}
              data-tab-id={tab.id}
              data-active={active}
              title={tab.path ?? tab.folder ?? undefined}
              className={`group/tab relative flex h-7 min-w-24 max-w-48 flex-[0_1_160px] items-center rounded-[7px] text-[13px] ${
                active
                  ? "bg-[var(--bg-hover-strong)] font-medium text-[var(--text)]"
                  : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => void selectTab(tab.id)}
                // A middle click closes, as in a browser.
                onAuxClick={(event) => {
                  if (event.button === 1 && closable) void closeTab(tab.id);
                }}
                className={`h-full min-w-0 flex-1 truncate text-left ${closable ? "pl-3 pr-1" : "px-3"}`}
              >
                {label}
              </button>
              {closable && (
                <button
                  type="button"
                  aria-label={`Close ${label}`}
                  title="Close tab"
                  data-tab-close
                  onClick={() => void closeTab(tab.id)}
                  className={`mr-1 grid size-5 shrink-0 place-items-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] ${
                    active ? "" : "invisible group-hover/tab:visible"
                  }`}
                >
                  <XIcon className="size-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <button
        type="button"
        aria-label="New tab"
        title="New tab"
        data-new-tab
        onClick={() => void newTab()}
        className="relative grid size-7 shrink-0 place-items-center rounded-[7px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
      >
        <PlusIcon className="size-3.5" />
      </button>
    </div>
  );
}
