import type { ViewMode } from "../types";
import { browserStorage } from "../lib/storage";
import type { Favorite, Tab } from "./state";

/** What the store remembers across launches, in localStorage. */

export const LAST_FOLDER_KEY = "monocle:lastFolder";
export const SHOW_HIDDEN_KEY = "monocle:showHidden";
export const PLACES_KEY = "monocle:places";
export const COLLAPSED_KEY = "monocle:collapsedPlaces";
export const VIEW_KEY = "monocle:view";
const EXPANDED_KEY = "monocle:expanded";
/** The starred notes and folders, in the order they were starred. */
const FAVORITES_KEY = "monocle:favorites";
const RECENTS_KEY = "monocle:recents";
/** Notes remembered for ⌘P; the list shows the first few that still exist. */
export const RECENTS_CAP = 20;
/** How many ⌘P lists when nothing is typed. */
export const RECENTS_SHOWN = 10;

export function readStored(key: string): string | null {
  try {
    return browserStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: string): void {
  try {
    browserStorage()?.setItem(key, value);
  } catch {
    // Storage can be blocked; the session keeps working without remembering.
  }
}

export function readRecents(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p): p is string => typeof p === "string").slice(0, RECENTS_CAP);
  } catch {
    return [];
  }
}

export function storeRecents(recents: string[]): void {
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(recents));
  } catch {
    // Not remembered; ⌘P still works.
  }
}

/** `path` moved to the front, once, the list capped. */
export function pushRecent(recents: string[], path: string): string[] {
  return [path, ...recents.filter((p) => p !== path)].slice(0, RECENTS_CAP);
}

export function readFavorites(): Favorite[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item): Favorite[] => {
      // A bare path is a note.
      if (typeof item === "string") return [{ path: item, kind: "note" }];
      if (
        item &&
        typeof item === "object" &&
        typeof (item as Favorite).path === "string" &&
        ((item as Favorite).kind === "note" || (item as Favorite).kind === "folder")
      ) {
        return [{ path: (item as Favorite).path, kind: (item as Favorite).kind }];
      }
      return [];
    });
  } catch {
    return [];
  }
}

export function storeFavorites(favorites: Favorite[]): void {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
  } catch {
    // Not remembered; the sidebar still works.
  }
}
/** The note open when the app last closed, reopened on launch. */
export const LAST_NOTE_KEY = "monocle:lastNote";
/** The open tabs and which one is selected, reopened on launch. */
const TABS_KEY = "monocle:tabs";

let lastTabId = 0;
export function makeTab(view: { path?: string | null; folder?: string | null } = {}): Tab {
  lastTabId += 1;
  return { id: lastTabId, path: view.path ?? null, folder: view.path ? null : (view.folder ?? null) };
}

export function readTabs(): { tabs: Tab[]; active: number } | null {
  try {
    const raw = localStorage.getItem(TABS_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as { tabs?: unknown; active?: unknown };
    if (!Array.isArray(parsed.tabs)) return null;
    const tabs = parsed.tabs.flatMap((t): Tab[] => {
      if (!t || typeof t !== "object") return [];
      const { path, folder } = t as { path?: unknown; folder?: unknown };
      return [
        makeTab({
          path: typeof path === "string" ? path : null,
          folder: typeof folder === "string" ? folder : null,
        }),
      ];
    });
    if (tabs.length === 0) return null;
    const index = typeof parsed.active === "number" ? parsed.active : 0;
    return { tabs, active: tabs[Math.min(Math.max(index, 0), tabs.length - 1)].id };
  } catch {
    return null;
  }
}

export function storeTabs(tabs: Tab[], activeTab: number): void {
  try {
    localStorage.setItem(
      TABS_KEY,
      JSON.stringify({
        tabs: tabs.map(({ path, folder }) => ({ path, folder })),
        active: Math.max(
          tabs.findIndex((t) => t.id === activeTab),
          0,
        ),
      }),
    );
  } catch {
    // Not remembered; the tabs still work.
  }
}

export function readView(store: Storage | null): ViewMode {
  try {
    const saved = store?.getItem(VIEW_KEY);
    return saved === "source" || saved === "split" ? saved : "rich";
  } catch {
    return "rich";
  }
}

export function readList(key: string): string[] | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === "string") : null;
  } catch {
    return null;
  }
}

export function storeList(key: string, list: Iterable<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify([...list]));
  } catch {
    // Not remembered; the sidebar still works.
  }
}

/**
 * The open folders, for every Place at once (paths are absolute, so one list
 * serves them all). Before Places the list was kept per root folder.
 */
const MAX_EXPANDED = 500;

export function readExpanded(legacyRoot: string | null): Set<string> {
  const list =
    readList(EXPANDED_KEY) ?? (legacyRoot ? readList(`${EXPANDED_KEY}:${legacyRoot}`) : null);
  // Nobody opens this many folders by hand: a list this long is left over from
  // the old "Expand all", and drawing it hangs the window. Start folded instead.
  if (!list || list.length > MAX_EXPANDED) return new Set();
  return new Set(list);
}

export function storeExpanded(expanded: Set<string>): void {
  storeList(EXPANDED_KEY, expanded);
}
