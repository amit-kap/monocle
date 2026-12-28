import type { TreeNode } from "../types";
import * as fs from "../lib/fs";
import {
  findNode,
  outermost,
  parentDir,
  nestedContents,
  linkedNotes,
  parentPlace,
  placeNodes,
  placeOf,
  replaceDir,
  setFileSize,
  trailTo,
} from "../lib/treeView";
import type { State, SetState, GetState } from "./state";
import {
  SHOW_HIDDEN_KEY,
  PLACES_KEY,
  COLLAPSED_KEY,
  writeStored,
  storeList,
  storeExpanded,
} from "./persisted";
import { isWithin } from "./rebase";
import { useStore } from "./useStore";

/** Scanning the Places into the tree, watching them, and opening folders in it. */

/**
 * The contents of every Place, in the order of `places`, each folder read once.
 * The Places no other Place holds are read first, together; one inside another
 * takes its contents from the scan of the Place that holds it, and is read
 * itself only when that scan can't answer (see `nestedContents`). A read that
 * fails is null. Returns null when `stale()` says a newer refresh took over.
 */
async function scanPlaces(
  places: string[],
  showHidden: boolean,
  stale: () => boolean,
): Promise<(TreeNode[] | null)[] | null> {
  const parents = places.map((p) => parentPlace(places, p));
  const done = new Map<string, TreeNode[] | null>();
  let todo = places.map((_, i) => i);
  while (todo.length > 0) {
    const ready = todo.filter((i) => parents[i] === null || done.has(parents[i]!));
    todo = todo.filter((i) => !ready.includes(i));
    const read: number[] = [];
    for (const i of ready) {
      const outer = parents[i] === null ? null : (done.get(parents[i]!) ?? null);
      const taken = nestedContents(outer, places[i]);
      if (taken) done.set(places[i], taken);
      else read.push(i);
    }
    const scans = await Promise.all(
      read.map((i) => fs.readTree(places[i], showHidden).catch(() => null)),
    );
    if (stale()) return null;
    read.forEach((i, k) => done.set(places[i], scans[k]));
  }
  return places.map((p) => done.get(p) ?? null);
}

// Which tree refresh is the latest; a superseded scan must not write its
// answer or leave loading stuck.
let refreshAsk = 0;

// Arming the watch one ask at a time, so an older set of Places never lands
// after a newer one.
let watchChain: Promise<void> = Promise.resolve();

/**
 * Make sure every Place is watched. Idempotent: the native side leaves a
 * healthy watch of the same Places alone, and when it replaces one the new
 * watch runs before the old one stops.
 */
export function startWatching(roots: string[]): Promise<void> {
  const run = watchChain.then(async () => {
    try {
      await fs.startWatch(roots);
    } catch {
      // Not running under Tauri, or the folder can't be watched: the tree still
      // works, it just doesn't update by itself.
    }
  });
  watchChain = run;
  return run;
}

// Tree reads (full or per Place) in flight. A change the watcher reports while
// one runs would be spliced into the old tree and then overwritten by the older
// answer, so those changes wait here and are applied once the scans are done.
let scanning = 0;
// Full refreshes among them.
let fullScans = 0;
const deferredDirs = new Set<string>();
const deferredSizes = new Map<string, number>();

// The tree whose only change is a size or a repository mark: it does not ask
// git again (the list of repositories did not change as a whole).
let quietTree: TreeNode[] | null = null;

/** A note's size changed (our save, an outside edit): update its row, in every copy. */
export function applySize(path: string, size: number): void {
  const { tree } = useStore.getState();
  const next = setFileSize(tree, path, size);
  if (next !== tree) {
    quietTree = next;
    useStore.setState({ tree: next });
  }
  if (scanning > 0) deferredSizes.set(path, size);
}

/** The next tree set differs only in a size or a repository mark. */
export function setQuietTree(tree: TreeNode[]): void {
  quietTree = tree;
}

export function quietTreeNow(): TreeNode[] | null {
  return quietTree;
}

