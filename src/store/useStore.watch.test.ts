import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TreeNode } from "../types";

vi.mock("@tauri-apps/api/path", () => ({
  dirname: vi.fn(),
  homeDir: vi.fn(async () => "/home/me"),
  normalize: vi.fn(async (p: string) => p),
}));
vi.mock("../lib/fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/fs")>();
  return {
    ...actual,
    readTree: vi.fn(async () => []),
    readNote: vi.fn(async () => "text"),
    writeNote: vi.fn(async () => {}),
    startWatch: vi.fn(async () => {}),
    checkWatch: vi.fn(async () => []),
    fileSize: vi.fn(async () => null),
    pathExists: vi.fn(async () => false),
    allowNote: vi.fn(async () => {}),
    gitNote: vi.fn(async () => null),
    gitInRepo: vi.fn(async (paths: string[]) => paths.map(() => false)),
    gitDirty: vi.fn(async () => ({ notes: [], problem: null })),
  };
});

const { useStore } = await import("./useStore");
const { setAutosaveStopper, setBufferSerializer } = await import("../lib/editorBuffer");
const fs = await import("../lib/fs");
const readTree = vi.mocked(fs.readTree);
const startWatch = vi.mocked(fs.startWatch);
const checkWatch = vi.mocked(fs.checkWatch);
const pathExists = vi.mocked(fs.pathExists);

const file = (dir: string, name: string, size = 10, extra: Partial<TreeNode> = {}): TreeNode => ({
  name,
  path: `${dir}/${name}`,
  kind: "file",
  size,
  ...extra,
});
const folder = (dir: string, name: string, children: TreeNode[] = [], extra: Partial<TreeNode> = {}): TreeNode => ({
  name,
  path: `${dir}/${name}`,
  kind: "dir",
  children,
  hasNotes: children.length > 0,
  ...extra,
});
const place = (path: string, children: TreeNode[]): TreeNode => ({
  name: path.split("/").pop()!,
  path,
  kind: "dir",
  place: true,
  children,
  hasNotes: children.length > 0,
});

function load(places: string[], contents: TreeNode[][]): void {
  const tree = places.map((p, i) => place(p, contents[i]));
  const notes: { name: string; path: string }[] = [];
  const walk = (nodes: TreeNode[]) =>
    nodes.forEach((n) => (n.kind === "file" ? notes.push({ name: n.name, path: n.path }) : walk(n.children ?? [])));
  walk(tree);
  useStore.setState({ places, tree, notes, loading: false, showHidden: false });
}

const calls = () => readTree.mock.calls.map(([root]) => root);

beforeEach(() => {
  setBufferSerializer(null);
  setAutosaveStopper(null);
  readTree.mockReset();
  readTree.mockImplementation(async () => []);
  startWatch.mockClear();
  checkWatch.mockReset();
  checkWatch.mockImplementation(async () => []);
  pathExists.mockReset();
  pathExists.mockImplementation(async () => false);
  vi.mocked(fs.fileSize).mockReset();
  vi.mocked(fs.fileSize).mockImplementation(async () => null);
  vi.mocked(fs.gitDirty).mockClear();
  useStore.setState({
    activePath: null,
    activeContent: "",
    diskText: "",
    status: "idle",
    changes: {},
    git: null,
    folderPage: null,
  });
});

