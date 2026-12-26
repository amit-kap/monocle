import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { TreeNode } from "./types";

// T98: coming back to the window, and the watcher's events, against the whole
// app with the file system mocked.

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

const watch = vi.hoisted(() => ({ untrusted: (): unknown => [] as string[] }));
const fsMock = vi.hoisted(() => ({
  writes: [] as [string, string][],
  trashed: [] as string[],
  tree: [] as TreeNode[],
  hold: new Map<string, Promise<void>>(),
}));

const destroy = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn(async () => {}),
    onCloseRequested: vi.fn(async () => () => {}),
    close: vi.fn(async () => {}),
    destroy,
  }),
}));
const listenHandlers = vi.hoisted(
  () => new Map<string, (event: { payload: unknown }) => void>(),
);
const emit = vi.hoisted(() => vi.fn(async (_name: string, _payload?: unknown) => {}));
vi.mock("@tauri-apps/api/event", () => ({
  emit,
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    listenHandlers.set(name, handler);
    return () => listenHandlers.delete(name);
  }),
}));
const invoke = vi.hoisted(() =>
  vi.fn(async (cmd: string, _args?: unknown): Promise<unknown> => {
    if (cmd === "check_watch") return watch.untrusted();
    return undefined;
  }),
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
    // The real `checkWatch`, which goes through the mocked `invoke`.
    startWatch: vi.fn(async () => {}),
  };
});



const { default: App } = await import("./App");
const { useStore } = await import("./store/useStore");
const { useModalPrompt } = await import("./store/useModalPrompt");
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

let container: HTMLDivElement;
let root: Root;
let now = Date.now();
async function wait(ms: number) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}
async function focus(afterMs = 11_000) {
  now += afterMs;
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await new Promise((r) => setTimeout(r, 30));
  });
}
const scans = () => vi.mocked(fs.readTree).mock.calls.length;
const checks = () => invoke.mock.calls.filter(([cmd]) => cmd === "check_watch").length;

beforeEach(async () => {
  document.body.innerHTML = "";
  localStorage.clear();
  localStorage.setItem("monocle:lastFolder", ROOT);
  fsMock.tree = TREE;
  fsMock.hold.clear();
  watch.untrusted = () => [];
  vi.spyOn(Date, "now").mockImplementation(() => now);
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
  vi.mocked(fs.readTree).mockClear();
  invoke.mockClear();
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
  vi.restoreAllMocks();
});

describe("returning to the window", () => {
  it("scans once at launch, and nothing when every Place is trusted", async () => {
    expect(scans()).toBe(1);
    await focus();
    expect(checks()).toBe(1);
    expect(scans()).toBe(1);
  });

  it("scans the untrusted Place, silently", async () => {
    watch.untrusted = () => [ROOT];
    const seen: boolean[] = [];
    const stop = useStore.subscribe((s) => seen.push(s.loading));
    await focus();
    stop();
    expect(scans()).toBe(2);
    expect(seen.every((loading) => !loading)).toBe(true);
  });

  it("scans everything, as before, when the watcher can't be asked", async () => {
    watch.untrusted = () => {
      throw new Error("not under Tauri");
    };
    await focus();
    expect(scans()).toBe(2);
  });

  it("asks at most every 10 seconds", async () => {
    watch.untrusted = () => [ROOT];
    await focus(3_000);
    expect(checks()).toBe(0);
    expect(scans()).toBe(1);
    await focus(8_000);
    expect(scans()).toBe(2);
    await focus(2_000);
    expect(scans()).toBe(2);
  });
});

describe("the watcher's events", () => {
  it("lost events scan the Place at once, without waiting for focus", async () => {
    await act(async () => {
      listenHandlers.get("fs-rescan")!({ payload: [ROOT] });
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(scans()).toBe(2);
  });

  it("a temporary file renamed away causes no scan; a folder the tree holds does", async () => {
    await act(async () => {
      listenHandlers.get("fs-gone")!({ payload: [`${ROOT}/x.json.tmp.123`] });
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(scans()).toBe(1);
    await act(async () => {
      listenHandlers.get("fs-gone")!({ payload: [`${ROOT}/pipeline`] });
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(scans()).toBe(2);
  });
});

describe("the Quit item", () => {
  it("closes the window with Settings open, when other items do nothing", async () => {
    destroy.mockClear();
    act(() => useStore.getState().openSettings());
    await act(async () => {
      listenHandlers.get("menu")!({ payload: "quit" });
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("answers a quit that macOS started, with Settings open too", async () => {
    destroy.mockClear();
    act(() => useStore.getState().openSettings());
    await act(async () => {
      listenHandlers.get("menu")!({ payload: "terminate" });
      await new Promise((r) => setTimeout(r, 30));
    });
    const told = emit.mock.calls.filter(([name]) => name === "terminate-state");
    expect(told.map(([, state]) => state)).toEqual(["heard", "go"]);
    expect(destroy).not.toHaveBeenCalled();
  });
});
