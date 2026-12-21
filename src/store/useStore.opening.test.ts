import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/path", () => ({
  dirname: vi.fn(),
  homeDir: vi.fn(async () => "/home/me"),
  normalize: vi.fn(async (p: string) => p),
}));
const gate = vi.hoisted(() => ({
  reads: new Map<string, { resolve: (t: string) => void; reject: (e: Error) => void }>(),
}));
vi.mock("../lib/fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/fs")>();
  return {
    ...actual,
    readTree: vi.fn(async () => []),
    // A read that waits until the test settles it.
    readNote: vi.fn(
      (path: string) =>
        new Promise<string>((resolve, reject) => {
          gate.reads.set(path, { resolve, reject });
        }),
    ),
    writeNote: vi.fn(async () => {}),
    startWatch: vi.fn(async () => {}),
    allowNote: vi.fn(async () => {}),
    gitNote: vi.fn(async () => null),
    gitInRepo: vi.fn(async (paths: string[]) => paths.map(() => false)),
    gitDirty: vi.fn(async () => ({ notes: [], problem: null })),
  };
});

const { useStore } = await import("./useStore");
const { DISMISS, answerModal, useModalPrompt } = await import("./useModalPrompt");
const { setAutosaveStopper, setBufferSerializer } = await import("../lib/editorBuffer");
const fs = await import("../lib/fs");

const settle = (path: string, text: string) => gate.reads.get(path)!.resolve(text);
const fail = (path: string) => gate.reads.get(path)!.reject(new Error("unreadable"));
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  gate.reads.clear();
  vi.mocked(fs.writeNote).mockClear();
  useModalPrompt.setState({ pending: null });
  setBufferSerializer(null);
  setAutosaveStopper(null);
  localStorage.clear();
  useStore.setState({
    places: ["/notes"],
    tabs: [{ id: 1, path: null, folder: null }],
    activeTab: 1,
    activePath: "/notes/A.md",
    activeContent: "a",
    diskText: "a",
    liveText: "a",
    status: "idle",
    editCount: 0,
    folderPage: null,
    error: null,
    openingPath: null,
    changes: {},
  });
});