describe("coming back to the window (T98)", () => {
  it("reads nothing when every Place is trusted", async () => {
    load(["/a", "/b"], [[file("/a", "x.md")], [file("/b", "y.md")]]);
    const before = useStore.getState().tree;
    await useStore.getState().catchUp();
    expect(checkWatch).toHaveBeenCalledWith(["/a", "/b"]);
    expect(readTree).not.toHaveBeenCalled();
    expect(useStore.getState().tree).toBe(before);
  });

  it("reads only the Places that are not trusted, silently, after arming the watch", async () => {
    load(["/a", "/b"], [[file("/a", "x.md")], [file("/b", "y.md")]]);
    checkWatch.mockResolvedValueOnce(["/b"]);
    const order: string[] = [];
    startWatch.mockImplementationOnce(async () => void order.push("watch"));
    readTree.mockImplementationOnce(async () => {
      order.push("scan");
      return [file("/b", "y.md"), file("/b", "z.md")];
    });
    const seen: boolean[] = [];
    const stop = useStore.subscribe((s) => seen.push(s.loading));
    await useStore.getState().catchUp();
    stop();
    expect(calls()).toEqual(["/b"]);
    expect(order).toEqual(["watch", "scan"]);
    expect(seen.every((loading) => !loading)).toBe(true);
    const tree = useStore.getState().tree;
    expect(tree.map((n) => n.path)).toEqual(["/a", "/b"]);
    expect(tree[1].children?.map((n) => n.name)).toEqual(["y.md", "z.md"]);
    expect(useStore.getState().notes.map((n) => n.name)).toEqual(["x.md", "y.md", "z.md"]);
  });

  it("reads a Place inside an untrusted one with it, and an outer one on its own", async () => {
    load(["/a", "/a/in"], [[folder("/a", "in", [file("/a/in", "n.md")])], [file("/a/in", "n.md")]]);
    checkWatch.mockResolvedValueOnce(["/a"]);
    readTree.mockImplementation(async (root) =>
      root === "/a" ? [folder("/a", "in", [file("/a/in", "n.md"), file("/a/in", "m.md")])] : [],
    );
    await useStore.getState().catchUp();
    expect(calls()).toEqual(["/a"]);
    expect(useStore.getState().tree[1].children?.map((n) => n.name)).toEqual(["n.md", "m.md"]);
  });

  it("reads every Place when the watcher can't be asked, as before", async () => {
    load(["/a", "/b"], [[file("/a", "x.md")], [file("/b", "y.md")]]);
    checkWatch.mockRejectedValueOnce(new Error("not under Tauri"));
    await useStore.getState().catchUp();
    expect(calls().sort()).toEqual(["/a", "/b"]);
  });

  it("a Place that was missing is read again, armed first, even when the watcher says it is fine", async () => {
    load(["/a", "/gone"], [[file("/a", "x.md")], []]);
    useStore.setState({ tree: useStore.getState().tree.map((n) => (n.path === "/gone" ? { ...n, missing: true } : n)) });
    readTree.mockImplementation(async (root) => (root === "/gone" ? [file("/gone", "back.md")] : []));
    await useStore.getState().catchUp();
    expect(startWatch).toHaveBeenCalledWith(["/a", "/gone"]);
    expect(calls()).toEqual(["/gone"]);
    const back = useStore.getState().tree.find((n) => n.path === "/gone")!;
    expect(back.missing).toBeUndefined();
    expect(back.children?.map((n) => n.name)).toEqual(["back.md"]);
  });

  it("reads a Place the native side calls unwatched, and arms it again", async () => {
    load(["/a", "/b"], [[file("/a", "x.md")], []]);
    checkWatch.mockResolvedValueOnce(["/b"]);
    readTree.mockImplementation(async () => [file("/b", "new.md")]);
    await useStore.getState().catchUp();
    expect(startWatch).toHaveBeenCalledWith(["/a", "/b"]);
    expect(calls()).toEqual(["/b"]);
  });

  it("reads one Place's tree when its events were lost, and arms the watch again", async () => {
    load(["/a", "/b"], [[file("/a", "x.md")], [file("/b", "y.md")]]);
    readTree.mockImplementation(async () => [file("/a", "x.md"), file("/a", "w.md")]);
    await useStore.getState().handleWatchLost(["/a"]);
    expect(startWatch).toHaveBeenCalledWith(["/a", "/b"]);
    expect(calls()).toEqual(["/a"]);
    expect(useStore.getState().tree[0].children).toHaveLength(2);
  });

  it("checks linked notes by size and reads the folder of one whose target is gone", async () => {
    load(
      ["/a"],
      [[file("/a", "AGENTS.md", 5), file("/a", "CLAUDE.md", 5, { link: true }), folder("/a", "sub", [file("/a/sub", "L.md", 3, { link: true })])]],
    );
    vi.mocked(fs.fileSize).mockImplementation(async (path) => (path === "/a/CLAUDE.md" ? 9 : null));
    readTree.mockImplementation(async () => []);
    const notes = useStore.getState().notes;
    await useStore.getState().catchUp();
    const a = useStore.getState().tree[0].children!;
    expect(a.find((n) => n.name === "CLAUDE.md")?.size).toBe(9);
    // The dangling link's folder is read; nothing else is.
    expect(calls()).toEqual(["/a/sub"]);
    expect(useStore.getState().notes).not.toBe(notes);
  });
});

