import { readRightSections } from "../lib/layout";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TreeNode } from "../types";

vi.mock("@tauri-apps/api/path", () => ({
  dirname: vi.fn(),
  homeDir: vi.fn(async () => "/home/me"),
  normalize: vi.fn(async (p: string) => (p === "/link" ? "/real" : p)),
}));
vi.mock("../lib/fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/fs")>();
  return {
    ...actual,
    readTree: vi.fn(async () => []),
    readNote: vi.fn(async () => "original"),
    writeNote: vi.fn(async () => {}),
    createNoteFile: vi.fn(async () => "/notes/untitled.md"),
    trashPath: vi.fn(async () => {}),
    createDirectory: vi.fn(async () => "/notes/untitled folder"),
    startWatch: vi.fn(async () => {}),
    checkWatch: vi.fn(async (roots: string[]) => roots),
    fileSize: vi.fn(async () => null),
    pathExists: vi.fn(async () => false),
    allowNote: vi.fn(async () => {}),
    renameNoteFile: vi.fn(async () => "/notes/Renamed.md"),
    renameDirectory: vi.fn(async () => "/notes/papers"),
    gitNote: vi.fn(async () => null),
    gitInRepo: vi.fn(async (paths: string[]) => paths.map(() => false)),
    gitDirty: vi.fn(async () => ({ notes: [], problem: null })),
    gitCommit: vi.fn(async () => {}),
    gitDiscard: vi.fn(async () => {}),
    gitPush: vi.fn(async () => {}),
    gitFetch: vi.fn(async () => {}),
    gitPull: vi.fn(async () => {}),
  };
});

const { useStore, RECENTS_CAP } = await import("./useStore");
const { DISMISS, answerModal, useModalPrompt } = await import(
  "./useModalPrompt"
);
const { setAutosaveStopper, setBufferSerializer } = await import("../lib/editorBuffer");
const fs = await import("../lib/fs");
const readTree = vi.mocked(fs.readTree);
const writeNote = vi.mocked(fs.writeNote);
const trashPath = vi.mocked(fs.trashPath);

/** Every describe starts from a clean, modal-free store. */
function resetStore(): void {
  readTree.mockClear();
  writeNote.mockClear();
  trashPath.mockClear();
  useModalPrompt.setState({ pending: null });
  setBufferSerializer(null);
  setAutosaveStopper(null);
  localStorage.removeItem("monocle:lastFolder");
  localStorage.removeItem("monocle:places");
  localStorage.removeItem("monocle:collapsedPlaces");
  localStorage.removeItem("monocle:expanded");
  localStorage.removeItem("monocle:showHidden");
  localStorage.removeItem("monocle:contentWidth");
  localStorage.removeItem("monocle:pageTint");
  localStorage.removeItem("monocle:favorites");
  localStorage.removeItem("monocle:recents");
  useStore.setState({
    places: ["/notes"],
    favorites: [],
    recents: [],
    collapsedPlaces: new Set<string>(),
    notes: [],
    tree: [],
    expanded: new Set<string>(),
    activePath: null,
    activeContent: "",
    status: "idle",
    error: null,
    showHidden: false,
    contentWidth: 860,
    tint: "bone",
    editorFocusRequest: 0,
  });
}

describe("useStore", () => {
  beforeEach(resetStore);

  it("bumps loadId when a note is opened", async () => {
    const before = useStore.getState().loadId;
    await useStore.getState().openNote("/notes/A.md");
    expect(useStore.getState().loadId).toBe(before + 1);
  });

  it("renaming the open note keeps the loaded buffer and dirty state", async () => {
    await useStore.getState().openNote("/notes/A.md");
    useStore.getState().markDirty();
    const { loadId } = useStore.getState();

    await useStore.getState().renameNote("/notes/A.md", "Renamed");

    const state = useStore.getState();
    expect(state.activePath).toBe("/notes/Renamed.md");
    expect(state.loadId).toBe(loadId);
    expect(state.status).toBe("dirty");
  });

  it("refuses slashes, colons and leading dots while hidden files are off", async () => {
    const renameNoteFile = vi.mocked(fs.renameNoteFile);
    renameNoteFile.mockClear();
    await useStore.getState().openNote("/notes/A.md");
    for (const [name, expected] of [
      ["a/b", 'A name can\'t contain "/" or ":".'],
      ["a:b", 'A name can\'t contain "/" or ":".'],
      [".hidden", 'A name can\'t start with "." while hidden files are off.'],
    ] as const) {
      expect(await useStore.getState().renameNote("/notes/A.md", name)).toBe(false);
      expect(useStore.getState().error).toBe(expected);
      expect(useStore.getState().activePath).toBe("/notes/A.md");
      expect(useStore.getState().renamingPath).toBeNull();
    }
    expect(renameNoteFile).not.toHaveBeenCalled();
    useStore.setState({ showHidden: true, error: null });
    expect(await useStore.getState().renameNote("/notes/A.md", ".hidden")).toBe(true);
  });

  it("rescans when 'Open With' names a file the list doesn't know", async () => {
    readTree.mockResolvedValueOnce([
      { name: "New.md", path: "/notes/New.md", kind: "file" },
    ]);

    await useStore.getState().openExternalNote("/notes/New.md");

    expect(useStore.getState().notes).toEqual([
      { name: "New.md", path: "/notes/New.md" },
    ]);
    expect(useStore.getState().activePath).toBe("/notes/New.md");
  });

  it("opens a known file without rescanning", async () => {
    useStore.setState({
      notes: [{ name: "A.md", path: "/notes/A.md" }],
    });

    await useStore.getState().openExternalNote("/notes/A.md");

    expect(readTree).not.toHaveBeenCalled();
    expect(useStore.getState().activePath).toBe("/notes/A.md");
  });

  it("leaves the caret alone when a note is opened from the list", async () => {
    await useStore.getState().openNote("/notes/A.md");
    expect(useStore.getState().editorFocusRequest).toBe(0);
  });

  it("asks for the caret when a file is opened from outside the app", async () => {
    await useStore.getState().openExternalNote("/notes/A.md");
    expect(useStore.getState().editorFocusRequest).toBe(1);
  });

  it("opens a brand-new note with its name ready to type", async () => {
    await useStore.getState().createNote();
    expect(useStore.getState().activePath).toBe("/notes/untitled.md");
    expect(useStore.getState().renamingPath).toBe("/notes/untitled.md");
  });
});

describe("switching notes with unsaved edits", () => {
  beforeEach(async () => {
    resetStore();
    await useStore.getState().openNote("/notes/A.md");
    useStore.getState().markDirty();
  });

  it("asks, naming the note that has the edits", async () => {
    const switching = useStore.getState().openNote("/notes/B.md");
    const asked = useModalPrompt.getState().pending;
    expect(asked?.title).toBe("Unsaved changes");
    expect(asked?.body).toContain("A.md");
    expect(asked?.actions.map((action) => action.value)).toEqual([
      "discard",
      "save",
    ]);
    answerModal("discard");
    await switching;
  });

  it("stays on the note when the user keeps editing", async () => {
    const switching = useStore.getState().openNote("/notes/B.md");
    answerModal(DISMISS);
    await switching;
    expect(useStore.getState().activePath).toBe("/notes/A.md");
  });

  it("switches and drops the edits on discard", async () => {
    const switching = useStore.getState().openNote("/notes/B.md");
    answerModal("discard");
    await switching;
    expect(useStore.getState().activePath).toBe("/notes/B.md");
    expect(writeNote).not.toHaveBeenCalled();
  });

  it("writes the buffer first when the user saves", async () => {
    setBufferSerializer(() => "edited body");
    const switching = useStore.getState().openNote("/notes/B.md");
    answerModal("save");
    await switching;

    expect(writeNote).toHaveBeenCalledWith("/notes/A.md", "edited body");
    expect(useStore.getState().activePath).toBe("/notes/B.md");
  });

  it("keeps the note open when saving fails, rather than losing the edits", async () => {
    writeNote.mockRejectedValueOnce(new Error("disk full"));
    setBufferSerializer(() => "edited body");

    const switching = useStore.getState().openNote("/notes/B.md");
    answerModal("save");
    await switching;

    expect(useStore.getState().activePath).toBe("/notes/A.md");
    expect(useStore.getState().status).toBe("error");
  });

  it("keeps the note open when there is no buffer to save", async () => {
    const switching = useStore.getState().openNote("/notes/B.md");
    answerModal("save");
    await switching;

    expect(useStore.getState().activePath).toBe("/notes/A.md");
    expect(writeNote).not.toHaveBeenCalled();
  });

  it("adding a place keeps the open note, unsaved edits and all", async () => {
    await useStore.getState().addPlace("/elsewhere");
    expect(useModalPrompt.getState().pending).toBeNull();
    expect(useStore.getState().activePath).toBe("/notes/A.md");
    expect(useStore.getState().status).toBe("dirty");
  });
});

