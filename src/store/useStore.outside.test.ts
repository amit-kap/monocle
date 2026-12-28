import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Saves against a disk another program also writes to (T125). Only Tauri is
 * mocked: `write_file_atomic` answers as the Rust command does, so the path
 * from the store to the native check is the real one.
 */
const disk = vi.hoisted(() => ({
  files: new Map<string, string>(),
  writes: [] as [string, string][],
  tracked: false,
  /** Holds the next write until it is resolved. */
  gate: null as Promise<void> | null,
  /** Called on each read, to act in the middle of one. */
  onRead: null as ((path: string) => void) | null,
  /** What a pull does to the files, and to the editor while it runs. */
  onPull: null as (() => void | Promise<void>) | null,
  /** Called while a file is going to the Trash, before and after it is gone. */
  onTrash: null as ((gone: boolean) => void | Promise<void>) | null,
  /** Called while a folder is read again. */
  onScan: null as (() => void) | null,
}));

vi.mock("@tauri-apps/api/path", () => ({
  dirname: vi.fn(),
  join: vi.fn(async (...parts: string[]) => parts.join("/")),
  homeDir: vi.fn(async () => "/home/me"),
  normalize: vi.fn(async (p: string) => p),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: vi.fn(async (path: string) => disk.files.has(path)),
  readTextFile: vi.fn(async (path: string) => {
    disk.onRead?.(path);
    const text = disk.files.get(path);
    if (text === undefined) throw new Error("No such file");
    return text;
  }),
  rename: vi.fn(),
  stat: vi.fn(async () => ({ size: 0 })),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args: Record<string, unknown>) => {
    if (cmd === "write_file_atomic") {
      const { path, contents, expected } = args as {
        path: string;
        contents: string;
        expected?: string;
      };
      const gate = disk.gate;
      disk.gate = null;
      if (gate) await gate;
      const found = disk.files.get(path);
      if (expected !== undefined && found !== undefined && found !== expected) return found;
      disk.files.set(path, contents);
      disk.writes.push([path, contents]);
      return null;
    }
    if (cmd === "scan_tree") {
      disk.onScan?.();
      return [];
    }
    if (cmd === "trash_path") {
      await disk.onTrash?.(false);
      disk.files.delete(args.path as string);
      await disk.onTrash?.(true);
    }
    if (cmd === "git_in_repo") return (args.paths as string[]).map(() => disk.tracked);
    if (cmd === "git_dirty") return { notes: [], problem: null };
    if (cmd === "git_pull") await disk.onPull?.();
    return null;
  }),
}));

const { useStore, settleToClose, settleToQuit } = await import("./useStore");
const { DISMISS, answerModal, useModalPrompt } = await import("./useModalPrompt");
const { setAutosaveStopper, setBufferSerializer } = await import("../lib/editorBuffer");

const A = "/notes/A.md";
const B = "/notes/B.md";
const OLD = "one\ntwo\n";
const THEIRS = "one\nTWO\n";
const MINE = "one\ntwo\nmine\n";
const get = () => useStore.getState();
const notice = () => get().changes[A];

/** The editor: what it holds, and the save its autosave timer makes. */
let buffer = "";
function type(text: string): void {
  buffer = text;
  get().markDirty();
}
const autosave = () => get().save(buffer);

function hold(): () => void {
  let release = () => {};
  disk.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return release;
}
const prompted = () => vi.waitFor(() => expect(useModalPrompt.getState().pending).not.toBeNull());

beforeEach(async () => {
  disk.files = new Map([
    [A, OLD],
    [B, "b\n"],
  ]);
  disk.tracked = false;
  disk.gate = null;
  disk.onRead = null;
  disk.onPull = null;
  disk.onTrash = null;
  disk.onScan = null;
  localStorage.clear();
  setAutosaveStopper(null);
  setBufferSerializer(() => buffer);
  useModalPrompt.setState({ pending: null });
  useStore.setState({
    places: ["/notes"],
    tree: [],
    notes: [],
    changes: {},
    git: null,
    gitBusy: null,
    error: null,
    status: "idle",
    activePath: null,
    folderPage: null,
    tabs: [{ id: 1, path: null, folder: null }],
    activeTab: 1,
  });
  await get().openNote(A);
  disk.writes = [];
});