describe("changes while a scan runs", () => {
  it("survive: the folder they changed is read again once the scan lands", async () => {
    load(["/a"], [[file("/a", "old.md")]]);
    let release!: () => void;
    readTree.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve([file("/a", "old.md")]))),
    );
    readTree.mockImplementation(async () => [file("/a", "old.md"), file("/a", "new.md")]);
    const scan = useStore.getState().refresh(true);
    await vi.waitFor(() => expect(readTree).toHaveBeenCalledTimes(1));
    await useStore.getState().handleFsChange(["/a/new.md"]);
    // Nothing was spliced into the tree that the scan would overwrite.
    expect(readTree).toHaveBeenCalledTimes(1);
    release();
    await scan;
    await vi.waitFor(() =>
      expect(useStore.getState().tree[0].children?.map((n) => n.name)).toEqual(["old.md", "new.md"]),
    );
    expect(calls()).toEqual(["/a", "/a"]);
  });

  it("also survive when the scan was superseded", async () => {
    load(["/a"], [[file("/a", "old.md")]]);
    let release!: () => void;
    readTree.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve([file("/a", "old.md")]))),
    );
    readTree.mockImplementation(async () => [file("/a", "old.md")]);
    const first = useStore.getState().refresh(true);
    await vi.waitFor(() => expect(readTree).toHaveBeenCalledTimes(1));
    const second = useStore.getState().refresh(true);
    await second;
    readTree.mockImplementation(async () => [file("/a", "old.md"), file("/a", "new.md")]);
    // `second` is done and `first` is still reading: an event now must wait.
    await useStore.getState().handleFsChange(["/a/new.md"]);
    release();
    await first;
    await vi.waitFor(() =>
      expect(useStore.getState().tree[0].children?.map((n) => n.name)).toEqual(["old.md", "new.md"]),
    );
  });

  it("keep a size the scan read before the edit", async () => {
    load(["/a"], [[file("/a", "n.md", 1)]]);
    let release!: () => void;
    readTree.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve([file("/a", "n.md", 1)]))),
    );
    vi.mocked(fs.readNote).mockResolvedValueOnce("twelve bytes");
    pathExists.mockResolvedValue(true);
    const scan = useStore.getState().refresh(true);
    await vi.waitFor(() => expect(readTree).toHaveBeenCalledTimes(1));
    await useStore.getState().handleFsChange(["/a/n.md"]);
    release();
    await scan;
    expect(useStore.getState().tree[0].children![0].size).toBe(12);
  });
});

describe("churn that shows nothing", () => {
  it("temporary files and lock folders that came and went cause no scan", async () => {
    load(["/a"], [[file("/a", "x.md")]]);
    await useStore.getState().handleFsChange(["/a/x.json.tmp.123", "/a/.lock", "/a/job.lock"]);
    await useStore.getState().handleFsGone(["/a/x.json.tmp.123", "/a/y.json.tmp.9", "/a/notes.bak"]);
    expect(readTree).not.toHaveBeenCalled();
  });

  it("a folder that is on disk and not in the tree is read for", async () => {
    load(["/a"], [[file("/a", "x.md")]]);
    pathExists.mockResolvedValueOnce(true);
    readTree.mockResolvedValueOnce([file("/a", "x.md"), folder("/a", "new.v2")]);
    await useStore.getState().handleFsChange(["/a/new.v2"]);
    expect(calls()).toEqual(["/a"]);
  });

  it("a dotted folder moved out of the Place is read for", async () => {
    load(["/a"], [[file("/a", "x.md"), folder("/a", "foo.bak", [file("/a/foo.bak", "n.md")])]]);
    readTree.mockResolvedValueOnce([file("/a", "x.md")]);
    await useStore.getState().handleFsGone(["/a/foo.bak"]);
    expect(calls()).toEqual(["/a"]);
    expect(useStore.getState().tree[0].children?.map((n) => n.name)).toEqual(["x.md"]);
    expect(useStore.getState().notes.map((n) => n.name)).toEqual(["x.md"]);
  });

  it("a gone folder the tree holds is read for through a change event too", async () => {
    load(["/a"], [[folder("/a", "foo.bak", [file("/a/foo.bak", "n.md")])]]);
    readTree.mockResolvedValueOnce([]);
    await useStore.getState().handleFsChange(["/a/foo.bak"]);
    expect(calls()).toEqual(["/a"]);
  });
});