describe("moving to the Trash", () => {
  beforeEach(resetStore);

  const tree = [
    { name: "A.md", path: "/notes/A.md", kind: "file" as const },
    {
      name: "docs",
      path: "/notes/docs",
      kind: "dir" as const,
      children: [
        { name: "x.md", path: "/notes/docs/x.md", kind: "file" as const },
        { name: "y.md", path: "/notes/docs/y.md", kind: "file" as const },
      ],
    },
  ];

  it("moves a file straight away, without asking", async () => {
    useStore.setState({ tree });
    await useStore.getState().trashEntry("/notes/A.md");
    expect(useModalPrompt.getState().pending).toBeNull();
    expect(trashPath).toHaveBeenCalledWith("/notes/A.md");
  });

  it("asks before moving a folder that holds files, naming the count", async () => {
    useStore.setState({ tree });
    const trashing = useStore.getState().trashEntry("/notes/docs");
    const asked = useModalPrompt.getState().pending;
    expect(asked?.body).toContain("docs");
    expect(asked?.body).toContain("2 files");
    expect(trashPath).not.toHaveBeenCalled();
    answerModal("trash");
    await trashing;
    expect(trashPath).toHaveBeenCalledWith("/notes/docs");
  });

  it("keeps the folder when the user cancels", async () => {
    useStore.setState({ tree });
    const trashing = useStore.getState().trashEntry("/notes/docs");
    answerModal(DISMISS);
    await trashing;
    expect(trashPath).not.toHaveBeenCalled();
  });

  it("cancels autosave and asks before trashing the open note with unsaved edits", async () => {
    useStore.setState({ tree, activePath: "/notes/A.md", status: "dirty" });
    const stop = vi.fn();
    setAutosaveStopper(stop);
    const trashing = useStore.getState().trashEntry("/notes/A.md");
    const asked = useModalPrompt.getState().pending;
    expect(asked?.title).toBe("Unsaved changes");
    expect(asked?.body).toContain("A.md");
    expect(stop).toHaveBeenCalled();
    expect(trashPath).not.toHaveBeenCalled();
    answerModal(DISMISS);
    await trashing;
    expect(trashPath).not.toHaveBeenCalled();
    expect(useStore.getState().activePath).toBe("/notes/A.md");
  });

  it("trashes without writing when the user discards the unsaved edits", async () => {
    useStore.setState({ tree, activePath: "/notes/A.md", status: "dirty" });
    setBufferSerializer(() => "edited");
    const trashing = useStore.getState().trashEntry("/notes/A.md");
    answerModal("discard");
    await trashing;
    expect(writeNote).not.toHaveBeenCalled();
    expect(trashPath).toHaveBeenCalledWith("/notes/A.md");
  });

  it("saves the unsaved edits before trashing when the user chooses Save", async () => {
    useStore.setState({ tree, activePath: "/notes/A.md", status: "dirty" });
    setBufferSerializer(() => "edited");
    const order: string[] = [];
    writeNote.mockImplementationOnce(async () => {
      order.push("write");
    });
    trashPath.mockImplementationOnce(async () => {
      order.push("trash");
    });
    const trashing = useStore.getState().trashEntry("/notes/A.md");
    answerModal("save");
    await trashing;
    expect(order).toEqual(["write", "trash"]);
  });

  it("shows the parent folder's page when the open note was trashed", async () => {
    useStore.setState({ tree, activePath: "/notes/docs/x.md" });
    const trashing = useStore.getState().trashEntry("/notes/docs");
    answerModal("trash");
    await trashing;
    expect(useStore.getState().activePath).toBeNull();
    expect(useStore.getState().folderPage).toBe("/notes");
  });

  it("never trashes the root folder", async () => {
    useStore.setState({ tree });
    await useStore.getState().trashEntry("/notes");
    expect(trashPath).not.toHaveBeenCalled();
  });
});

describe("favorites", () => {
  beforeEach(resetStore);

  const stored = () => JSON.parse(localStorage.getItem("monocle:favorites") ?? "null");
  const note = (path: string) => ({ path, kind: "note" as const });
  const folder = (path: string) => ({ path, kind: "folder" as const });

  it("stars and unstars notes and folders, remembering the list", () => {
    useStore.getState().toggleFavorite("/notes/A.md", "note");
    useStore.getState().toggleFavorite("/notes/docs", "folder");
    expect(useStore.getState().favorites).toEqual([note("/notes/A.md"), folder("/notes/docs")]);
    expect(stored()).toEqual([note("/notes/A.md"), folder("/notes/docs")]);
    useStore.getState().toggleFavorite("/notes/A.md", "note");
    expect(useStore.getState().favorites).toEqual([folder("/notes/docs")]);
    expect(stored()).toEqual([folder("/notes/docs")]);
  });

  it("follows a renamed note", async () => {
    useStore.setState({ favorites: [note("/notes/A.md"), note("/notes/B.md")] });
    await useStore.getState().renameNote("/notes/A.md", "Renamed");
    expect(useStore.getState().favorites).toEqual([note("/notes/Renamed.md"), note("/notes/B.md")]);
    expect(stored()).toEqual([note("/notes/Renamed.md"), note("/notes/B.md")]);
  });

  it("renaming a folder rebases folded Places and changed notes", async () => {
    const notice = { before: "old\n", after: "new\n", at: 1 };
    useStore.setState({
      places: ["/notes", "/notes/docs"],
      collapsedPlaces: new Set(["/notes/docs"]),
      tree: [
        {
          name: "notes",
          path: "/notes",
          kind: "dir",
          place: true,
          children: [
            {
              name: "docs",
              path: "/notes/docs",
              kind: "dir",
              place: true,
              children: [{ name: "x.md", path: "/notes/docs/x.md", kind: "file" }],
            },
          ],
        },
      ],
      changes: { "/notes/docs/x.md": notice },
      fileRevs: { "/notes/docs/x.md": 2 },
    });
    readTree.mockResolvedValueOnce([
      {
        name: "papers",
        path: "/notes/papers",
        kind: "dir",
        children: [{ name: "x.md", path: "/notes/papers/x.md", kind: "file" }],
      },
    ]);
    await useStore.getState().renameEntry("/notes/docs", "papers");
    const state = useStore.getState();
    expect(state.places).toEqual(["/notes", "/notes/papers"]);
    expect(state.collapsedPlaces.has("/notes/papers")).toBe(true);
    expect(state.collapsedPlaces.has("/notes/docs")).toBe(false);
    expect(JSON.parse(localStorage.getItem("monocle:collapsedPlaces")!)).toEqual([
      "/notes/papers",
    ]);
    expect(state.changes["/notes/papers/x.md"]).toEqual(notice);
    expect(state.changes["/notes/docs/x.md"]).toBeUndefined();
    expect(state.fileRevs["/notes/papers/x.md"]).toBe(2);
    expect(state.fileRevs["/notes/docs/x.md"]).toBeUndefined();
    readTree.mockImplementation(async () => []);
  });

  it("follows a renamed folder and the notes inside it", async () => {
    useStore.setState({
      tree: [{ name: "docs", path: "/notes/docs", kind: "dir", children: [] }],
      favorites: [folder("/notes/docs"), note("/notes/docs/x.md"), note("/notes/A.md")],
    });
    await useStore.getState().renameEntry("/notes/docs", "papers");
    const moved = [folder("/notes/papers"), note("/notes/papers/x.md"), note("/notes/A.md")];
    expect(useStore.getState().favorites).toEqual(moved);
    expect(stored()).toEqual(moved);
  });

  it("drops what went to the Trash, and anything inside it", async () => {
    useStore.setState({
      tree: [
        { name: "A.md", path: "/notes/A.md", kind: "file" },
        { name: "docs", path: "/notes/docs", kind: "dir", children: [] },
      ],
      favorites: [
        note("/notes/A.md"),
        folder("/notes/docs"),
        note("/notes/docs/x.md"),
        note("/notes/B.md"),
      ],
    });
    await useStore.getState().trashEntry("/notes/A.md");
    await useStore.getState().trashEntry("/notes/docs");
    expect(useStore.getState().favorites).toEqual([note("/notes/B.md")]);
    expect(stored()).toEqual([note("/notes/B.md")]);
  });
});

