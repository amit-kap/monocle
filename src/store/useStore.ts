import { create } from "zustand";
import { homeDir } from "@tauri-apps/api/path";
import * as pathApi from "@tauri-apps/api/path";
import {
  type ChangeNotice,
  type GitNote,
  type NoteFile,
  type RightSection,
  type SaveStatus,
  type TreeNode,
  type ViewMode,
} from "../types";
import * as fs from "../lib/fs";
import { applyPendingField, hasPendingField } from "../lib/pendingFields";
import { bufferMarkdown, stopPendingAutosave } from "../lib/editorBuffer";
import { mergeHunks, mergeTexts } from "../lib/diff";
import { GIT_MISSING, MISSING_SENTENCE, gitWarning, type GitAction } from "../lib/gitWarning";
import {
  CONTENT,
  LEFT_OPEN_KEY,
  PATH_BAR_KEY,
  RIGHT_OPEN_KEY,
  RIGHT_PANEL,
  SIDEBAR,
  RIGHT_SECTIONS_KEY,
  readRightSections,
  clampWidth,
  readOpen,
  readWidth,
  storeOpen,
  storeWidth,
} from "../lib/layout";
import { getStoredTint, storeTint, type Tint } from "../lib/tint";
import {
  baseName,
  countFiles,
  dirsToRescan,
  findNode,
  isShown,
  outermost,
  parentDir,
  nestedContents,
  linkedNotes,
  markRepo,
  parentPlace,
  placeNodes,
  placeOf,
  replaceDir,
  renameFileNode,
  setFileSize,
  trailTo,
  utf8Length,
} from "../lib/treeView";
import { dropFolds, moveFolds } from "../lib/folds";
import { browserStorage } from "../lib/storage";
import { DISMISS, askModal, askUnsavedChanges } from "./useModalPrompt";

const LAST_FOLDER_KEY = "monocle:lastFolder";
const SHOW_HIDDEN_KEY = "monocle:showHidden";
const PLACES_KEY = "monocle:places";
const COLLAPSED_KEY = "monocle:collapsedPlaces";
const VIEW_KEY = "monocle:view";
const EXPANDED_KEY = "monocle:expanded";
/** The starred notes and folders, in the order they were starred. */
const FAVORITES_KEY = "monocle:favorites";
const RECENTS_KEY = "monocle:recents";
/** Notes remembered for ⌘P; the list shows the first few that still exist. */
export const RECENTS_CAP = 20;
/** How many ⌘P lists when nothing is typed. */
export const RECENTS_SHOWN = 10;

function readStored(key: string): string | null {
  try {
    return browserStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    browserStorage()?.setItem(key, value);
  } catch {
    // Storage can be blocked; the session keeps working without remembering.
  }
}

function readRecents(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p): p is string => typeof p === "string").slice(0, RECENTS_CAP);
  } catch {
    return [];
  }
}

function storeRecents(recents: string[]): void {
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

/** A starred note or folder. Folders open their folder page. */
export type Favorite = { path: string; kind: "note" | "folder" };

function readFavorites(): Favorite[] {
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

function storeFavorites(favorites: Favorite[]): void {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
  } catch {
    // Not remembered; the sidebar still works.
  }
}
/** The note open when the app last closed, reopened on launch. */
const LAST_NOTE_KEY = "monocle:lastNote";
/** The open tabs and which one is selected, reopened on launch. */
const TABS_KEY = "monocle:tabs";

/**
 * A tab is a view: it shows one note or one folder page (or nothing, when
 * there are no Places). Clicking in the tree changes what the selected tab
 * shows. Only the selected tab is loaded; the others hold just what to show.
 */
export type Tab = { id: number; path: string | null; folder: string | null };

let lastTabId = 0;
function makeTab(view: { path?: string | null; folder?: string | null } = {}): Tab {
  lastTabId += 1;
  return { id: lastTabId, path: view.path ?? null, folder: view.path ? null : (view.folder ?? null) };
}

function readTabs(): { tabs: Tab[]; active: number } | null {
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

function storeTabs(tabs: Tab[], activeTab: number): void {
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

/** The tabs after `from` moved to `to`. */
function rebaseTabs(tabs: Tab[], from: string, to: string): Tab[] {
  return tabs.map((t) => ({ ...t, path: rebase(t.path, from, to), folder: rebase(t.folder, from, to) }));
}

// ⌘-click opens what it opens in a new tab. The click sets this flag, and the
// open it starts (synchronously, in the same handler) takes it.
let newTabNext = false;

/** The next note or folder opened, in this same event, goes to a new tab. */
export function openNextInNewTab(): void {
  newTabNext = true;
  window.setTimeout(() => {
    newTabNext = false;
  }, 0);
}

function takeNewTabFlag(): boolean {
  const flag = newTabNext;
  newTabNext = false;
  return flag;
}

export type SettingsSection = "files" | "appearance" | "shortcuts" | "about";

type HeadingRequest = { line: number; index: number; n: number };

type State = {
  /**
   * The Places: the folders the sidebar is built from, in the order shown. The
   * tree holds one top-level row for each.
   */
  places: string[];
  /** The starred notes and folders (absolute paths), shown above Places. */
  favorites: Favorite[];
  /** Notes opened lately, most recent first, for ⌘P. Paths only; kept in localStorage. */
  recents: string[];
  /** Places folded shut in the sidebar. Places start open. */
  collapsedPlaces: Set<string>;
  home: string | null;
  tree: TreeNode[];
  notes: NoteFile[];
  /**
   * Bumped per path whenever that note's text changes (our save, an outside
   * edit, a revert): the Context section re-reads only those notes.
   */
  fileRevs: Record<string, number>;
  expanded: Set<string>;
  selectedDir: string | null;
  /** The folder whose page is open in the centre, if any. */
  folderPage: string | null;
  activePath: string | null;
  activeContent: string;
  // Bumped whenever activeContent is (re)loaded into the editor. Renames
  // change activePath without bumping it, so they don't reset the buffer.
  loadId: number;
  /** Counts edits, so a save that finishes late can tell the buffer moved on. */
  editCount: number;
  status: SaveStatus;
  error: string | null;
  loading: boolean;
  /** The note being read for opening; null when no open is waiting. */
  openingPath: string | null;
  // Whether the tree includes hidden (dot-prefixed) files and folders. Off by
  // default and remembered across launches, like the last folder.
  showHidden: boolean;
  // The editor column's width. Live state, not a ref, because two controls
  // drive it: the column's drag handles and the slider in Settings.
  contentWidth: number;
  // The page's tint, app-wide and remembered.
  tint: Tint;
  // Bumped to ask the editor to take focus.
  editorFocusRequest: number;
  leftOpen: boolean;
  rightOpen: boolean;
  /** The fixed path bar under the tabs; while hidden the tabs show the path. */
  pathBarOpen: boolean;
  /** Which sections of the right panel are expanded. */
  rightSections: Record<RightSection, boolean>;
  /** Bumped when something asks to see a section, so the panel scrolls to it. */
  sectionRequest: { id: RightSection; n: number };
  view: ViewMode;
  settingsOpen: boolean;
  /** The section Settings shows; it stays where it was left. */
  settingsSection: SettingsSection;
  /** The row being renamed in the tree, if any. */
  renamingPath: string | null;
  /** The open note's title while it is being typed, so its tree row and breadcrumb follow along. */
  titleDraft: { path: string; name: string } | null;
  /** Counts the note renames that failed, so the title field can go back. */
  renameFails: number;
  /** The open note's text as it is now, for tokens, the outline and checks. */
  liveText: string;
  /** What the open note's file held when we last read or wrote it. */
  diskText: string;
  /** Outside edits not yet reviewed, by path. Notes git tracks get none: git shows their changes. */
  changes: Record<string, ChangeNotice>;
  /** What git knows about the open note, or null when it is not in a repository. */
  git: GitNote | null;
  /** Notes in a git repository with uncommitted changes, for the tree's dot. */
  gitDirty: Set<string>;
  /**
   * Why git can't do its job for the open note, for the status bar's warning:
   * git is missing, or the last commit, push or discard failed.
   */
  gitWarning: { kind: "missing" | "action"; text: string } | null;
  /** The git action running now, so its buttons wait. */
  gitBusy: "commit" | "discard" | "push" | "pull" | null;
  headingRequest: HeadingRequest;
  /** The open tabs, in strip order. There is always at least one. */
  tabs: Tab[];
  /** The id of the selected tab, the one whose view is loaded. */
  activeTab: number;
  /** Open a tab and select it: showing `view`, or the current folder. */
  newTab: (view?: { path?: string; folder?: string }) => Promise<void>;
  selectTab: (id: number) => Promise<void>;
  /** Select the tab `by` places along, wrapping round. */
  cycleTab: (by: 1 | -1) => Promise<void>;
  /** Select the nth tab (0-based); 8 or more selects the last, like ⌘9. */
  selectTabAt: (index: number) => Promise<void>;
  /**
   * Close a tab (the selected one by default). Returns false when it is the
   * last tab, which stays: the caller closes the window instead.
   */
  closeTab: (id?: number) => Promise<boolean>;
  toggleLeft: () => void;
  toggleRight: () => void;
  togglePathBar: () => void;
  toggleSection: (id: RightSection) => void;
  /** Open the panel, expand the section and scroll to it; others stay as they are. */
  revealSection: (id: RightSection) => void;
  setView: (view: ViewMode) => void;
  openSettings: (section?: SettingsSection) => void;
  closeSettings: () => void;
  init: () => Promise<void>;
  /** Pick a folder with the system picker and add it as a Place. */
  chooseFolder: () => Promise<void>;
  addPlace: (path: string) => Promise<void>;
  removePlace: (path: string) => void;
  movePlace: (path: string, by: -1 | 1) => void;
  /**
   * Star a note or folder, or unstar it if it is starred. For a folded
   * `a / b / c` row, pass the folder it opens (`openPath`).
   */
  toggleFavorite: (path: string, kind: Favorite["kind"]) => void;
  refresh: (silent?: boolean) => Promise<void>;
  refreshDirs: (dirs: string[]) => Promise<void>;
  /**
   * Read these Places again (and any Place inside them), leaving the others as
   * they are. Silent: no spinner.
   */
  rescanPlaces: (places: string[]) => Promise<void>;
  /**
   * The window came back: read again only the Places the watcher can't vouch
   * for (see `check_watch`), and check linked notes. Reads every Place when
   * the watcher can't be asked.
   */
  catchUp: () => Promise<void>;
  /** The watcher lost events for these Places: read them again. */
  handleWatchLost: (roots: string[]) => Promise<void>;
  /** Paths renamed away that the disk no longer has: rescan where the tree held one. */
  handleFsGone: (paths: string[]) => Promise<void>;
  toggleDir: (path: string) => void;
  expandTo: (path: string) => void;
  collapseAll: () => void;
  openNote: (path: string) => Promise<void>;
  /**
   * Show a folder's page. It never expands the folder itself; with `reveal`
   * (the default) the folders above it open so its row can be seen. The tree
   * passes false: the row clicked is already in view.
   */
  openFolder: (path: string, reveal?: boolean) => Promise<void>;
  openExternalNote: (path: string) => Promise<void>;
  createNote: (dir?: string) => Promise<void>;
  createFolder: (dir?: string) => Promise<void>;
  startRename: (path: string | null) => void;
  /** Resolves false when the rename failed. */
  renameNote: (path: string, name: string) => Promise<boolean>;
  setTitleDraft: (draft: { path: string; name: string } | null) => void;
  renameEntry: (path: string, name: string) => Promise<void>;
  trashEntry: (path: string) => Promise<void>;
  markDirty: () => void;
  save: (markdown: string) => Promise<void>;
  setError: (message: string | null) => void;
  setShowHidden: (value: boolean) => Promise<void>;
  setContentWidth: (value: number) => void;
  setTint: (tint: Tint) => void;
  requestEditorFocus: () => void;
  setLiveText: (text: string) => void;
  goToHeading: (line: number, index: number) => void;
  handleFsChange: (paths: string[]) => Promise<void>;
  keepChange: (path: string) => Promise<void>;
  revertChange: (path: string) => Promise<void>;
  /** Accept one hunk of an outside edit; the rest stay under review. */
  keepHunk: (path: string, index: number) => void;
  /** Undo one hunk of an outside edit on disk; the rest stay under review. */
  revertHunk: (path: string, index: number) => Promise<void>;
  /** Ask git again which notes under the Places have uncommitted changes. */
  refreshGitDirty: () => Promise<void>;
  /** Read again what git knows about the open note. */
  refreshGit: () => Promise<void>;
  /** Stored pane widths; drawn widths also fit the window (layout.ts). */
  sidebarWidth: number;
  rightWidth: number;
  setSidebarWidth: (value: number) => void;
  setRightWidth: (value: number) => void;
  /** A commit, checkout or push moved HEAD in these repositories. */
  handleGitChange: (roots: string[]) => Promise<void>;
  /** Save the open note, then commit it alone with `message`. */
  /** Resolves true when the commit was made. */
  commitNote: (message: string) => Promise<boolean>;
  /** Put the open note back to its last commit, after asking. */
  discardNote: () => Promise<void>;
  /** Put one hunk of the open note back to its last commit. */
  discardGitHunk: (index: number) => Promise<void>;
  pushNote: () => Promise<void>;
  /** Save the open note, then bring the remote's new commits in and reload it. */
  pullNote: () => Promise<void>;
};

function readView(store: Storage | null): ViewMode {
  try {
    const saved = store?.getItem(VIEW_KEY);
    return saved === "source" || saved === "split" ? saved : "rich";
  } catch {
    return "rich";
  }
}

function readList(key: string): string[] | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === "string") : null;
  } catch {
    return null;
  }
}

