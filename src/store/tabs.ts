import type { TreeNode } from "../types";
import * as fs from "../lib/fs";
import { stripNoteExt } from "../lib/noteName";
import { baseName, findNode, parentDir, placeOf } from "../lib/treeView";
import type { Tab, State, SetState, GetState } from "./state";
import { makeTab } from "./persisted";
import { foldersUp } from "./rebase";
import { lastSeen, loadText } from "./openText";
import { hasUnsaved, confirmDiscard, leaveTab, savingNow } from "./saving";
import { allowOutside, openTrail } from "./treeScan";
import { useStore } from "./useStore";

/** Tabs, and opening notes and folders in them. */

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

// Which note open is the latest. The newest wins: an older, slower read that
// lands later changes nothing and does not clear a newer open's spinner.
let openAsk = 0;

// One new note at a time: two made at once would pick the same free name, and the
// second would empty what the first already holds.
let lastMade: Promise<unknown> = Promise.resolve();

function makeNoteFile(folder: string): Promise<string> {
  const made = lastMade.then(() => fs.createNoteFile(folder));
  lastMade = made.catch(() => {});
  return made;
}

/**
 * Save what was typed in the open note since `edits`, when it was last settled.
 * Returns whether the view may move on. `discarded` edits were left unsaved then,
 * so typing on top of them asks again.
 */
async function settleTypedSince(edits: number, discarded: boolean): Promise<boolean> {
  const { getState } = useStore;
  for (;;) {
    while (savingNow()) await savingNow();
    const { editCount, status } = getState();
    if (editCount === edits || !hasUnsaved(status)) return true;
    edits = editCount;
    if (!(await (discarded ? confirmDiscard() : leaveTab()))) return false;
  }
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
export async function showTab(tab: Tab): Promise<void> {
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
    const name = stripNoteExt(baseName(tab.path!));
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
    ...loadText("", state.loadId),
    status: "idle",
    folderPage: null,
  }));
  say();
}

export function tabActions(
  set: SetState,
  get: GetState,
): Pick<
  State,
  | "newTab"
  | "selectTab"
  | "cycleTab"
  | "selectTabAt"
  | "closeTab"
  | "openNote"
  | "openFolder"
  | "openExternalNote"
  | "createNote"
  | "createFolder"
> {
  return {
    newTab: async (view = {}) => {
      if (!(await leaveTab())) return;
      // Another click opened it while this one waited for a save.
      const shown = view.path ? get().tabs.find((t) => t.path === view.path) : undefined;
      if (shown) return get().selectTab(shown.id);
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
      const find = () => get().tabs.find((t) => t.id === id);
      if (!find() || id === get().activeTab) return;
      if (!(await leaveTab())) return;
      // It may have closed, or its note been renamed, during the save.
      const tab = find();
      if (!tab) return;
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
      while (savingNow()) await savingNow();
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
        while (savingNow()) await savingNow();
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
          ...loadText(content, get().loadId),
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
      while (savingNow()) await savingNow();
      if (hasUnsaved(get().status) && !(await confirmDiscard())) return;
      // Opening a folder is the newest open: a slow note read must not replace it.
      openAsk++;
      set({
        openingPath: null,
        activePath: null,
        ...loadText("", get().loadId),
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
      while (savingNow()) await savingNow();
      if (hasUnsaved(get().status) && !(await confirmDiscard())) return;
      const { editCount, status } = get();
      // Inside the selected folder, or next to the open file, or in the first
      // Place.
      const next = dir ?? folderPage ?? selectedDir ?? (activePath ? parentDir(activePath) : null);
      const target = next && placeOf(places, next) ? next : places[0];
      try {
        const path = await makeNoteFile(target);
        lastSeen.set(path, "");
        await get().refreshDirs([target]);
        // Typed while the file was made. If that can't be saved, stay on it: the
        // new note is in the sidebar.
        if (!(await settleTypedSince(editCount, hasUnsaved(status)))) return;
        const { expanded, collapsedPlaces } = openTrail(get(), `${target}/_`);
        openAsk++;
        set({
          openingPath: null,
          activePath: path,
          ...loadText("", get().loadId),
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
  };
}