/** Our text is safe in the editor, theirs on disk, and the notice is up. */
function expectClash(theirs = THEIRS): void {
  expect(disk.files.get(A)).toBe(theirs);
  expect(disk.writes).toEqual([]);
  expect(notice()).toMatchObject({ before: OLD, after: theirs });
  expect(get().status).toBe("error");
  expect(get().activePath).toBe(A);
}

describe("a save that meets an outside edit nobody saw yet", () => {
  beforeEach(async () => {
    type(MINE);
    disk.files.set(A, THEIRS);
  });

  it("writes nothing, shows the notice and keeps the typed text", async () => {
    const { loadId } = get();
    await autosave();
    expectClash();
    expect(get().loadId).toBe(loadId);
  });

  it("stays so through more saves, more typing and the watcher's own report", async () => {
    const { loadId } = get();
    await autosave();
    const first = notice();
    await autosave();
    await get().handleFsChange([A]);
    expect(notice()).toBe(first);
    type(`${MINE}more\n`);
    await autosave();
    expectClash();
    expect(notice()).toBe(first);
    expect(get().loadId).toBe(loadId);
  });

  it("is not written over when the watcher reports it before the autosave", async () => {
    await get().handleFsChange([A]);
    expect(get().status).toBe("dirty");
    await autosave();
    expectClash();
  });

  it("Keep all loads the outside version, and later saves work", async () => {
    await autosave();
    await get().keepChange(A);
    expect(get()).toMatchObject({ activeContent: THEIRS, status: "idle", changes: {} });
    expect(disk.writes).toEqual([]);
    type(`${THEIRS}more\n`);
    await autosave();
    expect(disk.files.get(A)).toBe(`${THEIRS}more\n`);
    expect(get().status).toBe("saved");
  });

  it("Revert all saves the typed text over it, and later saves work", async () => {
    const { loadId } = get();
    await autosave();
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(MINE);
    expect(get()).toMatchObject({ status: "saved", loadId, changes: {} });
    // The report of the edit we replaced comes late.
    await get().handleFsChange([A]);
    expect(get().changes).toEqual({});
    type(`${MINE}more\n`);
    await autosave();
    expect(disk.files.get(A)).toBe(`${MINE}more\n`);
  });

  it("Revert all also works when typing was undone back to the old text", async () => {
    await autosave();
    type(OLD);
    await autosave();
    expect(notice()).toBeDefined();
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(OLD);
    expect(get().changes).toEqual({});
  });

  it("Revert all shows a newer outside edit instead of writing over it", async () => {
    await autosave();
    disk.files.set(A, "newer\n");
    await get().revertChange(A);
    expect(disk.writes).toEqual([]);
    expect(disk.files.get(A)).toBe("newer\n");
    expect(notice()?.after).toBe("newer\n");
    expect(get().status).toBe("error");
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(MINE);
  });

  it("saves the typed text once the outside edit is undone", async () => {
    await autosave();
    disk.files.set(A, OLD);
    await get().handleFsChange([A]);
    expect(disk.files.get(A)).toBe(MINE);
    expect(get()).toMatchObject({ status: "saved", changes: {} });
  });

  it("asks the same way in a note git tracks", async () => {
    disk.tracked = true;
    await autosave();
    expectClash();
    await get().handleFsChange([A]);
    expectClash();
  });

  it("asks the same way in a note outside every Place, which nothing watches", async () => {
    useStore.setState({ places: ["/elsewhere"] });
    await autosave();
    expectClash();
  });

  it("holds the note when its tab is left, and lets go only when told to discard", async () => {
    await get().newTab({ path: B });
    expectClash();
    expect(get().tabs).toHaveLength(1);
    expect(get().error).toContain("changed outside Monocle");
    // It could not be saved before, so now it asks.
    const leaving = get().newTab({ path: B });
    await prompted();
    answerModal(DISMISS);
    await leaving;
    expectClash();
    const again = get().newTab({ path: B });
    await prompted();
    answerModal("discard");
    await again;
    expect(get().activePath).toBe(B);
    expect(useModalPrompt.getState().pending).toBeNull();
    expect(disk.writes).toEqual([]);
    // Coming back shows the outside version, still to review.
    await get().selectTab(1);
    expect(get()).toMatchObject({ activePath: A, activeContent: THEIRS, diskText: THEIRS });
    expect(notice()).toMatchObject({ before: OLD, after: THEIRS });
  });

  it("holds the note when another one or a folder is opened in its place", async () => {
    await autosave();
    for (const leave of [() => get().openNote(B), () => get().openFolder("/notes")]) {
      const leaving = leave();
      await prompted();
      answerModal("save");
      await leaving;
      expectClash();
    }
  });

  it("holds the note when the save was still running as another one was opened", async () => {
    const release = hold();
    const saving = autosave();
    const opening = get().openNote(B);
    release();
    await saving;
    await prompted();
    answerModal(DISMISS);
    await opening;
    expectClash();
  });

  it("keeps the window open until the edits are saved or discarded", async () => {
    const release = hold();
    const saving = autosave();
    const closing = settleToClose();
    release();
    await saving;
    await prompted();
    answerModal("save");
    expect(await closing).toBe(false);
    expectClash();
    const discarding = settleToClose();
    await prompted();
    answerModal("discard");
    expect(await discarding).toBe(true);
    await get().revertChange(A);
    expect(await settleToClose()).toBe(true);
  });
});

