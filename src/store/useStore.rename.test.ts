import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TreeNode } from "../types";

/**
 * T136: a rename and a save of the same note, in every order. Only Tauri is
 * mocked, over a disk that answers as the native side does: a save of a file
 * that is missing makes it.
 */
const disk = vi.hoisted(() => ({
  files: new Map<string, string>(),
  /** Holds the next write, before it touches the disk. */
  writeGate: null as Promise<void> | null,
  /** Holds the next rename, before it touches the disk or before it answers. */
  renameGate: null as { at: "start" | "answer"; until: Promise<void> } | null,
  refuseRename: false,
}));

vi.mock("@tauri-apps/api/path", () => ({
  dirname: vi.fn(async (p: string) => p.slice(0, p.lastIndexOf("/"))),
  join: vi.fn(async (...parts: string[]) => parts.join("/")),
  homeDir: vi.fn(async () => "/home/me"),
  normalize: vi.fn(async (p: string) => p),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: vi.fn(async (path: string) =>
    [...disk.files.keys()].some((p) => p === path || p.startsWith(`${path}/`)),
  ),
  readTextFile: vi.fn(async (path: string) => {
    const text = disk.files.get(path);
    if (text === undefined) throw new Error("No such file");
    return text;
  }),
  rename: vi.fn(async (from: string, to: string) => {
    const gate = disk.renameGate;
    disk.renameGate = null;
    if (gate?.at === "start") await gate.until;
    if (disk.refuseRename) throw new Error("Not permitted");
    for (const [path, text] of [...disk.files]) {
      if (path !== from && !path.startsWith(`${from}/`)) continue;
      disk.files.delete(path);
      disk.files.set(to + path.slice(from.length), text);
    }
    if (gate?.at === "answer") await gate.until;
  }),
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
      const gate = disk.writeGate;
      disk.writeGate = null;
      if (gate) await gate;
      const found = disk.files.get(path);
      if (expected !== undefined && found !== undefined && found !== expected) return found;
      disk.files.set(path, contents);
      return null;
    }
    if (cmd === "scan_tree") return scan(args.root as string);
    if (cmd === "git_in_repo") return (args.paths as string[]).map(() => false);
    if (cmd === "git_dirty") return { notes: [], problem: null };
    return null;
  }),
}));

function scan(root: string): TreeNode[] {
  const nodes: TreeNode[] = [];
  const dirs = new Set<string>();
  for (const path of disk.files.keys()) {
    if (!path.startsWith(`${root}/`)) continue;
    const [name, ...rest] = path.slice(root.length + 1).split("/");
    if (rest.length === 0) nodes.push({ name, path, kind: "file", size: 1 });
    else if (!dirs.has(name)) {
      dirs.add(name);
      const dir = `${root}/${name}`;
      nodes.push({ name, path: dir, kind: "dir", children: scan(dir) });
    }
  }
  return nodes;
}

const { isSaved, useStore, settleToQuit } = await import("./useStore");
const { useModalPrompt } = await import("./useModalPrompt");
const { setAutosaveStopper, setBufferSerializer } = await import("../lib/editorBuffer");

const OTHER = "/notes/B.md";
const OLD = "one\n";
const MINE = "one\nmine\n";
const NEWEST = "one\nmine\nnewest\n";
const get = () => useStore.getState();

/** The editor: what it holds, and the save its autosave timer makes. */
let buffer = "";
function type(text: string): void {
  buffer = text;
  get().markDirty();
}
const save = () => get().save(buffer);

