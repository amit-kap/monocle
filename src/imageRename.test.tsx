import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Editor } from "@tiptap/react";
import type { TreeNode } from "./types";

// T138: a pasted or dropped image follows its note through a rename that lands
// while it is being added, against the whole app with the file system mocked.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = "/Users/me/Notes";
const SUB = `${ROOT}/Sub`;
const A = `${SUB}/A.md`;
const OTHER = `${ROOT}/Other.md`;
const LINK = "assets/image-1.png";

const disk = vi.hoisted(() => ({
  files: new Map<string, string>(),
  /** The note path each image was saved beside. */
  assetNotes: [] as string[],
  /** Holds the next image save until it is resolved. */
  gate: null as Promise<void> | null,
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn(async () => {}),
    onCloseRequested: vi.fn(async () => () => {}),
    close: vi.fn(async () => {}),
    destroy: vi.fn(async () => {}),
    unminimize: vi.fn(async () => {}),
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => (cmd === "check_watch" ? [] : undefined)),
  isTauri: vi.fn(() => false),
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
  const dirOf = (p: string) => p.slice(0, p.lastIndexOf("/"));
  /** The folder's entries, built from the note paths under it. */
  function tree(dir: string): TreeNode[] {
    const nodes = new Map<string, TreeNode>();
    for (const file of disk.files.keys()) {
      if (!file.startsWith(`${dir}/`) || !file.endsWith(".md")) continue;
      const [name, ...rest] = file.slice(dir.length + 1).split("/");
      const path = `${dir}/${name}`;
      nodes.set(
        path,
        rest.length
          ? { name, path, kind: "dir", children: tree(path) }
          : { name, path, kind: "file", size: 1 },
      );
    }
    return [...nodes.values()];
  }
  function move(from: string, to: string) {
    for (const [path, text] of [...disk.files]) {
      if (path !== from && !path.startsWith(`${from}/`)) continue;
      disk.files.delete(path);
      disk.files.set(to + path.slice(from.length), text);
    }
  }
  return {
    ...actual,
    readTree: vi.fn(async (dir: string) => tree(dir)),
    readNote: vi.fn(async (p: string) => {
      const text = disk.files.get(p);
      if (text === undefined) throw new Error("No such file");
      return text;
    }),
    writeNote: vi.fn(async (p: string, c: string) => {
      disk.files.set(p, c);
    }),
    renameNoteFile: vi.fn(async (p: string, name: string) => {
      const to = `${dirOf(p)}/${name}.md`;
      move(p, to);
      return to;
    }),
    renameDirectory: vi.fn(async (p: string, name: string) => {
      const to = `${dirOf(p)}/${name}`;
      move(p, to);
      return to;
    }),
    // As the Rust command does: it makes `assets` beside whatever path it gets.
    saveAsset: vi.fn(async (note: string) => {
      disk.assetNotes.push(note);
      disk.files.set(`${dirOf(note)}/assets/image-1.png`, "png");
      const gate = disk.gate;
      disk.gate = null;
      if (gate) await gate;
      return "assets/image-1.png";
    }),
    pathExists: vi.fn(async (p: string) => disk.files.has(p)),
    startWatch: vi.fn(async () => {}),
  };
});

const { default: App } = await import("./App");
const { useStore } = await import("./store/useStore");
const { isTauri } = await import("@tauri-apps/api/core");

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
/** Past the autosave delay. */
const autosave = () => wait(1100);
const body = () => document.querySelector(".ProseMirror") as HTMLElement & { editor: Editor };