describe("our own saves", () => {
  it("are not taken for outside edits when typing goes on during them", async () => {
    type("1\n");
    const release = hold();
    const saving = autosave();
    type("12\n");
    // A report that comes during the write waits for it.
    const reported = get().handleFsChange([A]);
    // A second save during the first waits for it too, and takes what is typed by then.
    const second = autosave();
    type("123\n");
    release();
    await Promise.all([saving, second, reported]);
    expect(disk.writes).toEqual([
      [A, "1\n"],
      [A, "123\n"],
    ]);
    expect(get()).toMatchObject({ status: "saved", changes: {}, diskText: "123\n" });
  });

  it("know what they wrote while typing went on", async () => {
    type("1\n");
    const release = hold();
    const saving = autosave();
    type("12\n");
    release();
    await saving;
    // Undone to the first text: the file holds another one, so it is written.
    type(OLD);
    await autosave();
    expect(disk.files.get(A)).toBe(OLD);
    type("1\n");
    await autosave();
    expect(get()).toMatchObject({ status: "saved", changes: {} });
    expect(disk.files.get(A)).toBe("1\n");
  });

  it("write a missing note again, as before", async () => {
    type(MINE);
    disk.files.delete(A);
    await autosave();
    expect(disk.files.get(A)).toBe(MINE);
    expect(get().status).toBe("saved");
  });
});

describe("undoing a reviewed edit when the file changed once more", () => {
  beforeEach(async () => {
    disk.files.set(A, THEIRS);
    await get().handleFsChange([A]);
    expect(get().activeContent).toBe(THEIRS);
    disk.files.set(A, "newer\n");
  });

  it("Revert all and one hunk's Revert show the newer edit", async () => {
    await get().revertHunk(A, 0);
    expect(disk.files.get(A)).toBe("newer\n");
    expect(get().activeContent).toBe("newer\n");
    expect(notice()).toMatchObject({ before: OLD, after: "newer\n" });
    disk.files.set(A, "newest\n");
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe("newest\n");
    expect(notice()).toMatchObject({ before: OLD, after: "newest\n" });
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(OLD);
    expect(get().changes).toEqual({});
  });

  it("a deleted note that came back is not written over", async () => {
    disk.files.delete(A);
    await get().handleFsChange([A]);
    expect(notice()?.gone).toBe(true);
    disk.files.set(A, "back\n");
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe("back\n");
    expect(get().activeContent).toBe("back\n");
    expect(notice()?.gone).toBeUndefined();
  });

  it("discarding one hunk of a tracked note loads the newer text, with no notice", async () => {
    disk.tracked = true;
    useStore.setState({
      changes: {},
      git: { path: A, root: "/notes", head: OLD, branch: "main", remote: false, ahead: 0, behind: 0, host: null },
    });
    await get().discardGitHunk(0);
    expect(disk.writes).toEqual([]);
    expect(get()).toMatchObject({ activeContent: "newer\n", diskText: "newer\n", changes: {} });
  });
});