describe("switching without unsaved edits", () => {
  beforeEach(resetStore);

  it("does not ask", async () => {
    await useStore.getState().openNote("/notes/A.md");
    await useStore.getState().openNote("/notes/B.md");
    expect(useModalPrompt.getState().pending).toBeNull();
    expect(useStore.getState().activePath).toBe("/notes/B.md");
  });
});

describe("the tree", () => {
  beforeEach(resetStore);

  it("collapses every folder at once", () => {
    useStore.setState({ expanded: new Set(["/notes/projects", "/notes/travel"]) });
    useStore.getState().collapseAll();
    expect(useStore.getState().expanded.size).toBe(0);
  });


});

describe("hidden files", () => {
  beforeEach(resetStore);

  it("rescans with them when the toggle is turned on", async () => {
    await useStore.getState().setShowHidden(true);
    expect(useStore.getState().showHidden).toBe(true);
    expect(readTree).toHaveBeenLastCalledWith("/notes", true);
  });

  it("keeps the choice for the next launch", async () => {
    localStorage.setItem("monocle:showHidden", "1");
    localStorage.setItem("monocle:lastFolder", "/notes");
    useStore.setState({ showHidden: false });

    await useStore.getState().init();
    expect(useStore.getState().showHidden).toBe(true);
    expect(readTree).toHaveBeenLastCalledWith("/notes", true);
  });

  it("scans without them by default", async () => {
    await useStore.getState().refresh();
    expect(readTree).toHaveBeenLastCalledWith("/notes", false);
  });
});

describe("page width", () => {
  beforeEach(resetStore);

  it("clamps the slider to the column's bounds", () => {
    useStore.getState().setContentWidth(5000);
    expect(useStore.getState().contentWidth).toBe(1200);

    useStore.getState().setContentWidth(100);
    expect(useStore.getState().contentWidth).toBe(560);
  });

  it("keeps a dragged width whole, so the hairline stays on a pixel", () => {
    useStore.getState().setContentWidth(732.6);
    expect(useStore.getState().contentWidth).toBe(733);
  });

  it("keeps the width for the next launch", () => {
    useStore.getState().setContentWidth(1000);
    expect(localStorage.getItem("monocle:contentWidth")).toBe("1000");
  });
});

describe("page tint", () => {
  beforeEach(resetStore);

  it("keeps the tint for the next launch", () => {
    useStore.getState().setTint("rose");
    expect(useStore.getState().tint).toBe("rose");
    expect(localStorage.getItem("monocle:pageTint")).toBe("rose");
  });
});

describe("side panes", () => {
  beforeEach(() => {
    resetStore();
    localStorage.removeItem("monocle:leftOpen");
    localStorage.removeItem("monocle:rightOpen");
    localStorage.removeItem("monocle:rightSections");
    useStore.setState({
      leftOpen: true,
      rightOpen: true,
      rightSections: { outline: true, changes: true, context: false },
    });
  });

  it("toggles each pane on its own and remembers it", () => {
    useStore.getState().toggleLeft();
    expect(useStore.getState().leftOpen).toBe(false);
    expect(useStore.getState().rightOpen).toBe(true);
    expect(localStorage.getItem("monocle:leftOpen")).toBe("0");

    useStore.getState().toggleRight();
    expect(useStore.getState().rightOpen).toBe(false);
    expect(localStorage.getItem("monocle:rightOpen")).toBe("0");
  });

  it("reopens a closed pane", () => {
    useStore.getState().toggleLeft();
    useStore.getState().toggleLeft();
    expect(useStore.getState().leftOpen).toBe(true);
    expect(localStorage.getItem("monocle:leftOpen")).toBe("1");
  });

  it("remembers which of the right panel's sections are open", () => {
    useStore.getState().toggleSection("changes");
    expect(useStore.getState().rightSections.changes).toBe(false);
    const saved = JSON.parse(localStorage.getItem("monocle:rightSections")!);
    expect(saved).toEqual({ outline: true, changes: false, context: false });
    expect(readRightSections(localStorage)).toEqual(saved);
  });
});


