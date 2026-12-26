import { beforeEach, describe, expect, it, vi } from "vitest";

// T130: the Quit item saves what was typed before the app ends.

const disk = vi.hoisted(() => ({
  files: new Map<string, string>(),
  writes: [] as [string, string][],
  tracked: false,
  /** Holds the next write until it is resolved. */
  gate: null as Promise<void> | null,
  /** Every write is refused while set. */
  full: false,
}));
const win = vi.hoisted(() => ({
  destroy: vi.fn(async () => {}),
  unminimize: vi.fn(async () => {}),
}));

vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win }));
vi.mock("@tauri-apps/api/path", () => ({
  dirname: vi.fn(),
  homeDir: vi.fn(async () => "/home/me"),
  normalize: vi.fn(async (p: string) => p),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: vi.fn(async (path: string) => disk.files.has(path)),
  readTextFile: vi.fn(async (path: string) => {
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
      if (disk.full) throw new Error("Disk full");
      const found = disk.files.get(path);
      if (expected !== undefined && found !== undefined && found !== expected) return found;
      disk.files.set(path, contents);
      disk.writes.push([path, contents]);
      return null;
    }
    if (cmd === "scan_tree") return [];
    if (cmd === "git_in_repo") return (args.paths as string[]).map(() => disk.tracked);
    if (cmd === "git_dirty") return { notes: [], problem: null };
    return null;
  }),
}));

const { useStore } = await import("./useStore");
const { quitApp } = await import("../lib/quit");
const { DISMISS, answerModal, useModalPrompt } = await import("./useModalPrompt");
const { setAutosaveStopper, setBufferSerializer } = await import("../lib/editorBuffer");

const A = "/notes/A.md";
const OLD = "one\n";
const MINE = "one\nmine\n";
const THEIRS = "ONE\n";
const get = () => useStore.getState();

let buffer = "";
function type(text: string): void {
  buffer = text;
  get().markDirty();
}
function hold(): () => void {
  let release = () => {};
  disk.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return release;
}
const prompted = () => vi.waitFor(() => expect(useModalPrompt.getState().pending).not.toBeNull());

beforeEach(async () => {
  disk.files = new Map([[A, OLD]]);
  disk.gate = null;
  disk.full = false;
  win.destroy.mockClear();
  win.unminimize.mockReset();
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

describe("quitting", () => {
  it("writes what was typed before the window goes, without asking", async () => {
    type(MINE);
    const release = hold();
    const quitting = quitApp();
    await Promise.resolve();
    expect(win.destroy).not.toHaveBeenCalled();
    release();
    await quitting;
    expect(disk.files.get(A)).toBe(MINE);
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(useModalPrompt.getState().pending).toBeNull();
    expect(win.unminimize).not.toHaveBeenCalled();
  });

  it("writes what was typed during the write too", async () => {
    type("one\nmi\n");
    const release = hold();
    const saving = get().save(buffer);
    const quitting = quitApp();
    type(MINE);
    release();
    await saving;
    await quitting;
    expect(disk.files.get(A)).toBe(MINE);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it("writes typing that came during its own save", async () => {
    type("one\nmi\n");
    const release = hold();
    const quitting = quitApp();
    type(MINE);
    release();
    await quitting;
    expect(disk.writes.map(([, text]) => text)).toEqual(["one\nmi\n", MINE]);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it("has nothing to write for a note that was not edited", async () => {
    await quitApp();
    expect(disk.writes).toEqual([]);
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(useModalPrompt.getState().pending).toBeNull();
  });

  it("asks when the save fails, and dismissing stays", async () => {
    disk.full = true;
    type(MINE);
    const quitting = quitApp();
    await prompted();
    expect(win.unminimize).toHaveBeenCalledTimes(1);
    answerModal(DISMISS);
    await quitting;
    expect(win.destroy).not.toHaveBeenCalled();
    expect(useModalPrompt.getState().pending).toBeNull();
  });

  it("asks even when the window cannot be restored, and discard quits", async () => {
    win.unminimize.mockRejectedValue(new Error("not allowed"));
    disk.full = true;
    type(MINE);
    const quitting = quitApp();
    await prompted();
    answerModal("discard");
    await quitting;
    expect(disk.files.get(A)).toBe(OLD);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it("writes what was typed while the prompt's Save was writing", async () => {
    disk.full = true;
    type("one\nmi\n");
    const quitting = quitApp();
    await prompted();
    disk.full = false;
    const release = hold();
    answerModal("save");
    type(MINE);
    release();
    await quitting;
    expect(disk.files.get(A)).toBe(MINE);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it("asks about an outside edit and writes nothing over it", async () => {
    type(MINE);
    disk.files.set(A, THEIRS);
    const quitting = quitApp();
    await prompted();
    answerModal("save");
    await quitting;
    expect(disk.files.get(A)).toBe(THEIRS);
    expect(disk.writes).toEqual([]);
    expect(get().changes[A]).toMatchObject({ after: THEIRS, clash: true });
    expect(win.destroy).not.toHaveBeenCalled();
  });

  it("ignores a second ⌘Q while the first is being settled", async () => {
    disk.full = true;
    type(MINE);
    const first = quitApp();
    await prompted();
    const prompt = useModalPrompt.getState().pending;
    await quitApp();
    expect(useModalPrompt.getState().pending).toBe(prompt);
    answerModal(DISMISS);
    await first;
    // Settled: the next one is heard.
    disk.full = false;
    await quitApp();
    expect(disk.files.get(A)).toBe(MINE);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });
});