describe("opening a note", () => {
  it("names the note being read, and clears it on success", async () => {
    const opening = useStore.getState().openNote("/notes/B.md");
    await flush();
    expect(useStore.getState().openingPath).toBe("/notes/B.md");
    expect(useStore.getState().activePath).toBe("/notes/A.md");
    settle("/notes/B.md", "b");
    await opening;
    expect(useStore.getState().openingPath).toBeNull();
    expect(useStore.getState().activePath).toBe("/notes/B.md");
  });

  it("clears it on error", async () => {
    const opening = useStore.getState().openNote("/notes/B.md");
    await flush();
    fail("/notes/B.md");
    await opening;
    expect(useStore.getState().openingPath).toBeNull();
    expect(useStore.getState().error).toContain("unreadable");
    expect(useStore.getState().activePath).toBe("/notes/A.md");
  });

  it("clears it when the unsaved-changes prompt is dismissed", async () => {
    useStore.getState().markDirty();
    const opening = useStore.getState().openNote("/notes/B.md");
    await flush();
    // Asked before any read starts: nothing is opening yet.
    expect(useStore.getState().openingPath).toBeNull();
    answerModal(DISMISS);
    await opening;
    expect(useStore.getState().openingPath).toBeNull();
    expect(gate.reads.size).toBe(0);
  });

  it("the latest open wins and an older read landing late changes nothing", async () => {
    const first = useStore.getState().openNote("/notes/B.md");
    await flush();
    const second = useStore.getState().openNote("/notes/C.md");
    await flush();
    expect(useStore.getState().openingPath).toBe("/notes/C.md");
    settle("/notes/C.md", "c");
    await second;
    expect(useStore.getState().activePath).toBe("/notes/C.md");
    expect(useStore.getState().openingPath).toBeNull();
    settle("/notes/B.md", "b");
    await first;
    expect(useStore.getState().activePath).toBe("/notes/C.md");
    expect(useStore.getState().liveText).toBe("c");
    expect(useStore.getState().openingPath).toBeNull();
  });

  it("an older read finishing first leaves the newer spinner running", async () => {
    const first = useStore.getState().openNote("/notes/B.md");
    await flush();
    const second = useStore.getState().openNote("/notes/C.md");
    await flush();
    settle("/notes/B.md", "b");
    await first;
    expect(useStore.getState().activePath).toBe("/notes/A.md");
    expect(useStore.getState().openingPath).toBe("/notes/C.md");
    settle("/notes/C.md", "c");
    await second;
    expect(useStore.getState().activePath).toBe("/notes/C.md");
  });

  it("an older read failing late does not clear or fail the newer open", async () => {
    const first = useStore.getState().openNote("/notes/B.md");
    await flush();
    const second = useStore.getState().openNote("/notes/C.md");
    await flush();
    fail("/notes/B.md");
    await first;
    expect(useStore.getState().error).toBeNull();
    expect(useStore.getState().openingPath).toBe("/notes/C.md");
    settle("/notes/C.md", "c");
    await second;
  });

  it("a folder opened meanwhile wins over the slow note", async () => {
    const opening = useStore.getState().openNote("/notes/B.md");
    await flush();
    await useStore.getState().openFolder("/notes");
    expect(useStore.getState().openingPath).toBeNull();
    settle("/notes/B.md", "b");
    await opening;
    expect(useStore.getState().activePath).toBeNull();
    expect(useStore.getState().folderPage).toBe("/notes");
  });

  it("asks before replacing edits typed while the read was slow, and saves them on request", async () => {
    setBufferSerializer(() => "typed meanwhile");
    const opening = useStore.getState().openNote("/notes/B.md");
    await flush();
    useStore.getState().markDirty();
    settle("/notes/B.md", "b");
    await flush();
    expect(useModalPrompt.getState().pending?.title).toBe("Unsaved changes");
    expect(useStore.getState().activePath).toBe("/notes/A.md");
    answerModal("save");
    await opening;
    expect(vi.mocked(fs.writeNote)).toHaveBeenCalledWith("/notes/A.md", "typed meanwhile");
    expect(useStore.getState().activePath).toBe("/notes/B.md");
    expect(useStore.getState().openingPath).toBeNull();
  });

  it("keeps the edited note, and clears the spinner, when the late prompt is dismissed", async () => {
    const opening = useStore.getState().openNote("/notes/B.md");
    await flush();
    useStore.getState().markDirty();
    settle("/notes/B.md", "b");
    await flush();
    answerModal(DISMISS);
    await opening;
    expect(useStore.getState().activePath).toBe("/notes/A.md");
    expect(useStore.getState().status).toBe("dirty");
    expect(useStore.getState().openingPath).toBeNull();
    expect(vi.mocked(fs.writeNote)).not.toHaveBeenCalled();
  });

  describe("from tabs", () => {
    beforeEach(() => {
      useStore.setState({
        tabs: [
          { id: 1, path: "/notes/A.md", folder: null },
          { id: 2, path: "/notes/B.md", folder: null },
          { id: 3, path: "/notes/C.md", folder: null },
        ],
        notes: ["A", "B", "C"].map((n) => ({ path: `/notes/${n}.md`, name: `${n}.md` })) as never,
      });
    });

    it("a slow tab left for another never replaces it, whichever read lands first", async () => {
      for (const order of [["B", "C"], ["C", "B"]]) {
        gate.reads.clear();
        useStore.setState({ activeTab: 1, activePath: "/notes/A.md", folderPage: null });
        const first = useStore.getState().selectTab(2);
        await flush();
        const second = useStore.getState().selectTab(3);
        await flush();
        for (const n of order) {
          settle(`/notes/${n}.md`, n);
          await flush();
        }
        await Promise.all([first, second]);
        expect(useStore.getState().activeTab).toBe(3);
        expect(useStore.getState().activePath).toBe("/notes/C.md");
        expect(useStore.getState().folderPage).toBeNull();
        expect(useStore.getState().openingPath).toBeNull();
      }
    });

    it("saves edits typed during a slow switch without asking", async () => {
      setBufferSerializer(() => "typed meanwhile");
      const opening = useStore.getState().selectTab(2);
      await flush();
      useStore.getState().markDirty();
      settle("/notes/B.md", "b");
      await opening;
      expect(useModalPrompt.getState().pending).toBeNull();
      expect(vi.mocked(fs.writeNote)).toHaveBeenCalledWith("/notes/A.md", "typed meanwhile");
      expect(useStore.getState().activePath).toBe("/notes/B.md");
    });

    it("keeps the edited note when that save fails", async () => {
      setBufferSerializer(() => "typed meanwhile");
      vi.mocked(fs.writeNote).mockRejectedValueOnce(new Error("disk full"));
      const opening = useStore.getState().selectTab(2);
      await flush();
      useStore.getState().markDirty();
      settle("/notes/B.md", "b");
      await opening;
      expect(useStore.getState().activePath).toBe("/notes/A.md");
      expect(useStore.getState().folderPage).toBeNull();
      expect(useStore.getState().activeTab).toBe(1);
      expect(useStore.getState().openingPath).toBeNull();
    });
  });

  it("reopening the open note does not put back text older than what was typed", async () => {
    setBufferSerializer(() => "typed meanwhile");
    const opening = useStore.getState().openNote("/notes/A.md");
    await flush();
    useStore.getState().markDirty();
    settle("/notes/A.md", "a");
    await opening;
    expect(useStore.getState().status).toBe("dirty");
    expect(useStore.getState().activeContent).toBe("a");
    expect(useModalPrompt.getState().pending).toBeNull();
    expect(useStore.getState().openingPath).toBeNull();
  });
});