describe("Keep all after an outside edit the editor took (T129)", () => {
  const TYPED = `${THEIRS}mine\n`;

  beforeEach(async () => {
    disk.files.set(A, THEIRS);
    await get().handleFsChange([A]);
    expect(get().activeContent).toBe(THEIRS);
    buffer = THEIRS;
  });

  it("leaves what was typed and saved since, in the editor and the file", async () => {
    type(TYPED);
    await autosave();
    const { loadId, activeContent } = get();
    await get().keepChange(A);
    // The editor reloads only when loadId moves, so it still shows the buffer.
    expect(get()).toMatchObject({ loadId, activeContent, status: "saved", changes: {} });
    expect(get().diskText).toBe(TYPED);
    expect(disk.files.get(A)).toBe(TYPED);
    type(`${TYPED}more\n`);
    await autosave();
    expect(disk.files.get(A)).toBe(`${TYPED}more\n`);
  });

  it("leaves typing that is not saved yet", async () => {
    type(TYPED);
    await autosave();
    type(`${TYPED}more\n`);
    const { loadId } = get();
    await get().keepChange(A);
    expect(get()).toMatchObject({ loadId, status: "dirty", changes: {} });
    await autosave();
    expect(disk.files.get(A)).toBe(`${TYPED}more\n`);
    expect(get().status).toBe("saved");
  });
});

describe("Keep all after a reload that typing put off", () => {
  it("loses neither the typing nor the outside edit, and the save asks", async () => {
    buffer = OLD;
    disk.files.set(A, THEIRS);
    // Typing begins while the second note of the same report is being read.
    disk.onRead = (path) => {
      if (path === B) type(MINE);
    };
    const { loadId } = get();
    await get().handleFsChange([A, B]);
    disk.onRead = null;
    expect(notice()).toMatchObject({ before: OLD, after: THEIRS });
    expect(notice()?.clash).toBeUndefined();
    expect(get()).toMatchObject({ loadId, status: "dirty", diskText: OLD });
    await get().keepChange(A);
    expect(get()).toMatchObject({ loadId, status: "dirty", changes: {} });
    await autosave();
    expectClash();
    expect(notice()?.clash).toBe(true);
    expect(get().loadId).toBe(loadId);
  });
});

describe("a note deleted outside while it holds unsaved typing (T131)", () => {
  const remove = async () => {
    disk.files.delete(A);
    await get().handleFsChange([A]);
  };

  beforeEach(async () => {
    type(MINE);
    await remove();
  });

  it("stays unsaved, and autosave does not bring the file back", async () => {
    expect(notice()).toMatchObject({ gone: true, before: OLD });
    expect(get().status).toBe("error");
    await autosave();
    type(`${MINE}more\n`);
    await autosave();
    await get().handleFsChange([A]);
    expect(disk.files.has(A)).toBe(false);
    expect(disk.writes).toEqual([]);
    expect(get().status).toBe("error");
    expect(get().error).toContain("Revert all");
  });

  it("Revert all writes back what was typed, without reloading the editor", async () => {
    const { loadId } = get();
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(MINE);
    expect(get()).toMatchObject({ status: "saved", diskText: MINE, loadId, changes: {}, error: null });
    type(`${MINE}more\n`);
    await autosave();
    expect(disk.files.get(A)).toBe(`${MINE}more\n`);
  });

  it("Revert all keeps typing made while it writes", async () => {
    const { loadId } = get();
    const release = hold();
    const reverting = get().revertChange(A);
    await Promise.resolve();
    type(`${MINE}more\n`);
    release();
    await reverting;
    expect(disk.files.get(A)).toBe(MINE);
    expect(get()).toMatchObject({ status: "dirty", loadId, changes: {} });
    await autosave();
    expect(disk.files.get(A)).toBe(`${MINE}more\n`);
    expect(get().status).toBe("saved");
  });

  it("Revert all writes typing that was undone back to the old text", async () => {
    type(OLD);
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(OLD);
    expect(get()).toMatchObject({ status: "idle", changes: {} });
  });

  it("Revert all shows a file that came back instead of writing over it", async () => {
    disk.files.set(A, "back\n");
    await get().revertChange(A);
    expect(disk.writes).toEqual([]);
    expect(disk.files.get(A)).toBe("back\n");
    expect(notice()).toMatchObject({ before: OLD, after: "back\n", clash: true });
    expect(get().status).toBe("error");
  });

  it("Revert all that fails keeps the choice and the typing", async () => {
    const gone = notice();
    const { invoke } = await import("@tauri-apps/api/core");
    vi.mocked(invoke).mockImplementationOnce(async () => {
      throw new Error("No such folder");
    });
    await get().revertChange(A);
    expect(notice()).toBe(gone);
    expect(get().status).toBe("error");
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(MINE);
  });

  it.each([
    ["closing the window", settleToClose],
    ["quitting", settleToQuit],
  ])("asks before %s, and Save keeps the typing", async (_, settle) => {
    const saving = settle();
    await prompted();
    answerModal("save");
    expect(await saving).toBe(false);
    expect(get().error).toContain("Revert all");
    const discarding = settle();
    await prompted();
    answerModal("discard");
    expect(await discarding).toBe(true);
    expect(disk.writes).toEqual([]);
  });

  it("asks before its tab is left or another note opens", async () => {
    for (const leave of [() => get().newTab({ path: B }), () => get().openNote(B)]) {
      const leaving = leave();
      await prompted();
      answerModal(DISMISS);
      await leaving;
      expect(get()).toMatchObject({ activePath: A, status: "error" });
    }
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(MINE);
  });

  it("Keep all closes the note", async () => {
    await get().keepChange(A);
    expect(get()).toMatchObject({ activePath: null, status: "idle", changes: {} });
    expect(disk.writes).toEqual([]);
  });

  it("saves the typing when the file comes back unchanged", async () => {
    const { loadId } = get();
    disk.files.set(A, OLD);
    await get().handleFsChange([A]);
    expect(get()).toMatchObject({ status: "saved", loadId, changes: {} });
    expect(disk.files.get(A)).toBe(MINE);
  });

  it.each([false, true])("asks which to keep when it comes back changed (tracked: %s)", async (tracked) => {
    disk.tracked = tracked;
    const { loadId } = get();
    disk.files.set(A, THEIRS);
    await get().handleFsChange([A]);
    expectClash();
    expect(notice()?.clash).toBe(true);
    expect(notice()?.gone).toBeUndefined();
    expect(get().loadId).toBe(loadId);
  });
});

