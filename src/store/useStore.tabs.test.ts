import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/path", () => ({
  dirname: vi.fn(),
  homeDir: vi.fn(async () => "/home/me"),
}));
vi.mock("../lib/fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/fs")>();
  return {
    ...actual,
    readTree: vi.fn(async () => []),
    readNote: vi.fn(async () => "original"),
    writeNote: vi.fn(async () => {}),
    pathExists: vi.fn(async () => true),
    trashPath: vi.fn(async () => {}),
    startWatch: vi.fn(async () => {}),
    renameNoteFile: vi.fn(async () => "/notes/Renamed.md"),
  };
});

const { useStore, openNextInNewTab } = await import("./useStore");
const { useModalPrompt } = await import("./useModalPrompt");
const { setBufferSerializer } = await import("../lib/editorBuffer");
const fs = await import("../lib/fs");
const writeNote = vi.mocked(fs.writeNote);

const A = "/notes/A.md";
const B = "/notes/B.md";
const C = "/notes/C.md";
const get = () => useStore.getState();

function resetStore(): void {
  writeNote.mockClear();
  useModalPrompt.setState({ pending: null });
  setBufferSerializer(null);
  for (const key of [
    "monocle:places",
    "monocle:expanded",
    "monocle:collapsedPlaces",
    "monocle:favorites",
    "monocle:tabs",
    "monocle:lastNote",
  ]) {
    localStorage.removeItem(key);
  }
  useStore.setState({
    places: ["/notes"],
    favorites: [],
    collapsedPlaces: new Set<string>(),
    notes: [A, B, C].map((path) => ({ name: path.split("/").pop()!, path })),
    tree: [],
    expanded: new Set<string>(),
    activePath: null,
    folderPage: null,
    selectedDir: null,
    activeContent: "",
    status: "idle",
    error: null,
    tabs: [{ id: 1, path: null, folder: null }],
    activeTab: 1,
  });
}

/** Tabs showing A, B and C, with the first selected. */
async function threeTabs() {
  await get().openNote(A);
  await get().newTab({ path: B });
  await get().newTab({ path: C });
  await get().selectTabAt(0);
  return get().tabs.map((t) => t.id);
}

