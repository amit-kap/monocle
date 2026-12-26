import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Editor } from "@tiptap/react";
import type { TreeNode } from "./types";

// T134: a title still being typed is applied before the app quits or the window
// closes, against the whole app with the file system mocked.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = "/Users/me/Notes";
const A = `${ROOT}/A.md`;
const B = `${ROOT}/B.md`;

const disk = vi.hoisted(() => ({
  files: new Map<string, string>(),
  renames: [] as [string, string][],
  refuse: false,
  /** Holds the next rename until it is resolved. */
  gate: null as Promise<void> | null,
}));
const win = vi.hoisted(() => ({
  destroy: vi.fn(async () => {}),
  unminimize: vi.fn(async () => {}),
  close: null as null | ((event: { preventDefault: () => void }) => Promise<void>),
}));
const listenHandlers = vi.hoisted(
  () => new Map<string, (event: { payload: unknown }) => void>(),
);

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn(async () => {}),
    onCloseRequested: vi.fn(async (handler: typeof win.close) => {
      win.close = handler;
      return () => {};
    }),
    close: vi.fn(async () => {}),
    destroy: win.destroy,
    unminimize: win.unminimize,
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    listenHandlers.set(name, handler);
    return () => listenHandlers.delete(name);
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => (cmd === "check_watch" ? [] : undefined)),
  isTauri: () => false,
  convertFileSrc: (p: string) => p,
}));
vi.mock("@tauri-apps/api/path", () => ({
  homeDir: vi.fn(async () => "/Users/me"),
  dirname: vi.fn(async (p: string) => p.slice(0, p.lastIndexOf("/"))),
  join: vi.fn(async (...parts: string[]) => parts.join("/")),
  normalize: vi.fn(async (p: string) => p),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn(), openUrl: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(async () => null) }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  readDir: vi.fn(),
  exists: vi.fn(async (p: string) => disk.files.has(p)),
  readTextFile: vi.fn(),
  rename: vi.fn(),
  stat: vi.fn(async () => ({ size: 0 })),
}));
vi.mock("./lib/fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/fs")>();
  return {
    ...actual,
    readTree: vi.fn(async () =>
      [...disk.files.keys()].map(
        (path): TreeNode => ({ name: path.slice(ROOT.length + 1), path, kind: "file", size: 1 }),
      ),
    ),
    readNote: vi.fn(async (p: string) => {
      const text = disk.files.get(p);
      if (text === undefined) throw new Error("No such file");
      return text;
    }),
    writeNote: vi.fn(async (p: string, c: string) => {
      disk.files.set(p, c);
    }),
    renameNoteFile: vi.fn(async (p: string, name: string) => {
      const gate = disk.gate;
      disk.gate = null;
      if (gate) await gate;
      const text = disk.files.get(p);
      if (disk.refuse || text === undefined) throw new Error("Not permitted");
      const to = `${ROOT}/${name}.md`;
      disk.files.delete(p);
      disk.files.set(to, text);
      disk.renames.push([p, to]);
      return to;
    }),
    pathExists: vi.fn(async (p: string) => disk.files.has(p)),
    startWatch: vi.fn(async () => {}),
  };
});

const { default: App } = await import("./App");
const { useStore } = await import("./store/useStore");
const { useModalPrompt, answerModal } = await import("./store/useModalPrompt");
const fs = await import("./lib/fs");

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = RO;
Range.prototype.getBoundingClientRect = () => new DOMRect();
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Element.prototype.scrollIntoView = vi.fn();

let root: Root;
const get = () => useStore.getState();
async function wait(ms = 30) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}
const field = () => document.querySelector<HTMLTextAreaElement>("textarea.doc-title")!;
/** Types into the title and leaves the caret there. */
function typeTitle(name: string) {
  act(() => {
    field().focus();
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    set.call(field(), name);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function quit() {
  await act(async () => {
    listenHandlers.get("menu")!({ payload: "quit" });
  });
  await wait();
}
async function closeWindow() {
  const preventDefault = vi.fn();
  await act(async () => {
    await win.close!({ preventDefault });
  });
  return preventDefault;
}
/** Types at the end of the body; autosave has not run yet. */
function typeBody(text: string) {
  const body = document.querySelector(".ProseMirror") as HTMLElement & { editor: Editor };
  act(() => {
    body.editor.commands.insertContentAt(body.editor.state.doc.content.size - 1, text);
  });
  expect(get().status).toBe("dirty");
}

beforeEach(async () => {
  document.body.innerHTML = "";
  localStorage.clear();
  localStorage.setItem("monocle:lastFolder", ROOT);
  disk.files = new Map([[A, "one\n"]]);
  disk.renames = [];
  disk.refuse = false;
  disk.gate = null;
  win.destroy.mockClear();
  win.close = null;
  vi.mocked(fs.writeNote).mockClear();
  vi.mocked(fs.renameNoteFile).mockClear();
  useModalPrompt.setState({ pending: null });
  useStore.setState({
    places: [],
    tree: [],
    notes: [],
    activePath: null,
    activeContent: "",
    diskText: "",
    liveText: "",
    folderPage: null,
    status: "idle",
    changes: {},
    error: null,
    titleDraft: null,
    view: "rich",
    openingPath: null,
    tabs: [{ id: 1, path: null, folder: null }],
    activeTab: 1,
  });
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<App />);
  });
  await wait();
  await act(async () => {
    await get().openNote(A);
  });
  await wait();
});
afterEach(() => {
  act(() => root.unmount());
});