describe("a note deleted outside, other timings (T131)", () => {
  it("asks when typing starts only after the deletion, before any autosave", async () => {
    buffer = OLD;
    disk.files.delete(A);
    await get().handleFsChange([A]);
    expect(get().status).toBe("idle");
    type(MINE);
    const closing = settleToQuit();
    await prompted();
    answerModal(DISMISS);
    expect(await closing).toBe(false);
    expect(disk.writes).toEqual([]);
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(MINE);
  });

  it("Revert all with nothing typed keeps typing made while it writes", async () => {
    buffer = OLD;
    disk.files.delete(A);
    await get().handleFsChange([A]);
    const { loadId } = get();
    const release = hold();
    const reverting = get().revertChange(A);
    await Promise.resolve();
    type(MINE);
    release();
    await reverting;
    expect(get().loadId).toBe(loadId);
    expect(disk.files.get(A)).toBe(MINE);
    expect(get()).toMatchObject({ status: "saved", changes: {} });
  });

  it("shows the last saved text when the save landed with typing on top", async () => {
    type("1\n");
    const release = hold();
    const saving = autosave();
    type("12\n");
    release();
    await saving;
    disk.files.delete(A);
    await get().handleFsChange([A]);
    expect(notice()).toMatchObject({ gone: true, before: "1\n" });
    expect(get().status).toBe("error");
  });

  it("is not left marked deleted when a save starts during the report", async () => {
    type(MINE);
    disk.files.delete(A);
    let saving: Promise<void> | null = null;
    disk.onRead = () => {
      disk.onRead = null;
      saving = autosave();
    };
    await get().handleFsChange([A]);
    await saving;
    expect(disk.files.get(A)).toBe(MINE);
    expect(get()).toMatchObject({ status: "saved", changes: {} });
  });

  it("clears the notice when an untouched note comes back unchanged", async () => {
    disk.files.delete(A);
    await get().handleFsChange([A]);
    disk.files.set(A, OLD);
    await get().handleFsChange([A]);
    expect(get()).toMatchObject({ status: "idle", changes: {} });
  });
});