// Folder reads run one at a time, and so do per-Place rescans: two reads of the
// same folder could land out of order, and the older answer would stay.
let dirsChain: Promise<void> = Promise.resolve();
let rescanChain: Promise<void> = Promise.resolve();

/** Rescan these folders, or wait for the scan that is reading the disk. */
export async function rescanDirs(dirs: string[]): Promise<void> {
  if (scanning > 0) for (const dir of dirs) deferredDirs.add(dir);
  else await useStore.getState().refreshDirs(dirs);
}

/**
 * Linked notes (`CLAUDE.md -> AGENTS.md`) change when their target does, and
 * the watcher reports the target's path, not the link's, which may be outside
 * every Place. Their size is read again, and a link whose target is gone has
 * its folder read. `skip` are Places being read in full anyway.
 */
async function refreshLinks(skip: string[]): Promise<void> {
  const links = [...linkedNotes(useStore.getState().tree)].filter(
    ([path]) => !skip.some((place) => path === place || path.startsWith(`${place}/`)),
  );
  const broken = new Set<string>();
  for (let i = 0; i < links.length; i += 64) {
    await Promise.all(
      links.slice(i, i + 64).map(async ([path]) => {
        const size = await fs.fileSize(path);
        if (size === null) broken.add(parentDir(path));
        else applySize(path, size);
      }),
    );
  }
  if (broken.size > 0) await rescanDirs(outermost([...broken]));
}

/** A scan began; the returned function ends it and applies what waited. */
function beginScan(): () => void {
  scanning++;
  return () => {
    scanning--;
    if (scanning > 0) return;
    const dirs = [...deferredDirs];
    const sizes = [...deferredSizes];
    deferredDirs.clear();
    deferredSizes.clear();
    for (const [path, size] of sizes) applySize(path, size);
    if (dirs.length > 0) void useStore.getState().refreshDirs(outermost(dirs));
  };
}

async function rescanNow(targets: string[]): Promise<void> {
  const { places, showHidden } = useStore.getState();
  const wanted = places.filter((p) =>
    targets.some((t) => p === t || p.startsWith(`${t}/`)),
  );
  if (wanted.length === 0) return;
  // A full scan that is running may have read these Places already, and would
  // land over the newer answer: start it over instead.
  if (wanted.length === places.length || fullScans > 0) {
    await useStore.getState().refresh(true);
    return;
  }
  // A full refresh that starts meanwhile has the newer answer for everything.
  const full = refreshAsk;
  const endScan = beginScan();
  try {
    const contents = await scanPlaces(wanted, showHidden, () => full !== refreshAsk);
    if (!contents) return;
    useStore.setState((state) => {
      const tree = placeNodes(
        state.places,
        state.places.map((p) => {
          const at = wanted.indexOf(p);
          if (at >= 0) return contents[at];
          const old = state.tree.find((n) => n.path === p);
          return old?.missing ? null : (old?.children ?? []);
        }),
      );
      return { tree, notes: fs.listNotes(tree), error: null };
    });
  } finally {
    endScan();
  }
}

export async function allowPlaces(places: string[]): Promise<void> {
  try {
    await fs.setPlaces(places);
  } catch {
    // Not running under Tauri: the preview mock has no native scope.
  }
}

/** A note outside every Place (opened from Finder) is let in on its own. */
export async function allowOutside(path: string): Promise<void> {
  if (!placeOf(useStore.getState().places, path)) await fs.allowNote(path);
}

/**
 * What opens to show `path`: every folder from its Place down, and the Place
 * itself if it was folded shut. Remembered for the next launch.
 */
export function openTrail(
  state: Pick<State, "places" | "expanded" | "collapsedPlaces">,
  path: string,
): { expanded: Set<string>; collapsedPlaces: Set<string> } {
  const place = placeOf(state.places, path);
  if (!place) return { expanded: state.expanded, collapsedPlaces: state.collapsedPlaces };
  const expanded = new Set(state.expanded);
  for (const dir of trailTo(place, parentDir(path))) expanded.add(dir);
  storeExpanded(expanded);
  let collapsedPlaces = state.collapsedPlaces;
  if (collapsedPlaces.has(place)) {
    collapsedPlaces = new Set(collapsedPlaces);
    collapsedPlaces.delete(place);
    storeList(COLLAPSED_KEY, collapsedPlaces);
  }
  return { expanded, collapsedPlaces };
}

