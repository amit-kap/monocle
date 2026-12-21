import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { TreeNode } from "./types";

// T99: the busy spinner in the sidebar, the search box and the editor pane,
// against the whole app with the file system mocked.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = "/Users/me/Projects";

const file = (name: string, dir: string, size = 700): TreeNode => ({
  name,
  path: `${dir}/${name}`,
  kind: "file",
  size,
});
const dir = (name: string, parent: string, children: TreeNode[]): TreeNode => ({
  name,
  path: `${parent}/${name}`,
  kind: "dir",
  children,
});

const TREE: TreeNode[] = [
  file("CLAUDE.md", ROOT, 3500),
  file("README.md", ROOT, 700),
  dir("docs", ROOT, [file("architecture.md", `${ROOT}/docs`, 1400), file("release.md", `${ROOT}/docs`)]),
  dir("pipeline", ROOT, [file("SKILL.md", `${ROOT}/pipeline`)]),
  dir("Research", ROOT, [
    dir("_feeds", `${ROOT}/Research`, [
      dir("2026", `${ROOT}/Research/_feeds`, [file("weekly.md", `${ROOT}/Research/_feeds/2026`)]),
    ]),
  ]),
];

const CLAUDE = `---
description: Conventions
applies to: [Claude Code, Codex]
---

# Agent guide

Intro with a [broken](docs/setup.md) link and a [real one](docs/architecture.md).

## Build and run

Use pnpm.

![](assets/x.png)

## Testing rules

Run tests.
`;

const TEXTS: Record<string, string> = {
  [`${ROOT}/CLAUDE.md`]: CLAUDE,
  [`${ROOT}/README.md`]: "# Readme\n\nSee [guide](CLAUDE.md).\n",
  [`${ROOT}/docs/architecture.md`]: "# Architecture\n\nWords here.\n",
};

const fsMock = vi.hoisted(() => ({
  writes: [] as [string, string][],
  trashed: [] as string[],
  tree: [] as TreeNode[],
  hold: new Map<string, Promise<void>>(),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn(async () => {}),
    onCloseRequested: vi.fn(async () => () => {}),
    close: vi.fn(async () => {}),
    destroy: vi.fn(async () => {}),
  }),
}));
const listenHandlers = vi.hoisted(
  () => new Map<string, (event: { payload: unknown }) => void>(),
);
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    listenHandlers.set(name, handler);
    return () => listenHandlers.delete(name);
  }),
}));
const invoke = vi.hoisted(() =>
  vi.fn(async (cmd: string, _args?: unknown): Promise<unknown> =>
    cmd === "save_asset" ? "assets/image-1.png" : undefined,
  ),
);
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  isTauri: () => false,
  convertFileSrc: (p: string) => p,
}));
vi.mock("@tauri-apps/api/path", () => ({
  homeDir: vi.fn(async () => "/Users/me"),
  dirname: vi.fn(async (p: string) => p.slice(0, p.lastIndexOf("/"))),
  join: vi.fn(async (...parts: string[]) => parts.join("/")),
  normalize: vi.fn(async (p: string) => p),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn(), openUrl: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(async () => null) }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  readDir: vi.fn(),
  exists: vi.fn(async () => true),
  readTextFile: vi.fn(),
  rename: vi.fn(),
  stat: vi.fn(async () => ({ size: 0 })),
}));
vi.mock("./lib/fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/fs")>();
  return {
    ...actual,
    readTree: vi.fn(async () => fsMock.tree),
    readNote: vi.fn(async (p: string) => {
      const hold = fsMock.hold.get(p);
      if (hold) await hold;
      return TEXTS[p] ?? "";
    }),
    writeNote: vi.fn(async (p: string, c: string) => {
      fsMock.writes.push([p, c]);
    }),
    renameNoteFile: vi.fn(async (p: string, name: string) =>
      `${p.slice(0, p.lastIndexOf("/"))}/${name.trim().replace(/\.md$/, "")}.md`,
    ),
    pathExists: vi.fn(async (p: string) => p === `${ROOT}/docs/architecture.md` || p.endsWith("/CLAUDE.md")),
    trashPath: vi.fn(async (p: string) => {
      fsMock.trashed.push(p);
    }),
    createNoteFile: vi.fn(async () => `${ROOT}/untitled.md`),
    createDirectory: vi.fn(async () => `${ROOT}/untitled folder`),
    startWatch: vi.fn(async () => {}),
  };
});


const { default: App } = await import("./App");
const { useStore } = await import("./store/useStore");
const { useModalPrompt } = await import("./store/useModalPrompt");

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = RO;
Range.prototype.getBoundingClientRect = () => new DOMRect();
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Element.prototype.scrollIntoView = vi.fn();

let container: HTMLDivElement;
let root: Root;
const q = <T extends Element = HTMLElement>(sel: string) => container.querySelector<T>(sel);
const text = () => container.textContent ?? "";
async function wait(ms: number) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}
const spinners = () => container.querySelectorAll(".spinner").length;
const region = (label: string) =>
  [...container.querySelectorAll<HTMLElement>("[role='status']")].find((e) => e.textContent === label);

