import type { ChangeNotice } from "../types";
import * as fs from "../lib/fs";
import { isNote } from "../lib/noteName";
import { bufferMarkdown, stopPendingAutosave } from "../lib/editorBuffer";
import { mergeHunks, mergeTexts } from "../lib/diff";
import {
  dirsToRescan,
  findNode,
  isShown,
  parentDir,
  placeOf,
  trailTo,
  utf8Length,
} from "../lib/treeView";
import type { State, SetState, GetState } from "./state";
import { bumpFileRevs, isWithin, noteLabel, foldersUp } from "./rebase";
import { lastSeen, believed, wrote, setLanded, loadText } from "./openText";
import {
  isSaved,
  trashing,
  readSettled,
  fileBusy,
  savingNow,
  setSaving,
  clearSaving,
} from "./saving";
import { applySize, rescanDirs } from "./treeScan";
import { useStore } from "./useStore";

/** Changes made outside Monocle: showing them, keeping them and reverting them. */

/** Whether the editor shows this outside edit to the open note. */
function tookEdit(notice: ChangeNotice): boolean {
  return !notice.clash && useStore.getState().diskText === notice.after;
}

/**
 * The open note when one of these paths is a folder above it. A folder moved
 * away, or put back, is reported alone, without the notes in it.
 */
function openNoteUnder(paths: string[]): string | null {
  const { activePath } = useStore.getState();
  return paths.some((p) => p !== activePath && isWithin(activePath, p)) ? activePath : null;
}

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

/**
 * A write found `text` in the file where we expected something else, and wrote
 * nothing: show that outside edit. Unsaved edits stay in the editor and the
 * notice offers the choice; otherwise the editor takes the new text. `tracked`
 * notes show it in git's changes instead, unless there is a choice to make.
 */
export function showOutsideEdit(path: string, text: string, tracked = false): void {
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
          ...loadText(text, state.loadId),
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
        ...loadText(next, loadId),
        status: "idle",
        error: null,
      });
    } catch (error) {
      setState({ error: String(error) });
    }
  })();
  setSaving(write);
  try {
    await write;
  } finally {
    clearSaving(write);
  }
}

/**
 * An outside edit that met unsaved edits. It keeps the first "before", unless
 * the edit put that very text back: then what it changed is what we last saw.
 */
function clashNotice(before: string | null, seen: string | null, after: string): ChangeNotice {
  return { before: before === after ? seen : before, after, at: Date.now(), clash: true };
}

export function outsideEditActions(
  set: SetState,
  get: GetState,
): Pick<
  State,
  | "handleFsChange"
  | "handleFsGone"
  | "keepChange"
  | "revertChange"
  | "keepHunk"
  | "revertHunk"
> {
  return {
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
      const changedNotes = shown.filter(isNote);
      if (changedNotes.length > 0) {
        set((state) => ({ fileRevs: bumpFileRevs(state.fileRevs, changedNotes) }));
      }
      // A content edit to a note already in the tree does not change the tree:
      // skip rescanning its folder (which for a root note rescans the whole Place).
      const known = new Set(get().notes.map((note) => note.path));
      const toScan: string[] = [];
      for (const path of shown) {
        if (isNote(path)) {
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
      const notes = paths.filter(isNote);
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
            ...loadText(reload.text, get().loadId),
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
      while (savingNow()) await savingNow();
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
            ...loadText("", get().loadId),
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
          ...loadText(notice.after, get().loadId),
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
              ...loadText(text, get().loadId),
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
          if (notice.clash) setLanded(null);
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
            ...loadText(notice.before, get().loadId),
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
            ...loadText(after, get().loadId),
            status: "idle",
          });
        } else {
          set({ changes: rest });
        }
      } catch (error) {
        set({ error: String(error) });
      }
    },
  };
}