function storeList(key: string, list: Iterable<string>): void {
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

function readExpanded(legacyRoot: string | null): Set<string> {
  const list =
    readList(EXPANDED_KEY) ?? (legacyRoot ? readList(`${EXPANDED_KEY}:${legacyRoot}`) : null);
  // Nobody opens this many folders by hand: a list this long is left over from
  // the old "Expand all", and drawing it hangs the window. Start folded instead.
  if (!list || list.length > MAX_EXPANDED) return new Set();
  return new Set(list);
}

function storeExpanded(expanded: Set<string>): void {
  storeList(EXPANDED_KEY, expanded);
}

/** Mark these paths as changed for the Context section's per-file cache. */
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

function bumpFileRevs(revs: Record<string, number>, paths: string[]): Record<string, number> {
  let next: Record<string, number> | null = null;
  for (const path of paths) {
    if (!next) next = { ...revs };
    next[path] = (next[path] ?? 0) + 1;
  }
  return next ?? revs;
}

/** `path` moved from `from` to `to`: where it is now. */
function rebase(path: string | null, from: string, to: string): string | null {
  if (!path) return path;
  if (path === from) return to;
  return path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;
}

/** A path-keyed record (changes, file revisions) moved with a folder rename. */
function rebaseRecord<T>(
  record: Record<string, T>,
  from: string,
  to: string,
): Record<string, T> {
  let changed = false;
  const next: Record<string, T> = {};
  for (const [path, value] of Object.entries(record)) {
    const moved = rebase(path, from, to)!;
    if (moved !== path) changed = true;
    next[moved] = value;
  }
  return changed ? next : record;
}

/** Move the watcher's last-seen text for anything under a renamed folder. */
function rebaseLastSeen(from: string, to: string): void {
  for (const [path, text] of [...lastSeen.entries()]) {
    const moved = rebase(path, from, to)!;
    if (moved !== path) {
      lastSeen.delete(path);
      lastSeen.set(moved, text);
    }
  }
}

/** The starred notes after `from` moved to `to`, saved if any of them moved. */
function rebaseFavorites(favorites: Favorite[], from: string, to: string): Favorite[] {
  let moved = false;
  const next = favorites.map((f) => {
    const path = rebase(f.path, from, to)!;
    if (path === f.path) return f;
    moved = true;
    return { ...f, path };
  });
  if (moved) storeFavorites(next);
  return moved ? next : favorites;
}

/** The recent notes after `from` moved to `to`, saved if any of them moved. */
function rebaseRecents(recents: string[], from: string, to: string): string[] {
  const next = recents.map((p) => rebase(p, from, to)!);
  if (next.every((p, i) => p === recents[i])) return recents;
  storeRecents(next);
  return next;
}

function isWithin(path: string | null, dir: string): boolean {
  return Boolean(path) && (path === dir || path!.startsWith(`${dir}/`));
}

function noteLabel(path: string | null): string | null {
  if (!path) return null;
  return path.split(/[\\/]/).pop() || null;
}

// When each repository was last fetched, so opening notes and coming back to
// the window fetch at most every two minutes.
const FETCH_EVERY = 120_000;
const lastFetch = new Map<string, number>();

/**
 * Fetch the note's repository in the background when it has not been lately,
 * then read git again so Pull can show what the remote has. A fetch that fails
 * (offline, no login) says nothing: Pull and Push say it when they are used.
 */
function fetchSoon(git: GitNote, force = false): void {
  if (!git.remote) return;
  const last = lastFetch.get(git.root) ?? 0;
  if (!force && Date.now() - last < FETCH_EVERY) return;
  lastFetch.set(git.root, Date.now());
  void fs
    .gitFetch(git.path)
    .then(() => useStore.getState().refreshGit())
    .catch(() => {});
}

/** Show why a git action failed in the status bar, never as a toast. */
function gitFailed(action: GitAction, error: unknown): void {
  const host = useStore.getState().git?.host ?? null;
  useStore.setState({ gitWarning: { kind: "action", text: gitWarning(action, error, host) } });
}

// The git status ask in flight, and whether another was asked for meanwhile.
let dirtyRun: Promise<void> | null = null;
let dirtyAgain = false;

// Which refreshGit ask is the latest; older answers are dropped even if they
// land after a newer one.
let gitAsk = 0;

// Which tree refresh is the latest; a superseded scan must not write its
// answer or leave loading stuck.
let refreshAsk = 0;

// Which note open is the latest. The newest wins: an older, slower read that
// lands later changes nothing and does not clear a newer open's spinner.
let openAsk = 0;

/** Why a new name is refused, or null when it is allowed. */
function renameProblem(name: string, showHidden: boolean): string | null {
  const clean = name.trim();
  if (clean === "." || clean === ".." || clean === "") return "A name can't be empty.";
  if (/[/:]/.test(clean)) return 'A name can\'t contain "/" or ":".';
  if (clean.startsWith(".") && !showHidden) {
    return 'A name can\'t start with "." while hidden files are off.';
  }
  return null;
}

/** A root with symlinks resolved when the platform can, else the path itself. */
async function canonicalRoot(path: string): Promise<string> {
  const normalize = (pathApi as { normalize?: (p: string) => Promise<string> }).normalize;
  if (typeof normalize !== "function") return path;
  try {
    return await normalize(path);
  } catch {
    return path;
  }
}

/** Folders in the tree that are the top of a git repository. */
function repoFolders(nodes: TreeNode[], out: string[] = []): string[] {
  for (const node of nodes) {
    if (node.kind !== "dir") continue;
    if (node.repo) out.push(node.path);
    if (node.children) repoFolders(node.children, out);
  }
  return out;
}

// What each note held the last time we read or wrote it, so an outside edit to
// a note that is not open can still be shown as a diff.
const lastSeen = new Map<string, string>();

// A save that landed while typing went on leaves `diskText` as it was until the
// next one: this is the text it wrote, for the same buffer over that `diskText`.
let landedSince: { loadId: number; diskText: string; text: string } | null = null;

/** What we take the open note's file to hold. */
function believed(): string {
  const { loadId, diskText } = useStore.getState();
  return landedSince?.loadId === loadId && landedSince.diskText === diskText
    ? landedSince.text
    : diskText;
}

/** Whether the editor shows this outside edit to the open note. */
function tookEdit(notice: ChangeNotice): boolean {
  return !notice.clash && useStore.getState().diskText === notice.after;
}

/** Whether the file holds everything typed: nothing waits, is being written or was refused. */
export function isSaved(status: SaveStatus): boolean {
  return status === "idle" || status === "saved";
}

/** Edits that no save is writing: typed since, or refused by the last save. */
function hasUnsaved(status: SaveStatus): boolean {
  return status === "dirty" || status === "error";
}

/**
 * The open note when one of these paths is a folder above it. A folder moved
 * away, or put back, is reported alone, without the notes in it.
 */
function openNoteUnder(paths: string[]): string | null {
  const { activePath } = useStore.getState();
  return paths.some((p) => p !== activePath && isWithin(activePath, p)) ? activePath : null;
}

// What Monocle is moving to the Trash now. The watcher may report it before the
// command answers, and that is not a deletion made outside.
const trashing = new Set<string>();

/**
 * Revert all could not write a deleted note back. If the note's folder went
 * with it, make it again and retry; the Place itself is never made again.
 */
async function writeBackFailed(path: string, error: string): Promise<void> {
  const { getState, setState } = useStore;
  const parent = parentDir(path);
  if (await fs.pathExists(parent)) return setState({ error });
  const place = placeOf(getState().places, path);
  if (!place || !(await fs.pathExists(place))) {
    const name = noteLabel(place ?? parent);
    return setState({
      error: `The folder "${name}" is missing, so this note can't be written back. Put the folder back, then choose Revert all.`,
    });
  }
  let made = false;
  try {
    for (const dir of trailTo(place, parent)) {
      if (await fs.pathExists(dir)) continue;
      await fs.makeDirectory(dir);
      made = true;
    }
  } catch (failed) {
    return setState({ error: String(failed) });
  }
  if (!made) return setState({ error });
  // Unless the note came back meanwhile: its own notice then asks.
  if (getState().changes[path]?.gone) await getState().revertChange(path);
}

/** Whether the save just made went through. When an outside edit stopped it, say so. */
function saveLanded(): boolean {
  const { status, activePath, changes } = useStore.getState();
  if (status !== "error") return true;
  if (activePath && changes[activePath]?.clash) {
    useStore.setState({
      error: "This note changed outside Monocle. Choose which version to keep in Changes.",
    });
  }
  return false;
}

/**
 * What `path` holds now. For the open note, a save that lands during the read
 * would make our own text look like an outside edit, so it is read again. So is
 * a read during a rename, which would find the old name gone.
 */
async function readSettled(path: string): Promise<string> {
  for (;;) {
    const active = () => path === useStore.getState().activePath;
    const busy = () => renameInFlight ?? (active() ? saveInFlight : null);
    while (busy()) await busy();
    const before = believed();
    const settled = () => !busy() && (!active() || believed() === before);
    try {
      const text = await fs.readNote(path);
      if (settled()) return text;
    } catch (error) {
      // A save that started during the read may have written the file again.
      if (settled()) throw error;
    }
  }
}

/**
 * A write found `text` in the file where we expected something else, and wrote
 * nothing: show that outside edit. Unsaved edits stay in the editor and the
 * notice offers the choice; otherwise the editor takes the new text. `tracked`
 * notes show it in git's changes instead, unless there is a choice to make.
 */
function showOutsideEdit(path: string, text: string, tracked = false): void {
  const state = useStore.getState();
  const active = path === state.activePath;
  const unsaved = active && !isSaved(state.status);
  const seen = active ? believed() : (lastSeen.get(path) ?? null);
  const earlier = state.changes[path];
  const before = earlier ? earlier.before : seen;
  const changes = { ...state.changes };
  if (unsaved) {
    if (!earlier?.clash || earlier.after !== text) {
      changes[path] = clashNotice(before, seen, text);
    }
    useStore.setState({ changes });
    return;
  }
  if (tracked || before === null || before === text) delete changes[path];
  else changes[path] = { before, after: text, at: Date.now() };
  lastSeen.set(path, text);
  useStore.setState({
    changes,
    ...(active
      ? {
          activeContent: text,
          diskText: text,
          liveText: text,
          loadId: state.loadId + 1,
          status: "idle" as const,
        }
      : {}),
  });
}

/**
 * Write `next` over the open note's file and load it, leaving `left` to review.
 * `base` is the editor's text `next` was made from: what is typed during the
 * write is carried onto `next` and written too. Saves wait for it, so none puts
 * the old text back.
 */
async function rewriteOpenNote(
  path: string,
  base: string,
  next: string,
  left: ChangeNotice | null,
): Promise<void> {
  const { getState, setState } = useStore;
  const { loadId } = getState();
  let { editCount } = getState();
  let expected = believed();
  const settled = () => {
    const changes = { ...getState().changes };
    if (left) changes[path] = left;
    else delete changes[path];
    return changes;
  };
  // The file or the typing got in the way: show that, and keep the buffer.
  const ask = (text: string) => {
    showOutsideEdit(path, text);
    if (getState().activePath === path && !isSaved(getState().status)) {
      setState({ status: "error" });
    }
  };
  const write = (async () => {
    try {
      for (;;) {
        const found = await fs.ifStillHolds(expected, () => fs.writeNote(path, next));
        if (typeof found === "string") return ask(found);
        wrote(path, next);
        setState((s) => ({ fileRevs: bumpFileRevs(s.fileRevs, [path]) }));
        if (getState().activePath !== path || getState().loadId !== loadId) {
          return setState({ changes: settled() });
        }
        if (getState().editCount === editCount) break;
        editCount = getState().editCount;
        const typed = bufferMarkdown();
        const carried = typed === null ? null : mergeTexts(base, typed, next);
        if (typed === null || carried === null) return ask(next);
        base = typed;
        expected = next;
        next = carried;
      }
      setState({
        changes: settled(),
        activeContent: next,
        diskText: next,
        liveText: next,
        loadId: loadId + 1,
        status: "idle",
        error: null,
      });
    } catch (error) {
      setState({ error: String(error) });
    }
  })();
  saveInFlight = write;
  try {
    await write;
  } finally {
    if (saveInFlight === write) saveInFlight = null;
  }
}

/**
 * An outside edit that met unsaved edits. It keeps the first "before", unless
 * the edit put that very text back: then what it changed is what we last saw.
 */
function clashNotice(before: string | null, seen: string | null, after: string): ChangeNotice {
  return { before: before === after ? seen : before, after, at: Date.now(), clash: true };
}

/**
 * Settle unsaved edits before replacing or closing the open note. Returns
 * whether the caller may proceed. Choosing "save" saves the editor's buffer, and
 * a failed save holds the note open rather than dropping the edits.
 */
async function confirmDiscard(): Promise<boolean> {
  const state = useStore.getState();
  const choice = await askUnsavedChanges(noteLabel(state.activePath));
  if (choice === DISMISS) return false;
  if (choice === "discard") return true;
  const markdown = bufferMarkdown();
  // No editor mounted means nothing can write the buffer: keep the note.
  if (markdown === null) return false;
  await state.save(markdown);
  return saveLanded();
}

/** The save currently writing, if any, so callers can wait for it. */
let saveInFlight: Promise<void> | null = null;

/** The rename of a note or folder now running, if any. */
let renameInFlight: Promise<void> | null = null;

/** Whatever is writing or moving a file now. A save and a rename each wait for it. */
const fileBusy = () => saveInFlight ?? renameInFlight;

/**
 * Wait for a save that is writing, then hold the next ones until the returned
 * function is called: a save that used the old path after the rename would make
 * the old file again. Call it once the store has the new path; again is harmless.
 */
async function holdSaves(): Promise<() => void> {
  while (fileBusy()) await fileBusy();
  let done = () => {};
  const held = new Promise<void>((resolve) => {
    done = resolve;
  });
  renameInFlight = held;
  return () => {
    if (renameInFlight === held) renameInFlight = null;
    done();
  };
}

/**
 * The rename running per path, so a blur and a closing window asking for the
 * same one get one rename.
 */
const renaming = new Map<string, Promise<boolean>>();

function oncePerPath(rename: (path: string, name: string) => Promise<boolean>) {
  return (path: string, name: string): Promise<boolean> => {
    let running = renaming.get(path);
    if (!running) {
      running = rename(path, name).finally(() => renaming.delete(path));
      renaming.set(path, running);
    }
    return running;
  };
}

/** A folder's rename, tracked like a note's so a closing window can wait. */
const renameFolder = oncePerPath(async (path, name) => {
  const letSavesGo = await holdSaves();
  try {
    const to = await fs.renameDirectory(path, name);
    if (to === path) {
      useStore.setState({ renamingPath: null });
      return true;
    }
    moveFolds(path, to);
    rebaseLastSeen(path, to);
    const state = useStore.getState();
    const expanded = new Set([...state.expanded].map((p) => rebase(p, path, to)!));
    storeExpanded(expanded);
    const collapsedPlaces = new Set(
      [...state.collapsedPlaces].map((p) => rebase(p, path, to)!),
    );
    storeList(COLLAPSED_KEY, collapsedPlaces);
    // A renamed folder that is itself a Place keeps its row.
    const places = state.places.map((p) => rebase(p, path, to)!);
    if (places.some((p, i) => p !== state.places[i])) {
      storeList(PLACES_KEY, places);
      void allowPlaces(places);
      void startWatching(places);
    }
    useStore.setState({
      places,
      collapsedPlaces,
      expanded,
      favorites: rebaseFavorites(state.favorites, path, to),
      recents: rebaseRecents(state.recents, path, to),
      activePath: rebase(state.activePath, path, to),
      folderPage: rebase(state.folderPage, path, to),
      tabs: rebaseTabs(state.tabs, path, to),
      selectedDir: rebase(state.selectedDir, path, to),
      changes: rebaseRecord(state.changes, path, to),
      fileRevs: rebaseRecord(state.fileRevs, path, to),
      renamingPath: null,
    });
    letSavesGo();
    await useStore.getState().refreshDirs([parentDir(path)]);
    return true;
  } catch (error) {
    const { renameFails } = useStore.getState();
    useStore.setState({ error: String(error), renamingPath: null, renameFails: renameFails + 1 });
    return false;
  } finally {
    letSavesGo();
  }
});

/** Whether something typed or renamed outside the editor has not landed yet. */
export function hasPendingEntry(): boolean {
  return useStore.getState().titleDraft !== null || renaming.size > 0 || hasPendingField();
}

/**
 * Apply what a field still holds, since the window may go before it loses focus:
 * a property value before the text is settled, a title or sidebar name after. A
 * rename that fails holds the window once; the name goes back, so the next try
 * has nothing pending.
 */
async function withPendingFields(
  settleText: () => Promise<boolean>,
  beforeShow?: () => Promise<void>,
): Promise<boolean> {
  const fails = useStore.getState().renameFails;
  for (;;) {
    applyPendingField("text");
    if (!(await settleText())) return false;
    const { titleDraft, editCount, renameNote } = useStore.getState();
    const named = hasPendingEntry();
    if (named) {
      // A timer left by discarded text must not write to the old name.
      stopPendingAutosave();
      applyPendingField("name");
      if (titleDraft) await renameNote(titleDraft.path, titleDraft.name);
      // One started by a field that was left earlier.
      await Promise.all(renaming.values());
    }
    if (useStore.getState().renameFails !== fails) {
      try {
        await beforeShow?.();
      } catch {
        // The window stays either way.
      }
      return false;
    }
    // Typed during the rename: settle that too.
    if (!named || useStore.getState().editCount === editCount) return true;
  }
}

/** The same before the window closes, once a save that is writing has landed. */
export function settleToClose(): Promise<boolean> {
  return withPendingFields(settleTextToClose);
}

async function settleTextToClose(): Promise<boolean> {
  while (saveInFlight) await saveInFlight;
  return !hasUnsaved(useStore.getState().status) || confirmDiscard();
}

/**
 * The same before the app quits, but edits still waiting for autosave are
 * written without asking. It asks only when they cannot be written.
 * `beforeAsk` runs first then, to bring the window on screen.
 */
export function settleToQuit(beforeAsk?: () => Promise<void>): Promise<boolean> {
  return withPendingFields(() => settleTextToQuit(beforeAsk), beforeAsk);
}

async function settleTextToQuit(beforeAsk?: () => Promise<void>): Promise<boolean> {
  for (;;) {
    while (saveInFlight) await saveInFlight;
    const { status, activePath } = useStore.getState();
    if (isSaved(status)) return true;
    const writable = () => activePath !== null && bufferMarkdown() !== null;
    // Typing during the write leaves the note dirty: go round again.
    if (writable() && (await settleEdits())) continue;
    try {
      await beforeAsk?.();
    } catch {
      // The prompt is shown all the same.
    }
    if (!(await confirmDiscard())) return false;
    // "Save" may have been typed over while it wrote. Discarded edits are
    // still marked refused.
    if (useStore.getState().status !== "dirty" || !writable()) return true;
  }
}

/** Write the open note's pending edits. Returns false when they could not be written. */
async function settleEdits(): Promise<boolean> {
  // A save already writing must land before anything reads or replaces the
  // file (Commit, Pull, a note switch).
  while (saveInFlight) await saveInFlight;
  const state = useStore.getState();
  if (!hasUnsaved(state.status)) return true;
  const markdown = bufferMarkdown();
  if (markdown === null) return confirmDiscard();
  await state.save(markdown);
  while (saveInFlight) await saveInFlight;
  return saveLanded();
}

/**
 * Settle the open note's edits before its tab hands the view over. It never
 * asks, except about edits a save has already failed to write: those can only
 * be left by discarding them.
 */
async function leaveTab(): Promise<boolean> {
  const failed = useStore.getState().status === "error" && bufferMarkdown() !== null;
  if (await settleEdits()) return true;
  if (!failed || !(await confirmDiscard())) return false;
  // Discarded: opening the next note must not ask again.
  if (useStore.getState().status === "error") useStore.setState({ status: "idle", error: null });
  return true;
}

/** `dir` and the folders above it that sit in a Place, nearest first. */
function foldersUp(places: string[], dir: string): string[] {
  const out: string[] = [];
  for (let at = dir; placeOf(places, at); at = parentDir(at)) {
    out.push(at);
    if (at === parentDir(at)) break;
  }
  return out;
}

/**
 * The folder to show for a tab: `dir`, or the nearest one above it, or else a
 * Place. One that `listed` holds is taken as there; the rest are asked of the
 * disk.
 */
async function folderThere(dir: string | null, listed: TreeNode[]): Promise<string | null> {
  const { places } = useStore.getState();
  for (const folder of [...(dir ? foldersUp(places, dir) : []), ...places]) {
    const node = findNode(listed, folder);
    if ((node && !node.missing) || (await fs.pathExists(folder))) return folder;
  }
  return null;
}

/** Load what `tab` shows into the view. The tab must already be selected. */
async function showTab(tab: Tab): Promise<void> {
  const { getState } = useStore;
  const ask = ++openAsk;
  if (tab.path) {
    // The view's tab before this switch, to go back to if its edits can't be left.
    const from = getState().tabs.find((t) => t.path && t.path === getState().activePath);
    useStore.setState({ openingPath: tab.path });
    await allowOutside(tab.path);
    const known =
      getState().notes.some((note) => note.path === tab.path) ||
      (await fs.pathExists(tab.path));
    if (ask !== openAsk) return;
    if (known) {
      await getState().openNote(tab.path);
      if (getState().activePath === tab.path) return;
      // openNote took the next ask; any later one is a newer open, which wins.
      if (openAsk > ask + 1) return;
      // Edits typed meanwhile could not be saved: stay on their note.
      const { status } = getState();
      if (status === "dirty" || status === "error") {
        useStore.setState({ openingPath: null, ...(from ? { activeTab: from.id } : {}) });
        return;
      }
    }
  }
  // The note is gone (or the tab never had one): its folder, or the nearest one
  // still there. A note that is there but can't be read keeps its own error.
  const latest = openAsk;
  const gone = tab.path !== null && !(await fs.pathExists(tab.path));
  // A gone note's folder may have gone too before the tree heard of it.
  const folder = tab.path
    ? await folderThere(parentDir(tab.path), [])
    : await folderThere(tab.folder, getState().tree);
  if (openAsk !== latest) return;
  // Said last: it replaces the failed read's own error.
  const say = () => {
    if (!gone) return;
    const name = baseName(tab.path!).replace(/\.(md|markdown)$/i, "");
    useStore.setState({ error: `"${name}" was deleted or moved outside Monocle.` });
  };
  if (folder) {
    await getState().openFolder(folder);
    // Not when unsaved edits kept the view, or a newer open won.
    if (getState().folderPage === folder) say();
    return;
  }
  openAsk++;
  useStore.setState((state) => ({
    openingPath: null,
    activePath: null,
    activeContent: "",
    diskText: "",
    liveText: "",
    loadId: state.loadId + 1,
    status: "idle",
    folderPage: null,
  }));
  say();
}

// Arming the watch one ask at a time, so an older set of Places never lands
// after a newer one.
let watchChain: Promise<void> = Promise.resolve();

/**
 * Make sure every Place is watched. Idempotent: the native side leaves a
 * healthy watch of the same Places alone, and when it replaces one the new
 * watch runs before the old one stops.
 */
function startWatching(roots: string[]): Promise<void> {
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
function applySize(path: string, size: number): void {
  const { tree } = useStore.getState();
  const next = setFileSize(tree, path, size);
  if (next !== tree) {
    quietTree = next;
    useStore.setState({ tree: next });
  }
  if (scanning > 0) deferredSizes.set(path, size);
}

/** We wrote this text: remember it, and show its size. Our writes send no event. */
function wrote(path: string, text: string): void {
  lastSeen.set(path, text);
  applySize(path, utf8Length(text));
}

// Folder reads run one at a time, and so do per-Place rescans: two reads of the
// same folder could land out of order, and the older answer would stay.
let dirsChain: Promise<void> = Promise.resolve();
let rescanChain: Promise<void> = Promise.resolve();

/** Rescan these folders, or wait for the scan that is reading the disk. */
async function rescanDirs(dirs: string[]): Promise<void> {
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

async function allowPlaces(places: string[]): Promise<void> {
  try {
    await fs.setPlaces(places);
  } catch {
    // Not running under Tauri: the preview mock has no native scope.
  }
}

/** A note outside every Place (opened from Finder) is let in on its own. */
async function allowOutside(path: string): Promise<void> {
  if (!placeOf(useStore.getState().places, path)) await fs.allowNote(path);
}

/**
 * What opens to show `path`: every folder from its Place down, and the Place
 * itself if it was folded shut. Remembered for the next launch.
 */
function openTrail(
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

export const useStore = create<State>((set, get) => ({
  places: [],
  favorites: readFavorites(),
  recents: readRecents(),
  collapsedPlaces: new Set<string>(),
  home: null,
  tree: [],
  notes: [],
  fileRevs: {},
  expanded: new Set<string>(),
  selectedDir: null,
  folderPage: null,
  activePath: null,
  activeContent: "",
  loadId: 0,
  editCount: 0,
  status: "idle",
  error: null,
  loading: false,
  openingPath: null,
  showHidden: false,
  // Read once at module load so the column and the tint are right on the very
  // first paint, before init() runs.
  contentWidth: readWidth(CONTENT, browserStorage()),
  sidebarWidth: readWidth(SIDEBAR, browserStorage()),
  rightWidth: readWidth(RIGHT_PANEL, browserStorage()),
  tint: getStoredTint(),
  editorFocusRequest: 0,
  leftOpen: readOpen(LEFT_OPEN_KEY, browserStorage()),
  rightOpen: readOpen(RIGHT_OPEN_KEY, browserStorage()),
  pathBarOpen: readOpen(PATH_BAR_KEY, browserStorage()),
  rightSections: readRightSections(browserStorage()),
  sectionRequest: { id: "outline", n: 0 },
  view: readView(browserStorage()),
  settingsOpen: false,
  settingsSection: "files",
  renamingPath: null,
  titleDraft: null,
  renameFails: 0,
  liveText: "",
  diskText: "",
  changes: {},
  git: null,
  gitDirty: new Set<string>(),
  gitWarning: null,
  gitBusy: null,
  headingRequest: { line: 0, index: 0, n: 0 },
  ...(() => {
    const tab = makeTab();
    return { tabs: [tab], activeTab: tab.id };
  })(),

  newTab: async (view = {}) => {
    if (!(await leaveTab())) return;
    const { folderPage, activePath, places } = get();
    const here = activePath ? parentDir(activePath) : null;
    const tab = makeTab(
      view.path || view.folder
        ? view
        : { folder: folderPage ?? (here && placeOf(places, here) ? here : null) ?? places[0] },
    );
    set({ tabs: [...get().tabs, tab], activeTab: tab.id });
    await showTab(tab);
  },

  selectTab: async (id) => {
    const tab = get().tabs.find((t) => t.id === id);
    if (!tab || id === get().activeTab) return;
    if (!(await leaveTab())) return;
    set({ activeTab: id });
    await showTab(tab);
  },

  cycleTab: async (by) => {
    const { tabs, activeTab } = get();
    const index = tabs.findIndex((t) => t.id === activeTab);
    const next = tabs[(index + by + tabs.length) % tabs.length];
    if (next) await get().selectTab(next.id);
  },

  selectTabAt: async (index) => {
    const { tabs } = get();
    const tab = index >= 8 ? tabs[tabs.length - 1] : tabs[index];
    if (tab) await get().selectTab(tab.id);
  },

  closeTab: async (id = get().activeTab) => {
    const { tabs, activeTab } = get();
    if (tabs.length <= 1) return false;
    const index = tabs.findIndex((t) => t.id === id);
    if (index < 0) return true;
    const rest = tabs.filter((t) => t.id !== id);
    if (id !== activeTab) {
      set({ tabs: rest });
      return true;
    }
    if (!(await leaveTab())) return true;
    // The neighbour on the right takes over, or on the left at the end.
    const next = rest[Math.min(index, rest.length - 1)];
    set({ tabs: rest, activeTab: next.id });
    await showTab(next);
    return true;
  },

  toggleLeft: () => {
    const open = !get().leftOpen;
    storeOpen(LEFT_OPEN_KEY, browserStorage(), open);
    set({ leftOpen: open });
  },

  togglePathBar: () => {
    const open = !get().pathBarOpen;
    storeOpen(PATH_BAR_KEY, browserStorage(), open);
    set({ pathBarOpen: open });
  },

  toggleRight: () => {
    const open = !get().rightOpen;
    storeOpen(RIGHT_OPEN_KEY, browserStorage(), open);
    set({ rightOpen: open });
  },

  toggleSection: (id) => {
    const sections = { ...get().rightSections, [id]: !get().rightSections[id] };
    writeStored(RIGHT_SECTIONS_KEY, JSON.stringify(sections));
    set({ rightSections: sections });
  },

  revealSection: (id) => {
    if (!get().rightSections[id]) get().toggleSection(id);
    if (!get().rightOpen) get().toggleRight();
    set({ sectionRequest: { id, n: get().sectionRequest.n + 1 } });
  },

  setView: (view) => {
    writeStored(VIEW_KEY, view);
    set({ view });
  },

  openSettings: (section) => set({ settingsOpen: true, ...(section && { settingsSection: section }) }),
  closeSettings: () => set({ settingsOpen: false }),

  init: async () => {
    const showHidden = readStored(SHOW_HIDDEN_KEY) === "1";
    // Restored before anything awaits, so a file opened from Finder during
    // startup lands among them rather than being replaced by them.
    const savedTabs = readTabs();
    set({
      showHidden,
      sidebarWidth: readWidth(SIDEBAR, browserStorage()),
      rightWidth: readWidth(RIGHT_PANEL, browserStorage()),
      ...(savedTabs ? { tabs: savedTabs.tabs, activeTab: savedTabs.active } : {}),
    });
    let home: string | null = null;
    try {
      home = await homeDir();
    } catch {
      home = null;
    }
    // Places carry over from the single root folder of earlier versions; the
    // very first launch starts with the home folder.
    const legacy = readStored(LAST_FOLDER_KEY);
    const saved = readList(PLACES_KEY);
    const places = saved ?? (legacy ? [legacy] : home ? [home] : []);
    storeList(PLACES_KEY, places);
    await allowPlaces(places);
    set({
      home,
      places,
      collapsedPlaces: new Set(readList(COLLAPSED_KEY) ?? []),
      expanded: readExpanded(legacy),
      folderPage: null,
    });
    if (places.length === 0) return;
    // refresh() arms the watch before it reads, so nothing changes unseen
    // between the scan and the watch.
    await get().refresh();
    // A note is always open on launch: the one open last time if it is still
    // there, otherwise the first note in the tree. A note opened from Finder
    // while starting up wins over both.
    if (get().activePath) return;
    const restored = get().tabs.find((t) => t.id === get().activeTab);
    if (savedTabs && restored && (restored.path || restored.folder)) {
      if (restored.path) get().expandTo(restored.path);
      await showTab(restored);
      return;
    }
    const last = readStored(LAST_NOTE_KEY);
    if (last) await allowOutside(last);
    const remembered =
      last && (get().notes.some((note) => note.path === last) || (await fs.pathExists(last)))
        ? last
        : null;
    const target = remembered ?? get().notes[0]?.path;
    if (target && !get().activePath) {
      get().expandTo(target);
      await get().openNote(target);
    }
  },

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

  toggleFavorite: (path, kind) => {
    const { favorites } = get();
    const next = favorites.some((f) => f.path === path)
      ? favorites.filter((f) => f.path !== path)
      : [...favorites, { path, kind }];
    storeFavorites(next);
    set({ favorites: next });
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

  // Both controls land here, so the bounds and the stored value stay in one
  // place: the drag handles clamp as they move, the slider clamps on change.
  setContentWidth: (value) => {
    const next = clampWidth(Math.round(value), CONTENT.min, CONTENT.max);
    storeWidth(CONTENT, browserStorage(), next);
    set({ contentWidth: next });
  },

  setSidebarWidth: (value) => {
    const next = clampWidth(Math.round(value), SIDEBAR.min, SIDEBAR.max);
    storeWidth(SIDEBAR, browserStorage(), next);
    set({ sidebarWidth: next });
  },

  setRightWidth: (value) => {
    const next = clampWidth(Math.round(value), RIGHT_PANEL.min, RIGHT_PANEL.max);
    storeWidth(RIGHT_PANEL, browserStorage(), next);
    set({ rightWidth: next });
  },

  setTint: (tint) => {
    storeTint(tint);
    set({ tint });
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



  openNote: async (path) => {
    const toNewTab = takeNewTabFlag();
    // A note shows in one tab at most: two editable views of one file would
    // overwrite each other's saves. Opening it again goes to its tab.
    const other = get().tabs.find((t) => t.path === path && t.id !== get().activeTab);
    if (other) {
      await get().selectTab(other.id);
      return;
    }
    if (toNewTab && path !== get().activePath) {
      await get().newTab({ path });
      return;
    }
    while (saveInFlight) await saveInFlight;
    if (hasUnsaved(get().status) && !(await confirmDiscard())) return;
    const ask = ++openAsk;
    // Edits counted from here on were made while the note was being read.
    const editsBefore = get().editCount;
    const statusBefore = get().status;
    set({ openingPath: path });
    try {
      await allowOutside(path);
      const content = await fs.readNote(path);
      if (ask !== openAsk) return;
      // The wait is visible now, so the open note can be edited during it. A
      // save already writing lands first; edits made since are settled again.
      while (saveInFlight) await saveInFlight;
      if (ask !== openAsk) return;
      const refused = get().status === "error" && statusBefore !== "error";
      if (get().editCount !== editsBefore || refused) {
        // Reopening the open note: what was typed is newer than what was read.
        const same = get().activePath === path;
        // A tab switch saves without asking; the selected tab already says so.
        const switching = get().tabs.some((t) => t.id === get().activeTab && t.path === path);
        const settled =
          !same &&
          (!hasUnsaved(get().status) || (await (switching ? leaveTab() : confirmDiscard())));
        if (!settled) {
          if (ask === openAsk) set({ openingPath: null });
          return;
        }
      }
      if (ask !== openAsk) return;
      // Text we wrote or read last is no newer outside edit: what was typed on
      // top of the one under review stays apart from it.
      const ours = lastSeen.get(path) === content;
      lastSeen.set(path, content);
      const rest = { ...get().changes };
      const notice = rest[path];
      // Otherwise the editor shows what is on disk now, so that is what is
      // reviewed. A change we never saw the "before" of has nothing to review.
      if (notice && (notice.before === null || notice.before === content)) delete rest[path];
      else if (notice) {
        const after = ours ? notice.after : content;
        rest[path] = { before: notice.before, after, at: notice.at };
      }
      set({
        activePath: path,
        activeContent: content,
        diskText: content,
        liveText: content,
        loadId: get().loadId + 1,
        status: "idle",
        error: null,
        ...openTrail(get(), path),
        folderPage: null,
        selectedDir: null,
        changes: rest,
        openingPath: null,
      });
    } catch (error) {
      if (ask === openAsk) set({ error: String(error), openingPath: null });
    }
  },

  openFolder: async (path, reveal = true) => {
    if (takeNewTabFlag()) {
      await get().newTab({ folder: path });
      return;
    }
    while (saveInFlight) await saveInFlight;
    if (hasUnsaved(get().status) && !(await confirmDiscard())) return;
    // Opening a folder is the newest open: a slow note read must not replace it.
    openAsk++;
    set({
      openingPath: null,
      activePath: null,
      activeContent: "",
      diskText: "",
      liveText: "",
      loadId: get().loadId + 1,
      status: "idle",
      folderPage: path,
      selectedDir: path,
      ...(reveal ? openTrail(get(), path) : {}),
    });
  },

  openExternalNote: async (path) => {
    // A note outside every Place opens all the same (the breadcrumb offers to
    // add its folder). One inside a Place that the last scan didn't see opens
    // fine by path, but its folder is rescanned so it shows in the sidebar.
    if (placeOf(get().places, path) && !get().notes.some((note) => note.path === path)) {
      await get().refreshDirs([parentDir(path)]);
    }
    // A file opened from outside gets a tab of its own, so it never replaces
    // what the selected tab shows (an empty tab, at launch, is reused).
    const { tabs, activeTab } = get();
    const current = tabs.find((t) => t.id === activeTab);
    const shown = tabs.find((t) => t.path === path);
    if (shown && shown.id !== activeTab) await get().selectTab(shown.id);
    else if (shown) await get().openNote(path);
    else if (current && (current.path || current.folder)) await get().newTab({ path });
    else await get().openNote(path);
    // Opened from outside the app: the user came here to write in it.
    if (get().activePath === path) get().requestEditorFocus();
  },

  createNote: async (dir) => {
    const { places, selectedDir, folderPage, activePath } = get();
    if (places.length === 0) return;
    while (saveInFlight) await saveInFlight;
    if (hasUnsaved(get().status) && !(await confirmDiscard())) return;
    // Inside the selected folder, or next to the open file, or in the first
    // Place.
    const next = dir ?? folderPage ?? selectedDir ?? (activePath ? parentDir(activePath) : null);
    const target = next && placeOf(places, next) ? next : places[0];
    try {
      const path = await fs.createNoteFile(target);
      lastSeen.set(path, "");
      const { expanded, collapsedPlaces } = openTrail(get(), `${target}/_`);
      await get().refreshDirs([target]);
      openAsk++;
      set({
        openingPath: null,
        activePath: path,
        activeContent: "",
        diskText: "",
        liveText: "",
        loadId: get().loadId + 1,
        status: "idle",
        folderPage: null,
        selectedDir: null,
        expanded,
        collapsedPlaces,
        // The name is the first thing to set, so the row opens for typing.
        renamingPath: path,
      });
    } catch (error) {
      set({ error: String(error) });
    }
  },

  createFolder: async (dir) => {
    const { places, selectedDir, folderPage, activePath } = get();
    if (places.length === 0) return;
    const next = dir ?? folderPage ?? selectedDir ?? (activePath ? parentDir(activePath) : null);
    const target = next && placeOf(places, next) ? next : places[0];
    try {
      const path = await fs.createDirectory(target);
      const { expanded, collapsedPlaces } = openTrail(get(), `${target}/_`);
      set({ expanded, collapsedPlaces });
      await get().refreshDirs([target]);
      set({ renamingPath: path });
    } catch (error) {
      set({ error: String(error) });
    }
  },

  startRename: (path) => set({ renamingPath: path }),

  setTitleDraft: (titleDraft) => set({ titleDraft }),

  renameNote: oncePerPath(async (path, name) => {
    const problem = renameProblem(name, get().showHidden);
    if (problem) {
      set({ error: problem, renamingPath: null, titleDraft: null, renameFails: get().renameFails + 1 });
      return false;
    }
    const letSavesGo = await holdSaves();
    try {
      const newPath = await fs.renameNoteFile(path, name);
      moveFolds(path, newPath);
      const seen = lastSeen.get(path);
      if (seen !== undefined) {
        lastSeen.delete(path);
        lastSeen.set(newPath, seen);
      }
      // Move the row, the open note and the draft in one step, so nothing
      // ever sees the old path gone and the new one not yet there.
      const state = get();
      const tree = renameFileNode(state.tree, path, newPath);
      const favorites = rebaseFavorites(state.favorites, path, newPath);
      set({
        favorites,
        recents: rebaseRecents(state.recents, path, newPath),
        tree,
        notes: fs.listNotes(tree),
        activePath: state.activePath === path ? newPath : state.activePath,
        tabs: rebaseTabs(state.tabs, path, newPath),
        changes: rebaseRecord(state.changes, path, newPath),
        fileRevs: rebaseRecord(state.fileRevs, path, newPath),
        renamingPath: state.renamingPath === path ? null : state.renamingPath,
        titleDraft: null,
      });
      letSavesGo();
      // Then re-read the folder for its order and anything else that moved.
      await get().refreshDirs([parentDir(path)]);
      return true;
    } catch (error) {
      set({ error: String(error), renamingPath: null, titleDraft: null, renameFails: get().renameFails + 1 });
      return false;
    } finally {
      letSavesGo();
    }
  }),

  renameEntry: async (path, name) => {
    const problem = renameProblem(name, get().showHidden);
    if (problem) {
      set({ error: problem, renamingPath: null, renameFails: get().renameFails + 1 });
      return;
    }
    const node = findNode(get().tree, path);
    if (node?.kind !== "dir") {
      await get().renameNote(path, name);
      return;
    }
    await renameFolder(path, name);
  },

  // Everything goes to the system Trash, so nothing is lost for good.
  trashEntry: async (path) => {
    const { places, tree, activePath } = get();
    // A Place's own folder is removed from the sidebar, never trashed from it.
    if (places.includes(path) || !placeOf(places, path)) return;
    // Trashing the open note: stop a pending autosave and settle its edits
    // first, so it cannot be written back after it leaves the tree and the
    // user does not lose unsaved text without being asked.
    if (activePath && isWithin(activePath, path)) {
      stopPendingAutosave();
      while (saveInFlight) await saveInFlight;
      if (hasUnsaved(get().status) && !(await confirmDiscard())) return;
    }
    const node = findNode(tree, path);
    const count = node ? countFiles(node) : 0;
    // A file goes straight away; a folder with files in it asks first.
    if (node?.kind === "dir" && count > 0) {
      const choice = await askModal<"trash">({
        title: "Move to Trash",
        body: `"${noteLabel(path)}" and the ${count} ${
          count === 1 ? "file" : "files"
        } inside it will be moved to the Trash.`,
        actions: [{ value: "trash", label: "Move to Trash", tone: "danger" }],
        dismissLabel: "Cancel",
      });
      if (choice !== "trash") return;
    }
    trashing.add(path);
    try {
      await fs.trashPath(path);
      dropFolds(path);
      const state = get();
      const expanded = new Set([...state.expanded].filter((p) => !isWithin(p, path)));
      storeExpanded(expanded);
      const changes = Object.fromEntries(
        Object.entries(state.changes).filter(([p]) => !isWithin(p, path)),
      );
      const favorites = state.favorites.filter((f) => !isWithin(f.path, path));
      if (favorites.length !== state.favorites.length) storeFavorites(favorites);
      // Other tabs that showed what went now show the folder it was in.
      const parent = placeOf(places, parentDir(path)) ? parentDir(path) : null;
      const tabs = state.tabs.map((t) =>
        t.id !== state.activeTab && (isWithin(t.path, path) || isWithin(t.folder, path))
          ? { ...t, path: null, folder: parent }
          : t,
      );
      const recents = state.recents.filter((p) => !isWithin(p, path));
      if (recents.length !== state.recents.length) storeRecents(recents);
      set({ expanded, changes, favorites, recents, tabs });
      // If what was open went with it, show the parent folder's page.
      const gone = isWithin(state.activePath, path) || isWithin(state.folderPage, path);
      await get().refreshDirs([parentDir(path)]);
      if (gone) {
        set({
          activePath: null,
          activeContent: "",
          diskText: "",
          liveText: "",
          loadId: get().loadId + 1,
          status: "idle",
          folderPage: placeOf(get().places, parentDir(path)) ? parentDir(path) : null,
          selectedDir: null,
        });
      }
    } catch (error) {
      set({ error: String(error) });
    } finally {
      trashing.delete(path);
    }
  },

  markDirty: () =>
    set((state) => ({ status: "dirty", editCount: state.editCount + 1 })),

  requestEditorFocus: () =>
    set((state) => ({ editorFocusRequest: state.editorFocusRequest + 1 })),

  // A note that was not edited is never rewritten: when the text equals what
  // is on disk there is nothing to write. A file that changed outside is never
  // written over: the save stops, the text stays in the editor, and the notice
  // asks which version to keep. Trying again changes nothing until it is answered.
  save: async (markdown) => {
    const { loadId } = get();
    if (fileBusy()) {
      // One write at a time: the next one must know what the last one left, and
      // the name a rename gave the file.
      while (fileBusy()) await fileBusy();
      if (get().loadId !== loadId) return;
      markdown = bufferMarkdown() ?? markdown;
    }
    const { activePath, editCount } = get();
    if (!activePath) return;
    const onDisk = believed();
    if (markdown === onDisk) {
      landedSince = null;
      set({ status: "idle", diskText: onDisk });
      return;
    }
    if (get().changes[activePath]?.gone) {
      set({
        status: "error",
        error:
          "This note was deleted or moved outside Monocle. Choose Revert all in Changes to save it.",
      });
      return;
    }
    set({ status: "saving" });
    const write = (async () => {
      try {
        const found = await fs.ifStillHolds(onDisk, () => fs.writeNote(activePath, markdown));
        const same = get().activePath === activePath && get().loadId === loadId;
        if (typeof found === "string") {
          if (!same) return;
          showOutsideEdit(activePath, found);
          // Typing went on during the write: its own autosave follows.
          if (get().editCount === editCount) set({ status: "error" });
          return;
        }
        wrote(activePath, markdown);
        // The file held what we expected after all: the outside edit was undone.
        if (get().changes[activePath]?.clash) {
          const rest = { ...get().changes };
          delete rest[activePath];
          set({ changes: rest });
        }
        // Apply the result only to the same note at the same edit: typing
        // during the write leaves it dirty, and a note switch keeps its own
        // diskText and status.
        set((state) => ({
          fileRevs: bumpFileRevs(state.fileRevs, [activePath]),
        }));
        const state = get();
        if (state.activePath === activePath && state.editCount === editCount) {
          landedSince = null;
          set({ status: "saved", error: null, diskText: markdown });
        } else if (same) {
          landedSince = { loadId, diskText: state.diskText, text: markdown };
        }
        // Our own saves never reach the watcher, so the tree's dot is asked here.
        if (get().git) void get().refreshGitDirty();
      } catch (error) {
        const state = get();
        if (state.activePath === activePath && state.editCount === editCount) {
          set({ status: "error", error: String(error) });
        }
      }
    })();
    saveInFlight = write;
    try {
      await write;
    } finally {
      if (saveInFlight === write) saveInFlight = null;
    }
  },

  setError: (message) => set({ error: message }),

  setLiveText: (text) => set({ liveText: text }),

  goToHeading: (line, index) =>
    set((state) => ({
      headingRequest: { line, index, n: state.headingRequest.n + 1 },
    })),

  // The watcher reports paths that changed under the root. Our own writes are
  // filtered out before they get here.
  handleFsChange: async (reported) => {
    const open = openNoteUnder(reported);
    const paths = open && !reported.includes(open) ? [...reported, open] : reported;
    // Rescan only the folders holding what changed, and only where the tree
    // shows: dotfile churn in a home folder must not trigger a scan.
    const { places, showHidden } = get();
    const shown = paths.filter((p) => {
      const place = placeOf(places, p);
      return place !== null && isShown(place, p, showHidden);
    });
    if (shown.length === 0) return;
    const changedNotes = shown.filter((p) => /\.(md|markdown)$/i.test(p));
    if (changedNotes.length > 0) {
      set((state) => ({ fileRevs: bumpFileRevs(state.fileRevs, changedNotes) }));
    }
    // A content edit to a note already in the tree does not change the tree:
    // skip rescanning its folder (which for a root note rescans the whole Place).
    const known = new Set(get().notes.map((note) => note.path));
    const toScan: string[] = [];
    for (const path of shown) {
      if (/\.(md|markdown)$/i.test(path)) {
        if (known.has(path)) {
          let exists = false;
          try {
            exists = await fs.pathExists(path);
          } catch {
            exists = false;
          }
          if (exists) continue;
        }
      } else if (!findNode(get().tree, path) && !(await fs.pathExists(path))) {
        // Not a note, not in the tree and gone: a lock folder or a temporary
        // file that came and went. There is nothing to show.
        continue;
      }
      toScan.push(path);
    }
    // While a scan is reading the disk its answer would overwrite this one.
    if (toScan.length > 0) await rescanDirs(dirsToRescan(toScan));
    const notices: Record<string, ChangeNotice> = {};
    // Notes edited back to the text they had before any unreviewed edit.
    const cleared = new Set<string>();
    let reload: { path: string; text: string } | null = null;
    const notes = paths.filter((p) => /\.(md|markdown)$/i.test(p));
    let inGit: boolean[] = notes.map(() => false);
    try {
      const answer = await fs.gitInRepo(notes);
      if (Array.isArray(answer) && answer.length === notes.length) inGit = answer;
    } catch {
      // No git to ask: every note is a plain note.
    }
    const tracked = new Set(notes.filter((_, i) => inGit[i]));
    if (tracked.size > 0) void get().refreshGitDirty();

    for (const path of notes) {
      let text: string;
      try {
        text = await readSettled(path);
      } catch {
        const state = get();
        const ours = [...trashing].some((p) => isWithin(path, p));
        if (path === state.activePath && !ours) {
          // Deleted or moved outside: stop autosave, show the notice, and do
          // not recreate the old path on the next save.
          stopPendingAutosave();
          lastSeen.delete(path);
          const rest = { ...state.changes };
          rest[path] = {
            before: believed(),
            after: "",
            at: Date.now(),
            gone: true,
          };
          // Typing the file never got stays unsaved, so leaving the note asks.
          set({ changes: rest, status: isSaved(state.status) ? state.status : "error" });
        }
        continue;
      }
      // The row's size (the token estimate) follows the text, without a scan.
      applySize(path, utf8Length(text));
      const state = get();
      if (path === state.activePath) {
        const seen = believed();
        const earlier = state.changes[path];
        if (text === seen) {
          // The edit that met unsaved ones was undone, or the deleted note came
          // back as it was: nothing is left to choose.
          if (earlier?.clash || earlier?.gone) cleared.add(path);
          continue;
        }
        const busy = !isSaved(state.status);
        // Git shows a tracked note's changes. A notice is left only when the
        // outside edit meets unsaved edits, so the user picks which wins.
        if (tracked.has(path) && !busy) {
          if (earlier?.clash || earlier?.gone) cleared.add(path);
          reload = { path, text };
          continue;
        }
        // A change still under review keeps its first "before": edits stack
        // into one change from the original text.
        const before = earlier ? earlier.before : seen;
        // With unsaved edits the buffer stays, and the notice offers the choice.
        // A save may have found this edit, and shown it, before the watcher did.
        if (busy) {
          if (!earlier?.clash || earlier.after !== text) {
            notices[path] = clashNotice(before, seen, text);
          }
          continue;
        }
        // Untouched in the editor: show the new text.
        if (before === text) cleared.add(path);
        else notices[path] = { before, after: text, at: Date.now() };
        reload = { path, text };
      } else {
        const seen = lastSeen.get(path) ?? null;
        if (seen === text) continue;
        lastSeen.set(path, text);
        if (tracked.has(path)) continue;
        const earlier = state.changes[path];
        const before = earlier ? earlier.before : seen;
        if (before === text) cleared.add(path);
        else notices[path] = { before, after: text, at: Date.now() };
      }
    }

    if (Object.keys(notices).length === 0 && cleared.size === 0 && !reload) return;
    if (Object.keys(notices).length > 0 || cleared.size > 0) {
      set((state) => {
        const changes = { ...state.changes, ...notices };
        for (const path of cleared) delete changes[path];
        return { changes };
      });
    }
    // Unless another note opened or typing began while the others were read:
    // then the next save finds the edit and asks.
    if (reload && reload.path === get().activePath) {
      if (isSaved(get().status)) {
        lastSeen.set(reload.path, reload.text);
        set({
          activeContent: reload.text,
          diskText: reload.text,
          liveText: reload.text,
          loadId: get().loadId + 1,
        });
      } else {
        const { changes, loadId } = get();
        const notice = changes[reload.path];
        if (notice) set({ changes: { ...changes, [reload.path]: { ...notice, putOff: loadId } } });
      }
    }
    // The edit that stopped a save is gone, so what was typed can be saved.
    const { activePath, status } = get();
    if (activePath && cleared.has(activePath) && status === "error") {
      const buffer = bufferMarkdown();
      if (buffer !== null) await get().save(buffer);
    }
  },

  handleFsGone: async (paths) => {
    // Renamed away and not on disk now. Mostly temporary files, which the tree
    // never held; a folder it did hold (`foo.bak` moved out) is read again.
    const { places, showHidden, tree } = get();
    const held = paths.filter((p) => {
      const place = placeOf(places, p);
      return place !== null && isShown(place, p, showHidden) && findNode(tree, p) !== null;
    });
    if (held.length > 0) await rescanDirs(dirsToRescan(held));
    const open = openNoteUnder(paths);
    if (open) await get().handleFsChange([open]);
  },

  // Accept the outside edit. If the editor never took it because unsaved edits
  // were in the way (`clash`) this loads it, replacing those edits. Otherwise
  // the buffer stays: it holds the edit and what was typed since, or typing put
  // the reload off and the next save finds the edit and asks.
  keepChange: async (path) => {
    while (saveInFlight) await saveInFlight;
    const notice = get().changes[path];
    if (!notice) return;
    const rest = { ...get().changes };
    delete rest[path];
    if (notice.gone) {
      if (path === get().activePath) {
        // Its folder may have gone with it: the nearest one still there.
        const { places, tree } = get();
        const parent = foldersUp(places, parentDir(path)).find(
          (dir) => places.includes(dir) || findNode(tree, dir),
        );
        set({
          changes: rest,
          activePath: null,
          activeContent: "",
          diskText: "",
          liveText: "",
          loadId: get().loadId + 1,
          status: "idle",
          error: null,
          folderPage: parent ?? null,
          selectedDir: null,
        });
      } else set({ changes: rest });
      return;
    }
    if (path === get().activePath && notice.clash) {
      lastSeen.set(path, notice.after);
      set({
        changes: rest,
        activeContent: notice.after,
        diskText: notice.after,
        liveText: notice.after,
        loadId: get().loadId + 1,
        status: "idle",
        error: null,
      });
      return;
    }
    set({ changes: rest });
  },

  // Undo the outside edit: put the earlier text back on disk. What was typed on
  // top of an edit the editor took stays; only the edit is taken out. If the
  // editor never took it, its unsaved edits are saved over it instead.
  // Each write expects the text the user was shown; if the file changed once
  // more, nothing is written and the newer edit is shown.
  revertChange: async (path) => {
    while (fileBusy()) await fileBusy();
    const notice = get().changes[path];
    if (!notice) return;
    const rest = { ...get().changes };
    delete rest[path];
    const state = get();
    try {
      if (notice.gone) {
        const text = notice.before ?? "";
        const { editCount } = state;
        const buffer = path === state.activePath ? bufferMarkdown() : null;
        // What was typed and never saved is what gets written back. The save
        // checks a file that reappeared, and leaves the editor as it is.
        if (buffer !== null && !isSaved(state.status) && buffer !== believed()) {
          set({ changes: rest, error: null });
          await get().save(buffer);
          // The write failed: the choice stays.
          if (get().status === "error" && !get().changes[path]) {
            set({ changes: { ...get().changes, [path]: notice } });
            await writeBackFailed(path, get().error ?? "");
          }
          void rescanDirs([parentDir(path)]);
          return;
        }
        let found: string | null | void;
        try {
          found = await fs.ifStillHolds(text, () => fs.writeNote(path, text));
        } catch (error) {
          await writeBackFailed(path, String(error));
          return;
        }
        if (typeof found === "string") {
          showOutsideEdit(path, found);
          return;
        }
        wrote(path, text);
        // The row went with the file, and our own write is not reported.
        void rescanDirs([parentDir(path)]);
        set((s) => ({ fileRevs: bumpFileRevs(s.fileRevs, [path]) }));
        if (path === state.activePath && get().editCount !== editCount) {
          // Typed during the write: no reload, and that is saved next.
          set({ changes: rest, error: null });
          const typed = bufferMarkdown();
          if (typed !== null) await get().save(typed);
        } else if (path === state.activePath) {
          set({
            changes: rest,
            activeContent: text,
            diskText: text,
            liveText: text,
            loadId: get().loadId + 1,
            status: "idle",
            error: null,
          });
        } else set({ changes: rest });
        return;
      }
      const onTop =
        path === state.activePath && !notice.clash && notice.putOff !== state.loadId;
      if (onTop && notice.before !== null) {
        // Saved, and the file still holds the edit: nothing was typed since.
        const untouched = isSaved(state.status) && believed() === notice.after;
        const buffer = untouched ? notice.after : bufferMarkdown();
        if (buffer !== null) {
          const next = mergeTexts(notice.after, buffer, notice.before);
          if (next === null) {
            set({
              error:
                "You typed in the same lines as the outside edit, so Revert all can't separate them. Edit those lines by hand, or choose Keep all.",
            });
          } else await rewriteOpenNote(path, buffer, next, null);
          return;
        }
      }
      if (path === state.activePath && !tookEdit(notice)) {
        // The user saw this outside version and chose their own over it.
        if (notice.clash) landedSince = null;
        set({ changes: rest, ...(notice.clash ? { diskText: notice.after, error: null } : {}) });
        const buffer = bufferMarkdown();
        if (buffer !== null) await state.save(buffer);
        return;
      }
      if (notice.before === null) {
        set({ changes: rest });
        return;
      }
      const { before, after } = notice;
      const found = await fs.ifStillHolds(after, () => fs.writeNote(path, before));
      if (typeof found === "string") {
        showOutsideEdit(path, found);
        return;
      }
      wrote(path, before);
      set((state) => ({ fileRevs: bumpFileRevs(state.fileRevs, [path]) }));
      if (path === state.activePath) {
        set({
          changes: rest,
          activeContent: notice.before,
          diskText: notice.before,
          liveText: notice.before,
          loadId: get().loadId + 1,
          status: "idle",
        });
      } else {
        set({ changes: rest });
      }
    } catch (error) {
      set({ error: String(error) });
    }
  },

  // One hunk at a time works only when the editor shows the outside version and
  // nothing was typed since: otherwise there is no single text to apply it to.
  keepHunk: (path, index) => {
    const state = get();
    const notice = state.changes[path];
    if (!notice || notice.before === null || notice.gone) return;
    if (path === state.activePath && !(tookEdit(notice) && isSaved(state.status))) return;
    const before = mergeHunks(notice.before, notice.after, (i) =>
      i === index ? "after" : "before",
    );
    const rest = { ...state.changes };
    if (before === notice.after) delete rest[path];
    else rest[path] = { ...notice, before };
    set({ changes: rest });
  },

  revertHunk: async (path, index) => {
    while (fileBusy()) await fileBusy();
    const state = get();
    const notice = state.changes[path];
    if (!notice || notice.before === null || notice.gone) return;
    if (path === state.activePath && !(tookEdit(notice) && isSaved(state.status))) return;
    const after = mergeHunks(notice.before, notice.after, (i) =>
      i === index ? "before" : "after",
    );
    if (path === state.activePath) {
      const left = after === notice.before ? null : { ...notice, after };
      await rewriteOpenNote(path, notice.after, after, left);
      return;
    }
    try {
      const found = await fs.ifStillHolds(notice.after, () => fs.writeNote(path, after));
      if (typeof found === "string") {
        showOutsideEdit(path, found);
        return;
      }
      wrote(path, after);
      set((state) => ({ fileRevs: bumpFileRevs(state.fileRevs, [path]) }));
      const rest = { ...get().changes };
      if (after === notice.before) delete rest[path];
      else rest[path] = { ...notice, after };
      if (path === get().activePath) {
        set({
          changes: rest,
          activeContent: after,
          diskText: after,
          liveText: after,
          loadId: get().loadId + 1,
          status: "idle",
        });
      } else {
        set({ changes: rest });
      }
    } catch (error) {
      set({ error: String(error) });
    }
  },

  refreshGitDirty: async () => {
    // One ask at a time; asks that arrive meanwhile fold into one more.
    if (dirtyRun) {
      dirtyAgain = true;
      return dirtyRun;
    }
    dirtyRun = (async () => {
      do {
        dirtyAgain = false;
        const { places, tree } = get();
        const folders = [...places, ...repoFolders(tree)];
        let found: string[] = [];
        let problem: unknown = null;
        try {
          const answer = await fs.gitDirty(folders);
          found = answer?.notes ?? [];
          problem = answer?.problem ?? null;
        } catch (error) {
          problem = error;
        }
        if (problem) {
          // One unreadable repository is surfaced; the others keep their dots.
          const host = get().git?.host ?? null;
          set({ gitWarning: { kind: "action", text: gitWarning("status", problem, host) } });
        }
        const now = get().gitDirty;
        const same = found.length === now.size && found.every((p) => now.has(p));
        if (!same) set({ gitDirty: new Set(found) });
      } while (dirtyAgain);
    })();
    try {
      await dirtyRun;
    } finally {
      dirtyRun = null;
    }
  },

  refreshGit: async () => {
    const ask = ++gitAsk;
    const path = get().activePath;
    if (!path) {
      if (get().git) set({ git: null });
      return;
    }
    let git: GitNote | null = null;
    let missing = false;
    let problem = "";
    try {
      git = await fs.gitNote(path);
    } catch (error) {
      // No git to ask, or no answer in time: treat it as a plain note and say so.
      missing = String(error).includes(GIT_MISSING);
      if (!missing) problem = gitWarning("status", error);
    }
    // A newer ask or another note supersedes this answer.
    if (ask !== gitAsk || get().activePath !== path) return;
    const warning = get().gitWarning;
    if (missing) set({ git, gitWarning: { kind: "missing", text: MISSING_SENTENCE } });
    else if (problem) set({ git, gitWarning: { kind: "action", text: problem } });
    else if (warning?.kind === "missing") set({ git, gitWarning: null });
    else set({ git });
    if (git) fetchSoon(git);
  },

  handleGitChange: async (roots) => {
    // A repository made in a listed folder (`git init`, a clone): the tree
    // learns it only from a scan, and `.git` is never scanned, so the folder
    // is marked here. No scan is needed for it; a Place is always asked about.
    let marked = get().tree;
    for (const root of roots) marked = markRepo(marked, root);
    if (marked !== get().tree) {
      quietTree = marked;
      set({ tree: marked });
    }
    const { git } = get();
    if (git) {
      let matches = roots.includes(git.root);
      if (!matches) {
        const root = await canonicalRoot(git.root);
        matches = (await Promise.all(roots.map(canonicalRoot))).includes(root);
      }
      if (matches) await get().refreshGit();
    }
    await get().refreshGitDirty();
  },

  commitNote: async (message) => {
    const { activePath, git } = get();
    if (!activePath || !git || get().gitBusy) return false;
    if (!message.trim()) return false;
    set({ gitBusy: "commit" });
    try {
      // Commit what the user sees: unsaved edits are saved first.
      if (!(await settleEdits())) return false;
      await fs.gitCommit(activePath, message);
      set({ gitWarning: null });
      await get().refreshGit();
      void get().refreshGitDirty();
      return true;
    } catch (error) {
      gitFailed("commit", error);
      return false;
    } finally {
      set({ gitBusy: null });
    }
  },

  discardNote: async () => {
    const { activePath, git } = get();
    if (!activePath || !git || git.head === null || get().gitBusy) return;
    const choice = await askModal<"discard">({
      title: "Discard changes",
      body: `Put "${noteLabel(activePath)}" back to its last commit? Every change since then is lost.`,
      actions: [{ value: "discard", label: "Discard changes", tone: "danger" }],
      dismissLabel: "Cancel",
    });
    if (choice !== "discard") return;
    set({ gitBusy: "discard" });
    try {
      await fs.gitDiscard(activePath);
      set((state) => ({
        gitWarning: null,
        fileRevs: bumpFileRevs(state.fileRevs, [activePath]),
      }));
      void get().refreshGitDirty();
      const text = await fs.readNote(activePath);
      wrote(activePath, text);
      const rest = { ...get().changes };
      delete rest[activePath];
      if (get().activePath === activePath) {
        set({
          changes: rest,
          activeContent: text,
          diskText: text,
          liveText: text,
          loadId: get().loadId + 1,
          status: "idle",
        });
      }
      await get().refreshGit();
    } catch (error) {
      gitFailed("discard", error);
    } finally {
      set({ gitBusy: null });
    }
  },

  // One hunk works only on what is saved: with unsaved edits in the way there
  // is no single text to apply it to.
  discardGitHunk: async (index) => {
    const { activePath, git, diskText, status } = get();
    if (!activePath || !git || git.head === null || get().gitBusy) return;
    if (!isSaved(status)) return;
    const text = mergeHunks(git.head, diskText, (i) => (i === index ? "before" : "after"));
    try {
      const found = await fs.ifStillHolds(diskText, () => fs.writeNote(activePath, text));
      if (typeof found === "string") {
        // Git's changes show the newer text; the user picks a hunk again.
        showOutsideEdit(activePath, found, true);
        return;
      }
      wrote(activePath, text);
      void get().refreshGitDirty();
      set((state) => ({
        activeContent: text,
        diskText: text,
        liveText: text,
        loadId: get().loadId + 1,
        status: "idle",
        fileRevs: bumpFileRevs(state.fileRevs, [activePath]),
      }));
    } catch (error) {
      set({ error: String(error) });
    }
  },

  pushNote: async () => {
    const { activePath, git } = get();
    if (!activePath || !git || get().gitBusy) return;
    set({ gitBusy: "push" });
    try {
      await fs.gitPush(activePath);
      set({ gitWarning: null });
      await get().refreshGit();
    } catch (error) {
      gitFailed("push", error);
      // Turned down because the remote moved on: fetch now, so Pull shows it.
      fetchSoon(git, true);
    } finally {
      set({ gitBusy: null });
    }
  },

  pullNote: async () => {
    const { activePath, git } = get();
    if (!activePath || !git || get().gitBusy) return;
    set({ gitBusy: "pull" });
    try {
      // Unsaved edits are saved first, so git sees them and never overwrites them.
      if (!(await settleEdits())) return;
      await fs.gitPull(activePath);
      lastFetch.set(git.root, Date.now());
      set({ gitWarning: null });
      let text: string | null = null;
      try {
        text = await fs.readNote(activePath);
      } catch {
        // The pull deleted or renamed the open note. That is a deleted file,
        // not a failed pull: close the note and show its folder.
        lastSeen.delete(activePath);
        const parent = parentDir(activePath);
        set((state) => {
          const rest = { ...state.changes };
          delete rest[activePath];
          return {
            changes: rest,
            activePath: null,
            activeContent: "",
            diskText: "",
            liveText: "",
            loadId: state.loadId + 1,
            status: "idle",
            folderPage: placeOf(state.places, parent) ? parent : null,
            selectedDir: null,
          };
        });
      }
      if (text !== null) {
        wrote(activePath, text);
        const rest = { ...get().changes };
        if (rest[activePath]?.clash) delete rest[activePath];
        set((state) => ({
          changes: rest,
          fileRevs: bumpFileRevs(state.fileRevs, [activePath]),
        }));
        if (get().activePath === activePath && text !== get().diskText) {
          set({
            activeContent: text,
            diskText: text,
            liveText: text,
            loadId: get().loadId + 1,
            status: "idle",
          });
        }
      }
      await get().refreshGit();
      void get().refreshGitDirty();
    } catch (error) {
      gitFailed("pull", error);
    } finally {
      set({ gitBusy: null });
    }
  },
}));

// Git follows the open note: a new note, or none, asks again.
useStore.subscribe((state, prev) => {
  if (state.activePath === prev.activePath) return;
  // Another note starts with no warning: git is asked afresh for it.
  if (state.git && state.git.path !== state.activePath) useStore.setState({ git: null });
  if (state.gitWarning) useStore.setState({ gitWarning: null });
  void useStore.getState().refreshGit();
});

// Remember the open note across launches. Opening a folder page or trashing the
// note keeps the last one; launch checks it still exists before reopening it.
useStore.subscribe((state, prev) => {
  if (state.activePath && state.activePath !== prev.activePath) {
    writeStored(LAST_NOTE_KEY, state.activePath);
    const recents = pushRecent(state.recents, state.activePath);
    storeRecents(recents);
    useStore.setState({ recents });
  }
});

// The selected tab follows the view: whatever opens, renames or trashes the
// open note or folder page updates it here. A tab switch is skipped: the load
// that follows it is what the new tab shows.
useStore.subscribe((state, prev) => {
  if (state.activeTab !== prev.activeTab) return;
  if (state.activePath === prev.activePath && state.folderPage === prev.folderPage) return;
  const path = state.activePath;
  const folder = path ? null : state.folderPage;
  const tab = state.tabs.find((t) => t.id === state.activeTab);
  if (!tab || (tab.path === path && tab.folder === folder)) return;
  useStore.setState({
    tabs: state.tabs.map((t) => (t.id === state.activeTab ? { ...t, path, folder } : t)),
  });
});

useStore.subscribe((state, prev) => {
  if (state.tabs !== prev.tabs || state.activeTab !== prev.activeTab) {
    storeTabs(state.tabs, state.activeTab);
  }
});

// The tree is rescanned whenever files change on disk (an agent's edit among
// them), so each new tree asks git which notes are uncommitted.
useStore.subscribe((state, prev) => {
  if (state.tree !== prev.tree && state.tree !== quietTree) {
    void useStore.getState().refreshGitDirty();
  }
});