function hold(path: string) {
  let release = () => {};
  fsMock.hold.set(
    path,
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );
  return () => {
    fsMock.hold.delete(path);
    release();
  };
}

beforeEach(async () => {
  document.body.innerHTML = "";
  localStorage.clear();
  localStorage.setItem("monocle:lastFolder", ROOT);
  fsMock.tree = TREE;
  fsMock.hold.clear();
  useModalPrompt.setState({ pending: null });
  useStore.setState({
    places: [],
    favorites: [],
    recents: [],
    collapsedPlaces: new Set(),
    tree: [],
    notes: [],
    expanded: new Set(),
    activePath: null,
    activeContent: "",
    folderPage: null,
    selectedDir: null,
    status: "idle",
    changes: {},
    liveText: "",
    diskText: "",
    leftOpen: true,
    rightOpen: false,
    view: "rich",
    settingsOpen: false,
    error: null,
    openingPath: null,
    tabs: [{ id: 1, path: null, folder: null }],
    activeTab: 1,
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<App />);
  });
  await wait(30);
});
afterEach(() => {
  act(() => root.unmount());
});

describe("sidebar scan", () => {
  it("shows nothing before 200 ms, then the spinner, and is gone when the scan ends", async () => {
    act(() => useStore.setState({ loading: true }));
    await wait(60);
    expect(region("Scanning")).toBeUndefined();
    expect(spinners()).toBe(0);
    expect(text()).not.toContain("Scanning…");
    await wait(200);
    expect(region("Scanning")).toBeDefined();
    expect(q("nav[aria-busy='true']")).not.toBeNull();
    act(() => useStore.setState({ loading: false }));
    expect(region("Scanning")).toBeUndefined();
    expect(spinners()).toBe(0);
    expect(q("nav[aria-busy='true']")).toBeNull();
  });

  it("a quick scan never flashes", async () => {
    act(() => useStore.setState({ loading: true }));
    await wait(100);
    act(() => useStore.setState({ loading: false }));
    await wait(300);
    expect(spinners()).toBe(0);
  });

  it("is gone when the scan fails", async () => {
    act(() => useStore.setState({ loading: true }));
    await wait(260);
    expect(spinners()).toBe(1);
    act(() => useStore.setState({ loading: false, error: "Could not read the folder" }));
    expect(spinners()).toBe(0);
  });

  it("searching during the scan shows the spinner, not 'no matches'", async () => {
    act(() => useStore.setState({ loading: true }));
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", metaKey: true, bubbles: true }));
    });
    await wait(10);
    const input = q<HTMLInputElement>("input[data-search]")!;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      set.call(input, "zzzzqq");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await wait(260);
    expect(text()).not.toContain("No file or folder named");
    expect(region("Scanning")).toBeDefined();
  });
});

describe("search box", () => {
  it("keeps the search glyph while idle and has its live region ready", async () => {
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", metaKey: true, bubbles: true }));
    });
    await wait(10);
    expect(q("input[data-search]")).not.toBeNull();
    const box = q("input[data-search]")!.parentElement!;
    expect(box.querySelector("[role='status'] svg")).not.toBeNull();
    expect(box.querySelector(".spinner")).toBeNull();
  });
});

describe("opening a note", () => {
  const path = `${ROOT}/README.md`;
  const opening = () => region("Opening");

  it("shows nothing before 200 ms, the spinner after, and clears it on success", async () => {
    const release = hold(path);
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = useStore.getState().openNote(path);
    });
    await wait(60);
    expect(opening()).toBeUndefined();
    await wait(200);
    expect(opening()).toBeDefined();
    expect(spinners()).toBe(1);
    // The sidebar still answers while it spins.
    expect(q("[data-tree-row]")).not.toBeNull();
    release();
    await act(async () => {
      await done;
    });
    await wait(10);
    expect(opening()).toBeUndefined();
    expect(spinners()).toBe(0);
    expect(useStore.getState().activePath).toBe(path);
  });

  it("is gone on error", async () => {
    const fs = await import("./lib/fs");
    const release = hold(path);
    vi.mocked(fs.readNote).mockImplementationOnce(async () => {
      await fsMock.hold.get(path);
      throw new Error("unreadable");
    });
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = useStore.getState().openNote(path);
    });
    await wait(260);
    expect(spinners()).toBe(1);
    release();
    await act(async () => {
      await done;
    });
    expect(spinners()).toBe(0);
  });

  it("covers a folder page too, and clears when another open wins", async () => {
    await act(async () => {
      await useStore.getState().openFolder(`${ROOT}/docs`);
    });
    await wait(10);
    expect(q("[data-folder-page]")).not.toBeNull();
    hold(path);
    act(() => {
      void useStore.getState().openNote(path);
    });
    await wait(260);
    expect(opening()).toBeDefined();
    await act(async () => {
      await useStore.getState().openFolder(ROOT);
    });
    expect(spinners()).toBe(0);
    expect(useStore.getState().folderPage).toBe(ROOT);
  });
});
