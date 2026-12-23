import { useEffect, useMemo, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useStore, type Tab } from "../store/useStore";
import { folderHint, nameIndex } from "../lib/folderHint";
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
  const notes = useStore((s) => s.notes);
  // Worked out when the tabs or notes change, not as a title is typed.
  const hints = useMemo(() => {
    const index = nameIndex(notes);
    const open = tabs.flatMap((tab) => (tab.path ? [tab.path] : []));
    return new Map(tabs.map((tab) => [tab.id, tab.path ? folderHint(tab.path, index, open) : null]));
  }, [tabs, notes]);
  const closable = tabs.length > 1;
  const list = useRef<HTMLDivElement>(null);

  // Tabs never shrink past a readable width; the rest scroll sideways, so the
  // selected one is brought into view.
  useEffect(() => {
    list.current
      ?.querySelector(`[data-tab-id="${activeTab}"]`)
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeTab, tabs.length]);

  function onTabsKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    if (tabs.length === 0) return;
    event.preventDefault();
    const index = tabs.findIndex((tab) => tab.id === activeTab);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : event.key === "ArrowRight"
            ? (index + 1 + tabs.length) % tabs.length
            : (index - 1 + tabs.length) % tabs.length;
    const tab = tabs[next];
    const buttons = Array.from(
      list.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [],
    );
    const target = buttons.find((button) => button.dataset.tabButton === String(tab.id));
    void selectTab(tab.id);
    target?.focus();
  }

  return (
    <div data-tab-strip className="flex min-w-0 flex-1 items-center gap-1">
      <div
        ref={list}
        role="tablist"
        aria-label="Tabs"
        onKeyDown={onTabsKeyDown}
        className="tab-scroll flex min-w-24 items-center gap-1 overflow-x-auto"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeTab;
          const label = tabLabel(tab, titleDraft);
          const hint = hints.get(tab.id);
          const name = hint ? `${label} in ${hint}` : label;
          return (
            <div
              key={tab.id}
              role="presentation"
              data-tab-id={tab.id}
              data-active={active}
              title={tab.path ?? tab.folder ?? undefined}
              className={`group/tab relative flex ${hint ? "h-8" : "h-7"} w-40 min-w-24 items-center rounded-[7px] text-[13px] ${
                active
                  ? "bg-[var(--bg-hover-strong)] font-medium text-[var(--text)]"
                  : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls="note-panel"
                tabIndex={active ? 0 : -1}
                data-tab-button={tab.id}
                aria-label={hint ? name : undefined}
                onClick={() => void selectTab(tab.id)}
                // A middle click closes, as in a browser.
                onAuxClick={(event) => {
                  if (event.button === 1 && closable) void closeTab(tab.id);
                }}
                className={`h-full min-w-0 flex-1 text-left ${hint ? "flex flex-col" : "truncate"} ${closable ? "pl-3 pr-1" : "px-3"}`}
              >
                {hint ? (
                  <>
                    {/* The first folder is the one that differs, so the end is cut. */}
                    <span
                      data-tab-folder
                      className="block truncate text-[11px] font-normal leading-3 text-[var(--text-muted)]"
                    >
                      {hint}
                    </span>
                    <span className="block truncate leading-5">{label}</span>
                  </>
                ) : (
                  label
                )}
              </button>
              {closable && (
                <button
                  type="button"
                  aria-label={`Close ${name}`}
                  title="Close tab"
                  data-tab-close
                  onClick={() => void closeTab(tab.id)}
                  className={`mr-1 grid size-5 shrink-0 place-items-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] focus:opacity-100 group-focus-within/tab:opacity-100 ${
                    active ? "opacity-100" : "opacity-0 group-hover/tab:opacity-100"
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