describe("changes made outside the app", () => {
  const readNote = vi.mocked(fs.readNote);

  afterEach(() => {
    readNote.mockReset();
    readNote.mockImplementation(async () => "original");
  });

  beforeEach(async () => {
    resetStore();
    readNote.mockReset();
    readNote.mockResolvedValue("one\ntwo\n");
    useStore.setState({ changes: {} });
    await useStore.getState().openNote("/notes/A.md");
  });

  it("shows an outside edit to the open, untouched note and records it", async () => {
    readNote.mockResolvedValue("one\nTWO\n");
    await useStore.getState().handleFsChange(["/notes/A.md"]);
    const state = useStore.getState();
    expect(state.activeContent).toBe("one\nTWO\n");
    expect(state.changes["/notes/A.md"]).toMatchObject({ before: "one\ntwo\n", after: "one\nTWO\n" });
  });

  it("keeps unsaved edits in the editor and only records the change", async () => {
    useStore.getState().markDirty();
    const loadId = useStore.getState().loadId;
    readNote.mockResolvedValue("one\nTWO\n");
    await useStore.getState().handleFsChange(["/notes/A.md"]);
    expect(useStore.getState().loadId).toBe(loadId);
    expect(useStore.getState().changes["/notes/A.md"]).toBeDefined();
    expect(useStore.getState().status).toBe("dirty");
  });

  it("marks a file that is not open, comparing with what we last saw", async () => {
    readNote.mockResolvedValueOnce("b1\n");
    await useStore.getState().openNote("/notes/B.md");
    await useStore.getState().openNote("/notes/A.md");
    readNote.mockResolvedValue("b2\n");
    await useStore.getState().handleFsChange(["/notes/B.md"]);
    expect(useStore.getState().changes["/notes/B.md"]).toMatchObject({ before: "b1\n", after: "b2\n" });
  });

  it("stacks two outside edits to the open note into one change from the original", async () => {
    readNote.mockResolvedValue("one\nTWO\n");
    await useStore.getState().handleFsChange(["/notes/A.md"]);
    readNote.mockResolvedValue("ONE\nTWO\n");
    await useStore.getState().handleFsChange(["/notes/A.md"]);
    expect(useStore.getState().changes["/notes/A.md"]).toMatchObject({
      before: "one\ntwo\n",
      after: "ONE\nTWO\n",
    });
    writeNote.mockClear();
    await useStore.getState().revertChange("/notes/A.md");
    expect(writeNote).toHaveBeenCalledWith("/notes/A.md", "one\ntwo\n");
    expect(useStore.getState().activeContent).toBe("one\ntwo\n");
  });

  it("stacks two outside edits to a note that is not open", async () => {
    readNote.mockResolvedValueOnce("b1\n");
    await useStore.getState().openNote("/notes/B.md");
    await useStore.getState().openNote("/notes/A.md");
    readNote.mockResolvedValue("b2\n");
    await useStore.getState().handleFsChange(["/notes/B.md"]);
    readNote.mockResolvedValue("b3\n");
    await useStore.getState().handleFsChange(["/notes/B.md"]);
    expect(useStore.getState().changes["/notes/B.md"]).toMatchObject({ before: "b1\n", after: "b3\n" });
  });

  it("clears the change when a second edit puts the original text back", async () => {
    readNote.mockResolvedValue("one\nTWO\n");
    await useStore.getState().handleFsChange(["/notes/A.md"]);
    readNote.mockResolvedValue("one\ntwo\n");
    await useStore.getState().handleFsChange(["/notes/A.md"]);
    expect(useStore.getState().changes["/notes/A.md"]).toBeUndefined();
    expect(useStore.getState().activeContent).toBe("one\ntwo\n");
  });

  it("ignores a change that leaves the text as it was", async () => {
    await useStore.getState().handleFsChange(["/notes/A.md"]);
    expect(useStore.getState().changes).toEqual({});
  });

  it("ignores files that are not markdown", async () => {
    readNote.mockResolvedValue("x");
    await useStore.getState().handleFsChange(["/notes/image.png"]);
    expect(useStore.getState().changes).toEqual({});
  });

  it("Keep change clears the notice and leaves the new text", async () => {
    readNote.mockResolvedValue("one\nTWO\n");
    await useStore.getState().handleFsChange(["/notes/A.md"]);
    await useStore.getState().keepChange("/notes/A.md");
    expect(useStore.getState().changes).toEqual({});
    expect(useStore.getState().activeContent).toBe("one\nTWO\n");
  });

  it("Revert writes the earlier text back and clears the notice", async () => {
    readNote.mockResolvedValue("one\nTWO\n");
    await useStore.getState().handleFsChange(["/notes/A.md"]);
    writeNote.mockClear();
    await useStore.getState().revertChange("/notes/A.md");
    expect(writeNote).toHaveBeenCalledWith("/notes/A.md", "one\ntwo\n");
    expect(useStore.getState().changes).toEqual({});
    expect(useStore.getState().activeContent).toBe("one\ntwo\n");
  });

  it("with unsaved edits, Keep change loads the outside version", async () => {
    useStore.getState().markDirty();
    readNote.mockResolvedValue("one\nTWO\n");
    await useStore.getState().handleFsChange(["/notes/A.md"]);
    await useStore.getState().keepChange("/notes/A.md");
    expect(useStore.getState().activeContent).toBe("one\nTWO\n");
    expect(useStore.getState().status).toBe("idle");
  });

  it("with unsaved edits, Revert saves the editor's text over the outside edit", async () => {
    useStore.getState().markDirty();
    setBufferSerializer(() => "mine\n");
    readNote.mockResolvedValue("one\nTWO\n");
    await useStore.getState().handleFsChange(["/notes/A.md"]);
    writeNote.mockClear();
    await useStore.getState().revertChange("/notes/A.md");
    expect(writeNote).toHaveBeenCalledWith("/notes/A.md", "mine\n");
  });

  describe("one hunk at a time", () => {
    const before = "a\nb\nc\n";
    const after = "A\nb\nC\n";
    beforeEach(() => {
      useStore.setState({
        activePath: "/notes/A.md",
        activeContent: after,
        diskText: after,
        liveText: after,
        status: "idle",
        changes: { "/notes/A.md": { before, after, at: 0 } },
      });
      writeNote.mockClear();
    });

    it("Keep moves one hunk into the reviewed text and leaves the other", () => {
      useStore.getState().keepHunk("/notes/A.md", 0);
      expect(useStore.getState().changes["/notes/A.md"]?.before).toBe("A\nb\nc\n");
      expect(writeNote).not.toHaveBeenCalled();
      useStore.getState().keepHunk("/notes/A.md", 0);
      expect(useStore.getState().changes).toEqual({});
    });

    it("Revert writes one hunk back and leaves the other under review", async () => {
      await useStore.getState().revertHunk("/notes/A.md", 1);
      expect(writeNote).toHaveBeenCalledWith("/notes/A.md", "A\nb\nc\n");
      expect(useStore.getState().activeContent).toBe("A\nb\nc\n");
      expect(useStore.getState().changes["/notes/A.md"]?.after).toBe("A\nb\nc\n");
      await useStore.getState().revertHunk("/notes/A.md", 0);
      expect(useStore.getState().activeContent).toBe(before);
      expect(useStore.getState().changes).toEqual({});
    });

    it("does nothing while the editor holds unsaved edits", async () => {
      useStore.setState({ diskText: before, status: "dirty" });
      useStore.getState().keepHunk("/notes/A.md", 0);
      await useStore.getState().revertHunk("/notes/A.md", 0);
      expect(writeNote).not.toHaveBeenCalled();
      expect(useStore.getState().changes["/notes/A.md"]?.before).toBe(before);
    });
  });
});