function gate(): { until: Promise<void>; release: () => void } {
  let release = () => {};
  const until = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { until, release };
}
function holdWrite(): () => void {
  const { until, release } = gate();
  disk.writeGate = until;
  return release;
}
function holdRename(at: "start" | "answer"): () => void {
  const { until, release } = gate();
  disk.renameGate = { at, until };
  return release;
}
/** Lets everything that is not held run as far as it can. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const notesOnDisk = () => Object.fromEntries([...disk.files].filter(([p]) => p !== OTHER));

describe.each([
  { what: "note", from: "/notes/A.md", to: "/notes/New.md", entry: "/notes/A.md", name: "New" },
  { what: "folder", from: "/notes/docs/A.md", to: "/notes/papers/A.md", entry: "/notes/docs", name: "papers" },
])("renaming the open note's $what", ({ from, to, entry, name }) => {
  const rename = () => get().renameEntry(entry, name);

  beforeEach(async () => {
    disk.files = new Map([
      [from, OLD],
      [OTHER, "b\n"],
    ]);
    disk.writeGate = null;
    disk.renameGate = null;
    disk.refuseRename = false;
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
      titleDraft: null,
      renamingPath: null,
      activePath: null,
      folderPage: null,
      tabs: [{ id: 1, path: null, folder: null }],
      activeTab: 1,
    });
    await get().refresh();
    await get().openNote(from);
    buffer = OLD;
  });

  /** One file, under the new name, holding `text`, and nothing to complain about. */
  function expectMoved(text: string): void {
    expect(notesOnDisk()).toEqual({ [to]: text });
    expect(get()).toMatchObject({ activePath: to, error: null });
    expect(isSaved(get().status)).toBe(true);
    expect(get().changes).toEqual({});
    expect(useModalPrompt.getState().pending).toBeNull();
  }

  it("waits for a save that is being written", async () => {
    type(MINE);
    const release = holdWrite();
    const saving = save();
    const renaming = rename();
    await settle();
    release();
    await Promise.all([saving, renaming]);
    expectMoved(MINE);
  });

  it("keeps what is typed while the save and the rename run", async () => {
    type(MINE);
    const release = holdWrite();
    const saving = save();
    const renaming = rename();
    await settle();
    type(NEWEST);
    const next = save();
    await settle();
    release();
    await Promise.all([saving, renaming, next]);
    expectMoved(NEWEST);
  });

  it.each(["start", "answer"] as const)(
    "holds a save that starts during the rename (%s)",
    async (at) => {
      type(MINE);
      const release = holdRename(at);
      const renaming = rename();
      await settle();
      const saving = save();
      await settle();
      type(NEWEST);
      release();
      await Promise.all([renaming, saving]);
      // What was typed after that save started is autosaved in its turn.
      await save();
      expectMoved(NEWEST);
    },
  );

  it("lets a save that began during the rename be the last thing written", async () => {
    type(MINE);
    const releaseRename = holdRename("start");
    const renaming = rename();
    await settle();
    const releaseWrite = holdWrite();
    const saving = save();
    await settle();
    releaseRename();
    await settle();
    releaseWrite();
    await Promise.all([renaming, saving]);
    expectMoved(MINE);
  });

  it("still knows its own text when the watcher reports both names", async () => {
    type(MINE);
    const release = holdWrite();
    const saving = save();
    const renaming = rename();
    await settle();
    release();
    await Promise.all([saving, renaming]);
    const { loadId } = get();
    await get().handleFsChange([from, to]);
    expectMoved(MINE);
    expect(get().loadId).toBe(loadId);
    // And once another note is open, when only the last seen text can tell.
    await get().openNote(OTHER);
    await get().handleFsChange([from, to]);
    expect(get().changes).toEqual({});
  });

  it.each([
    { order: "old name first", paths: [from, to] },
    { order: "new name first", paths: [to, from] },
  ])("shows no notice when the watcher is ahead of the rename ($order)", async ({ paths }) => {
    type(MINE);
    await save();
    const release = holdRename("answer");
    const renaming = rename();
    await settle();
    const reported = get().handleFsChange(paths);
    await settle();
    release();
    await Promise.all([renaming, reported]);
    expectMoved(MINE);
  });

  it("lets saves through again when the rename fails", async () => {
    disk.refuseRename = true;
    type(MINE);
    const release = holdRename("start");
    const renaming = rename();
    await settle();
    const saving = save();
    release();
    await Promise.all([renaming, saving]);
    expect(notesOnDisk()).toEqual({ [from]: MINE });
    expect(get()).toMatchObject({ activePath: from, status: "saved" });
  });

  it("Revert all during the rename does not bring the old file back", async () => {
    disk.files.set(from, MINE);
    await get().handleFsChange([from]);
    expect(get().changes[from]).toMatchObject({ before: OLD, after: MINE });
    buffer = MINE;
    const release = holdRename("answer");
    const renaming = rename();
    await settle();
    const reverting = get().revertChange(from);
    await settle();
    release();
    await Promise.all([renaming, reverting]);
    expect(notesOnDisk()).toEqual({ [to]: MINE });
    // The choice moved with the note.
    await get().revertChange(to);
    expect(notesOnDisk()).toEqual({ [to]: OLD });
  });

  it("one hunk's Revert during the rename does not either", async () => {
    disk.files.set(from, MINE);
    await get().handleFsChange([from]);
    buffer = MINE;
    const release = holdRename("answer");
    const renaming = rename();
    await settle();
    const reverting = get().revertHunk(from, 0);
    await settle();
    release();
    await Promise.all([renaming, reverting]);
    expect(notesOnDisk()).toEqual({ [to]: MINE });
  });

  it("quitting meanwhile ends with everything saved", async () => {
    type(MINE);
    const releaseWrite = holdWrite();
    const releaseRename = holdRename("answer");
    const saving = save();
    const renaming = rename();
    await settle();
    type(NEWEST);
    const quitting = settleToQuit();
    await settle();
    releaseWrite();
    await settle();
    releaseRename();
    expect(await quitting).toBe(true);
    await Promise.all([saving, renaming]);
    expectMoved(NEWEST);
  });
});