describe("sizes follow the notes without a scan", () => {
  it("our own save updates the row in every copy, by UTF-8 bytes, and leaves notes alone", async () => {
    load(
      ["/a", "/a/in"],
      [[folder("/a", "in", [file("/a/in", "n.md", 1)])], [file("/a/in", "n.md", 1)]],
    );
    const notes = useStore.getState().notes;
    useStore.setState({ activePath: "/a/in/n.md", diskText: "x", activeContent: "x", status: "dirty" });
    await useStore.getState().save("héllo 😀");
    const bytes = new TextEncoder().encode("héllo 😀").length;
    const state = useStore.getState();
    expect(state.tree[0].children![0].children![0].size).toBe(bytes);
    expect(state.tree[1].children![0].size).toBe(bytes);
    expect(state.notes).toBe(notes);
    expect(readTree).not.toHaveBeenCalled();
  });

  it("a save that leaves the size as it was leaves the tree alone", async () => {
    load(["/a"], [[file("/a", "n.md", 3)]]);
    useStore.setState({ activePath: "/a/n.md", diskText: "abc", activeContent: "abc", status: "dirty" });
    const tree = useStore.getState().tree;
    await useStore.getState().save("xyz");
    expect(useStore.getState().tree).toBe(tree);
  });

  it("an outside edit to a known note updates its size and costs no scan", async () => {
    load(["/a"], [[file("/a", "n.md", 1)]]);
    const notes = useStore.getState().notes;
    pathExists.mockResolvedValue(true);
    vi.mocked(fs.readNote).mockResolvedValueOnce("日本語");
    await useStore.getState().handleFsChange(["/a/n.md"]);
    expect(useStore.getState().tree[0].children![0].size).toBe(9);
    expect(useStore.getState().notes).toBe(notes);
    expect(readTree).not.toHaveBeenCalled();
  });

  it("a size change does not ask git for every repository again", async () => {
    load(["/a"], [[file("/a", "n.md", 1)]]);
    await useStore.getState().save("");
    useStore.setState({ activePath: "/a/n.md", diskText: "x", activeContent: "x", status: "dirty" });
    vi.mocked(fs.gitDirty).mockClear();
    await useStore.getState().save("longer text");
    expect(fs.gitDirty).not.toHaveBeenCalled();
  });
});

describe("a repository made in a listed folder", () => {
  it("marks the folder, without a scan, and asks git about it", async () => {
    load(["/a"], [[folder("/a", "proj", [file("/a/proj", "n.md")]), folder("/a", "other")]]);
    const notes = useStore.getState().notes;
    await useStore.getState().refreshGitDirty();
    vi.mocked(fs.gitDirty).mockClear();
    await useStore.getState().handleGitChange(["/a/proj"]);
    const [proj, other] = useStore.getState().tree[0].children!;
    expect(proj.repo).toBe(true);
    expect(other.repo).toBeUndefined();
    expect(readTree).not.toHaveBeenCalled();
    expect(useStore.getState().notes).toBe(notes);
    expect(fs.gitDirty).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fs.gitDirty).mock.calls[0][0]).toEqual(["/a", "/a/proj"]);
  });

  it("leaves a Place root and an unknown folder as they are", async () => {
    load(["/a"], [[file("/a", "n.md")]]);
    const tree = useStore.getState().tree;
    await useStore.getState().handleGitChange(["/a", "/elsewhere"]);
    expect(useStore.getState().tree).toBe(tree);
  });
});