describe("Revert all after typing on top of a loaded outside edit (T132)", () => {
  const BEFORE = "---\ntag: a\n---\none\ntwo\nthree\nfour\n";
  const AFTER = "---\ntag: a\n---\none\nTWO\nthree\nfour\n";
  const TYPED = `${AFTER}mine\n`;
  const MERGED = `${BEFORE}mine\n`;

  beforeEach(async () => {
    disk.files.set(A, BEFORE);
    await get().openNote(B);
    await get().openNote(A);
    disk.files.set(A, AFTER);
    await get().handleFsChange([A]);
    expect(get().activeContent).toBe(AFTER);
    buffer = AFTER;
    disk.writes = [];
  });

  it.each([true, false])("takes out only the outside edit (typing saved: %s)", async (saved) => {
    type(TYPED);
    if (saved) await autosave();
    const { loadId } = get();
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(MERGED);
    expect(get()).toMatchObject({
      activeContent: MERGED,
      diskText: MERGED,
      liveText: MERGED,
      loadId: loadId + 1,
      status: "idle",
      changes: {},
      error: null,
    });
  });

  it.each([true, false])("writes nothing for typing in the same lines (saved: %s)", async (saved) => {
    const clashing = AFTER.replace("TWO", "TWO and mine");
    type(clashing);
    if (saved) await autosave();
    const { loadId, status } = get();
    const onDisk = disk.files.get(A);
    disk.writes = [];
    await get().revertChange(A);
    expect(disk.writes).toEqual([]);
    expect(disk.files.get(A)).toBe(onDisk);
    expect(get()).toMatchObject({ loadId, status });
    expect(notice()).toMatchObject({ before: BEFORE, after: AFTER });
    expect(get().error).toContain("same lines");
  });

  it("writes the old text when the typing was undone but the file still holds it", async () => {
    type(TYPED);
    await autosave();
    type(AFTER);
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(BEFORE);
    expect(get()).toMatchObject({ activeContent: BEFORE, changes: {} });
  });

  it("shows a newer outside edit instead of writing over it", async () => {
    type(TYPED);
    disk.files.set(A, "newer\n");
    await get().revertChange(A);
    expect(disk.writes).toEqual([]);
    expect(disk.files.get(A)).toBe("newer\n");
    expect(notice()).toMatchObject({ before: BEFORE, after: "newer\n", clash: true });
    expect(get().status).toBe("error");
  });

  it("carries typing made during the write, and a waiting autosave does not undo it", async () => {
    type(TYPED);
    const release = hold();
    const reverting = get().revertChange(A);
    await Promise.resolve();
    type(`${TYPED}more\n`);
    const saving = autosave();
    release();
    await Promise.all([reverting, saving]);
    expect(disk.files.get(A)).toBe(`${MERGED}more\n`);
    expect(get()).toMatchObject({
      activeContent: `${MERGED}more\n`,
      diskText: `${MERGED}more\n`,
      status: "idle",
      changes: {},
    });
  });

  it("keeps typing made during a write when nothing was typed before it", async () => {
    const release = hold();
    const reverting = get().revertChange(A);
    await Promise.resolve();
    type(TYPED);
    release();
    await reverting;
    expect(disk.files.get(A)).toBe(MERGED);
    expect(get()).toMatchObject({ activeContent: MERGED, changes: {} });
  });

  it("asks which to keep when typing during the write reaches the reverted lines", async () => {
    const release = hold();
    const reverting = get().revertChange(A);
    await Promise.resolve();
    const clashing = AFTER.replace("TWO", "TWO!");
    type(clashing);
    release();
    await reverting;
    expect(disk.files.get(A)).toBe(BEFORE);
    expect(buffer).toBe(clashing);
    expect(notice()).toMatchObject({ after: BEFORE, clash: true });
    expect(get().status).toBe("error");
  });

  it("keeps the typing and the choice when the write fails", async () => {
    type(TYPED);
    const shown = notice();
    const { loadId } = get();
    const { invoke } = await import("@tauri-apps/api/core");
    vi.mocked(invoke).mockImplementationOnce(async () => {
      throw new Error("Disk full");
    });
    await get().revertChange(A);
    expect(notice()).toBe(shown);
    expect(get()).toMatchObject({ loadId, status: "dirty" });
    expect(get().error).toContain("Disk full");
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(MERGED);
  });

  it("works on the typing kept in a note reopened since", async () => {
    type(TYPED);
    await autosave();
    await get().openNote(B);
    await get().openNote(A);
    expect(notice()).toMatchObject({ before: BEFORE, after: AFTER });
    buffer = TYPED;
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(MERGED);
  });

  it.each([true, false])("leaves hunks alone once typed over (saved: %s)", async (saved) => {
    type(TYPED);
    if (saved) await autosave();
    disk.writes = [];
    const shown = notice();
    get().keepHunk(A, 0);
    await get().revertHunk(A, 0);
    expect(notice()).toBe(shown);
    expect(disk.writes).toEqual([]);
    expect(buffer).toBe(TYPED);
  });

  it("keeps typing made while one hunk's Revert writes", async () => {
    const release = hold();
    const reverting = get().revertHunk(A, 0);
    await Promise.resolve();
    type(TYPED);
    release();
    await reverting;
    expect(disk.files.get(A)).toBe(MERGED);
    expect(get()).toMatchObject({ activeContent: MERGED, changes: {} });
  });
});

