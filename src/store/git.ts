import * as pathApi from "@tauri-apps/api/path";
import type { GitNote, TreeNode } from "../types";
import * as fs from "../lib/fs";
import { mergeHunks } from "../lib/diff";
import { GIT_MISSING, MISSING_SENTENCE, gitWarning, type GitAction } from "../lib/gitWarning";
import { parentDir, markRepo, placeOf, utf8Length } from "../lib/treeView";
import { askModal } from "./useModalPrompt";
import type { State, SetState, GetState } from "./state";
import { bumpFileRevs, noteLabel } from "./rebase";
import { believed, lastSeen, wrote, loadText } from "./openText";
import { isSaved, readSettled, settleEdits } from "./saving";
import { showGone, showOutsideEdit } from "./outsideEdits";
import { applySize, setQuietTree } from "./treeScan";
import { useStore } from "./useStore";

/** The git actions, and the refreshes that ask git what changed. */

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

export function gitActions(
  set: SetState,
  get: GetState,
): Pick<
  State,
  | "refreshGitDirty"
  | "refreshGit"
  | "handleGitChange"
  | "commitNote"
  | "discardNote"
  | "discardGitHunk"
  | "pushNote"
  | "pullNote"
> {
  return {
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
        setQuietTree(marked);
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
            ...loadText(text, get().loadId),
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
          ...loadText(text, get().loadId),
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
          text = await readSettled(activePath);
        } catch {
          // The pull deleted or renamed the note. That is a deleted file, not a
          // failed pull: close the note and show its folder. Typing made during
          // the pull keeps it open, and another note opened since stays.
          const open = get().activePath === activePath;
          if (open && !isSaved(get().status)) showGone(activePath);
          else {
            lastSeen.delete(activePath);
            const parent = parentDir(activePath);
            set((state) => {
              const rest = { ...state.changes };
              delete rest[activePath];
              if (!open) return { changes: rest };
              return {
                changes: rest,
                activePath: null,
                ...loadText("", state.loadId),
                status: "idle",
                folderPage: placeOf(state.places, parent) ? parent : null,
                selectedDir: null,
              };
            });
          }
        }
        if (text !== null) {
          set((state) => ({ fileRevs: bumpFileRevs(state.fileRevs, [activePath]) }));
          if (get().activePath === activePath && !isSaved(get().status)) {
            // Typed during the pull: the typing stays, and when the pull changed
            // the note too, the notice asks which to keep.
            applySize(activePath, utf8Length(text));
            if (text !== believed()) showOutsideEdit(activePath, text, true);
          } else {
            wrote(activePath, text);
            const rest = { ...get().changes };
            if (rest[activePath]?.clash) delete rest[activePath];
            set({ changes: rest });
            if (get().activePath === activePath && text !== get().diskText) {
              set({
                ...loadText(text, get().loadId),
                status: "idle",
              });
            }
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
  };
}