describe("a title still being typed", () => {
  it("is applied when the app quits", async () => {
    typeTitle("B");
    await quit();
    expect(disk.files.get(B)).toBe("one\n");
    expect(disk.files.has(A)).toBe(false);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it("is applied when the window closes, with the note saved", async () => {
    typeTitle("B");
    const preventDefault = await closeWindow();
    expect(preventDefault).toHaveBeenCalled();
    expect(disk.files.get(B)).toBe("one\n");
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it("goes with the unsaved text on quit", async () => {
    typeTitle("B");
    typeBody(" mine");
    await quit();
    expect([...disk.files]).toEqual([[B, "one mine\n"]]);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  for (const [choice, kept] of [["save", "one mine\n"], ["discard", "one\n"]] as const) {
    it(`follows a refused save when the window closes (${choice})`, async () => {
      // Focusing the title saves the body, and that save is refused.
      vi.mocked(fs.writeNote).mockRejectedValueOnce(new Error("Disk full"));
      typeBody(" mine");
      typeTitle("B");
      await wait();
      let closing: Promise<unknown> = Promise.resolve();
      await act(async () => {
        closing = win.close!({ preventDefault: () => {} });
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(useModalPrompt.getState().pending).not.toBeNull();
      await act(async () => {
        answerModal(choice);
        await closing;
      });
      // Past the autosave delay: nothing brings the old name back.
      await wait(1100);
      expect([...disk.files]).toEqual([[B, kept]]);
      expect(win.destroy).toHaveBeenCalledTimes(1);
    });
  }

  it("is renamed once when the field blurs as the window goes", async () => {
    let release = () => {};
    disk.gate = new Promise<void>((resolve) => (release = resolve));
    typeTitle("B");
    await quit();
    act(() => field().blur());
    expect(win.destroy).not.toHaveBeenCalled();
    await act(async () => release());
    await wait();
    expect(fs.renameNoteFile).toHaveBeenCalledTimes(1);
    expect(get().error).toBeNull();
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it("holds the window once when a blur's rename is failing", async () => {
    disk.refuse = true;
    let release = () => {};
    disk.gate = new Promise<void>((resolve) => (release = resolve));
    typeTitle("B");
    act(() => field().blur());
    await quit();
    await act(async () => release());
    await wait();
    expect(fs.renameNoteFile).toHaveBeenCalledTimes(1);
    expect(win.destroy).not.toHaveBeenCalled();
  });

  for (const [how, leave] of [["quit", quit], ["close", closeWindow]] as const) {
    it(`holds once when the rename fails, then lets go (${how})`, async () => {
      disk.refuse = true;
      typeTitle("B");
      await leave();
      await wait();
      expect(win.destroy).not.toHaveBeenCalled();
      expect(get().error).toContain("Not permitted");
      expect(field().value).toBe("A");
      const preventDefault = vi.fn();
      if (how === "quit") await quit();
      else await act(async () => win.close!({ preventDefault }));
      // Nothing pending: quit destroys, close is left to the window.
      expect(preventDefault).not.toHaveBeenCalled();
      expect(win.destroy).toHaveBeenCalledTimes(how === "quit" ? 1 : 0);
      expect(fs.renameNoteFile).toHaveBeenCalledTimes(1);
      expect(disk.files.get(A)).toBe("one\n");
    });
  }

  it("that is empty or unchanged renames nothing", async () => {
    for (const name of ["", "  ", "A"]) {
      typeTitle(name);
      const preventDefault = await closeWindow();
      expect(preventDefault).not.toHaveBeenCalled();
      await quit();
    }
    expect(fs.renameNoteFile).not.toHaveBeenCalled();
    expect(fs.writeNote).not.toHaveBeenCalled();
    expect(win.destroy).toHaveBeenCalledTimes(3);
  });
});