describe("Revert all after a reload that typing put off (T132)", () => {
  const OUTSIDE = "one\nTWO\nthree\n";

  async function putOff(): Promise<void> {
    disk.files.set(A, "one\ntwo\nthree\n");
    await get().openNote(B);
    await get().openNote(A);
    buffer = "one\ntwo\nthree\n";
    disk.writes = [];
    disk.files.set(A, OUTSIDE);
    disk.onRead = (path) => {
      if (path === B) type("one\ntwo\nthree\nmine\n");
    };
    await get().handleFsChange([A, B]);
    disk.onRead = null;
    expect(notice()?.clash).toBeUndefined();
  }

  it("does not merge a buffer the edit never reached: the save asks", async () => {
    await putOff();
    const { loadId } = get();
    await get().revertChange(A);
    expect(disk.writes).toEqual([]);
    expect(disk.files.get(A)).toBe(OUTSIDE);
    expect(notice()).toMatchObject({ after: OUTSIDE, clash: true });
    expect(get()).toMatchObject({ loadId, status: "error" });
  });

  it("merges again once the note has been loaded anew", async () => {
    await putOff();
    type("one\ntwo\nthree\n");
    await autosave();
    await get().openNote(B);
    await get().openNote(A);
    buffer = OUTSIDE;
    type(`${OUTSIDE}mine\n`);
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe("one\ntwo\nthree\nmine\n");
  });
});

describe("typing while a pull runs (T152)", () => {
  const GIT = { path: A, root: "/notes", head: OLD, remote: true, host: null, branch: "main", ahead: 0, behind: 1 };
  beforeEach(() => {
    disk.tracked = true;
    useStore.setState({ git: GIT });
  });

  it("asks which version to keep when the pull changed the note too", async () => {
    disk.onPull = () => {
      type(MINE);
      disk.files.set(A, THEIRS);
    };
    await get().pullNote();
    expect(buffer).toBe(MINE);
    expect(get().activeContent).toBe(OLD);
    expect(notice()).toMatchObject({ before: OLD, after: THEIRS, clash: true });
    await autosave();
    expectClash();
    expect(get().gitBusy).toBeNull();
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(MINE);
  });

  it("asks when the autosave met the pulled text first", async () => {
    disk.onPull = async () => {
      type(MINE);
      disk.files.set(A, THEIRS);
      await autosave();
    };
    const { loadId } = get();
    await get().pullNote();
    expectClash();
    expect(get().loadId).toBe(loadId);
  });

  it("leaves the typing alone, and saves it, when the pull did not touch the note", async () => {
    disk.onPull = () => type(MINE);
    const { loadId } = get();
    await get().pullNote();
    expect(get().loadId).toBe(loadId);
    expect(get().status).toBe("dirty");
    expect(notice()).toBeUndefined();
    await autosave();
    expect(disk.files.get(A)).toBe(MINE);
  });

  it("keeps the note open when the pull deleted it", async () => {
    disk.onPull = () => {
      type(MINE);
      disk.files.delete(A);
    };
    await get().pullNote();
    expect(get().activePath).toBe(A);
    expect(get().status).toBe("error");
    expect(notice()).toMatchObject({ before: OLD, gone: true });
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(MINE);
  });

  it("does not close another note opened meanwhile", async () => {
    disk.onPull = async () => {
      disk.files.delete(A);
      await get().openNote(B);
      type("b\nmine\n");
    };
    await get().pullNote();
    expect(get().activePath).toBe(B);
    expect(get().status).toBe("dirty");
  });
});

