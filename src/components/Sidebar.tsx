import { useMemo, useRef, useState } from "react";
import { useStore } from "../store/useStore";
import { SEARCH_LIMIT } from "../lib/fs";
import { SIDEBAR, clampWidth, fitPaneWidths } from "../lib/layout";
import { useWindowWidth } from "../lib/useWindowWidth";
import { rowKey } from "../lib/treeNav";
import { baseName, placeOf } from "../lib/treeView";
import { ContextMenu } from "./ContextMenu";
import { FileTree } from "./FileTree";
import { ChevronsDownUp, FolderPlusIcon, SquarePenIcon } from "./icons";
import { BusyStatus } from "./Spinner";
import { PaneToggle } from "./PaneToggle";
import { TrafficLightsSlot } from "./TrafficLightsSlot";
import { ResizeHandle } from "./ResizeHandle";
import { FavoritesBlock } from "./sidebar/FavoritesBlock";
import { QuickList } from "./sidebar/QuickList";
import { useRowMenuItems, type RowMenu } from "./sidebar/rowMenu";
import { SearchBox } from "./sidebar/SearchBox";
import { useKeyboardRing } from "./sidebar/useKeyboardRing";
import { useSearch, useSearchBox } from "./sidebar/useSearch";
import { useTreeKeys } from "./sidebar/useTreeKeys";

/**
 * The foot of the sidebar: "Add place…" opens the system folder picker, and
 * the button beside it folds every open folder shut. There is no "expand all":
 * with every folder listed, it would draw thousands of rows at once.
 */