export function treeActions(
  set: SetState,
  get: GetState,
): Pick<
  State,
  | "chooseFolder"
  | "addPlace"
  | "removePlace"
  | "movePlace"
  | "refresh"
  | "rescanPlaces"
  | "catchUp"
  | "handleWatchLost"
  | "refreshDirs"
  | "setShowHidden"
  | "toggleDir"
  | "expandTo"
  | "collapseAll"
> {
  return {
    chooseFolder: async () => {
      try {
        const path = await fs.pickFolder();
        if (path) await get().addPlace(path);
      } catch (error) {
        set({ error: String(error) });
      }
    },

    // Adding a Place that is already there just shows it. Nothing ever closes
    // the open note.
    addPlace: async (path) => {
      const { places, collapsedPlaces } = get();
      if (!places.includes(path)) {
        const next = [...places, path];
        storeList(PLACES_KEY, next);
        set({ places: next });
        await allowPlaces(next);
        // Watched before it is read, so a change in between is not lost.
        await startWatching(next);
        const endScan = beginScan();
        try {
          const children = await fs.readTree(path, get().showHidden);
          set((state) => {
            const tree = placeNodes(
              state.places,
              state.places.map((p) => {
                if (p === path) return children;
                const old = state.tree.find((n) => n.path === p);
                return old?.missing ? null : (old?.children ?? []);
              }),
            );
            return { tree, notes: fs.listNotes(tree) };
          });
        } catch {
          await get().refresh(true);
        } finally {
          endScan();
        }
      } else if (collapsedPlaces.has(path)) {
        get().toggleDir(path);
      }
      if (!get().activePath) set({ folderPage: path, selectedDir: path });
    },

    // Only the sidebar forgets it: the folder and its files stay where they are.
    removePlace: (path) => {
      const state = get();
      const places = state.places.filter((p) => p !== path);
      const collapsedPlaces = new Set(state.collapsedPlaces);
      collapsedPlaces.delete(path);
      storeList(PLACES_KEY, places);
      storeList(COLLAPSED_KEY, collapsedPlaces);
      const tree = state.tree.filter((n) => n.path !== path);
      const lost = (p: string | null) => isWithin(p, path) && !placeOf(places, p);
      void allowPlaces(places);
      set({
        places,
        collapsedPlaces,
        tree: placeNodes(
          places,
          places.map((p) => {
            const old = state.tree.find((n) => n.path === p);
            return old?.missing ? null : (old?.children ?? []);
          }),
        ),
        notes: fs.listNotes(tree),
        folderPage: lost(state.folderPage) ? null : state.folderPage,
        selectedDir: lost(state.selectedDir) ? null : state.selectedDir,
      });
      void startWatching(places);
    },

    movePlace: (path, by) => {
      const places = [...get().places];
      const from = places.indexOf(path);
      const to = from + by;
      if (from < 0 || to < 0 || to >= places.length) return;
      [places[from], places[to]] = [places[to], places[from]];
      storeList(PLACES_KEY, places);
      const tree = get().tree;
      set({
        places,
        tree: places.map((p) => tree.find((n) => n.path === p)!).filter(Boolean),
      });
    },

    refresh: async (silent = false) => {
      const ask = ++refreshAsk;
      let places = get().places;
      if (places.length === 0) {
        set({ tree: [], notes: [], loading: false });
        return;
      }
      if (!silent) set({ loading: true });
      // Watched before it is read, and a watch that failed at launch (a drive
      // that was not there) is armed again. A healthy one is left alone.
      await startWatching(places);
      const endScan = beginScan();
      fullScans++;
      try {
        // The outermost Places are read at once; a Place inside one takes its
        // contents from that scan. One that can't be read stays in the list,
        // marked missing, rather than failing the others.
        while (ask === refreshAsk) {
          const { showHidden } = get();
          const contents = await scanPlaces(places, showHidden, () => ask !== refreshAsk);
          if (!contents) return;
          const latest = get().places;
          if (latest === places) {
            const tree = placeNodes(places, contents);
            set({ tree, notes: fs.listNotes(tree), error: null, loading: false });
            return;
          }
          // A Place was added (or removed) while the scan ran: scan the new set
          // under the same refresh so loading ends and every Place is filled.
          places = latest;
          if (places.length === 0) {
            set({ tree: [], notes: [], error: null, loading: false });
            return;
          }
          await startWatching(places);
        }
      } finally {
        fullScans--;
        endScan();
      }
    },

    rescanPlaces: (targets) => {
      const run = rescanChain.then(() => rescanNow(targets));
      rescanChain = run.catch(() => {});
      return run;
    },

    catchUp: async () => {
      const { places } = get();
      if (places.length === 0) return;
      let untrusted: string[];
      try {
        const answer = await fs.checkWatch(places);
        if (!Array.isArray(answer)) throw new Error("no answer");
        untrusted = answer;
      } catch {
        // Not under Tauri, or the watcher can't say: read everything, as before.
        await get().refresh(true);
        return;
      }
      // A Place that showed "Not found" may be back.
      const missing = get().tree.filter((n) => n.place && n.missing).map((n) => n.path);
      const stale = get().places.filter((p) => untrusted.includes(p) || missing.includes(p));
      await refreshLinks(stale);
      if (stale.length === 0) return;
      // Arm again what was never watched or was replaced, then read it.
      await startWatching(get().places);
      await get().rescanPlaces(stale);
    },

    handleWatchLost: async (roots) => {
      await startWatching(get().places);
      await get().rescanPlaces(roots);
    },

    // Rescan only the folders that changed and splice them into the tree. A
    // folder the tree doesn't have yet (it was just made, or its parent was)
    // rescans its nearest known ancestor, up to the Place itself.
    refreshDirs: (dirs) => {
      const read = async () => {
        for (const dir of outermost(dirs)) {
          let current = dir;
          for (;;) {
            if (!placeOf(get().places, current)) break;
            const node = findNode(get().tree, current);
            // A Place with no row yet (it was just added): read everything.
            if (!node && get().places.includes(current)) {
              await get().refresh(true);
              break;
            }
            if (node?.kind === "dir") {
              const { showHidden } = get();
              try {
                const children = await fs.readTree(current, showHidden);
                // Read under the other setting: the full scan it started may
                // already have landed, so this answer must not replace it.
                if (get().showHidden !== showHidden) continue;
                const tree = replaceDir(get().tree, current, children);
                if (tree) {
                  set({ tree, notes: fs.listNotes(tree) });
                  break;
                }
              } catch {
                // Gone since the event: its parent's listing will say so.
              }
            }
            current = parentDir(current);
          }
        }
      };
      const run = dirsChain.then(read);
      dirsChain = run.catch(() => {});
      return run;
    },

    setShowHidden: async (value) => {
      writeStored(SHOW_HIDDEN_KEY, value ? "1" : "0");
      set({ showHidden: value });
      await get().refresh();
    },

    // The chevron only folds and unfolds: it never changes what is open.
    toggleDir: (path) => {
      if (get().places.includes(path)) {
        const collapsedPlaces = new Set(get().collapsedPlaces);
        if (collapsedPlaces.has(path)) collapsedPlaces.delete(path);
        else collapsedPlaces.add(path);
        storeList(COLLAPSED_KEY, collapsedPlaces);
        set({ collapsedPlaces });
        return;
      }
      const expanded = new Set(get().expanded);
      if (expanded.has(path)) expanded.delete(path);
      else expanded.add(path);
      storeExpanded(expanded);
      set({ expanded });
    },

    expandTo: (path) => set(openTrail(get(), path)),

    collapseAll: () => {
      storeExpanded(new Set());
      set({ expanded: new Set<string>() });
    },
  };
}
