import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import { RECENTS_SHOWN, useStore } from "../../store/useStore";
import { modalOpen } from "../../lib/modalFocus";
import { SEARCH_EVENT } from "../../lib/appMenu";
import { SEARCH_MIN, searchTree } from "../../lib/fs";
import { rowKey, stepRow, visibleRows, type TreeRow } from "../../lib/treeNav";
import { findNode, foldTree } from "../../lib/treeView";
import type { TreeNode } from "../../types";
import { revealRow } from "./rowDom";

/** The search box: what is typed, whether it is open, and its focus. */
export function useSearchBox(leftOpen: boolean) {
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  useEffect(() => {
    if (!searchOpen || !leftOpen) return;
    searchRef.current?.focus();
    searchRef.current?.select();
  }, [searchOpen, leftOpen]);
  function closeSearch() {
    setQuery("");
    setSearchOpen(false);
  }

  return { query, setQuery, searchOpen, setSearchOpen, searchRef, closeSearch };
}

/**
 * ⌘P, the filtered tree and its rows, the favorites and recents list, and the
 * highlight the search box's keys move.
 */
export function useSearch(
  box: ReturnType<typeof useSearchBox>,
  navRef: RefObject<HTMLElement | null>,
) {
  const { query, searchOpen, setSearchOpen, searchRef, closeSearch } = box;
  const tree = useStore((s) => s.tree);
  const expanded = useStore((s) => s.expanded);
  const places = useStore((s) => s.places);
  const collapsedPlaces = useStore((s) => s.collapsedPlaces);
  const toggleDir = useStore((s) => s.toggleDir);
  const favorites = useStore((s) => s.favorites);
  const recents = useStore((s) => s.recents);
  const activePath = useStore((s) => s.activePath);
  const openNote = useStore((s) => s.openNote);
  const openFolder = useStore((s) => s.openFolder);
  const requestEditorFocus = useStore((s) => s.requestEditorFocus);
  // The row the ⌘P search is on.
  const [highlight, setHighlight] = useState<string | null>(null);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.metaKey &&
        !event.ctrlKey &&
        !event.repeat &&
        event.key.toLowerCase() === "p" &&
        !modalOpen()
      ) {
        event.preventDefault();
        openSearch();
      }
    }
    function openSearch() {
      // A hidden sidebar would leave the search box inert; show it first.
      const state = useStore.getState();
      if (!state.leftOpen) state.toggleLeft();
      setSearchOpen(true);
      searchRef.current?.focus();
      searchRef.current?.select();
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(SEARCH_EVENT, openSearch);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(SEARCH_EVENT, openSearch);
    };
  }, []);

  // Typing updates the box at once; the filter follows a beat behind, so a
  // large tree never holds up the keys.
  // Below SEARCH_MIN characters the tree stays as it is.
  const deferred = useDeferredValue(query);
  const deferredQuery = deferred.trim().length >= SEARCH_MIN ? deferred : "";
  const tooShort = query.trim().length > 0 && query.trim().length < SEARCH_MIN;
  const search = useMemo(() => searchTree(tree, deferredQuery), [tree, deferredQuery]);
  const filtered = search.nodes;
  // The sidebar draws the folded tree: single-child folders merge into one row.
  const shown = useMemo(() => foldTree(filtered), [filtered]);
  const searching = deferredQuery.trim().length > 0;
  // The box has moved on and the results have not caught up yet.
  const pending = query.trim().length >= SEARCH_MIN && query !== deferred;
  // While searching, the folders leading to a matching file open; the user can
  // still open or shut any folder, remembered until the query changes.
  const [searchToggled, setSearchToggled] = useState<Set<string>>(new Set());
  useEffect(() => {
    setSearchToggled(new Set());
  }, [deferredQuery]);
  const effectiveExpanded = useMemo(() => {
    // Places start open: they are open unless folded shut.
    if (!searching) {
      return new Set([...expanded, ...places.filter((p) => !collapsedPlaces.has(p))]);
    }
    const open = new Set([...search.open].filter((p) => !searchToggled.has(p)));
    for (const p of searchToggled) if (!search.open.has(p)) open.add(p);
    return open;
  }, [searching, expanded, search, searchToggled, places, collapsedPlaces]);
  const toggleRow = (path: string) => {
    if (!searching) {
      toggleDir(path);
      return;
    }
    setSearchToggled((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };
  const rows = useMemo(
    () => visibleRows(shown, { expanded: effectiveExpanded }),
    [shown, effectiveExpanded],
  );
  const files = useMemo(
    () => rows.filter((row) => row.kind === "file"),
    [rows],
  );
  // ⌘P with nothing typed lists the starred notes, then the ones opened
  // lately, so the ones you go back to are an arrow and Enter away. Entries
  // whose file is gone are left out, and so is the open note (Enter on it
  // would do nothing) and anything already starred.
  const starred = useMemo(
    () =>
      favorites
        .map((favorite) => findNode(tree, favorite.path))
        .filter((node): node is TreeNode => node !== null),
    [favorites, tree],
  );
  const recentNodes = useMemo(() => {
    const starredPaths = new Set(favorites.map((f) => f.path));
    return recents
      .filter((path) => path !== activePath && !starredPaths.has(path))
      .map((path) => findNode(tree, path))
      .filter((node): node is TreeNode => node !== null && node.kind === "file")
      .slice(0, RECENTS_SHOWN);
  }, [recents, favorites, activePath, tree]);
  const quick = useMemo(() => [...starred, ...recentNodes], [starred, recentNodes]);
  const showStarred = searchOpen && query.trim().length === 0 && quick.length > 0;
  // What the arrows and Enter move through: the quick list, or the matches.
  const picks = useMemo<TreeRow[]>(
    () =>
      showStarred
        ? quick.map((node) => ({
            key: rowKey(null, node.path),
            place: null,
            path: node.path,
            kind: node.kind,
            depth: 0,
            open: false,
            parent: null,
          }))
        : files,
    [showStarred, quick, files],
  );
  // A value to depend on: the results, as one string.
  const pickKey = picks.map((row) => row.key).join("\n");

  useEffect(() => {
    // A new set of results starts on its first note.
    setHighlight(searching || showStarred ? (picks[0]?.path ?? null) : null);
  }, [searching, showStarred, pickKey]);

  useEffect(() => {
    if (highlight) revealRow(navRef.current, highlight);
  }, [highlight]);

  function onSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      closeSearch();
      return;
    }
    if (event.key === "Enter") {
      const target = highlight ?? picks[0]?.path;
      if (!target) return;
      event.preventDefault();
      if (showStarred) {
        const node = quick.find((n) => n.path === target);
        if (node?.kind === "dir") {
          void openFolder(node.path, false);
          return;
        }
      }
      void openNote(target).then(() => {
        // Only take the caret if the note actually opened.
        if (useStore.getState().activePath === target) requestEditorFocus();
      });
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const index = picks.findIndex((row) => row.path === highlight);
    const step = stepRow(picks, index, event.key, { canToggle: false });
    if (!step) return;
    event.preventDefault();
    const row = picks[step.index];
    if (row) setHighlight(row.path);
  }

  return {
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
  };
}