function gate() {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  return { held, release };
}
/** A png whose bytes are read when `read` settles. */
function image(read?: Promise<void>) {
  const file = new File([new Uint8Array([1, 2, 3])], "Shot.png", { type: "image/png" });
  Object.defineProperty(file, "arrayBuffer", {
    value: async () => {
      await read;
      return new Uint8Array([1, 2, 3]).buffer;
    },
  });
  return file;
}
async function send(type: "paste" | "drop", file: File) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, type === "paste" ? "clipboardData" : "dataTransfer", {
    value: { files: [file], types: ["Files"], getData: () => "", items: [] },
  });
  await act(async () => {
    body().dispatchEvent(event);
  });
  await wait();
}
async function rename(path: string, name: string) {
  await act(async () => {
    await get().renameEntry(path, name);
  });
  await wait();
}
async function release(it: { release: () => void }) {
  await act(async () => it.release());
  await wait();
}

beforeEach(async () => {
  vi.mocked(isTauri).mockReturnValue(false);
  document.body.innerHTML = "";
  localStorage.clear();
  localStorage.setItem("monocle:lastFolder", ROOT);
  disk.files = new Map([
    [A, "one\n"],
    [OTHER, "other\n"],
  ]);
  disk.assetNotes = [];
  disk.gate = null;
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

describe("an image added as the note is renamed", () => {
  it("is in the renamed note when the rename lands during the image save", async () => {
    const save = gate();
    disk.gate = save.held;
    await send("paste", image());
    await rename(A, "B");
    await release(save);
    await autosave();
    const to = `${SUB}/B.md`;
    expect(get().activePath).toBe(to);
    expect(disk.files.get(to)).toContain(`![Shot](${LINK})`);
    expect(disk.files.has(A)).toBe(false);
    expect(get().error).toBeNull();
  });

  it("lands at the drop point", async () => {
    vi.spyOn(body().editor.view, "posAtCoords").mockReturnValue({ pos: 1, inside: -1 });
    const save = gate();
    disk.gate = save.held;
    await send("drop", image());
    await rename(A, "B");
    await release(save);
    await autosave();
    expect(disk.files.get(`${SUB}/B.md`)).toBe(`![Shot](${LINK})one\n`);
  });

  it("keeps a link that resolves when its folder is renamed during the save", async () => {
    // The image is only resolved to a file inside the app.
    vi.mocked(isTauri).mockReturnValue(true);
    const save = gate();
    disk.gate = save.held;
    await send("paste", image());
    await rename(SUB, "New");
    await release(save);
    await autosave();
    expect(disk.files.get(`${ROOT}/New/A.md`)).toContain(`![Shot](${LINK})`);
    expect(disk.files.has(`${ROOT}/New/${LINK}`)).toBe(true);
    expect(body().querySelector("img[data-src]")?.getAttribute("src")).toBe(`${ROOT}/New/${LINK}`);
    expect([...disk.files.keys()].filter((p) => p.startsWith(`${SUB}/`))).toEqual([]);
  });

  for (const [what, from, name, to] of [
    ["note", A, "B", `${SUB}/B.md`],
    ["folder", SUB, "New", `${ROOT}/New/A.md`],
  ] as const) {
    it(`is saved beside the new path after a ${what} rename while the file is read`, async () => {
      const read = gate();
      await send("paste", image(read.held));
      await rename(from, name);
      await release(read);
      await autosave();
      expect(disk.assetNotes).toEqual([to]);
      expect(disk.files.get(to)).toContain(`![Shot](${LINK})`);
      // Nothing is made again where the note or folder was.
      expect(disk.files.has(A)).toBe(false);
      if (what === "folder") {
        expect([...disk.files.keys()].filter((p) => p.startsWith(`${SUB}/`))).toEqual([]);
      }
    });
  }

  for (const when of ["the file is read", "the image is saved"] as const) {
    it(`is dropped when another note is opened while ${when}`, async () => {
      const held = gate();
      if (when === "the image is saved") disk.gate = held.held;
      await send("paste", image(when === "the file is read" ? held.held : undefined));
      await act(async () => {
        await get().openNote(OTHER);
      });
      await wait();
      await release(held);
      await autosave();
      expect(body().innerHTML).not.toContain(LINK);
      expect(disk.files.get(OTHER)).toBe("other\n");
      expect(disk.files.get(A)).toBe("one\n");
    });
  }
});