describe("notes git tracks", () => {
  const readNote = vi.mocked(fs.readNote);
  const gitNote = vi.mocked(fs.gitNote);
  const gitInRepo = vi.mocked(fs.gitInRepo);
  const gitCommit = vi.mocked(fs.gitCommit);
  const gitPush = vi.mocked(fs.gitPush);
  const committed = {
    path: "/notes/A.md",
    root: "/notes",
    head: "one\ntwo\n",
    branch: "main",
    remote: true,
    ahead: 0,
    behind: 0,
    host: "github.com",
  };

  beforeEach(async () => {
    resetStore();
    readNote.mockReset();
    readNote.mockResolvedValue("one\ntwo\n");
    gitNote.mockReset();
    gitNote.mockResolvedValue(committed);
    gitInRepo.mockReset();
    gitInRepo.mockImplementation(async (paths) => paths.map(() => true));
    gitCommit.mockClear();
    gitPush.mockClear();
    useStore.setState({ changes: {}, git: null, gitBusy: null });
    await useStore.getState().openNote("/notes/A.md");
    await useStore.getState().refreshGit();
  });

  afterEach(() => {
    readNote.mockReset();
    readNote.mockImplementation(async () => "original");
    gitNote.mockReset();
    gitNote.mockResolvedValue(null);
    gitInRepo.mockReset();
    gitInRepo.mockImplementation(async (paths) => paths.map(() => false));
  });

  it("reads what git knows about the open note", () => {
    expect(useStore.getState().git).toMatchObject({ root: "/notes", branch: "main" });
  });

  it("shows an outside edit to the open note without a notice: git shows it", async () => {
    readNote.mockResolvedValue("one\nTWO\n");
    await useStore.getState().handleFsChange(["/notes/A.md"]);
    const state = useStore.getState();
    expect(state.diskText).toBe("one\nTWO\n");
    expect(state.changes["/notes/A.md"]).toBeUndefined();
  });

  it("still asks when an outside edit meets unsaved edits", async () => {
    useStore.getState().markDirty();
    readNote.mockResolvedValue("one\nTWO\n");
    await useStore.getState().handleFsChange(["/notes/A.md"]);
    expect(useStore.getState().changes["/notes/A.md"]).toBeDefined();
  });

  it("gives a tracked note that is not open no notice", async () => {
    readNote.mockResolvedValue("b\n");
    await useStore.getState().handleFsChange(["/notes/B.md"]);
    expect(useStore.getState().changes["/notes/B.md"]).toBeUndefined();
  });

  it("surfaces a failed git status instead of dropping dots silently", async () => {
    const gitDirty = vi.mocked(fs.gitDirty);
    gitDirty.mockRejectedValueOnce(new Error("fatal: not a git repository"));
    await useStore.getState().refreshGitDirty();
    expect(useStore.getState().gitWarning?.text).toContain("Git couldn't check changes");
    gitDirty.mockResolvedValue({ notes: [], problem: null });
  });

  it("keeps the dots of readable repositories when another one fails", async () => {
    const gitDirty = vi.mocked(fs.gitDirty);
    gitDirty.mockResolvedValueOnce({
      notes: ["/notes/A.md"],
      problem: "fatal: not a git repository",
    });
    await useStore.getState().refreshGitDirty();
    expect(useStore.getState().gitDirty.has("/notes/A.md")).toBe(true);
    expect(useStore.getState().gitWarning?.text).toContain("Git couldn't check changes");
  });

  it("says so when git does not answer for the open note", async () => {
    gitNote.mockRejectedValueOnce("Reading git took too long and was stopped");
    await useStore.getState().refreshGit();
    expect(useStore.getState().git).toBeNull();
    expect(useStore.getState().gitWarning).toEqual({
      kind: "action",
      text: "Git couldn't check changes: Reading git took too long and was stopped.",
    });
  });

  it("matches git-change roots through a symlinked Place", async () => {
    useStore.setState({ git: { ...committed, root: "/real" } });
    gitNote.mockClear();
    await useStore.getState().handleGitChange(["/link"]);
    expect(gitNote).toHaveBeenCalledWith("/notes/A.md");
  });

  it("ignores an older refresh answer that lands after a newer one", async () => {
    let resolveOld!: (value: typeof committed) => void;
    gitNote.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    );
    const older = useStore.getState().refreshGit();
    gitNote.mockResolvedValueOnce({ ...committed, ahead: 3 });
    await useStore.getState().refreshGit();
    expect(useStore.getState().git?.ahead).toBe(3);
    resolveOld({ ...committed, ahead: 0 });
    await older;
    expect(useStore.getState().git?.ahead).toBe(3);
  });

  it("asks git again when HEAD moves in the note's repository, and only then", async () => {
    gitNote.mockClear();
    await useStore.getState().handleGitChange(["/elsewhere"]);
    expect(gitNote).not.toHaveBeenCalled();
    gitNote.mockResolvedValue({ ...committed, ahead: 1 });
    await useStore.getState().handleGitChange(["/notes"]);
    expect(useStore.getState().git?.ahead).toBe(1);
  });

  it("saves unsaved edits, then commits the note alone", async () => {
    setBufferSerializer(() => "one\nthree\n");
    useStore.getState().markDirty();
    gitNote.mockResolvedValue({ ...committed, head: "one\nthree\n", ahead: 1 });
    const done = await useStore.getState().commitNote("Edit A");
    expect(done).toBe(true);
    expect(writeNote).toHaveBeenCalledWith("/notes/A.md", "one\nthree\n");
    expect(gitCommit).toHaveBeenCalledWith("/notes/A.md", "Edit A");
    expect(useStore.getState().git?.head).toBe("one\nthree\n");
    expect(useStore.getState().gitBusy).toBeNull();
  });

  it("waits for a save in flight before committing the latest text", async () => {
    setBufferSerializer(() => "one\nthree\n");
    useStore.getState().markDirty();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const order: string[] = [];
    writeNote.mockImplementationOnce(async () => {
      await gate;
      order.push("write");
    });
    gitCommit.mockImplementationOnce(async () => {
      order.push("commit");
    });
    const saving = useStore.getState().save("one\nthree\n");
    expect(useStore.getState().status).toBe("saving");
    const committing = useStore.getState().commitNote("Edit A");
    await Promise.resolve();
    expect(order).toEqual([]);
    release();
    await saving;
    expect(await committing).toBe(true);
    expect(order).toEqual(["write", "commit"]);
  });

  it("never commits without a message", async () => {
    expect(await useStore.getState().commitNote("   ")).toBe(false);
    expect(gitCommit).not.toHaveBeenCalled();
  });

  it("shows a failed commit as a git warning, not a toast", async () => {
    gitCommit.mockRejectedValueOnce("*** Please tell me who you are.");
    expect(await useStore.getState().commitNote("Edit A")).toBe(false);
    expect(useStore.getState().error).toBeNull();
    expect(useStore.getState().gitWarning).toEqual({
      kind: "action",
      text: "Git needs your name and email to commit. Set them once in Terminal.",
    });
    // The next commit that works clears it.
    expect(await useStore.getState().commitNote("Edit A")).toBe(true);
    expect(useStore.getState().gitWarning).toBeNull();
  });

  it("names the remote when a push is turned down, and keeps the warning on focus", async () => {
    gitPush.mockRejectedValueOnce(" ! [rejected]        main -> main (fetch first)");
    await useStore.getState().pushNote();
    expect(useStore.getState().gitWarning?.text).toBe(
      "GitHub has newer commits. Pull them first, then push.",
    );
    await useStore.getState().refreshGit();
    expect(useStore.getState().gitWarning).not.toBeNull();
  });

  it("says git is missing for a note in a repository, and forgets it on another note", async () => {
    gitNote.mockRejectedValueOnce("git-missing");
    await useStore.getState().refreshGit();
    expect(useStore.getState().git).toBeNull();
    expect(useStore.getState().gitWarning?.kind).toBe("missing");
    await useStore.getState().openNote("/notes/B.md");
    expect(useStore.getState().gitWarning).toBeNull();
  });

  it("discards one hunk back to the last commit", async () => {
    useStore.setState({ diskText: "ONE\ntwo\nthree\n" });
    writeNote.mockClear();
    await useStore.getState().discardGitHunk(0);
    expect(writeNote).toHaveBeenCalledWith("/notes/A.md", "one\ntwo\nthree\n");
  });

  it("asks git about every Place and every repository in the tree", async () => {
    const gitDirty = vi.mocked(fs.gitDirty);
    gitDirty.mockClear();
    // Setting the tree asks too, so every ask answers the same.
    gitDirty.mockResolvedValue({ notes: ["/notes/A.md"], problem: null });
    useStore.setState({
      places: ["/notes"],
      tree: [
        {
          name: "notes",
          path: "/notes",
          kind: "dir",
          place: true,
          children: [
            { name: "app", path: "/notes/app", kind: "dir", repo: true, children: [] },
            { name: "A.md", path: "/notes/A.md", kind: "file" },
          ],
        },
      ],
    });
    await useStore.getState().refreshGitDirty();
    expect(gitDirty).toHaveBeenLastCalledWith(["/notes", "/notes/app"]);
    expect(useStore.getState().gitDirty.has("/notes/A.md")).toBe(true);
    gitDirty.mockResolvedValue({ notes: [], problem: null });
  });

  it("saves, pulls, reloads the note and reads git again", async () => {
    const gitPull = vi.mocked(fs.gitPull);
    gitPull.mockClear();
    setBufferSerializer(() => "one\nmine\n");
    useStore.getState().markDirty();
    readNote.mockResolvedValue("one\nmine\nagent\n");
    gitNote.mockResolvedValue({ ...committed, head: "one\nmine\nagent\n", behind: 0 });
    await useStore.getState().pullNote();
    expect(writeNote).toHaveBeenCalledWith("/notes/A.md", "one\nmine\n");
    expect(gitPull).toHaveBeenCalledWith("/notes/A.md");
    const state = useStore.getState();
    expect(state.activeContent).toBe("one\nmine\nagent\n");
    expect(state.git?.behind).toBe(0);
    expect(state.gitBusy).toBeNull();
  });

  it("a pull that deletes the open note closes it without a warning", async () => {
    const gitPull = vi.mocked(fs.gitPull);
    const readNote = vi.mocked(fs.readNote);
    gitPull.mockClear();
    readNote.mockRejectedValueOnce("No such file or directory");
    await useStore.getState().pullNote();
    const state = useStore.getState();
    expect(state.gitWarning).toBeNull();
    expect(state.error).toBeNull();
    expect(state.activePath).toBeNull();
    expect(state.folderPage).toBe("/notes");
    gitPull.mockReset();
    gitPull.mockImplementation(async () => {});
  });

  it("says why a pull changed nothing", async () => {
    vi.mocked(fs.gitPull).mockRejectedValueOnce(
      "error: Your local changes to the following files would be overwritten by merge:",
    );
    await useStore.getState().pullNote();
    expect(useStore.getState().gitWarning?.text).toBe("Commit or discard your changes first, then pull.");
    expect(useStore.getState().error).toBeNull();
  });

  it("pushes and reads the new count", async () => {
    gitNote.mockResolvedValue({ ...committed, ahead: 0 });
    await useStore.getState().pushNote();
    expect(gitPush).toHaveBeenCalledWith("/notes/A.md");
    expect(useStore.getState().git?.ahead).toBe(0);
  });
});