describe("arming the watch", () => {
  it("is done before the first read, and before a new Place is read", async () => {
    const order: string[] = [];
    startWatch.mockImplementation(async (roots) => void order.push(`watch ${roots.join(",")}`));
    readTree.mockImplementation(async (root) => {
      order.push(`read ${root}`);
      return [];
    });
    useStore.setState({ places: ["/a"], tree: [], notes: [] });
    await useStore.getState().refresh();
    await useStore.getState().addPlace("/b");
    expect(order).toEqual(["watch /a", "read /a", "watch /a,/b", "read /b"]);
  });

  it("is asked for once per refresh and never after it", async () => {
    useStore.setState({ places: ["/a"], tree: [], notes: [] });
    await useStore.getState().refresh();
    await Promise.resolve();
    expect(startWatch).toHaveBeenCalledTimes(1);
  });
});

describe("overlapping reads (T98)", () => {
  /** Every readTree waits; `land(i, tree)` settles the i-th one. */
  function held() {
    const waiting: ((nodes: TreeNode[]) => void)[] = [];
    readTree.mockImplementation(() => new Promise<TreeNode[]>((resolve) => waiting.push(resolve)));
    return waiting;
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const names = (p: string) =>
    useStore.getState().tree.find((n) => n.path === p)!.children!.map((n) => n.name);

  it("an older read of a folder never lands over a newer one", async () => {
    load(["/a"], [[file("/a", "x.md")]]);
    const waiting = held();
    const first = useStore.getState().refreshDirs(["/a"]);
    await flush();
    const second = useStore.getState().refreshDirs(["/a"]);
    await flush();
    // Land the newest read first when both are out, else in order.
    if (waiting.length > 1) waiting[1]([file("/a", "new.md")]);
    waiting[0]([file("/a", "old.md")]);
    await flush();
    if (waiting.length > 1) waiting[1]([file("/a", "new.md")]);
    await Promise.all([first, second]);
    expect(names("/a")).toEqual(["new.md"]);
  });

  it("a folder read before Show hidden files changed is read again", async () => {
    load(["/a"], [[file("/a", "x.md")]]);
    const waiting = held();
    const first = useStore.getState().refreshDirs(["/a"]);
    await flush();
    useStore.setState({ showHidden: true });
    waiting[0]([file("/a", "x.md")]);
    await flush();
    expect(readTree).toHaveBeenLastCalledWith("/a", true);
    waiting[1]([file("/a", ".h.md")]);
    await first;
    expect(names("/a")).toEqual([".h.md"]);
  });

  it("events lost during a full scan are read for after it, not overwritten by it", async () => {
    load(["/a", "/b"], [[], []]);
    const waiting = held();
    const full = useStore.getState().refresh(true);
    await flush();
    expect(waiting).toHaveLength(2);
    const lost = useStore.getState().handleWatchLost(["/a"]);
    await flush();
    for (const land of waiting.slice(2)) land([file("/a", "new.md")]);
    await flush();
    waiting[0]([file("/a", "old.md")]);
    waiting[1]([]);
    await Promise.all([full, lost]);
    expect(names("/a")).toEqual(["new.md"]);
  });

  it("a change made while a new Place is first read is read for after it", async () => {
    load(["/a"], [[]]);
    const waiting = held();
    const adding = useStore.getState().addPlace("/n");
    await flush();
    await flush();
    void useStore.getState().handleFsChange(["/n/late.md"]);
    await flush();
    const early = waiting.length;
    waiting[0]([file("/n", "x.md")]);
    await flush();
    await flush();
    expect(early).toBe(1);
    waiting[1]([file("/n", "late.md"), file("/n", "x.md")]);
    await adding;
    await flush();
    expect(names("/n")).toEqual(["late.md", "x.md"]);
  });
});

describe("sizes after a review (T98)", () => {
  it("Revert all updates the row", async () => {
    load(["/a"], [[file("/a", "x.md", 99)]]);
    useStore.setState({ changes: { "/a/x.md": { before: "four", after: "longer text", at: 0 } as never } });
    await useStore.getState().revertChange("/a/x.md");
    expect(useStore.getState().tree[0].children![0].size).toBe(4);
  });
});