function PlacesBar() {
  const chooseFolder = useStore((s) => s.chooseFolder);
  const expanded = useStore((s) => s.expanded);
  const collapseAll = useStore((s) => s.collapseAll);
  const anyExpanded = expanded.size > 0;

  return (
    <div
      data-places-bar
      className="foot-enter relative flex shrink-0 items-center gap-1 border-t border-[var(--border)] p-2"
    >
      <button
        type="button"
        title="Add a folder to the sidebar"
        data-add-place-button
        onClick={() => void chooseFolder()}
        className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-[var(--radius)] px-2 text-left text-[13px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
      >
        <FolderPlusIcon />
        <span className="min-w-0 flex-1 truncate font-medium">Add place…</span>
      </button>
      <button
        type="button"
        title="Collapse all folders"
        aria-label="Collapse all folders"
        data-fold-all
        disabled={!anyExpanded}
        onClick={collapseAll}
        className="grid size-8 shrink-0 place-items-center rounded-[var(--radius)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-40"
      >
        <ChevronsDownUp />
      </button>
    </div>
  );
}

export function Sidebar() {
  const places = useStore((s) => s.places);
  const tree = useStore((s) => s.tree);
  const loading = useStore((s) => s.loading);
  const error = useStore((s) => s.error);
  const folderPage = useStore((s) => s.folderPage);
  const activePath = useStore((s) => s.activePath);
  const renamingPath = useStore((s) => s.renamingPath);
  const changes = useStore((s) => s.changes);
  const createNote = useStore((s) => s.createNote);
  const openNote = useStore((s) => s.openNote);
  const renameEntry = useStore((s) => s.renameEntry);
  const startRename = useStore((s) => s.startRename);
  const favorites = useStore((s) => s.favorites);
  const leftOpen = useStore((s) => s.leftOpen);
  const rightOpen = useStore((s) => s.rightOpen);
  const width = useStore((s) => s.sidebarWidth);
  const rightWidth = useStore((s) => s.rightWidth);
  const setWidth = useStore((s) => s.setSidebarWidth);
  const toggleLeft = useStore((s) => s.toggleLeft);
  const windowWidth = useWindowWidth();
  const fitted = fitPaneWidths(windowWidth, leftOpen, rightOpen, width, rightWidth);

  const [rowMenu, setRowMenu] = useState<RowMenu | null>(null);
  const [resizing, setResizing] = useState(false);
  // The row the keyboard is on, and the row the ⌘P search is on. They are
  // separate: while the search box has focus the tree cannot take focus, so
  // the search carries its own highlight.
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const activePlace = useMemo(() => placeOf(places, activePath), [places, activePath]);
  const folderPlace = useMemo(() => placeOf(places, folderPage), [places, folderPage]);
  const activeKey =
    activePath && activePlace ? rowKey(activePlace, activePath) : null;
  const searchBox = useSearchBox(leftOpen);
  const { query, setQuery, searchOpen, setSearchOpen, searchRef, closeSearch } = searchBox;
  const keyboardRing = useKeyboardRing();
  const navRef = useRef<HTMLElement>(null);
  const {
    highlight,
    setHighlight,
    deferredQuery,
    tooShort,
    search,
    filtered,
    shown,
    searching,
    pending,
    effectiveExpanded,
    toggleRow,
    rows,
    starred,
    quick,
    showStarred,
    onSearchKeyDown,
  } = useSearch(searchBox, navRef);

  const menuItems = useRowMenuItems();
  const { onTreeKeyDown, openFolderRow } = useTreeKeys({
    rows,
    shown,
    navRef,
    focusedKey,
    setFocusedKey,
    setRowMenu,
    toggleRow,
  });

  function startResize(startX: number) {
    const startWidth = fitted.sidebar;
    setResizing(true);
    function onMove(event: MouseEvent) {
      const next = startWidth + (event.clientX - startX);
      setWidth(clampWidth(next, SIDEBAR.min, SIDEBAR.max));
    }
    function onUp() {
      setResizing(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  return (
    // Collapsed, not unmounted: the search box and the tree's focus survive. The
    // aside animates its width; the content keeps its own, so it slides under
    // the edge instead of squashing.
    <aside
      className="relative h-full shrink-0 bg-[var(--bg-sidebar)] motion-reduce:!transition-none"
      style={{
        width: leftOpen ? fitted.sidebar : 0,
        visibility: leftOpen ? "visible" : "hidden",
        transition: resizing
          ? "none"
          : `width 200ms ease, visibility 0s linear ${leftOpen ? 0 : 200}ms`,
      }}
      aria-hidden={!leftOpen}
      inert={!leftOpen}
    >
      <div className="h-full overflow-hidden">
        <div className="flex h-full flex-col" style={{ width: leftOpen ? fitted.sidebar : width }}>
          {/* The window row, 48px like the note's toolbar beside it. The traffic
          lights are drawn over its left end. */}
          <div className="relative flex h-12 shrink-0 items-center justify-start gap-0.5 px-3">
            <div data-tauri-drag-region className="absolute inset-0" />
            <div className="relative">
              <TrafficLightsSlot />
            </div>
            <div className="relative">
              <PaneToggle side="left" open onClick={toggleLeft} />
            </div>
          </div>

          {places.length > 0 && (
            <div className="px-2 pb-3 pt-2">
              {/* Searching shows only the search and its results. */}
              {!searching && !showStarred && (
                <button
                  type="button"
                  data-new-note
                  title="New note (⌘N)"
                  onClick={() => void createNote()}
                  className="mb-0.5 flex h-8 w-full items-center gap-2 rounded-[var(--radius)] px-2 text-left text-[13px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                >
                  <SquarePenIcon className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">New note</span>
                  <kbd className="font-sans text-[11px] text-[var(--text-faint)]">⌘N</kbd>
                </button>
              )}
              <SearchBox
                searchOpen={searchOpen}
                setSearchOpen={setSearchOpen}
                searchRef={searchRef}
                query={query}
                setQuery={setQuery}
                pending={pending}
                onSearchKeyDown={onSearchKeyDown}
                closeSearch={closeSearch}
              />
            </div>
          )}

          {/* Starred notes, above Places; only shown once something is starred. */}
          {favorites.length > 0 && !loading && !searching && !showStarred && (
            <FavoritesBlock
              favorites={favorites}
              tree={tree}
              folderPage={folderPage}
              activePath={activePath}
              setRowMenu={setRowMenu}
            />
          )}

          {/* The label heads the full list and stays put while it scrolls;
              while searching, the results stand alone. */}
          {showStarred && (
            <div
              data-search-favorites-label
              className="shrink-0 px-4 pb-2 pt-3 text-[11px] font-semibold uppercase leading-[14px] tracking-[0.06em] text-[var(--text-muted)]"
            >
              {starred.length > 0 ? "Favorites" : "Recent"}
            </div>
          )}
          {places.length > 0 && !loading && !searching && !showStarred && (
            <div
              data-places-label
              className="shrink-0 px-4 pb-2 pt-3 text-[11px] font-semibold uppercase leading-[14px] tracking-[0.06em] text-[var(--text-muted)]"
            >
              Places
            </div>
          )}

          <nav
            ref={navRef}
            onKeyDown={onTreeKeyDown}
            aria-busy={loading || undefined}
            className="flex-1 overflow-y-auto px-2 pb-3"
          >
            {/* Takes no height and stays in view, so rows never jump. */}
            <div className="pointer-events-none sticky top-3 z-10 flex h-0 items-start justify-center">
              <BusyStatus
                active={places.length > 0 && loading}
                label="Scanning"
                className="text-[var(--text-muted)] data-[busy]:rounded-full data-[busy]:bg-[var(--bg-menu)] data-[busy]:p-1.5 data-[busy]:shadow-[var(--shadow-menu)]"
                iconClassName="size-4"
              />
            </div>
            {places.length > 0 && error && (
              <p className="mx-1 mb-2 rounded-[var(--radius)] bg-[var(--bg-active)] px-2 py-1.5 text-[12px] leading-snug text-[var(--danger)] [overflow-wrap:anywhere]">
                {error}
              </p>
            )}
            {places.length === 0 && (
              <div data-no-places className="px-2 py-6 text-center text-[13px] text-[var(--text-faint)]">
                <p>No places yet</p>
                <p className="mt-1">Add a folder that holds your notes.</p>
              </div>
            )}
            {tooShort && (
              <p data-search-short className="px-2 pb-2 text-[12px] text-[var(--text-faint)]">
                Type one more letter to search.
              </p>
            )}
            {places.length > 0 && !loading && !pending && searching && filtered.length === 0 && (
              <div data-no-matches className="px-3 pt-6 text-center">
                <p className="text-[13px] font-medium text-[var(--text-muted)] [overflow-wrap:anywhere]">
                  No file or folder named “{deferredQuery.trim()}”
                </p>
                <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-faint)]">
                  Check the spelling, or try fewer letters.
                </p>
                <button
                  type="button"
                  data-no-matches-clear
                  onClick={() => {
                    setQuery("");
                    searchRef.current?.focus();
                  }}
                  className="mt-3 h-7 rounded-[var(--radius)] px-2.5 text-[12px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                >
                  Clear search
                </button>
              </div>
            )}

            {showStarred && (
              <QuickList
                quick={quick}
                starred={starred}
                highlight={highlight}
                setHighlight={setHighlight}
                activePath={activePath}
              />
            )}

            {!showStarred && (
            <FileTree
              nodes={shown}
              activePath={activePath}
              folderPage={folderPage}
              expanded={effectiveExpanded}
              tabbableKey={focusedKey ?? activeKey}
              activePlace={activePlace}
              folderPlace={folderPlace}
              highlightPath={highlight}
              showTokens={searching}
              keyboardRing={keyboardRing}
              renamingPath={renamingPath}
              changes={changes}
              onToggle={toggleRow}
              onOpenFolder={(node) => void openFolderRow(node)}
              onOpen={(path) => {
                void openNote(path);
              }}
              onMenu={(node, x, y) => setRowMenu({ node, x, y })}
              onRename={(path, name) => {
                const clean = name.trim();
                if (!clean || clean === baseName(path)) {
                  startRename(null);
                  return;
                }
                void renameEntry(path, clean);
              }}
              onCancelRename={() => startRename(null)}
              onFocusRow={setFocusedKey}
              onNewNote={(dir) => void createNote(dir)}
            />
            )}
            {searching && search.capped && (
              <p data-search-capped className="px-2 py-3 text-center text-[12px] text-[var(--text-faint)]">
                Showing the first {SEARCH_LIMIT} matches. Type more to narrow it down.
              </p>
            )}
          </nav>

          {/* Searching is about finding what is here: the foot bar steps aside. */}
          {!searching && !showStarred && <PlacesBar />}

          {rowMenu && (
            <ContextMenu
              x={rowMenu.x}
              y={rowMenu.y}
              items={menuItems(rowMenu.node)}
              onClose={() => setRowMenu(null)}
            />
          )}
        </div>
      </div>

      {leftOpen && (
        <ResizeHandle
          style={{ left: "100%" }}
          onResizeStart={(event) => startResize(event.clientX)}
          onReset={() => setWidth(SIDEBAR.default)}
        />
      )}
    </aside>
  );
}