describe("saving", () => {
  beforeEach(resetStore);

  it("never rewrites a note whose text is what is on disk", async () => {
    await useStore.getState().openNote("/notes/A.md");
    writeNote.mockClear();
    await useStore.getState().save("original");
    expect(writeNote).not.toHaveBeenCalled();
    expect(useStore.getState().status).toBe("idle");
  });

  it("writes when the text changed", async () => {
    await useStore.getState().openNote("/notes/A.md");
    await useStore.getState().save("edited");
    expect(writeNote).toHaveBeenCalledWith("/notes/A.md", "edited");
    expect(useStore.getState().status).toBe("saved");
  });

  it("does not mark the note saved when typing changed it during the write", async () => {
    await useStore.getState().openNote("/notes/A.md");
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    writeNote.mockImplementationOnce(async () => {
      await gate;
    });
    const saving = useStore.getState().save("first");
    useStore.getState().markDirty();
    release();
    await saving;
    expect(useStore.getState().status).toBe("dirty");
    expect(useStore.getState().diskText).toBe("original");
  });

  it("waits for a save in flight before a new tab takes over", async () => {
    await useStore.getState().openNote("/notes/A.md");
    setBufferSerializer(() => "edited");
    useStore.getState().markDirty();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    writeNote.mockClear();
    writeNote.mockImplementationOnce(async () => {
      await gate;
    });
    const saving = useStore.getState().save("edited");
    const opening = useStore.getState().newTab();
    await Promise.resolve();
    expect(useStore.getState().tabs).toHaveLength(1);
    release();
    await saving;
    await opening;
    expect(writeNote).toHaveBeenCalledWith("/notes/A.md", "edited");
    expect(useStore.getState().tabs).toHaveLength(2);
  });

  it("does not apply a late save result to another note", async () => {
    await useStore.getState().openNote("/notes/A.md");
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    writeNote.mockImplementationOnce(async () => {
      await gate;
    });
    const saving = useStore.getState().save("A edit");
    vi.mocked(fs.readNote).mockResolvedValueOnce("B text");
    await useStore.getState().openNote("/notes/B.md");
    release();
    await saving;
    const state = useStore.getState();
    expect(state.activePath).toBe("/notes/B.md");
    expect(state.diskText).toBe("B text");
    expect(state.status).toBe("idle");
  });
});

describe("places", () => {
  beforeEach(resetStore);

  it("starts with the home folder the first time", async () => {
    useStore.setState({ places: [] });
    await useStore.getState().init();
    expect(useStore.getState().places).toEqual(["/home/me"]);
    expect(localStorage.getItem("monocle:places")).toBe(JSON.stringify(["/home/me"]));
  });

  it("carries the old root folder over as the first place", async () => {
    localStorage.setItem("monocle:lastFolder", "/work");
    localStorage.setItem("monocle:expanded:/work", JSON.stringify(["/work/docs"]));
    await useStore.getState().init();
    expect(useStore.getState().places).toEqual(["/work"]);
    expect(useStore.getState().expanded.has("/work/docs")).toBe(true);
  });

  it("reopens the saved places, in order", async () => {
    localStorage.setItem("monocle:places", JSON.stringify(["/b", "/a"]));
    await useStore.getState().init();
    expect(useStore.getState().places).toEqual(["/b", "/a"]);
    expect(useStore.getState().tree.map((n) => [n.path, n.place])).toEqual([
      ["/b", true],
      ["/a", true],
    ]);
  });

  it("refresh re-arms the watcher and adding a Place keeps other missing marks", async () => {
    const startWatch = vi.mocked(fs.startWatch);
    startWatch.mockClear();
    useStore.setState({ places: ["/gone", "/notes"] });
    readTree.mockImplementation(async (root: string) => {
      if (root === "/gone") throw new Error("No such file or directory");
      return [{ name: "A.md", path: `\${root}/A.md`, kind: "file" }];
    });
    await useStore.getState().refresh();
    expect(startWatch).toHaveBeenCalledWith(["/gone", "/notes"]);
    expect(useStore.getState().tree[0].missing).toBe(true);
    expect(useStore.getState().tree[1].missing).toBeUndefined();
    await useStore.getState().addPlace("/two");
    const afterAdd = useStore.getState().tree;
    expect(afterAdd.find((n) => n.path === "/gone")?.missing).toBe(true);
    expect(afterAdd.find((n) => n.path === "/notes")?.missing).toBeUndefined();
    expect(afterAdd.find((n) => n.path === "/two")?.missing).toBeUndefined();
    useStore.getState().removePlace("/two");
    const afterRemove = useStore.getState().tree;
    expect(afterRemove.find((n) => n.path === "/gone")?.missing).toBe(true);
    expect(afterRemove.find((n) => n.path === "/notes")?.missing).toBeUndefined();
  });

  it("rescanning a folder that is there again clears its missing mark", async () => {
    useStore.setState({
      places: ["/gone"],
      tree: [{ name: "gone", path: "/gone", kind: "dir", place: true, missing: true, children: [] }],
    });
    readTree.mockResolvedValueOnce([{ name: "A.md", path: "/gone/A.md", kind: "file" }]);
    await useStore.getState().refreshDirs(["/gone"]);
    expect(useStore.getState().tree[0].missing).toBeUndefined();
    expect(useStore.getState().tree[0].children?.map((n) => n.path)).toEqual(["/gone/A.md"]);
    readTree.mockImplementation(async () => []);
  });

  it("adding a Place during a slow refresh fills every Place and stops loading", async () => {
    let release!: () => void;
    readTree.mockImplementation(async (root: string) =>
      root === "/notes"
        ? [{ name: "A.md", path: "/notes/A.md", kind: "file" }]
        : [{ name: "B.md", path: "/two/B.md", kind: "file" }],
    );
    readTree.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve([{ name: "A.md", path: "/notes/A.md", kind: "file" }]);
        }),
    );
    const scanning = useStore.getState().refresh();
    expect(useStore.getState().loading).toBe(true);
    await useStore.getState().addPlace("/two");
    release();
    await scanning;
    const state = useStore.getState();
    expect(state.loading).toBe(false);
    expect(state.tree.map((n) => n.path)).toEqual(["/notes", "/two"]);
    expect(state.notes.map((n) => n.path)).toEqual(["/notes/A.md", "/two/B.md"]);
    readTree.mockImplementation(async () => []);
  });

  it("adds a place once, removes it, and moves it", async () => {
    await useStore.getState().addPlace("/two");
    await useStore.getState().addPlace("/two");
    expect(useStore.getState().places).toEqual(["/notes", "/two"]);
    useStore.getState().movePlace("/two", -1);
    expect(useStore.getState().places).toEqual(["/two", "/notes"]);
    useStore.getState().removePlace("/two");
    expect(useStore.getState().places).toEqual(["/notes"]);
    expect(JSON.parse(localStorage.getItem("monocle:places")!)).toEqual(["/notes"]);
  });

  it("marks a place it can't read instead of failing the others", async () => {
    localStorage.setItem("monocle:places", JSON.stringify(["/gone", "/notes"]));
    readTree.mockImplementation(async (root) => {
      if (root === "/gone") throw new Error("No such file or directory");
      return [];
    });
    await useStore.getState().init();
    readTree.mockImplementation(async () => []);
    const [gone, notes] = useStore.getState().tree;
    expect(gone.missing).toBe(true);
    expect(notes.missing).toBeUndefined();
  });

  it("folds a place shut and remembers it", () => {
    useStore.getState().toggleDir("/notes");
    expect(useStore.getState().collapsedPlaces.has("/notes")).toBe(true);
    expect(useStore.getState().expanded.has("/notes")).toBe(false);
    expect(localStorage.getItem("monocle:collapsedPlaces")).toBe(JSON.stringify(["/notes"]));
  });

  it("opening a note inside a folded place opens the place again", async () => {
    useStore.getState().toggleDir("/notes");
    await useStore.getState().openNote("/notes/docs/x.md");
    expect(useStore.getState().collapsedPlaces.has("/notes")).toBe(false);
    expect(useStore.getState().expanded.has("/notes/docs")).toBe(true);
  });

  it("never trashes a place's own folder", async () => {
    await useStore.getState().trashEntry("/notes");
    expect(trashPath).not.toHaveBeenCalled();
  });

  it("opens a note outside every place without changing the places", async () => {
    await useStore.getState().openExternalNote("/elsewhere/n.md");
    expect(useStore.getState().places).toEqual(["/notes"]);
    expect(useStore.getState().activePath).toBe("/elsewhere/n.md");
  });

  it("lets in a note outside every place before reading it, and only such a note", async () => {
    const allowNote = vi.mocked(fs.allowNote);
    const readNote = vi.mocked(fs.readNote);
    allowNote.mockClear();
    await useStore.getState().openNote("/notes/A.md");
    expect(allowNote).not.toHaveBeenCalled();
    readNote.mockClear();
    await useStore.getState().openNote("/elsewhere/n.md");
    expect(allowNote).toHaveBeenCalledWith("/elsewhere/n.md");
    expect(allowNote.mock.invocationCallOrder[0]).toBeLessThan(
      readNote.mock.invocationCallOrder[0],
    );
  });

  it("the chevron folds without changing what is open", async () => {
    await useStore.getState().openNote("/notes/A.md");
    useStore.getState().toggleDir("/notes/docs");
    expect(useStore.getState().activePath).toBe("/notes/A.md");
    expect(useStore.getState().folderPage).toBeNull();
  });

  it("opening a folder shows its page and unfolds the folders above it, not the folder", async () => {
    await useStore.getState().openFolder("/notes/docs/deep");
    const state = useStore.getState();
    expect(state.folderPage).toBe("/notes/docs/deep");
    expect(state.activePath).toBeNull();
    expect(state.expanded.has("/notes/docs")).toBe(true);
    expect(state.expanded.has("/notes/docs/deep")).toBe(false);
  });

  it("opening a folder from the tree leaves the tree as it is", async () => {
    await useStore.getState().openFolder("/notes/docs/deep", false);
    expect(useStore.getState().folderPage).toBe("/notes/docs/deep");
    expect(useStore.getState().expanded.size).toBe(0);
  });
});