describe("typing while a note is created (T154)", () => {
  const NEW = "/notes/untitled.md";
  const opened = () => vi.waitFor(() => expect(disk.gate).toBeNull());

  it("is saved in the note it was typed in, then the new note opens", async () => {
    const release = hold();
    const made = get().createNote();
    await opened();
    type(MINE);
    release();
    await made;
    expect(disk.files.get(A)).toBe(MINE);
    expect(get()).toMatchObject({ activePath: NEW, activeContent: "", status: "idle", renamingPath: NEW });
  });

  it("is saved when typed while the folder is read again", async () => {
    disk.onScan = () => {
      disk.onScan = null;
      type(MINE);
    };
    await get().createNote();
    expect(disk.files.get(A)).toBe(MINE);
    expect(get().activePath).toBe(NEW);
  });

  it("keeps the note open when it cannot be saved", async () => {
    const release = hold();
    const made = get().createNote();
    await opened();
    type(MINE);
    disk.files.set(A, THEIRS);
    release();
    await made;
    expect(disk.files.get(A)).toBe(THEIRS);
    expect(get()).toMatchObject({ activePath: A, status: "error" });
    expect(buffer).toBe(MINE);
    expect(notice()).toMatchObject({ after: THEIRS, clash: true });
  });

  it("leaves edits discarded in the prompt out of the file", async () => {
    type(MINE);
    const made = get().createNote();
    await prompted();
    answerModal("discard");
    await made;
    expect(disk.files.get(A)).toBe(OLD);
    expect(get().activePath).toBe(NEW);
  });

  it("is saved when typed while the prompt's Save writes", async () => {
    type(MINE);
    const release = hold();
    const made = get().createNote();
    await prompted();
    answerModal("save");
    await opened();
    type(`${MINE}more\n`);
    release();
    await made;
    expect(disk.files.get(A)).toBe(`${MINE}more\n`);
    expect(get().activePath).toBe(NEW);
  });

  it("two at once make two notes, so neither empties the other", async () => {
    await Promise.all([get().createNote(), get().createNote()]);
    expect([...disk.files.keys()].sort()).toEqual([A, B, "/notes/untitled 2.md", NEW]);
  });
});

describe("typing while the open note goes to the Trash (T154)", () => {
  function expectKept(): void {
    expect(disk.files.has(A)).toBe(false);
    expect(get()).toMatchObject({ activePath: A, status: "error" });
    expect(notice()).toMatchObject({ before: OLD, gone: true });
  }

  it.each([false, true])("keeps the note open and asks (file gone: %s)", async (when) => {
    disk.onTrash = (gone) => {
      if (gone === when) type(MINE);
    };
    await get().trashEntry(A);
    expectKept();
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(MINE);
    expect(get()).toMatchObject({ activePath: A, status: "saved" });
  });

  it("does the same when typed while the folder is read again", async () => {
    disk.onScan = () => type(MINE);
    await get().trashEntry(A);
    expectKept();
    await get().keepChange(A);
    expect(get()).toMatchObject({ activePath: null, status: "idle" });
  });

  it("an autosave meanwhile waits, and does not make the file again", async () => {
    let saved: Promise<void> | null = null;
    disk.onTrash = (gone) => {
      if (!gone) return;
      type(MINE);
      saved = autosave();
    };
    await get().trashEntry(A);
    await saved;
    expect(disk.writes).toEqual([]);
    expectKept();
  });

  it("an autosave meanwhile still saves when the Trash refuses the note", async () => {
    let saved: Promise<void> | null = null;
    disk.onTrash = () => {
      type(MINE);
      saved = autosave();
      throw new Error("no");
    };
    await get().trashEntry(A);
    await saved;
    expect(disk.files.get(A)).toBe(MINE);
    expect(get()).toMatchObject({ activePath: A, status: "saved" });
  });

  it("closes without asking when the edits were discarded in the prompt", async () => {
    type(MINE);
    const done = get().trashEntry(A);
    await prompted();
    answerModal("discard");
    await done;
    expect(get()).toMatchObject({ activePath: null, status: "idle", changes: {} });
  });

  it("does not close another note opened meanwhile", async () => {
    disk.onTrash = async (gone) => {
      if (gone) return;
      await get().openNote(B);
      type("b\nmine\n");
    };
    await get().trashEntry(A);
    expect(get()).toMatchObject({ activePath: B, status: "dirty" });
  });
});
