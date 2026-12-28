import type { StoreApi } from "zustand";
import type {
  ChangeNotice,
  GitNote,
  NoteFile,
  RightSection,
  SaveStatus,
  TreeNode,
  ViewMode,
} from "../types";
import type { Tint } from "../lib/tint";

/** The store's shape, and the types that go with it. */

/** A starred note or folder. Folders open their folder page. */
export type Favorite = { path: string; kind: "note" | "folder" };

/**
 * A tab is a view: it shows one note or one folder page (or nothing, when
 * there are no Places). Clicking in the tree changes what the selected tab
 * shows. Only the selected tab is loaded; the others hold just what to show.
 */
export type Tab = { id: number; path: string | null; folder: string | null };

export type SettingsSection = "files" | "appearance" | "shortcuts" | "about";

type HeadingRequest = { line: number; index: number; n: number };

export type State = {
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

/** The `set` and `get` the action groups are built with. */
export type SetState = StoreApi<State>["setState"];
export type GetState = StoreApi<State>["getState"];