describe("the tree follows Finder", () => {
  const sub = (children: TreeNode[]): TreeNode => ({
    name: "docs",
    path: "/notes/docs",
    kind: "dir",
    hasNotes: children.length > 0,
    children,
  });
  const note: TreeNode = { name: "x.md", path: "/notes/docs/x.md", kind: "file" };

  beforeEach(() => {
    resetStore();
    useStore.setState({ tree: [sub([note])], notes: [{ name: "x.md", path: note.path }] });
  });

  it("drops a note moved to the Trash, rescanning only its folder", async () => {
    readTree.mockResolvedValueOnce([]);
    await useStore.getState().handleFsChange(["/notes/docs/x.md"]);
    expect(readTree).toHaveBeenCalledTimes(1);
    expect(readTree).toHaveBeenCalledWith("/notes/docs", false);
    expect(useStore.getState().tree[0].children).toEqual([]);
    expect(useStore.getState().tree[0].hasNotes).toBe(false);
    expect(useStore.getState().notes).toEqual([]);
  });

  it("shows a folder made in Finder by rescanning from the nearest folder it knows", async () => {
    const made: TreeNode = { name: "new", path: "/notes/docs/new", kind: "dir", children: [], hasNotes: false };
    readTree.mockResolvedValueOnce([note, made]);
    // The folder is on disk (a folder gone again is not rescanned for).
    vi.mocked(fs.pathExists).mockResolvedValueOnce(true);
    await useStore.getState().handleFsChange(["/notes/docs/new"]);
    expect(readTree).toHaveBeenCalledWith("/notes/docs", false);
    expect(useStore.getState().tree[0].children?.map((n) => n.name)).toEqual(["x.md", "new"]);
  });
});

describe("recents", () => {
  beforeEach(resetStore);

  const stored = () => JSON.parse(localStorage.getItem("monocle:recents") ?? "null");
  const open = (path: string | null) => useStore.setState({ activePath: path });

  it("lists opened notes most recent first, remembering the list", () => {
    open("/notes/A.md");
    open("/notes/B.md");
    expect(useStore.getState().recents).toEqual(["/notes/B.md", "/notes/A.md"]);
    expect(stored()).toEqual(["/notes/B.md", "/notes/A.md"]);
  });

  it("moves a reopened note to the front instead of listing it twice", () => {
    open("/notes/A.md");
    open("/notes/B.md");
    open("/notes/A.md");
    expect(useStore.getState().recents).toEqual(["/notes/A.md", "/notes/B.md"]);
  });

  it("keeps the last RECENTS_CAP and no more", () => {
    for (let i = 0; i < RECENTS_CAP + 5; i++) open(`/notes/n${i}.md`);
    const { recents } = useStore.getState();
    expect(recents).toHaveLength(RECENTS_CAP);
    expect(recents[0]).toBe(`/notes/n${RECENTS_CAP + 4}.md`);
  });

  it("does not record a closed note", () => {
    open("/notes/A.md");
    open(null);
    expect(useStore.getState().recents).toEqual(["/notes/A.md"]);
  });

  it("follows a renamed note and a renamed folder", async () => {
    useStore.setState({ recents: ["/notes/A.md", "/notes/docs/x.md", "/notes/B.md"] });
    await useStore.getState().renameNote("/notes/A.md", "Renamed");
    expect(useStore.getState().recents[0]).toBe("/notes/Renamed.md");
    useStore.setState({
      tree: [{ name: "docs", path: "/notes/docs", kind: "dir", children: [] }],
    });
    await useStore.getState().renameEntry("/notes/docs", "papers");
    expect(useStore.getState().recents).toEqual([
      "/notes/Renamed.md",
      "/notes/papers/x.md",
      "/notes/B.md",
    ]);
    expect(stored()).toEqual(useStore.getState().recents);
  });

  it("drops what went to the Trash, and anything inside it", async () => {
    useStore.setState({
      tree: [
        { name: "A.md", path: "/notes/A.md", kind: "file" },
        { name: "docs", path: "/notes/docs", kind: "dir", children: [] },
      ],
      recents: ["/notes/docs/x.md", "/notes/A.md", "/notes/B.md"],
    });
    await useStore.getState().trashEntry("/notes/A.md");
    await useStore.getState().trashEntry("/notes/docs");
    expect(useStore.getState().recents).toEqual(["/notes/B.md"]);
    expect(stored()).toEqual(["/notes/B.md"]);
  });
});

