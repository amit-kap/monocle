import type { SaveStatus } from "../types";
import * as fs from "../lib/fs";
import { applyPendingField, hasPendingField } from "../lib/pendingFields";
import { bufferMarkdown, stopPendingAutosave } from "../lib/editorBuffer";
import { countFiles, findNode, parentDir, placeOf, renameFileNode } from "../lib/treeView";
import { dropFolds, moveFolds } from "../lib/folds";
import { DISMISS, askModal, askUnsavedChanges } from "./useModalPrompt";
import type { State, SetState, GetState } from "./state";
import {
  PLACES_KEY,
  COLLAPSED_KEY,
  storeRecents,
  storeFavorites,
  storeList,
  storeExpanded,
} from "./persisted";
import {
  rebaseTabs,
  bumpFileRevs,
  rebase,
  rebaseRecord,
  rebaseFavorites,
  rebaseRecents,
  isWithin,
  noteLabel,
} from "./rebase";
import { rebaseLastSeen, lastSeen, believed, wrote, setLanded, loadText } from "./openText";
import { showGone, showOutsideEdit } from "./outsideEdits";
import { startWatching, allowPlaces } from "./treeScan";
import { useStore } from "./useStore";

/** Writing, renaming and trashing files, and settling edits before the view moves on. */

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

/** Whether the file holds everything typed: nothing waits, is being written or was refused. */
export function isSaved(status: SaveStatus): boolean {
  return status === "idle" || status === "saved";
}

/** Edits that no save is writing: typed since, or refused by the last save. */
export function hasUnsaved(status: SaveStatus): boolean {
  return status === "dirty" || status === "error";
}

// What Monocle is moving to the Trash now. The watcher may report it before the
// command answers, and that is not a deletion made outside. Each holds until the
// open note is settled: a save of a note in it waits, or it would make the file again.
const trashing = new Map<string, Promise<void>>();

/** The move to the Trash that takes `path` with it, if one is running. */
export function trashingNow(path: string | null): Promise<void> | null {
  for (const [gone, moving] of trashing) if (isWithin(path, gone)) return moving;
  return null;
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
export async function readSettled(path: string): Promise<string> {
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
 * Settle unsaved edits before replacing or closing the open note. Returns
 * whether the caller may proceed. Choosing "save" saves the editor's buffer, and
 * a failed save holds the note open rather than dropping the edits.
 */
export async function confirmDiscard(): Promise<boolean> {
  const state = useStore.getState();
  const choice = await askUnsavedChanges(noteLabel(state.activePath));
  if (choice === DISMISS) return false;
  if (choice === "discard") return true;
  do {
    const markdown = bufferMarkdown();
    // No editor mounted means nothing can write the buffer: keep the note.
    if (markdown === null) return false;
    await state.save(markdown);
    // Typed during the write: save that too.
  } while (useStore.getState().status === "dirty" && useStore.getState().activePath);
  return saveLanded();
}

/** The save currently writing, if any, so callers can wait for it. */
let saveInFlight: Promise<void> | null = null;

/** The rename of a note or folder now running, if any. */
let renameInFlight: Promise<void> | null = null;

/** Whatever is writing or moving a file now. A save and a rename each wait for it. */
export const fileBusy = () => saveInFlight ?? renameInFlight;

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
export async function settleEdits(): Promise<boolean> {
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
export async function leaveTab(): Promise<boolean> {
  const failed = useStore.getState().status === "error" && bufferMarkdown() !== null;
  if (await settleEdits()) return true;
  if (!failed || !(await confirmDiscard())) return false;
  // Discarded: opening the next note must not ask again.
  if (useStore.getState().status === "error") useStore.setState({ status: "idle", error: null });
  return true;
}

/** The save writing now, or null. Synchronous, so a wait on it costs no tick. */
export function savingNow(): Promise<void> | null {
  return saveInFlight;
}

/** `write` is the save writing now: the next ones, and renames, wait for it. */
export function setSaving(write: Promise<void>): void {
  saveInFlight = write;
}

/** `write` landed; a later save is left in place. */
export function clearSaving(write: Promise<void>): void {
  if (saveInFlight === write) saveInFlight = null;
}

export function savingActions(
  set: SetState,
  get: GetState,
): Pick<
  State,
  | "renameNote"
  | "renameEntry"
  | "trashEntry"
  | "markDirty"
  | "save"
> {
  return {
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
      const settled = get();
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
      let letSavesGo = () => {};
      const moving = new Promise<void>((resolve) => {
        letSavesGo = resolve;
      });
      trashing.set(path, moving);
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
        await get().refreshDirs([parentDir(path)]);
        // If what is open went with it, show the parent folder's page. Typing made
        // since its edits were settled keeps the note open, and the notice asks.
        const now = get();
        const typed =
          !isSaved(now.status) &&
          (now.activePath !== settled.activePath || now.editCount !== settled.editCount);
        if (isWithin(now.activePath, path) && typed) showGone(now.activePath!);
        else if (isWithin(now.activePath, path) || isWithin(now.folderPage, path)) {
          set({
            activePath: null,
            ...loadText("", now.loadId),
            status: "idle",
            folderPage: placeOf(now.places, parentDir(path)) ? parentDir(path) : null,
            selectedDir: null,
          });
        }
      } catch (error) {
        set({ error: String(error) });
      } finally {
        if (trashing.get(path) === moving) trashing.delete(path);
        letSavesGo();
      }
    },

    markDirty: () =>
      set((state) => ({ status: "dirty", editCount: state.editCount + 1 })),

    // A note that was not edited is never rewritten: when the text equals what
    // is on disk there is nothing to write. A file that changed outside is never
    // written over: the save stops, the text stays in the editor, and the notice
    // asks which version to keep. Trying again changes nothing until it is answered.
    save: async (markdown) => {
      const { loadId } = get();
      const moving = trashingNow(get().activePath);
      if (moving || fileBusy()) {
        // One write at a time: the next one must know what the last one left, and
        // the name a rename gave the file, or that it went to the Trash.
        if (moving) await moving;
        while (fileBusy()) await fileBusy();
        if (get().loadId !== loadId) return;
        markdown = bufferMarkdown() ?? markdown;
      }
      const { activePath, editCount } = get();
      if (!activePath) return;
      const onDisk = believed();
      if (markdown === onDisk) {
        setLanded(null);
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
            setLanded(null);
            set({ status: "saved", error: null, diskText: markdown });
          } else if (same) {
            setLanded({ loadId, diskText: state.diskText, text: markdown });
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
  };
}
