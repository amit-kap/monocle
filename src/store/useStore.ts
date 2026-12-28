import { create } from "zustand";
import { homeDir } from "@tauri-apps/api/path";
import * as fs from "../lib/fs";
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
import { getStoredTint, storeTint } from "../lib/tint";
import { browserStorage } from "../lib/storage";
import type { State } from "./state";
import {
  LAST_FOLDER_KEY,
  SHOW_HIDDEN_KEY,
  PLACES_KEY,
  COLLAPSED_KEY,
  VIEW_KEY,
  readStored,
  writeStored,
  readRecents,
  storeRecents,
  pushRecent,
  readFavorites,
  storeFavorites,
  LAST_NOTE_KEY,
  makeTab,
  readTabs,
  storeTabs,
  readView,
  readList,
  storeList,
  readExpanded,
} from "./persisted";
import { oneTabPerNote } from "./rebase";
import { savingActions } from "./saving";
import { outsideEditActions } from "./outsideEdits";
import { allowPlaces, allowOutside, quietTreeNow, treeActions } from "./treeScan";
import { showTab, tabActions } from "./tabs";
import { gitActions } from "./git";

export { RECENTS_CAP, RECENTS_SHOWN, pushRecent } from "./persisted";
export { isSaved, hasPendingEntry, settleToClose, settleToQuit } from "./saving";
export { openNextInNewTab } from "./tabs";
export type { Favorite, SettingsSection, Tab } from "./state";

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

  toggleFavorite: (path, kind) => {
    const { favorites } = get();
    const next = favorites.some((f) => f.path === path)
      ? favorites.filter((f) => f.path !== path)
      : [...favorites, { path, kind }];
    storeFavorites(next);
    set({ favorites: next });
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

  startRename: (path) => set({ renamingPath: path }),

  setTitleDraft: (titleDraft) => set({ titleDraft }),

  requestEditorFocus: () =>
    set((state) => ({ editorFocusRequest: state.editorFocusRequest + 1 })),

  setError: (message) => set({ error: message }),

  setLiveText: (text) => set({ liveText: text }),

  goToHeading: (line, index) =>
    set((state) => ({
      headingRequest: { line, index, n: state.headingRequest.n + 1 },
    })),

  ...tabActions(set, get),
  ...treeActions(set, get),
  ...savingActions(set, get),
  ...outsideEditActions(set, get),
  ...gitActions(set, get),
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

// Two tabs on one note would hand over to each other without end, so whatever
// put it in a second one (a rename to the name of a deleted note, an open that
// waited for a save) drops the other. After `storeTabs`, so this is stored last.
useStore.subscribe((state, prev) => {
  if (state.tabs === prev.tabs) return;
  const { tabs, activeTab } = useStore.getState();
  const kept = oneTabPerNote(tabs, activeTab);
  if (kept !== tabs) useStore.setState({ tabs: kept });
});

// The tree is rescanned whenever files change on disk (an agent's edit among
// them), so each new tree asks git which notes are uncommitted.
useStore.subscribe((state, prev) => {
  if (state.tree !== prev.tree && state.tree !== quietTreeNow()) {
    void useStore.getState().refreshGitDirty();
  }
});