describe("nested Places are read once", () => {
  beforeEach(resetStore);
  afterEach(() => readTree.mockImplementation(async () => []));

  const f = (path: string): TreeNode => ({ name: path.split("/").pop()!, path, kind: "file" });
  const d = (path: string, children: TreeNode[] = []): TreeNode => ({
    name: path.split("/").pop()!,
    path,
    kind: "dir",
    children,
  });
  // What is on disk. Library is skipped by a scan of its parent, `locked` can't
  // be listed (the native scan shows it empty inside a parent, errors directly),
  // and `.dot` is hidden.
  const disk = d("/h", [
    d("/h/a", [f("/h/a/a1.md"), d("/h/a/b", [f("/h/a/b/b1.md"), d("/h/a/b/c", [f("/h/a/b/c/c1.md")])])]),
    d("/h/Library", [d("/h/Library/in", [f("/h/Library/in/L.md")])]),
    d("/h/.dot", [d("/h/.dot/x", [f("/h/.dot/x/D.md")])]),
    d("/h/locked", [f("/h/locked/hidden.md")]),
    d("/h/note", [f("/h/note/n.md")]),
    d("/h/notes", [f("/h/notes/m.md")]),
  ]);
  const skipped = new Set(["Library"]);
  const unreadable = new Set(["/h/locked"]);

  function locate(path: string, node: TreeNode = disk): TreeNode | null {
    if (node.path === path) return node;
    for (const c of node.children ?? []) {
      if (c.kind === "dir" && (path === c.path || path.startsWith(`${c.path}/`))) return locate(path, c);
    }
    return null;
  }
  function listing(node: TreeNode, hidden: boolean): TreeNode[] {
    return (node.children ?? [])
      .filter((c) => !(c.kind === "dir" && (skipped.has(c.name) || (!hidden && c.name.startsWith(".")))))
      .map((c) =>
        c.kind === "file" ? c : { ...c, children: unreadable.has(c.path) ? [] : listing(c, hidden) },
      );
  }
  function useDisk(): void {
    readTree.mockImplementation(async (root: string, hidden = false) => {
      const node = locate(root);
      if (!node || unreadable.has(root)) throw new Error("No such file or directory");
      return listing(node, hidden);
    });
  }
  const run = async (places: string[], showHidden = false) => {
    useDisk();
    readTree.mockClear();
    useStore.setState({ places, showHidden, tree: [], notes: [] });
    await useStore.getState().refresh();
    return useStore.getState().tree;
  };
  const called = () => readTree.mock.calls.map(([root]) => root);
  const rows = (nodes: TreeNode[]): string[] =>
    nodes.flatMap((n) => [n.path, ...rows(n.children ?? [])]);

  it("reads only the outer Place, and both show what separate scans would", async () => {
    const tree = await run(["/h", "/h/a"]);
    expect(called()).toEqual(["/h"]);
    const alone = await listing(locate("/h/a")!, false);
    expect(tree[1].children).toEqual(alone);
    expect(rows(tree[1].children!)).toEqual(rows(alone));
    expect(tree[1].missing).toBeUndefined();
    expect(useStore.getState().notes.map((n) => n.path).sort()).toEqual(
      ["/h/a/a1.md", "/h/a/b/b1.md", "/h/a/b/c/c1.md", "/h/note/n.md", "/h/notes/m.md"].sort(),
    );
  });

  it("reads a Place inside a skipped folder itself", async () => {
    const tree = await run(["/h", "/h/Library/in"]);
    expect(called().sort()).toEqual(["/h", "/h/Library/in"]);
    expect(rows(tree[1].children!)).toEqual(["/h/Library/in/L.md"]);
  });

  it("reads a Place inside a hidden folder itself while hidden files are off, and not when they are on", async () => {
    const off = await run(["/h", "/h/.dot/x"]);
    expect(called().sort()).toEqual(["/h", "/h/.dot/x"]);
    expect(rows(off[1].children!)).toEqual(["/h/.dot/x/D.md"]);
    const on = await run(["/h", "/h/.dot/x"], true);
    expect(called()).toEqual(["/h"]);
    expect(rows(on[1].children!)).toEqual(["/h/.dot/x/D.md"]);
  });

  it("reads a Place itself when the outer scan failed", async () => {
    const tree = await run(["/gone", "/gone/inner"]);
    expect(called()).toEqual(["/gone", "/gone/inner"]);
    expect(tree.map((n) => n.missing)).toEqual([true, true]);
  });

  it("shows a Place the outer scan lists as empty, because it can't be read, as Not found", async () => {
    const tree = await run(["/h", "/h/locked"]);
    expect(called().sort()).toEqual(["/h", "/h/locked"]);
    expect(tree[0].missing).toBeUndefined();
    expect(tree[1].missing).toBe(true);
  });

  it("takes three levels from the outermost scan", async () => {
    const tree = await run(["/h", "/h/a", "/h/a/b"]);
    expect(called()).toEqual(["/h"]);
    expect(rows(tree[2].children!)).toEqual(["/h/a/b/b1.md", "/h/a/b/c", "/h/a/b/c/c1.md"]);
  });

  it("takes the inner Place from the middle's own scan when the outer scan lacks the middle", async () => {
    const tree = await run(["/h", "/h/Library/in", "/h/Library/in/deep"]);
    // Nothing exists at /h/Library/in/deep, so it is read (and fails) once;
    // with a real folder the middle's scan supplies it.
    expect(called().sort()).toEqual(["/h", "/h/Library/in", "/h/Library/in/deep"]);
    expect(tree[2].missing).toBe(true);
    disk.children!.find((n) => n.name === "Library")!.children![0].children!.push(
      d("/h/Library/in/deep", [f("/h/Library/in/deep/z.md")]),
    );
    try {
      const again = await run(["/h", "/h/Library/in", "/h/Library/in/deep"]);
      expect(called().sort()).toEqual(["/h", "/h/Library/in"]);
      expect(rows(again[2].children!)).toEqual(["/h/Library/in/deep/z.md"]);
    } finally {
      disk.children!.find((n) => n.name === "Library")!.children![0].children!.pop();
    }
  });

  it("does not treat a name that only starts the same as nested", async () => {
    const tree = await run(["/h/note", "/h/notes"]);
    expect(called().sort()).toEqual(["/h/note", "/h/notes"]);
    expect(rows(tree[0].children!)).toEqual(["/h/note/n.md"]);
    expect(rows(tree[1].children!)).toEqual(["/h/notes/m.md"]);
  });

  it("keeps the order of the Places whichever is nested", async () => {
    const tree = await run(["/h/a/b", "/h/note", "/h", "/h/a"]);
    expect(tree.map((n) => n.path)).toEqual(["/h/a/b", "/h/note", "/h", "/h/a"]);
    expect(called().sort()).toEqual(["/h"]);
    expect(rows(tree[0].children!)).toEqual(["/h/a/b/b1.md", "/h/a/b/c", "/h/a/b/c/c1.md"]);
  });

  it("scans a Place added while the outer one is being read, once, and fills it from the outer scan", async () => {
    useDisk();
    const real = readTree.getMockImplementation()!;
    let release!: () => void;
    readTree.mockClear();
    readTree.mockImplementationOnce(
      (root: string, hidden?: boolean) =>
        new Promise((resolve) => {
          release = () => resolve(real(root, hidden));
        }),
    );
    useStore.setState({ places: ["/h"], showHidden: false, tree: [], notes: [] });
    const scanning = useStore.getState().refresh();
    await useStore.getState().addPlace("/h/a");
    release();
    await scanning;
    const state = useStore.getState();
    expect(state.loading).toBe(false);
    expect(state.tree.map((n) => n.path)).toEqual(["/h", "/h/a"]);
    expect(rows(state.tree[1].children!)).toEqual(rows(listing(locate("/h/a")!, false)));
    // addPlace's own read of the new Place, then one pass of the loop over
    // both: the outer folder is read once per pass, the nested one never again.
    expect(called().filter((r) => r === "/h/a")).toHaveLength(1);
  });

  it("a superseded refresh writes nothing and a newer one wins", async () => {
    useDisk();
    const real = readTree.getMockImplementation()!;
    let release!: () => void;
    readTree.mockClear();
    readTree.mockImplementationOnce(
      (root: string, hidden?: boolean) =>
        new Promise((resolve) => {
          release = () => resolve(real(root, hidden));
        }),
    );
    useStore.setState({ places: ["/h", "/h/a"], showHidden: false, tree: [], notes: [] });
    const first = useStore.getState().refresh();
    // The first refresh arms the watch, then reads: wait until it is reading.
    await vi.waitFor(() => expect(readTree).toHaveBeenCalledTimes(1));
    const second = useStore.getState().refresh();
    await second;
    const after = useStore.getState().tree;
    release();
    await first;
    expect(useStore.getState().tree).toBe(after);
    expect(called()).toEqual(["/h", "/h"]);
  });
});