describe("tabs", () => {
  beforeEach(resetStore);

  it("opening a note sets the selected tab's path", async () => {
    await get().openNote(A);
    expect(get().tabs).toHaveLength(1);
    expect(get().tabs[0]).toMatchObject({ path: A, folder: null });
  });

  it("opening a folder page sets folder and clears path", async () => {
    await get().openNote(A);
    await get().openFolder("/notes/sub");
    expect(get().tabs[0]).toMatchObject({ path: null, folder: "/notes/sub" });
    expect(get().folderPage).toBe("/notes/sub");
  });

  it("newTab appends a tab, selects it and shows the current folder", async () => {
    await get().openNote("/notes/sub/X.md");
    await get().newTab();
    const { tabs, activeTab } = get();
    expect(tabs).toHaveLength(2);
    expect(tabs[1].id).toBe(activeTab);
    expect(tabs[1]).toMatchObject({ path: null, folder: "/notes/sub" });
    expect(get().folderPage).toBe("/notes/sub");
    expect(get().activePath).toBeNull();
    // The first tab keeps its note.
    expect(tabs[0].path).toBe("/notes/sub/X.md");
  });

  it("selectTab shows that tab's note and the other tab keeps its path", async () => {
    await get().openNote(A);
    await get().newTab({ path: B });
    expect(get().activePath).toBe(B);
    const [first, second] = get().tabs;
    await get().selectTab(first.id);
    expect(get().activePath).toBe(A);
    expect(get().activeTab).toBe(first.id);
    expect(get().tabs.find((t) => t.id === second.id)?.path).toBe(B);
    expect(get().tabs.find((t) => t.id === first.id)?.path).toBe(A);
  });

  it("opening a note shown in another tab selects that tab (no duplicate)", async () => {
    await get().openNote(A);
    await get().newTab({ path: B });
    const firstId = get().tabs[0].id;
    await get().openNote(A);
    expect(get().activeTab).toBe(firstId);
    expect(get().activePath).toBe(A);
    expect(get().tabs).toHaveLength(2);
    expect(get().tabs.filter((t) => t.path === A)).toHaveLength(1);
    expect(get().tabs.filter((t) => t.path === B)).toHaveLength(1);
  });

  it("openNextInNewTab then openNote opens in a new tab", async () => {
    await get().openNote(A);
    openNextInNewTab();
    await get().openNote(B);
    expect(get().tabs.map((t) => t.path)).toEqual([A, B]);
    expect(get().activePath).toBe(B);
    expect(get().activeTab).toBe(get().tabs[1].id);
  });

  it("openNextInNewTab then openFolder opens in a new tab", async () => {
    await get().openNote(A);
    openNextInNewTab();
    await get().openFolder("/notes/sub");
    expect(get().tabs).toHaveLength(2);
    expect(get().tabs[0].path).toBe(A);
    expect(get().tabs[1]).toMatchObject({ path: null, folder: "/notes/sub" });
    expect(get().folderPage).toBe("/notes/sub");
  });

  it("the new-tab flag is one-shot", async () => {
    await get().openNote(A);
    openNextInNewTab();
    await get().openNote(B);
    await get().openNote(C);
    expect(get().tabs).toHaveLength(2);
    expect(get().tabs[1].path).toBe(C);
  });

  it("selectTab saves unsaved edits without a prompt", async () => {
    await get().openNote(A);
    await get().newTab({ path: B });
    setBufferSerializer(() => "edited B");
    get().markDirty();
    expect(get().status).toBe("dirty");
    await get().selectTab(get().tabs[0].id);
    expect(writeNote).toHaveBeenCalledWith(B, "edited B");
    expect(useModalPrompt.getState().pending).toBeNull();
    expect(get().activePath).toBe(A);
    expect(get().status).toBe("idle");
  });

  it("closeTab on the active tab selects the right neighbour", async () => {
    const [a, b, c] = await threeTabs();
    await get().selectTab(b);
    expect(await get().closeTab()).toBe(true);
    expect(get().tabs.map((t) => t.id)).toEqual([a, c]);
    expect(get().activeTab).toBe(c);
    expect(get().activePath).toBe(C);
  });

  it("closeTab on the last active tab selects the left neighbour", async () => {
    const [a, b, c] = await threeTabs();
    await get().selectTab(c);
    expect(await get().closeTab()).toBe(true);
    expect(get().tabs.map((t) => t.id)).toEqual([a, b]);
    expect(get().activeTab).toBe(b);
    expect(get().activePath).toBe(B);
  });

  it("closing an inactive tab keeps the view", async () => {
    const [a, b, c] = await threeTabs();
    expect(await get().closeTab(b)).toBe(true);
    expect(get().tabs.map((t) => t.id)).toEqual([a, c]);
    expect(get().activeTab).toBe(a);
    expect(get().activePath).toBe(A);
  });

  it("closing the only tab returns false and keeps it", async () => {
    await get().openNote(A);
    expect(await get().closeTab()).toBe(false);
    expect(get().tabs).toHaveLength(1);
    expect(get().activePath).toBe(A);
  });

  it("cycleTab wraps around in both directions", async () => {
    const [a, b, c] = await threeTabs();
    await get().cycleTab(1);
    expect(get().activeTab).toBe(b);
    await get().cycleTab(1);
    expect(get().activeTab).toBe(c);
    await get().cycleTab(1);
    expect(get().activeTab).toBe(a);
    await get().cycleTab(-1);
    expect(get().activeTab).toBe(c);
  });

  it("selectTabAt picks by index, and 8 or more picks the last", async () => {
    const [, b, c] = await threeTabs();
    await get().selectTabAt(1);
    expect(get().activeTab).toBe(b);
    await get().selectTabAt(8);
    expect(get().activeTab).toBe(c);
    await get().selectTabAt(20);
    expect(get().activeTab).toBe(c);
  });

  it("renaming a note shown in an inactive tab rebases its path", async () => {
    await get().openNote(A);
    await get().newTab({ path: B });
    await get().renameNote(B, "Renamed");
    expect(get().tabs.map((t) => t.path)).toEqual([A, "/notes/Renamed.md"]);
    expect(get().activePath).toBe("/notes/Renamed.md");
  });

  it("renaming a note in an inactive tab leaves the shown note alone", async () => {
    await get().openNote(A);
    await get().newTab({ path: B });
    await get().selectTab(get().tabs[0].id);
    await get().renameNote(B, "Renamed");
    expect(get().tabs.map((t) => t.path)).toEqual([A, "/notes/Renamed.md"]);
    expect(get().activePath).toBe(A);
  });

  it("trashing a note shown in an inactive tab turns it into its folder page", async () => {
    await get().openNote(A);
    await get().newTab({ path: B });
    await get().selectTab(get().tabs[0].id);
    await get().trashEntry(B);
    expect(get().tabs[1]).toMatchObject({ path: null, folder: "/notes" });
    expect(get().tabs[0].path).toBe(A);
    expect(get().activePath).toBe(A);
  });

  it("tabs persist to monocle:tabs with the active index", async () => {
    await get().openNote(A);
    await get().newTab({ path: B });
    let saved = JSON.parse(localStorage.getItem("monocle:tabs")!);
    expect(saved).toEqual({
      tabs: [
        { path: A, folder: null },
        { path: B, folder: null },
      ],
      active: 1,
    });
    await get().selectTabAt(0);
    saved = JSON.parse(localStorage.getItem("monocle:tabs")!);
    expect(saved.active).toBe(0);
  });
});

describe("the path bar", () => {
  it("starts shown, and the toggle is remembered", () => {
    localStorage.clear();
    expect(get().pathBarOpen).toBe(true);
    get().togglePathBar();
    expect(get().pathBarOpen).toBe(false);
    expect(localStorage.getItem("monocle:pathBarOpen")).toBe("0");
    get().togglePathBar();
    expect(localStorage.getItem("monocle:pathBarOpen")).toBe("1");
  });

  it("starts hidden after a restart when it was left hidden", async () => {
    localStorage.setItem("monocle:pathBarOpen", "0");
    vi.resetModules();
    const fresh = await import("./useStore");
    expect(fresh.useStore.getState().pathBarOpen).toBe(false);
    localStorage.clear();
  });
});
