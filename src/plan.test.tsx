import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { TreeNode } from "./types";
// @ts-expect-error type error without @types/node package
import { readFileSync } from "node:fs";

// Plan conformance: one test per item of brief-gap-plan.md, run against the
// whole app with the file system mocked. Each describe is a milestone.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOME = "/Users/me";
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
const emit = vi.hoisted(() => vi.fn(async (_name: string, _payload?: unknown) => {}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    listenHandlers.set(name, handler);
    return () => listenHandlers.delete(name);
  }),
  emit: (name: string, payload: unknown) => emit(name, payload),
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
    readNote: vi.fn(async (p: string) => TEXTS[p] ?? ""),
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
const { askModal, useModalPrompt } = await import("./store/useModalPrompt");

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = RO;
Range.prototype.getBoundingClientRect = () => new DOMRect();
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Element.prototype.scrollIntoView = vi.fn();
Object.defineProperty(navigator, "clipboard", {
  value: { writeText: vi.fn(async () => {}) },
  configurable: true,
});

let container: HTMLDivElement;
let root: Root;

const q = <T extends Element = HTMLElement>(sel: string) => container.querySelector<T>(sel);
const qa = <T extends Element = HTMLElement>(sel: string) => Array.from(container.querySelectorAll<T>(sel));
const text = () => container.textContent ?? "";
async function tick(ms = 0) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}
function click(el: Element | null) {
  if (!el) throw new Error("element not found");
  act(() => {
    (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}
function key(init: KeyboardEventInit) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  });
}
const row = (path: string) => q(`[data-tree-row="${path}"]`);
const rowPaths = () => qa("[data-tree-row]").map((r) => r.dataset.treeRow);

async function openSearch() {
  if (!q("input[data-search]")) {
    click(q("[data-search-button]"));
    await tick();
  }
}

async function boot(setup: Partial<ReturnType<typeof useStore.getState>> = {}) {
  localStorage.clear();
  localStorage.setItem("monocle:lastFolder", ROOT);
  fsMock.writes.length = 0;
  fsMock.trashed.length = 0;
  fsMock.tree = TREE;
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
    rightOpen: true,
    pathBarOpen: true,
    rightSections: { outline: true, changes: true, context: false },
    view: "rich",
    settingsOpen: false,
    settingsSection: "files",
    renamingPath: null,
    error: null,
    tabs: [{ id: 1, path: null, folder: null }],
    activeTab: 1,
    ...setup,
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<App />);
  });
  await tick(20);
}

/** Expands a right panel section, leaving it alone when it is already open. */
function openSection(id: "outline" | "changes" | "context") {
  const header = q(`[data-section='${id}']`)!;
  if (header.getAttribute("aria-expanded") !== "true") click(header);
  expect(header.getAttribute("aria-expanded")).toBe("true");
}

async function openClaude() {
  await act(async () => {
    await useStore.getState().openNote(`${ROOT}/CLAUDE.md`);
  });
  await tick(30);
}

beforeEach(() => {
  document.body.innerHTML = "";
});
afterEach(() => {
  act(() => root.unmount());
});

describe("G0 decisions are honoured", () => {
  it("keeps the current search (⌘P, a filter in the sidebar), not a ⌘K overlay", async () => {
    await boot();
    expect(text()).not.toContain("⌘K");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", metaKey: true, bubbles: true }));
    });
    await tick();
    const input = q<HTMLInputElement>("input[placeholder='Search']");
    expect(input).not.toBeNull();
  });

  it("has no appearance button in the top bar: appearance lives in Settings", async () => {
    await boot();
    expect(q("button[aria-label='Appearance']")).toBeNull();
    act(() => useStore.getState().openSettings());
    await tick();
    click(q("[data-settings-section='appearance']"));
    await tick();
    expect(q("[data-appearance-section]")).not.toBeNull();
    expect(text()).toContain("Theme");
    expect(text()).toContain("Page tint");
    expect(text()).toContain("Page width");
  });
  it("Settings focuses in, traps Tab, turns shortcuts off and restores focus on Esc", async () => {
    await boot();
    await openClaude();
    const opener = q<HTMLButtonElement>("[data-section='outline']")!;
    const tabsBefore = useStore.getState().tabs.length;
    act(() => {
      opener.focus();
      useStore.getState().openSettings();
    });
    await tick();
    const dialog = q<HTMLElement>("[data-settings]")!;
    expect(dialog.contains(document.activeElement)).toBe(true);
    const items = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    );
    expect(items.length).toBeGreaterThan(1);
    act(() => {
      items[items.length - 1].focus();
      items[items.length - 1].dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(items[0]);
    act(() => {
      items[0].focus();
      items[0].dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(items[items.length - 1]);

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "n", metaKey: true, bubbles: true, cancelable: true }),
      );
    });
    await tick(20);
    expect(useStore.getState().tabs.length).toBe(tabsBefore);

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    await tick();
    expect(useStore.getState().settingsOpen).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it("Escape closes only the top stacked dialog", async () => {
    await boot();
    await openClaude();
    const opener = q<HTMLButtonElement>("[data-section='outline']")!;
    act(() => {
      opener.focus();
      useStore.getState().openSettings();
    });
    await tick();
    let answer = "";
    act(() => {
      void askModal({
        title: "Test prompt",
        body: "Body",
        actions: [{ value: "ok", label: "OK", tone: "primary" }],
      }).then((value) => {
        answer = value;
      });
    });
    await tick();
    expect(q("[data-settings]")).not.toBeNull();
    const prompt = q<HTMLElement>(".modal-card")!;
    expect(prompt.contains(document.activeElement)).toBe(true);
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    await tick();
    expect(answer).toBe("dismiss");
    expect(q(".modal-card")).toBeNull();
    expect(useStore.getState().settingsOpen).toBe(true);
    expect(q("[data-settings]")).not.toBeNull();
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    await tick();
    expect(useStore.getState().settingsOpen).toBe(false);
    expect(document.activeElement).toBe(opener);
  });
});

describe("G1 shell", () => {
  it("has a sidebar, a note column with a top bar and status bar, and a right panel", async () => {
    await boot();
    expect(qa("aside")).toHaveLength(2);
    expect(q("[data-tab-strip]")).not.toBeNull();
    expect(q("[data-path-bar]")).not.toBeNull();
    expect(q("footer")).not.toBeNull();
    expect(q("aside[aria-label='Inspector']")).not.toBeNull();
  });

  it("⌘\\ toggles the sidebar and ⌥⌘\\ the right panel, and each toggle moves to the top bar", async () => {
    await boot();
    key({ code: "Backslash", metaKey: true });
    expect(useStore.getState().leftOpen).toBe(false);
    expect(q("button[aria-label='Show sidebar']")).not.toBeNull();
    key({ code: "Backslash", metaKey: true, altKey: true });
    expect(useStore.getState().rightOpen).toBe(false);
    expect(q("button[aria-label='Show panel']")).not.toBeNull();
    key({ code: "Backslash", metaKey: true });
    key({ code: "Backslash", metaKey: true, altKey: true });
    expect(useStore.getState().leftOpen && useStore.getState().rightOpen).toBe(true);
  });

  it("⌘P opens a hidden sidebar and focuses search", async () => {
    await boot();
    await openClaude();
    key({ code: "Backslash", metaKey: true });
    expect(useStore.getState().leftOpen).toBe(false);
    key({ key: "p", metaKey: true });
    await tick();
    expect(useStore.getState().leftOpen).toBe(true);
    const search = q<HTMLInputElement>("input[data-search]")!;
    expect(search).not.toBeNull();
    expect(document.activeElement).toBe(search);
  });

  it("at 720px with both panes at max, the editor and top bar stay usable", async () => {
    const original = window.innerWidth;
    try {
      await boot();
      act(() => {
        Object.defineProperty(window, "innerWidth", {
          value: 720,
          configurable: true,
          writable: true,
        });
        useStore.setState({ sidebarWidth: 440, rightWidth: 460 });
        window.dispatchEvent(new Event("resize"));
      });
      await tick();
      const rightAside = q<HTMLElement>('aside[aria-label="Inspector"]')!;
      const leftAside = qa<HTMLElement>("aside").find((a) => a !== rightAside)!;
      const leftWidth = parseFloat(leftAside.style.width);
      const rightWidth = parseFloat(rightAside.style.width);
      expect(leftWidth).toBe(200);
      expect(rightWidth).toBe(220);
      expect(720 - leftWidth - rightWidth).toBeGreaterThanOrEqual(300);
      expect(q("[data-tight-topbar]")).not.toBeNull();
      expect(qa("button[data-view]")).toHaveLength(3);
      expect(q("[data-copy-button]")).not.toBeNull();
    } finally {
      act(() => {
        Object.defineProperty(window, "innerWidth", {
          value: original,
          configurable: true,
          writable: true,
        });
        window.dispatchEvent(new Event("resize"));
      });
    }
  });

  it("both tab strips are keyboard operable with roving focus and reachable close buttons", async () => {
    await boot();
    await openClaude();
    click(q("[data-new-tab]"));
    await tick(30);
    const topTabs = qa<HTMLElement>('[data-tab-strip] [role="tab"]');
    expect(topTabs).toHaveLength(2);
    expect(topTabs.map((tab) => tab.getAttribute("aria-controls"))).toEqual([
      "note-panel",
      "note-panel",
    ]);
    expect(document.getElementById("note-panel")).not.toBeNull();
    const activeIndex = useStore.getState().tabs.findIndex(
      (tab) => tab.id === useStore.getState().activeTab,
    );
    expect(topTabs[activeIndex].tabIndex).toBe(0);
    expect(topTabs[1 - activeIndex].tabIndex).toBe(-1);
    act(() => {
      topTabs[activeIndex].focus();
      topTabs[activeIndex].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
      );
    });
    await tick(30);
    const afterTop = qa<HTMLElement>('[data-tab-strip] [role="tab"]');
    expect(afterTop[(activeIndex + 1) % 2].tabIndex).toBe(0);
    expect(afterTop[(activeIndex + 1) % 2].getAttribute("aria-selected")).toBe("true");
    const closeButtons = qa<HTMLButtonElement>("[data-tab-strip] [data-tab-close]");
    expect(closeButtons).toHaveLength(2);
    for (const button of closeButtons) {
      expect(button.className).not.toContain("invisible");
      act(() => button.focus());
      expect(document.activeElement).toBe(button);
    }

    const headers = qa<HTMLButtonElement>('aside[aria-label="Inspector"] h2 > button');
    expect(headers.map((button) => button.getAttribute("aria-controls"))).toEqual([
      "right-section-outline",
      "right-section-changes",
      "right-section-context",
    ]);
    for (const button of headers) {
      const region = document.getElementById(button.getAttribute("aria-controls")!)!;
      expect(region.getAttribute("role")).toBe("region");
      expect(region.getAttribute("aria-labelledby")).toBe(button.id);
      // Every header is in the tab order; there is no roving tabindex.
      expect(button.tabIndex).toBe(0);
    }
    expect(headers.map((button) => button.getAttribute("aria-expanded"))).toEqual([
      "true",
      "true",
      "false",
    ]);
  });

  it("the right panel stacks Outline, Changes and Context sections, with no tabs", async () => {
    await boot();
    expect(qa("aside[aria-label='Inspector'] h2 > button").map((t) => t.textContent)).toEqual([
      "Outline",
      "Changes",
      "Context",
    ]);
    expect(qa("aside[aria-label='Inspector'] :is([role='tab'], [role='tablist'])")).toEqual([]);
  });

  it("each section opens and closes on its own, and all may be open or closed", async () => {
    await boot();
    await openClaude();
    const expanded = () =>
      qa("[data-section]").map((b) => b.getAttribute("aria-expanded") === "true");
    click(q("[data-section='context']"));
    expect(expanded()).toEqual([true, true, true]);
    click(q("[data-section='changes']"));
    expect(expanded()).toEqual([true, false, true]);
    expect(document.getElementById("right-section-changes")!.hidden).toBe(true);
    expect(document.getElementById("right-section-changes")!.childElementCount).toBe(0);
    click(q("[data-section='outline']"));
    click(q("[data-section='context']"));
    expect(expanded()).toEqual([false, false, false]);
    expect(JSON.parse(localStorage.getItem("monocle:rightSections")!)).toEqual({
      outline: false,
      changes: false,
      context: false,
    });
  });

  it("section headers are native buttons that Enter and Space are left to press", async () => {
    await boot();
    await openClaude();
    const header = q<HTMLButtonElement>("[data-section='context']")!;
    expect(header.tagName).toBe("BUTTON");
    expect(header.type).toBe("button");
    act(() => header.focus());
    expect(document.activeElement).toBe(header);
    for (const [key, open] of [["Enter", "true"], [" ", "false"]]) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      act(() => {
        header.dispatchEvent(event);
      });
      // jsdom does not press a button for a key; a browser does unless the
      // keydown was cancelled, so check that and then press it.
      expect(event.defaultPrevented).toBe(false);
      click(header);
      expect(header.getAttribute("aria-expanded")).toBe(open);
      expect(document.activeElement).toBe(header);
    }
  });

  it("revealing a section opens the panel and shows it from its top without closing others", async () => {
    await boot({
      rightOpen: false,
      rightSections: { outline: true, changes: false, context: true },
    });
    const body = document.getElementById("right-section-changes")!;
    body.scrollTop = 70;
    act(() => useStore.getState().revealSection("changes"));
    await tick();
    expect(useStore.getState().rightOpen).toBe(true);
    expect(useStore.getState().rightSections).toEqual({
      outline: true,
      changes: true,
      context: true,
    });
    expect(body.hidden).toBe(false);
    expect(body.scrollTop).toBe(0);
  });
});

describe("G2 root and tree", () => {
  it("lays the sidebar out: search box, the place's header over its tree, Add place with the collapse-all button beside it at the foot, no Settings button, no FILES label", async () => {
    await boot();
    const aside = q("aside:not([aria-label])")!;
    expect(aside.textContent).not.toContain("New file");
    expect(q("[data-search-button]")!.textContent).toBe("Search");
    expect(q("input[data-search]")).toBeNull();
    expect(aside.textContent).not.toContain("FILES");
    expect(q("[data-places-label]")!.textContent).toBe("Places");
    const header = row(ROOT)!;
    expect(header.hasAttribute("data-place")).toBe(true);
    expect(header.textContent).toContain("Projects");
    expect(header.textContent).not.toContain("/Users");
    const add = q("[data-add-place-button]")!;
    expect(add.textContent).toBe("Add place…");
    expect(add.nextElementSibling?.hasAttribute("data-fold-all")).toBe(true);
    expect(q("[data-more-button]")).toBeNull();
    expect(text()).not.toContain("Refresh");
    expect(q("button[aria-label='Settings']")).toBeNull();
  });

  it("a place's menu offers new file and folder, Reveal, moving, and Remove from sidebar", async () => {
    await boot();
    await act(async () => {
      await useStore.getState().addPlace("/Users/me/Other");
    });
    act(() => {
      row(ROOT)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    expect(qa("[role='menuitem']").map((i) => i.textContent)).toEqual([
      "New file here",
      "New folder here",
      "Reveal in Finder",
      "Move down",
      "Remove from sidebar",
    ]);
    click(qa("[role='menuitem']").find((i) => i.textContent === "Remove from sidebar")!);
    await tick();
    expect(useStore.getState().places).toEqual(["/Users/me/Other"]);
    expect(fsMock.trashed).toEqual([]);
  });

  it("New note above the search makes a note, with its name ready to type", async () => {
    await boot();
    fsMock.tree = [...TREE, file("untitled.md", ROOT, 0)];
    expect(q("[data-new-note]")!.textContent).toBe("New note⌘N");
    click(q("[data-new-note]"));
    await tick(20);
    expect(useStore.getState().activePath).toBe(`${ROOT}/untitled.md`);
    expect(useStore.getState().renamingPath).toBe(`${ROOT}/untitled.md`);
  });

  it("the collapse-all button folds every folder, and rests disabled with none open", async () => {
    await boot();
    act(() => useStore.getState().collapseAll());
    expect(q<HTMLButtonElement>("[data-fold-all]")!.disabled).toBe(true);
    act(() => useStore.getState().toggleDir(`${ROOT}/docs`));
    expect(q<HTMLButtonElement>("[data-fold-all]")!.disabled).toBe(false);
    click(q("[data-fold-all]"));
    expect(useStore.getState().expanded.size).toBe(0);
    expect(q<HTMLButtonElement>("[data-fold-all]")!.disabled).toBe(true);
  });

  it("the place header's plus makes a new file in that place", async () => {
    await boot();
    fsMock.tree = [...TREE, file("untitled.md", ROOT, 0)];
    click(row(ROOT)!.querySelector("[data-place-new]"));
    await tick(20);
    expect(useStore.getState().activePath).toBe(`${ROOT}/untitled.md`);
  });

  it("the place chevron folds the place and keeps it folded", async () => {
    await boot();
    expect(row(`${ROOT}/README.md`)).not.toBeNull();
    click(row(ROOT)!.querySelector("button[aria-label='Collapse place']"));
    await tick();
    expect(row(`${ROOT}/README.md`)).toBeNull();
    expect(useStore.getState().collapsedPlaces.has(ROOT)).toBe(true);
  });

  it("shows files before folders, with single-child chains merged and SKILL.md folded", async () => {
    await boot();
    const paths = rowPaths();
    expect(paths.indexOf(`${ROOT}/README.md`)).toBeLessThan(paths.indexOf(`${ROOT}/docs`));
    expect(text()).toContain("Research / _feeds / 2026");
    expect(text()).toContain("pipeline / SKILL.md");
  });

  it("the chevron folds a folder without opening it; the name opens its page", async () => {
    await boot();
    const folder = row(`${ROOT}/docs`)!;
    click(folder.querySelector("button[aria-label='Expand folder']"));
    expect(useStore.getState().expanded.has(`${ROOT}/docs`)).toBe(true);
    expect(useStore.getState().folderPage).toBeNull();
    click(row(`${ROOT}/docs`)!.querySelector("span.truncate"));
    await tick();
    expect(useStore.getState().folderPage).toBe(`${ROOT}/docs`);
    expect(q("[data-folder-page]")).not.toBeNull();
  });

  it("clicking a folder's name shows its page without expanding it; a double-click expands", async () => {
    await boot();
    act(() => useStore.getState().collapseAll());
    click(row(`${ROOT}/docs`)!.querySelector("span.truncate"));
    await tick();
    expect(useStore.getState().folderPage).toBe(`${ROOT}/docs`);
    expect(useStore.getState().expanded.has(`${ROOT}/docs`)).toBe(false);
    act(() => {
      row(`${ROOT}/docs`)!
        .querySelector("span.truncate")!
        .dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(useStore.getState().expanded.has(`${ROOT}/docs`)).toBe(true);
  });

  it("exposes a tree and a row menu usable from the keyboard", async () => {
    await boot();
    await openClaude();
    expect(q('[role="tree"]')).not.toBeNull();
    const placeRow = row(ROOT)!;
    expect(placeRow.getAttribute("role")).toBe("treeitem");
    expect(placeRow.getAttribute("aria-expanded")).toBe("true");
    const docsRow = row(`${ROOT}/docs`)!;
    expect(docsRow.getAttribute("role")).toBe("treeitem");
    expect(docsRow.getAttribute("aria-expanded")).toBe("false");
    const readmeDots = row(`${ROOT}/README.md`)!.querySelector<HTMLButtonElement>(
      "button[aria-label='More actions']",
    )!;
    expect(readmeDots.tabIndex).toBe(-1);

    const readmeRow = row(`${ROOT}/README.md`)! as HTMLElement;
    act(() => {
      readmeRow.focus();
      readmeRow.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "F10",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await tick();
    expect(q('[role="menu"]')).not.toBeNull();
    const items = qa<HTMLElement>('[role="menuitem"]');
    expect(items.map((item) => item.textContent)).toEqual([
      "Add to favorites",
      "Rename",
      "Copy path for agent",
      "Move to Trash",
    ]);
    expect(document.activeElement).toBe(items[0]);
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(items[1]);
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(items[0]);
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    });
    await tick();
    expect(useStore.getState().favorites).toEqual([
      { path: `${ROOT}/README.md`, kind: "note" },
    ]);
    expect(q('[role="menu"]')).toBeNull();
  });

  it("the dots button opens Add to favorites, Rename, Copy path for agent, Move to Trash on a file", async () => {
    await boot();
    click(row(`${ROOT}/README.md`)!.querySelector("button[aria-label='More actions']"));
    const items = qa("[role='menuitem']").map((i) => i.textContent);
    expect(items).toEqual(["Add to favorites", "Rename", "Copy path for agent", "Move to Trash"]);
  });

  it("starring a note and a folder lists them under Favorites, above Places", async () => {
    await boot();
    expect(document.querySelector("[data-favorites]")).toBeNull();
    act(() => {
      row(`${ROOT}/README.md`)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    click(qa("[role='menuitem']").find((i) => i.textContent === "Add to favorites")!);
    act(() => {
      row(`${ROOT}/docs`)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    click(qa("[role='menuitem']").find((i) => i.textContent === "Add to favorites")!);

    const section = document.querySelector("[data-favorites]")!;
    expect(section).not.toBeNull();
    const places = document.querySelector("[data-places-label]")!;
    expect(section.compareDocumentPosition(places) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const rows = Array.from(section.querySelectorAll<HTMLElement>("[data-favorite]"));
    expect(rows.map((r) => r.textContent)).toEqual(["README.md", "docs"]);

    await act(async () => {
      rows[0].click();
    });
    expect(useStore.getState().activePath).toBe(`${ROOT}/README.md`);
    await act(async () => {
      rows[1].click();
    });
    expect(useStore.getState().folderPage).toBe(`${ROOT}/docs`);

    act(() => {
      row(`${ROOT}/README.md`)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    click(qa("[role='menuitem']").find((i) => i.textContent === "Remove from favorites")!);
    expect(section.querySelectorAll("[data-favorite]").length).toBe(1);
  });

  it("dims a favorite note that is gone and still lets it be unstarred", async () => {
    const gone = `${ROOT}/gone.md`;
    await boot({
      favorites: [
        { path: gone, kind: "note" },
        { path: `${ROOT}/README.md`, kind: "note" },
      ],
    });
    const missingRow = q<HTMLButtonElement>(`[data-favorite="${gone}"]`)!;
    expect(missingRow.disabled).toBe(true);
    expect(missingRow.dataset.missing).toBe("true");
    const liveRow = q<HTMLButtonElement>(`[data-favorite="${ROOT}/README.md"]`)!;
    expect(liveRow.disabled).toBe(false);
    expect(liveRow.dataset.missing).toBeUndefined();
    click(q(`[data-favorite-remove="${gone}"]`));
    expect(useStore.getState().favorites.map((f) => f.path)).toEqual([
      `${ROOT}/README.md`,
    ]);
  });

  it("a favorite row shows a star that removes it from Favorites", async () => {
    await boot({
      favorites: [
        { path: `${ROOT}/README.md`, kind: "note" },
        { path: `${ROOT}/docs`, kind: "folder" },
      ],
    });
    const rows = qa("[data-favorite]");
    expect(rows.map((r) => r.textContent)).toEqual(["README.md", "docs"]);
    for (const r of rows) {
      const star = r.parentElement!.querySelector("[data-favorite-remove]");
      expect(star).not.toBeNull();
      expect(r.contains(star)).toBe(false);
    }

    click(q(`[data-favorite-remove="${ROOT}/README.md"]`));
    expect(useStore.getState().favorites).toEqual([{ path: `${ROOT}/docs`, kind: "folder" }]);
    expect(qa("[data-favorite]").length).toBe(1);

    click(q(`[data-favorite-remove="${ROOT}/docs"]`));
    expect(q("[data-favorites]")).toBeNull();
  });

  it("right-clicking a folder offers New file here, New folder here, Rename, Add as place, Move to Trash", async () => {
    await boot();
    act(() => {
      row(`${ROOT}/docs`)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    expect(qa("[role='menuitem']").map((i) => i.textContent)).toEqual([
      "Add to favorites",
      "New file here",
      "New folder here",
      "Rename",
      "Add as place",
      "Move to Trash",
    ]);
  });

  it("the folder page shows the title, counts and the two buttons", async () => {
    await boot();
    await act(async () => {
      await useStore.getState().openFolder(`${ROOT}/docs`);
    });
    const page = q("[data-folder-page]")!;
    expect(page.querySelector("h1")?.textContent).toBe("docs");
    expect(page.textContent).toContain("2 items");
    expect(page.textContent).toContain("tokens in files here");
    expect(page.textContent).toContain("Add as place");
    expect(page.textContent).toContain("New file");
    expect(page.textContent).not.toContain("New folder");
    click(page.querySelector(`[data-folder-row="${ROOT}/docs/architecture.md"]`));
    await tick();
    expect(useStore.getState().activePath).toBe(`${ROOT}/docs/architecture.md`);
  });

  it("the folder page of a place hides Add as place", async () => {
    await boot();
    await act(async () => {
      await useStore.getState().openFolder(ROOT);
    });
    expect(q("[data-folder-page]")!.textContent).not.toContain("Add as place");
  });

  it("the selected tab shows the open note, and a tree click changes it in place", async () => {
    await boot();
    await act(async () => {
      await useStore.getState().openNote(`${ROOT}/docs/architecture.md`);
    });
    const strip = q("[data-tab-strip]")!;
    expect(strip.querySelectorAll("[data-tab-id]")).toHaveLength(1);
    expect(strip.querySelector("[data-active='true']")!.textContent).toBe("architecture");
    await act(async () => {
      await useStore.getState().openNote(`${ROOT}/README.md`);
    });
    expect(strip.querySelectorAll("[data-tab-id]")).toHaveLength(1);
    expect(strip.querySelector("[data-active='true']")!.textContent).toBe("README");
  });

  it("+ opens a new tab on the current folder, and tabs switch and close", async () => {
    await boot();
    await act(async () => {
      await useStore.getState().openNote(`${ROOT}/docs/architecture.md`);
    });
    click(q("[data-new-tab]"));
    await tick();
    expect(qa("[data-tab-id]")).toHaveLength(2);
    expect(useStore.getState().folderPage).toBe(`${ROOT}/docs`);
    click(qa("[data-tab-id] [role='tab']")[0]);
    await tick();
    expect(useStore.getState().activePath).toBe(`${ROOT}/docs/architecture.md`);
    click(q("[data-tab-id][data-active='true'] [data-tab-close]"));
    await tick();
    expect(qa("[data-tab-id]")).toHaveLength(1);
    expect(useStore.getState().folderPage).toBe(`${ROOT}/docs`);
    // The last tab has no close button.
    expect(q("[data-tab-close]")).toBeNull();
  });

  it("⌘-click in the tree opens the note in a new tab", async () => {
    await boot();
    await openClaude();
    act(() => {
      row(`${ROOT}/README.md`)!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, metaKey: true }),
      );
    });
    await tick(20);
    expect(qa("[data-tab-id]")).toHaveLength(2);
    expect(useStore.getState().activePath).toBe(`${ROOT}/README.md`);
    expect(useStore.getState().tabs[0].path).toBe(`${ROOT}/CLAUDE.md`);
  });

  it("the breadcrumb runs from the root and its folders open their pages", async () => {
    await boot();
    await act(async () => {
      await useStore.getState().openNote(`${ROOT}/docs/architecture.md`);
    });
    const crumb = q("[data-path-bar] nav")!;
    expect(crumb.textContent).toBe("Projects/docs/architecture");
    click(Array.from(crumb.querySelectorAll("button")).find((b) => b.textContent === "docs")!);
    await tick();
    expect(useStore.getState().folderPage).toBe(`${ROOT}/docs`);
    expect(useStore.getState().places).toEqual([ROOT]);
  });

  it("a file outside every place shows its last folders, and offers to add its folder", async () => {
    await boot({ pathBarOpen: false });
    await act(async () => {
      await useStore.getState().openNote("/Users/me/.claude/skills/x/SKILL.md");
    });
    expect(tabPath()).toBe("skills/x");
    expect(qa("[data-add-place-crumb]")).toHaveLength(1);
    expect(q("[data-add-place-crumb]")!.textContent).toBe("Add folder to sidebar");
    click(q("[data-add-place-crumb]"));
    await tick();
    expect(useStore.getState().places).toEqual([ROOT, "/Users/me/.claude/skills/x"]);
    expect(q("[data-add-place-crumb]")).toBeNull();
  });

  it("New file opens the new note with its name ready to type", async () => {
    await boot();
    // The new file exists on disk by the time the tree is rescanned.
    fsMock.tree = [...TREE, file("untitled.md", ROOT, 0)];
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", metaKey: true, bubbles: true }));
    });
    await tick(20);
    expect(useStore.getState().activePath).toBe(`${ROOT}/untitled.md`);
    expect(useStore.getState().renamingPath).toBe(`${ROOT}/untitled.md`);
    expect(q("input[aria-label='Name']")).not.toBeNull();
  });

  it("adding and removing places keeps the open file open", async () => {
    await boot({ pathBarOpen: false });
    await openClaude();
    await act(async () => {
      await useStore.getState().addPlace("/Users/me/Other");
      useStore.getState().removePlace(ROOT);
    });
    expect(useStore.getState().activePath).toBe(`${ROOT}/CLAUDE.md`);
    // Now outside every place, so the tab's path falls back to the last folders.
    expect(tabPath()).toBe("me/Projects");
  });

  it("renaming a folder selects the whole name, even with dots in it", async () => {
    await boot();
    const folder = { name: "notes.v2", path: `${ROOT}/notes.v2`, kind: "dir" as const, children: [] };
    act(() => {
      useStore.setState({ tree: [...useStore.getState().tree, folder] });
    });
    await tick();
    const folderRow = row(folder.path)!;
    act(() => {
      folderRow.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    click(qa("[role='menuitem']").find((item) => item.textContent === "Rename")!);
    await tick();
    const input = q<HTMLInputElement>("input[aria-label='Name']")!;
    expect(input.value).toBe("notes.v2");
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe("notes.v2".length);
  });

  it("a failed title rename resets the title to the file name", async () => {
    const fs = await import("./lib/fs");
    vi.mocked(fs.renameNoteFile).mockRejectedValueOnce(new Error("disk is full"));
    await boot();
    await openClaude();
    const title = q<HTMLTextAreaElement>(".doc-title")!;
    expect(title.value).toBe("CLAUDE");
    act(() => {
      title.focus();
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setValue.call(title, "Broken name");
      title.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(title.value).toBe("Broken name");
    await act(async () => {
      title.blur();
    });
    await tick(30);
    expect(useStore.getState().error).toContain("disk is full");
    expect(q<HTMLTextAreaElement>(".doc-title")!.value).toBe("CLAUDE");
  });

  it("app shortcuts ignore Ctrl and key repeats; Ctrl+N is left to the text", async () => {
    await boot();
    await openClaude();
    const tabsBefore = useStore.getState().tabs.length;
    const ctrlN = new KeyboardEvent("keydown", {
      key: "n",
      code: "KeyN",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(ctrlN);
    });
    await tick(20);
    expect(ctrlN.defaultPrevented).toBe(false);
    expect(useStore.getState().tabs.length).toBe(tabsBefore);

    const held = new KeyboardEvent("keydown", {
      key: "n",
      code: "KeyN",
      metaKey: true,
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(held);
    });
    await tick(20);
    // Taken, so macOS does not hand the repeat to the menu's New Note.
    expect(held.defaultPrevented).toBe(true);
    expect(useStore.getState().tabs.length).toBe(tabsBefore);

    const ctrlP = new KeyboardEvent("keydown", {
      key: "p",
      code: "KeyP",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(ctrlP);
    });
    await tick(10);
    expect(ctrlP.defaultPrevented).toBe(false);
    expect(q("input[data-search]")).toBeNull();
  });

  it("F2 renames and ⌘⌫ trashes the selected row", async () => {
    await boot();
    const r = row(`${ROOT}/README.md`)!;
    act(() => {
      r.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true }));
    });
    expect(useStore.getState().renamingPath).toBe(`${ROOT}/README.md`);
    act(() => {
      useStore.getState().startRename(null);
    });
    act(() => {
      row(`${ROOT}/README.md`)!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Backspace", metaKey: true, bubbles: true }),
      );
    });
    await tick();
    expect(fsMock.trashed).toContain(`${ROOT}/README.md`);
  });

  it("nested Places keep duplicate rows apart: ArrowLeft stays in the second copy", async () => {
    await boot();
    const rootNode = useStore.getState().tree.find((n) => n.path === ROOT)!;
    const docsNode = rootNode.children!.find((n) => n.path === `${ROOT}/docs`)!;
    act(() => {
      useStore.setState({
        places: [ROOT, `${ROOT}/docs`],
        tree: [rootNode, { ...docsNode, place: true, path: `${ROOT}/docs`, name: "docs" }],
        expanded: new Set([`${ROOT}/docs`]),
      });
    });
    await tick();
    const archPath = `${ROOT}/docs/architecture.md`;
    const archRows = qa<HTMLElement>(`[data-tree-row="${archPath}"]`);
    expect(archRows).toHaveLength(2);
    expect(archRows[0].dataset.rowKey).not.toBe(archRows[1].dataset.rowKey);
    const second = archRows.find((r) => r.dataset.rowPlace === `${ROOT}/docs`)!;
    act(() => {
      second.focus();
      second.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    await tick();
    const focused = document.activeElement as HTMLElement;
    expect(focused.dataset.treeRow).toBe(`${ROOT}/docs`);
    expect(focused.dataset.rowPlace).toBe(`${ROOT}/docs`);

    act(() => {
      second.click();
    });
    await tick(30);
    const activeRows = qa<HTMLElement>(`[data-tree-row="${archPath}"][data-active="true"]`);
    expect(activeRows).toHaveLength(1);
    expect(activeRows[0].dataset.rowPlace).toBe(`${ROOT}/docs`);
  });

  it("arrow keys move between rows and never open anything", async () => {
    await boot();
    const opened = useStore.getState().activePath;
    const first = row(`${ROOT}/CLAUDE.md`)!;
    act(() => {
      first.focus();
      first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    await tick();
    expect(useStore.getState().activePath).toBe(opened);
    expect(document.activeElement?.getAttribute("data-tree-row")).toBe(`${ROOT}/README.md`);
  });
});

describe("G3 editor views", () => {
  it("has a view switch for rich text, markdown source and side by side", async () => {
    await boot();
    await openClaude();
    expect(qa("[data-view]").filter((b) => b.tagName === "BUTTON").map((b) => b.dataset.view)).toEqual([
      "rich",
      "source",
      "split",
    ]);
    click(q("button[data-view='source']"));
    await tick();
    expect(q("[data-source-pane]")).not.toBeNull();
    click(q("button[data-view='split']"));
    await tick();
    expect(q("[data-source-pane]")).not.toBeNull();
    expect(q(".tiptap")).not.toBeNull();
    click(q("button[data-view='rich']"));
    await tick();
    expect(q("[data-source-pane]")).toBeNull();
  });

  it("switching views keeps source caret, scroll and undo", async () => {
    const { EditorView } = await import("@codemirror/view");
    await boot();
    await openClaude();
    click(q("button[data-view='source']"));
    await tick();
    const view = EditorView.findFromDOM(q("[data-source-pane] .cm-editor")!)!;
    expect(view).not.toBeNull();
    act(() => {
      view.dispatch({ changes: { from: 0, insert: "X" }, selection: { anchor: 8 } });
    });
    const scroller = q<HTMLElement>("[data-source-pane] .cm-scroller")!;
    scroller.scrollTop = 42;
    click(q("button[data-view='rich']"));
    await tick();
    click(q("button[data-view='source']"));
    await tick();
    const again = EditorView.findFromDOM(q("[data-source-pane] .cm-editor")!)!;
    expect(again).toBe(view);
    expect(again.state.selection.main.head).toBe(8);
    expect(q<HTMLElement>("[data-source-pane] .cm-scroller")!.scrollTop).toBe(42);
    const content = q<HTMLElement>("[data-source-pane] .cm-content")!;
    expect(content.textContent).toContain("X");
    act(() => {
      content.focus();
      content.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", ctrlKey: true, code: "KeyZ", bubbles: true, cancelable: true }),
      );
    });
    await tick();
    expect(q("[data-source-pane] .cm-content")!.textContent).not.toContain("X");
  });

  it("source undo after a note switch changes nothing", async () => {
    await boot();
    await openClaude();
    click(q("button[data-view='source']"));
    await tick();
    expect(q("[data-source-pane] .cm-content")!.textContent).toContain("Agent guide");
    await act(async () => {
      await useStore.getState().openNote(`${ROOT}/README.md`);
    });
    await tick(30);
    const content = q<HTMLElement>("[data-source-pane] .cm-content")!;
    expect(content.textContent).toContain("See [guide](CLAUDE.md).");
    act(() => {
      content.focus();
      // jsdom reports a non-Mac platform, so CodeMirror binds undo to Ctrl+Z.
      content.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", ctrlKey: true, code: "KeyZ", bubbles: true, cancelable: true }),
      );
    });
    await tick();
    expect(q("[data-source-pane] .cm-content")!.textContent).toContain("See [guide](CLAUDE.md).");
    expect(q("[data-source-pane] .cm-content")!.textContent).not.toContain("Agent guide");
  });

  it("a properties edit soon after a source edit keeps the source edit", async () => {
    const { EditorView } = await import("@codemirror/view");
    await boot();
    await openClaude();
    click(q("button[data-view='split']"));
    await tick();
    const cm = EditorView.findFromDOM(q("[data-source-pane] .cm-editor")!);
    expect(cm).not.toBeNull();
    act(() => {
      cm!.dispatch({
        changes: { from: cm!.state.doc.length, insert: "\nSource edit.\n" },
      });
    });
    // Before the 250 ms source-to-rich timer fires, edit a property.
    const field = q<HTMLInputElement>("input[aria-label='description']")!;
    act(() => {
      field.focus();
      field.value = "Changed";
      field.blur();
    });
    await tick(320);
    expect(q("[data-source-pane] .cm-content")!.textContent).toContain("Source edit.");
    expect(q("[data-source-pane] .cm-content")!.textContent).toContain("description: Changed");
    expect(q(".tiptap")!.textContent).toContain("Source edit.");
  });

  it("shows YAML frontmatter as a properties block with editable values", async () => {
    await boot();
    await openClaude();
    const props = q("[data-properties]")!;
    expect(props.textContent).toContain("description");
    expect(props.textContent).toContain("Claude Code");
    expect(props.querySelector("[data-prop-input]")).not.toBeNull();
    expect(q(".tiptap")!.textContent).not.toContain("applies to");
  });

  it("opening a note writes nothing", async () => {
    await boot();
    await openClaude();
    await tick(1300);
    expect(fsMock.writes).toEqual([]);
  });
});

describe("G4 editing", () => {
  it("pasting an image saves it into assets/ beside the note and inserts a relative link", async () => {
    await boot();
    await openClaude();
    const editorEl = q(".tiptap")!;
    const file = new File([new Uint8Array([1, 2, 3])], "Screen Shot.png", { type: "image/png" });
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { files: [file], types: ["Files"], getData: () => "", items: [] },
    });
    await act(async () => {
      editorEl.dispatchEvent(event);
    });
    await tick(30);
    expect(invoke).toHaveBeenCalledWith(
      "save_asset",
      expect.objectContaining({ filePath: `${ROOT}/CLAUDE.md`, ext: "png" }),
    );
    expect(q(".tiptap")!.innerHTML).toContain("assets/image-1.png");
  });

  it("a dropped image lands at the drop point", async () => {
    await boot();
    await openClaude();
    const editorEl = q(".tiptap")!;
    const ed = (editorEl as unknown as {
      editor: {
        state: {
          doc: {
            descendants: (f: (n: { isText: boolean; text?: string }, p: number) => void) => void;
            toJSON: () => { content?: { content?: { type: string }[] }[] };
          };
        };
        view: { posAtCoords: (p: { left: number; top: number }) => { pos: number; inside: number } | null };
      };
    }).editor;
    let anchor = -1;
    ed.state.doc.descendants((node, pos) => {
      if (anchor >= 0 || !node.isText) return;
      if (node.text?.includes("Intro with")) anchor = pos;
    });
    expect(anchor).toBeGreaterThan(0);
    const spy = vi.spyOn(ed.view, "posAtCoords").mockReturnValue({ pos: anchor, inside: -1 });
    const file = new File([new Uint8Array([1, 2, 3])], "Dropped.png", { type: "image/png" });
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: { files: [file], types: ["Files"], getData: () => "" },
    });
    await act(async () => {
      editorEl.dispatchEvent(event);
    });
    await tick(30);
    expect(invoke).toHaveBeenCalledWith(
      "save_asset",
      expect.objectContaining({ filePath: `${ROOT}/CLAUDE.md` }),
    );
    const para = ed.state.doc
      .toJSON()
      .content?.find((n) => JSON.stringify(n).includes("Intro with"));
    expect(para?.content?.slice(0, 2).map((n) => n.type)).toEqual(["image", "text"]);
    spy.mockRestore();
  });

  it("a paste carrying text and an image pastes the text and leaves the image", async () => {
    await boot();
    await openClaude();
    const before = invoke.mock.calls.length;
    const editorEl = q(".tiptap")!;
    const file = new File([new Uint8Array([1, 2, 3])], "Shot.png", { type: "image/png" });
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: {
        files: [file],
        types: ["Files", "text/plain"],
        getData: (type: string) => (type === "text/plain" ? "Pasted words" : ""),
        items: [],
      },
    });
    await act(async () => {
      editorEl.dispatchEvent(event);
    });
    await tick(40);
    expect(invoke.mock.calls.length).toBe(before);
    expect(q(".tiptap")!.textContent).toContain("Pasted words");
  });

  it("an image whose save finishes after a note switch is not inserted into the new note", async () => {
    await boot();
    await openClaude();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const before = invoke.mock.calls.length;
    invoke.mockImplementationOnce(async (cmd: string) => {
      if (cmd === "save_asset") {
        await gate;
        return "assets/late.png";
      }
      return undefined;
    });
    const editorEl = q(".tiptap")!;
    const file = new File([new Uint8Array([1, 2, 3])], "Late.png", { type: "image/png" });
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { files: [file], types: ["Files"], getData: () => "", items: [] },
    });
    await act(async () => {
      editorEl.dispatchEvent(event);
    });
    for (let i = 0; i < 20 && invoke.mock.calls.length === before; i += 1) await tick(10);
    expect(invoke.mock.calls.length).toBeGreaterThan(before);
    await act(async () => {
      await useStore.getState().openNote(`${ROOT}/README.md`);
    });
    await tick(20);
    release();
    await tick(50);
    expect(q(".tiptap")!.textContent).toContain("Readme");
    expect(q(".tiptap")!.innerHTML).not.toContain("assets/late.png");
  });

  it("the selection toolbar offers turn into, bold, italic, strikethrough, code, link and clear", async () => {
    const { SelectionToolbar } = await import("./components/SelectionToolbar");
    const calls: string[] = [];
    const handlers = new Map<string, () => void>();
    const chain: Record<string, () => unknown> = {};
    for (const name of ["focus", "toggleBold", "toggleItalic", "toggleStrike", "toggleCode", "run"]) {
      chain[name] = () => {
        calls.push(name);
        return chain;
      };
    }
    const fake = {
      state: { selection: { from: 1, to: 5, empty: false } },
      isActive: () => false,
      isFocused: true,
      getAttributes: () => ({}),
      view: { coordsAtPos: () => ({ left: 100, top: 100 }) },
      on: (n: string, fn: () => void) => handlers.set(n, fn),
      off: () => {},
      chain: () => chain,
      commands: { focus: () => {} },
    };
    const host = document.createElement("div");
    document.body.append(host);
    const r = createRoot(host);
    await act(async () => {
      r.render(<SelectionToolbar editor={fake as never} editorDom={null} />);
    });
    await act(async () => {
      handlers.get("selectionUpdate")?.();
    });
    const buttons = Array.from(host.querySelectorAll<HTMLElement>("[data-format]"));
    expect(buttons.map((b) => b.dataset.format)).toEqual(["turn-into", "bold", "italic", "strike", "code", "link", "clear"]);
    click(buttons[1]);
    expect(calls).toContain("toggleBold");
    click(buttons[0]);
    await act(async () => {});
    const turnItems = Array.from(host.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
    expect(document.activeElement).toBe(turnItems.find((i) => i.getAttribute("aria-checked") === "true")!);
    act(() => {
      (document.activeElement as HTMLElement).dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
      );
    });
    expect(turnItems.indexOf(document.activeElement as HTMLElement)).toBe(
      turnItems.indexOf(turnItems.find((i) => i.getAttribute("aria-checked") === "true")!) + 1,
    );
    act(() => {
      (document.activeElement as HTMLElement).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(buttons[0]);
    act(() => r.unmount());
  });

  it("Edit menu Undo and Redo go through the rich and source editor histories", async () => {
    await boot();
    await openClaude();
    const ed = (q(".tiptap") as unknown as {
      editor: { commands: { insertContent: (text: string) => boolean } };
    }).editor;
    act(() => {
      ed.commands.insertContent("XYZ");
    });
    expect(q(".tiptap")!.textContent).toContain("XYZ");
    act(() => {
      listenHandlers.get("menu")?.({ payload: "undo" });
    });
    await tick();
    expect(q(".tiptap")!.textContent).not.toContain("XYZ");
    act(() => {
      listenHandlers.get("menu")?.({ payload: "redo" });
    });
    await tick();
    expect(q(".tiptap")!.textContent).toContain("XYZ");

    click(q("button[data-view='source']"));
    await tick();
    const { EditorView } = await import("@codemirror/view");
    const view = EditorView.findFromDOM(q("[data-source-pane] .cm-editor")!)!;
    act(() => {
      view.dispatch({ changes: { from: 0, insert: "SRC" } });
    });
    expect(q("[data-source-pane] .cm-content")!.textContent).toContain("SRC");
    act(() => {
      listenHandlers.get("menu")?.({ payload: "undo" });
    });
    await tick();
    expect(q("[data-source-pane] .cm-content")!.textContent).not.toContain("SRC");
    act(() => {
      listenHandlers.get("menu")?.({ payload: "redo" });
    });
    await tick();
    expect(q("[data-source-pane] .cm-content")!.textContent).toContain("SRC");
  });

  it("clicking a link in the editor opens it through the opener, never the webview", async () => {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    await boot();
    TEXTS[`${ROOT}/CLAUDE.md`] = `${CLAUDE}\n\n[site](https://example.com/page)\n`;
    await openClaude();
    const link = q<HTMLAnchorElement>('.tiptap a[href="https://example.com/page"]')!;
    expect(link).not.toBeNull();
    const ed = (q(".tiptap") as unknown as {
      editor: {
        view: {
          dom: HTMLElement;
          someProp: (
            name: string,
            f: (handler: (view: unknown, pos: number, event: MouseEvent) => boolean) => boolean,
          ) => boolean;
        };
      };
    }).editor;
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    Object.defineProperty(event, "target", { value: link });
    let handled = false;
    act(() => {
      handled = ed.view.someProp("handleClick", (handler) =>
        handler(ed.view, 1, event),
      );
    });
    await tick();
    expect(handled).toBe(true);
    expect(openUrl).toHaveBeenCalledWith("https://example.com/page");
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
    TEXTS[`${ROOT}/CLAUDE.md`] = CLAUDE;
  });

  it("the slash menu offers every block type", async () => {
    const { slashItems } = await import("./editor/slashItems");
    expect(slashItems.map((i) => i.title)).toEqual(expect.arrayContaining(["Table", "Task list", "Code block", "Heading 1", "Image", "Footnote"]));
  });
});

describe("G5 tokens and the right panel", () => {
  it("announces failures, makes git warnings focusable and names hunk buttons by line", async () => {
    await boot();
    await openClaude();
    act(() => useStore.getState().setError("Couldn't save the note."));
    const toast = q<HTMLElement>('[role="alert"]')!;
    expect(toast).not.toBeNull();
    expect(toast.getAttribute("aria-label")).toBe("Couldn't save the note.");
    click(toast);
    expect(useStore.getState().error).toBeNull();

    act(() => {
      useStore.setState({
        gitWarning: { kind: "action", text: "Git couldn't commit: index.lock exists." },
      });
    });
    const warning = q<HTMLElement>("[data-git-warning]")!;
    expect(warning.tabIndex).toBe(0);
    act(() => warning.focus());
    expect(document.activeElement).toBe(warning);

    TEXTS[`${ROOT}/CLAUDE.md`] = CLAUDE.replace("Run tests.", "Run all tests.");
    await act(async () => {
      await useStore.getState().handleFsChange([`${ROOT}/CLAUDE.md`]);
    });
    openSection("changes");
    await tick(30);
    expect(q("[data-keep-hunk]")!.getAttribute("aria-label")).toMatch(/Keep.*line \d+/);
    expect(q("[data-revert-hunk]")!.getAttribute("aria-label")).toMatch(/Revert.*line \d+/);
    TEXTS[`${ROOT}/CLAUDE.md`] = CLAUDE;
  });

  it("the status bar shows the save state and the file type on the right", async () => {
    await boot();
    await openClaude();
    expect(q("[data-slot='right']")!.textContent).toContain("Markdown");
    act(() => useStore.setState({ status: "saved" }));
    expect(q("[data-slot='right']")!.textContent).toBe("SavedMarkdown");
    act(() => useStore.setState({ status: "saving" }));
    expect(q("[data-slot='right']")!.textContent).toContain("Saving…");
  });

  it("the status bar shows tokens (characters / 3.5) and words", async () => {
    await boot();
    await openClaude();
    const tokens = q("[data-tokens]")!.textContent!;
    expect(tokens).toBe(`≈ ${Math.round(CLAUDE.length / 3.5).toLocaleString("en-US")} tokens`);
    expect(q("[data-words]")!.textContent).toMatch(/\d+ words/);
  });

  it("the Outline lists headings with tokens and the Checks name their sections", async () => {
    await boot();
    await openClaude();
    await tick(400);
    const items = qa("[data-outline-item]");
    expect(items.map((i) => i.querySelector("span")?.textContent)).toEqual([
      "Agent guide",
      "Build and run",
      "Testing rules",
    ]);
    expect(items.every((i) => /\d/.test(i.querySelector("em")?.textContent ?? ""))).toBe(true);
    const checks = qa("[data-check]").map((c) => c.textContent);
    expect(checks).toContain("Broken link to docs/setup.mdAgent guide");
    expect(checks).toContain("Image has no alt textBuild and run");
    expect(checks.some((c) => c.includes("architecture"))).toBe(false);
  });

  it("clicking an outline entry asks the editor to scroll to the heading", async () => {
    await boot();
    await openClaude();
    await tick(50);
    const before = useStore.getState().headingRequest.n;
    click(qa("[data-outline-item]")[1]);
    expect(useStore.getState().headingRequest.n).toBe(before + 1);
    expect(useStore.getState().headingRequest.index).toBe(1);
  });

  it("Outline and Context render a note with % and %zz in link targets", async () => {
    await boot();
    await openClaude();
    const original = TEXTS[`${ROOT}/CLAUDE.md`];
    TEXTS[`${ROOT}/CLAUDE.md`] = original + "\n\nSee [x](100%.md) and [y](%zz.md).\n";
    await act(async () => {
      await useStore.getState().handleFsChange([`${ROOT}/CLAUDE.md`]);
    });
    await tick(30);
    openSection("outline");
    await tick();
    expect(qa("[data-outline-item]").length).toBeGreaterThan(0);
    openSection("context");
    await tick();
    expect(q("[data-context-linked]") ?? q("[data-context-total]")).not.toBeNull();
    TEXTS[`${ROOT}/CLAUDE.md`] = original;
  });

  it("switching notes clears the Context section's old links and backlinks", async () => {
    await boot();
    await openClaude();
    openSection("context");
    await tick(80);
    expect(qa("[data-context-linked]").map((e) => e.textContent)).toEqual([
      expect.stringContaining("architecture.md"),
    ]);
    await act(async () => {
      await useStore.getState().openNote(`${ROOT}/README.md`);
    });
    await tick(30);
    expect(qa("[data-context-linked]").map((e) => e.textContent)).toEqual([
      expect.stringContaining("CLAUDE.md"),
    ]);
    expect(qa("[data-context-backlink]")).toEqual([]);
    expect(text()).toContain("No other file links here.");
  });

  it("Context backlinks include notes past the 400th", async () => {
    await boot();
    await openClaude();
    openSection("context");
    await tick(60);
    const many = Array.from({ length: 405 }, (_, i) => ({
      name: `n${i}.md`,
      path: `${ROOT}/n${i}.md`,
    }));
    const late = `${ROOT}/zlate.md`;
    TEXTS[late] = "See [guide](CLAUDE.md).\n";
    act(() => {
      useStore.setState({ notes: [...many, { name: "zlate.md", path: late }] });
    });
    await tick(120);
    expect(qa("[data-context-backlink]").map((e) => e.textContent)).toContain("zlate.md");
    delete TEXTS[late];
  });

  it("Context notes are not re-read on a rescan without file changes", async () => {
    const fs = await import("./lib/fs");
    await boot();
    await openClaude();
    openSection("context");
    await tick(80);
    const reads = vi.mocked(fs.readNote);
    reads.mockClear();
    await act(async () => {
      await useStore.getState().refreshDirs([ROOT]);
    });
    await tick(50);
    expect(reads).not.toHaveBeenCalled();
  });

  it("the Context section shows this file, linked files, the total, backlinks and the path", async () => {
    await boot();
    await openClaude();
    openSection("context");
    await tick(80);
    expect(q("[data-context-own]")).not.toBeNull();
    expect(qa("[data-context-linked]").map((e) => e.textContent)).toEqual([
      expect.stringContaining("architecture.md"),
    ]);
    const own = Math.round(CLAUDE.length / 3.5);
    const linked = Math.round(TEXTS[`${ROOT}/docs/architecture.md`].length / 3.5);
    expect(q("[data-context-total]")!.textContent).toBe(`≈ ${(own + linked).toLocaleString("en-US")}`);
    expect(qa("[data-context-backlink]").map((e) => e.textContent)).toEqual(["README.md"]);
    expect(text()).toContain(`${ROOT}/CLAUDE.md`);
  });
});

describe("G6 changes", () => {
  it("watches every place", async () => {
    const fs = await import("./lib/fs");
    await boot();
    expect(fs.startWatch).toHaveBeenCalledWith([ROOT]);
  });

  const edited = CLAUDE.replace("Run tests.", "Run all tests.\nThen lint.");

  it("an outside edit shows a tree dot, a status notice and a Changes section diff", async () => {
    await boot();
    await openClaude();
    TEXTS[`${ROOT}/CLAUDE.md`] = edited;
    await act(async () => {
      await useStore.getState().handleFsChange([`${ROOT}/CLAUDE.md`]);
    });
    await tick(30);
    expect(row(`${ROOT}/CLAUDE.md`)!.querySelector("[data-changed-dot]")).not.toBeNull();
    expect(q("[data-change-notice]")!.textContent).toMatch(/Changed on disk .* · 2 lines added, 1 line removed/);
    click(q("[data-section='changes']"));
    expect(q("[data-diff-line]")).toBeNull();
    click(q("[data-review-diff]"));
    await tick();
    expect(useStore.getState().rightSections).toMatchObject({ outline: true, changes: true });
    expect(qa("[data-diff-line='add']").map((l) => l.textContent)).toEqual(["+ Run all tests.", "+ Then lint."]);
    expect(qa("[data-diff-line='del']").map((l) => l.textContent)).toEqual(["− Run tests."]);
    TEXTS[`${ROOT}/CLAUDE.md`] = CLAUDE;
  });

  it("reloading the open note keeps its scroll and caret", async () => {
    await boot();
    await openClaude();
    const scroller = q(".editor-scroll")!;
    scroller.scrollTop = 180;
    type TestEditor = {
      commands: { setTextSelection: (pos: number) => boolean };
      state: {
        doc: { descendants: (f: (n: { isText: boolean; text?: string }, p: number) => void) => void };
        selection: { from: number; to: number };
      };
    };
    const ed = (q(".tiptap") as unknown as { editor: TestEditor }).editor;
    let caret = -1;
    ed.state.doc.descendants((node, pos) => {
      if (caret >= 0 || !node.isText) return;
      const at = node.text?.indexOf("Run tests.") ?? -1;
      if (at >= 0) caret = pos + at + 4;
    });
    expect(caret).toBeGreaterThan(0);
    act(() => {
      ed.commands.setTextSelection(caret);
    });
    expect(ed.state.selection.from).toBe(caret);

    TEXTS[`${ROOT}/CLAUDE.md`] = edited;
    await act(async () => {
      await useStore.getState().handleFsChange([`${ROOT}/CLAUDE.md`]);
    });
    await tick(30);
    expect(scroller.scrollTop).toBe(180);
    // The edit was below the caret, so it lands on the same text position.
    const now = (q(".tiptap") as unknown as { editor: TestEditor }).editor;
    expect(now.state.selection.from).toBe(caret);
    TEXTS[`${ROOT}/CLAUDE.md`] = CLAUDE;
  });

  it("the Changes section counts the changes and keeps or reverts one at a time", async () => {
    await boot();
    await openClaude();
    const two = edited.replace("# ", "# New: ");
    TEXTS[`${ROOT}/CLAUDE.md`] = two;
    await act(async () => {
      await useStore.getState().handleFsChange([`${ROOT}/CLAUDE.md`]);
    });
    openSection("changes");
    await tick();
    const hunks = qa("[data-hunk]").length;
    expect(hunks).toBeGreaterThan(1);
    expect(q("[data-section='changes']")!.textContent).toBe(`Changes (${hunks})`);
    click(q("[data-hunk-toggle]"));
    await tick();
    expect(q("[data-hunk-toggle]")!.getAttribute("aria-expanded")).toBe("false");
    click(q("[data-keep-hunk]"));
    await tick();
    expect(qa("[data-hunk]").length).toBe(hunks - 1);
    expect(fsMock.writes).toEqual([]);
    click(q("[data-revert-hunk]"));
    await tick();
    expect(fsMock.writes.length).toBe(1);
    expect(fsMock.writes[0][1]).toContain("Run tests.");
    TEXTS[`${ROOT}/CLAUDE.md`] = CLAUDE;
  });

  it("Keep change clears the dot and the notice", async () => {
    await boot();
    await openClaude();
    TEXTS[`${ROOT}/CLAUDE.md`] = edited;
    await act(async () => {
      await useStore.getState().handleFsChange([`${ROOT}/CLAUDE.md`]);
    });
    openSection("changes");
    await tick();
    click(q("[data-keep-change]"));
    await tick();
    expect(q("[data-change-notice]")).toBeNull();
    expect(row(`${ROOT}/CLAUDE.md`)!.querySelector("[data-changed-dot]")).toBeNull();
    TEXTS[`${ROOT}/CLAUDE.md`] = CLAUDE;
  });

  it("Revert puts the earlier text back on disk", async () => {
    await boot();
    await openClaude();
    TEXTS[`${ROOT}/CLAUDE.md`] = edited;
    await act(async () => {
      await useStore.getState().handleFsChange([`${ROOT}/CLAUDE.md`]);
    });
    openSection("changes");
    await tick();
    click(q("[data-revert-change]"));
    await tick();
    expect(fsMock.writes).toEqual([[`${ROOT}/CLAUDE.md`, CLAUDE]]);
    expect(q("[data-change-notice]")).toBeNull();
    TEXTS[`${ROOT}/CLAUDE.md`] = CLAUDE;
  });
});

describe("G7 trash, copy, settings", () => {
  it("Settings opens with the button and ⌘, and has Files, Appearance and About", async () => {
    await boot();
    key({ key: ",", metaKey: true });
    await tick();
    expect(q("[data-settings]")).not.toBeNull();
    expect(qa("[data-settings-section]").map((b) => b.dataset.settingsSection)).toEqual(["files", "appearance", "shortcuts", "about"]);
    expect(text()).toContain("Places");
  });

  it("the hidden-files toggle lives in Settings, off by default", async () => {
    await boot();
    act(() => useStore.getState().openSettings());
    await tick();
    const toggle = q("[data-hidden-toggle]")!;
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    await act(async () => {
      toggle.click();
    });
    await tick();
    expect(useStore.getState().showHidden).toBe(true);
    expect(localStorage.getItem("monocle:showHidden")).toBe("1");
  });

  it("Copy for agent offers the path reference, full contents and current section", async () => {
    await boot({ home: HOME });
    await openClaude();
    click(q("[data-copy-button]"));
    await tick(30);
    const menu = q("[data-copy-menu]")!;
    expect(menu.textContent).toContain("Path reference");
    expect(menu.textContent).toContain("@CLAUDE.md");
    expect(menu.textContent).toContain("Full contents");
    expect(menu.textContent).toContain("Current section");
    const items = Array.from(menu.querySelectorAll("button"));
    click(items[0]);
    await tick();
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith("@CLAUDE.md");
    click(q("[data-copy-button]"));
    click(Array.from(q("[data-copy-menu]")!.querySelectorAll("button"))[1]);
    await tick();
    const written = vi.mocked(navigator.clipboard.writeText).mock.calls.slice(-1)[0][0];
    expect(written.startsWith('<file name="CLAUDE.md">')).toBe(true);
  });

  it("Copy for agent copies the path of the note open at click time", async () => {
    await boot({ home: HOME });
    await openClaude();
    click(q("[data-copy-button]"));
    await tick(30);
    expect(q("[data-copy-menu]")!.textContent).toContain("@CLAUDE.md");
    click(q("[data-copy-button]"));
    await act(async () => {
      await useStore.getState().openNote(`${ROOT}/README.md`);
    });
    await tick(20);
    click(q("[data-copy-button]"));
    const items = Array.from(q("[data-copy-menu]")!.querySelectorAll("button"));
    click(items[0]);
    await tick();
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith("@README.md");
  });

  it("Copy current section copies the heading the cursor is under, to the next of its level", async () => {
    const { setCursorHeadingProvider } = await import("./lib/editorBuffer");
    await boot({ home: HOME });
    await openClaude();
    setCursorHeadingProvider(() => 1);
    click(q("[data-copy-button]"));
    await tick(20);
    expect(q("[data-copy-menu]")!.textContent).toContain("Build and run");
    click(Array.from(q("[data-copy-menu]")!.querySelectorAll("button"))[2]);
    await tick();
    const written = vi.mocked(navigator.clipboard.writeText).mock.calls.slice(-1)[0][0];
    expect(written).toBe("## Build and run\n\nUse pnpm.\n\n![](assets/x.png)");
  });

  it("Move to Trash sends a file to the Trash straight away", async () => {
    await boot();
    await act(async () => {
      await useStore.getState().trashEntry(`${ROOT}/README.md`);
    });
    expect(fsMock.trashed).toEqual([`${ROOT}/README.md`]);
  });

  it("Move to Trash on the open note with unsaved edits asks, cancels autosave and writes nothing", async () => {
    await boot();
    await openClaude();
    const input = q<HTMLInputElement>("[data-prop-input]")!;
    await act(async () => {
      input.focus();
      input.value = "Changed";
      input.blur();
    });
    await tick();
    expect(useStore.getState().status).toBe("dirty");
    let done: Promise<void>;
    await act(async () => {
      done = useStore.getState().trashEntry(`${ROOT}/CLAUDE.md`);
    });
    await tick();
    expect(q(".modal-card")!.textContent).toContain("Unsaved changes");
    expect(fsMock.trashed).toEqual([]);
    click(Array.from(qa("button")).find((b) => b.textContent === "Discard changes")!);
    await act(async () => {
      await done;
    });
    await tick(1100);
    expect(fsMock.writes).toEqual([]);
    expect(fsMock.trashed).toContain(`${ROOT}/CLAUDE.md`);
  });

  it("Move to Trash on a folder with files asks first, naming the count", async () => {
    await boot();
    let done: Promise<void>;
    await act(async () => {
      done = useStore.getState().trashEntry(`${ROOT}/docs`);
    });
    await tick();
    expect(q(".modal-card")!.textContent).toContain("2 files");
    expect(fsMock.trashed).toEqual([]);
    click(Array.from(qa("button")).find((b) => b.textContent === "Move to Trash" && b.classList.contains("modal-btn"))!);
    await act(async () => {
      await done;
    });
    expect(fsMock.trashed).toEqual([`${ROOT}/docs`]);
  });
});

describe("sidebar search", () => {
  it("has no sort button", async () => {
    await boot();
    expect(q("[data-sort-button]")).toBeNull();
  });
});

describe("window chrome", () => {
  it("grants window close (not only destroy) so ⌘W on the last tab can close", async () => {
    const conf = Object.values(
      import.meta.glob("../src-tauri/capabilities/default.json", {
        query: "?raw",
        import: "default",
        eager: true,
      }) as Record<string, string>,
    )[0];
    expect(conf).toContain('"core:window:allow-close"');
    expect(conf).toContain('"core:window:allow-destroy"');
  });

  it("limits file and image scopes to picked Places and sets a CSP", async () => {
    const conf = JSON.parse(
      Object.values(
        import.meta.glob("../src-tauri/tauri.conf.json", {
          query: "?raw",
          import: "default",
          eager: true,
        }) as Record<string, string>,
      )[0],
    );
    expect(conf.app.security.csp).toContain("default-src 'self'");
    expect(conf.app.security.csp).toContain("asset:");
    expect(conf.app.security.csp).toContain("http://ipc.localhost");
    // Nothing is allowed until a Place is picked; inside one, images in
    // dot-folders such as .github/assets load too.
    expect(conf.app.security.assetProtocol.scope).toEqual({
      allow: [],
      requireLiteralLeadingDot: false,
    });
    const cap = JSON.parse(
      Object.values(
        import.meta.glob("../src-tauri/capabilities/default.json", {
          query: "?raw",
          import: "default",
          eager: true,
        }) as Record<string, string>,
      )[0],
    );
    const perms = JSON.stringify(cap.permissions);
    expect(perms).not.toContain("fs:allow-write-text-file");
    expect(perms).not.toContain("fs:allow-mkdir");
    // Its app-folder scope is recompiled on every read (T100) and never used.
    expect(perms).not.toContain("fs:default");
    expect(perms).not.toContain("fs:allow-remove");
    expect(perms).not.toContain("fs:scope");
    expect(perms).not.toContain("**");
    await boot();
    await tick(30);
    expect(
      invoke.mock.calls.some(
        ([cmd, args]) =>
          cmd === "set_places" &&
          Array.isArray((args as { places?: string[] })?.places),
      ),
    ).toBe(true);
  });

  it("names a note outside every Place after its file", async () => {
    TEXTS["/elsewhere/lone.md"] = "# Lone\n";
    await boot();
    await act(async () => {
      await useStore.getState().openNote("/elsewhere/lone.md");
    });
    await tick(30);
    expect((q('textarea[placeholder="Untitled"]') as HTMLTextAreaElement).value).toBe("lone");
    expect(invoke).toHaveBeenCalledWith("set_window_title", { title: "lone.md" });
    delete TEXTS["/elsewhere/lone.md"];
  });

  it("names the window through the command that re-centres the traffic lights", async () => {
    await boot();
    await tick(30);
    expect(invoke.mock.calls.some(([cmd]) => cmd === "set_window_title")).toBe(true);
  });

  it("reserves the traffic lights' room in a div of its own", async () => {
    await boot();
    const slot = q("[data-traffic-lights]") as HTMLElement;
    expect(slot).not.toBeNull();
    expect(slot.style.width).toBe("72px");
    expect(slot.style.height).toBe("48px");
  });

  it("keeps the traffic lights centred on the 48px top row", async () => {
    const { TOP_ROW_HEIGHT } = await import("./lib/layout");
    const rust = Object.values(
      import.meta.glob("../src-tauri/src/traffic_lights.rs", {
        query: "?raw",
        import: "default",
        eager: true,
      }) as Record<string, string>,
    )[0];
    // The native side centres the lights on a row of the same height.
    expect(rust).toContain(`pub const TOP_ROW_HEIGHT: f64 = ${TOP_ROW_HEIGHT}.0;`);
    // No hand-tuned position is left in the window config.
    const conf = Object.values(
      import.meta.glob("../src-tauri/tauri.conf.json", {
        query: "?raw",
        import: "default",
        eager: true,
      }) as Record<string, string>,
    )[0];
    expect(conf).not.toContain("trafficLightPosition");
    // The three top rows all use the same height class.
    for (const name of ["Sidebar", "TopBar", "RightPanel"]) {
      const src = (
        Object.values(
          import.meta.glob("./components/*.tsx", { query: "?raw", import: "default", eager: true }),
        ) as string[]
      ).find((_text, i) => Object.keys(import.meta.glob("./components/*.tsx"))[i].endsWith(`/${name}.tsx`));
      expect(src).toContain("relative flex h-12");
    }
  });
});

describe("first launch", () => {
  it("starts with the home folder as the only place and selects the first markdown file", async () => {
    await boot();
    localStorage.removeItem("monocle:lastFolder");
    localStorage.removeItem("monocle:places");
    useStore.setState({ places: [], tree: [], notes: [], activePath: null });
    await act(async () => {
      await useStore.getState().init();
    });
    const state = useStore.getState();
    expect(state.places).toEqual([state.home]);
    expect(state.activePath).toBe(state.notes[0].path);
    expect(state.activePath).not.toBeNull();
    // From then on the app returns to where it was left, without re-picking.
    expect(localStorage.getItem("monocle:places")).toBe(JSON.stringify([state.home]));
  });
});

describe("launch", () => {
  async function relaunch() {
    useStore.setState({ activePath: null, tree: [], notes: [] });
    await act(async () => {
      await useStore.getState().init();
    });
  }

  it("reopens the note that was open last time", async () => {
    await boot();
    await act(async () => {
      await useStore.getState().openNote(`${ROOT}/README.md`);
    });
    expect(localStorage.getItem("monocle:lastNote")).toBe(`${ROOT}/README.md`);
    await relaunch();
    expect(useStore.getState().activePath).toBe(`${ROOT}/README.md`);
  });

  it("opens the first note when the last one is gone", async () => {
    await boot();
    localStorage.setItem("monocle:lastNote", `${ROOT}/deleted.md`);
    await relaunch();
    const state = useStore.getState();
    expect(state.activePath).toBe(state.notes[0].path);
  });
});

describe("search box", () => {
  it("shows a clear button once there is text, and clearing restores the tree", async () => {
    await boot();
    expect(q("[data-search-clear]")).toBeNull();
    await openSearch();
    const input = q<HTMLInputElement>("input[data-search]")!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "docs");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(q("[data-search-clear]")).not.toBeNull();
    click(q("[data-search-clear]"));
    await tick();
    expect(q<HTMLInputElement>("input[data-search]")!.value).toBe("");
    expect(q("[data-search-clear]")).toBeNull();
  });

  it("a search with no results says what was searched and offers Clear; the foot bar and the Places label hide while searching", async () => {
    await boot();
    await openSearch();
    const input = q<HTMLInputElement>("input[data-search]")!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "abvf");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await tick();
    expect(q("[data-no-matches]")!.textContent).toContain("No file or folder named “abvf”");
    expect(q("[data-no-matches-add]")).toBeNull();
    expect(q("[data-add-place-button]")).toBeNull();
    expect(q("[data-places-bar]")).toBeNull();
    expect(q("[data-new-note]")).toBeNull();
    expect(q("[data-places-label]")).toBeNull();
    click(q("[data-no-matches-clear]"));
    await tick();
    expect(q<HTMLInputElement>("input[data-search]")!.value).toBe("");
    expect(q("[data-no-matches]")).toBeNull();
    expect(q("[data-places-label]")).not.toBeNull();
    expect(q("[data-add-place-button]")).not.toBeNull();
  });

  it("folders open while searching and can still be collapsed by the chevron", async () => {
    await boot();
    await openSearch();
    const input = q<HTMLInputElement>("input[data-search]")!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "architecture");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(row(`${ROOT}/docs/architecture.md`)).not.toBeNull();
    click(q(`[data-tree-row="${ROOT}/docs"] button[aria-label='Collapse folder']`));
    await tick();
    expect(row(`${ROOT}/docs/architecture.md`)).toBeNull();
  });
});

describe("favorites in ⌘P", () => {
  const ARCH = `${ROOT}/docs/architecture.md`;
  const README = `${ROOT}/README.md`;
  const typeInSearch = async (value: string) => {
    const input = q<HTMLInputElement>("input[data-search]")!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await tick();
  };
  const note = (path: string) => ({ path, kind: "note" as const });
  const favPaths = () => qa("[data-search-favorite]").map((r) => r.dataset.searchFavorite);
  const searchKey = (k: string) => {
    act(() => {
      q("input[data-search]")!.dispatchEvent(
        new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }),
      );
    });
  };

  it("lists the starred notes, in order, when the search opens empty, in place of the tree", async () => {
    await boot({ favorites: [note(ARCH), note(README)] });
    expect(q("[data-search-favorites]")).toBeNull();
    key({ key: "p", metaKey: true });
    await tick();
    expect(favPaths()).toEqual([ARCH, README]);
    expect(q("[data-search-favorites-label]")!.textContent).toBe("Favorites");
    expect(q("[data-places-label]")).toBeNull();
    expect(rowPaths()).toEqual([]);
    // The sidebar's own Favorites section steps aside, so they aren't listed twice.
    expect(q("[data-favorites]")).toBeNull();
    expect(q(`[data-search-favorite="${ARCH}"]`)!.getAttribute("aria-selected")).toBe("true");
  });

  it("typing a query swaps the stars for the matches, and clearing it brings them back", async () => {
    await boot({ favorites: [note(ARCH)] });
    await openSearch();
    await typeInSearch("release");
    expect(q("[data-search-favorites]")).toBeNull();
    expect(row(`${ROOT}/docs/release.md`)).not.toBeNull();
    await typeInSearch("");
    expect(favPaths()).toEqual([ARCH]);
  });

  it("arrows move through the stars and Enter opens the highlighted one", async () => {
    await boot({ favorites: [note(ARCH), note(README)] });
    await openSearch();
    searchKey("ArrowDown");
    await tick();
    expect(q(`[data-search-favorite="${README}"]`)!.getAttribute("aria-selected")).toBe("true");
    searchKey("Enter");
    await tick(30);
    expect(useStore.getState().activePath).toBe(README);
  });

  it("clicking a star opens it", async () => {
    await boot({ favorites: [note(ARCH)] });
    await openSearch();
    click(q(`[data-search-favorite="${ARCH}"]`));
    await tick(30);
    expect(useStore.getState().activePath).toBe(ARCH);
  });

  it("lists a starred folder too, and Enter opens its page", async () => {
    await boot({ favorites: [{ path: `${ROOT}/docs`, kind: "folder" }] });
    await openSearch();
    expect(q(`[data-search-favorite="${ROOT}/docs"]`)!.dataset.kind).toBe("dir");
    searchKey("Enter");
    await tick(30);
    expect(useStore.getState().folderPage).toBe(`${ROOT}/docs`);
  });

  it("leaves out stars whose file is gone, and shows the tree when none are left", async () => {
    await boot({ favorites: [note(`${ROOT}/gone.md`)] });
    await openSearch();
    expect(q("[data-search-favorites]")).toBeNull();
    expect(row(README)).not.toBeNull();
  });
});

describe("recents in ⌘P", () => {
  const ARCH = `${ROOT}/docs/architecture.md`;
  const README = `${ROOT}/README.md`;
  const CLAUDE_MD = `${ROOT}/CLAUDE.md`;
  const recentPaths = () => qa("[data-search-recent]").map((r) => r.dataset.searchRecent);

  it("lists recent notes, most recent first, without the open one, each with its tokens", async () => {
    await boot({ recents: [README, ARCH, CLAUDE_MD, `${ROOT}/gone.md`], activePath: README });
    await openSearch();
    expect(recentPaths()).toEqual([ARCH, CLAUDE_MD]);
    expect(rowPaths()).toEqual([]);
    expect(q("[data-search-favorites-label]")!.textContent).toBe("Recent");
    expect(q(`[data-search-recent="${ARCH}"] [data-row-tokens]`)!.textContent).toBe("400");
    expect(q(`[data-search-recent="${CLAUDE_MD}"] [data-row-tokens]`)!.textContent).toBe("1,000");
  });

  it("follows favorites, and Enter opens the highlighted recent", async () => {
    await boot({ favorites: [{ path: README, kind: "note" }], recents: [ARCH, README] });
    await openSearch();
    expect(recentPaths()).toEqual([ARCH]);
    const input = q("input[data-search]")!;
    const press = (k: string) =>
      act(() => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
      });
    press("ArrowDown");
    await tick();
    press("Enter");
    await tick(30);
    expect(useStore.getState().activePath).toBe(ARCH);
  });
});

describe("search button", () => {
  it("becomes the input when clicked, and Close puts the button back and clears the text", async () => {
    await boot();
    expect(q("input[data-search]")).toBeNull();
    await openSearch();
    const input = q<HTMLInputElement>("input[data-search]")!;
    expect(input).not.toBeNull();
    expect(q("[data-search-close]")!.textContent).toBe("Close");
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "docs");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    click(q("[data-search-close]"));
    await tick();
    expect(q("input[data-search]")).toBeNull();
    expect(q("[data-search-button]")).not.toBeNull();
    // The tree is whole again.
    expect(row(`${ROOT}/README.md`)).not.toBeNull();
  });
});

describe("T10 branch for plain notes", () => {
  it("shows no branch for a note outside a repository", async () => {
    await boot();
    await openClaude();
    expect(q("[data-git-branch]")).toBeNull();
  });
});

describe("T8 git changes", () => {
  const path = `${ROOT}/CLAUDE.md`;
  let head: string;
  let ahead: number;
  let calls: [string, unknown][];
  let pushFails = "";
  let behind = 0;

  beforeEach(() => {
    pushFails = "";
    behind = 0;
    head = CLAUDE;
    ahead = 0;
    calls = [];
    invoke.mockImplementation(async (cmd: string, args?: unknown) => {
      calls.push([cmd, args]);
      if (cmd === "git_note")
        return { root: ROOT, head, branch: "main", remote: true, ahead, behind, host: "github.com" };
      if (cmd === "git_pull") {
        head = TEXTS[path] = CLAUDE.replace("Run tests.", "Run tests.\nAgent line.");
        behind = 0;
      }
      if (cmd === "git_push" && pushFails) throw new Error(pushFails);
      if (cmd === "git_in_repo") return (args as { paths: string[] }).paths.map(() => true);
      if (cmd === "git_dirty") return { notes: TEXTS[path] !== head ? [path] : [], problem: null };
      if (cmd === "git_commit") {
        head = TEXTS[path];
        ahead += 1;
      }
      if (cmd === "git_push") ahead = 0;
      return undefined;
    });
  });

  afterEach(() => {
    invoke.mockImplementation(async (cmd: string) =>
      cmd === "save_asset" ? "assets/image-1.png" : undefined,
    );
    TEXTS[path] = CLAUDE;
  });

  it("shows what changed since the last commit and commits the note alone, then pushes", async () => {
    await boot();
    await openClaude();
    openSection("changes");
    await tick(30);
    expect(q("[data-git-summary]")!.textContent).toBe("No changes since the last commit.");
    expect(q("[data-changes-footer]")).toBeNull();

    expect(row(path)!.querySelector("[data-changed-dot]")).toBeNull();

    // An agent edits the note: no notice, git shows it, and the tree dot says
    // it is uncommitted.
    TEXTS[path] = CLAUDE.replace("Run tests.", "Run all tests.");
    await act(async () => {
      await useStore.getState().handleFsChange([path]);
    });
    await tick(30);
    expect(row(path)!.querySelector("[data-changed-dot]")!.getAttribute("title")).toBe(
      "Uncommitted changes",
    );
    expect(q("[data-change-notice]")).toBeNull();
    expect(q("[data-git-changes]")!.textContent).toContain("main");
    expect(qa("[data-diff-line='add']").map((l) => l.textContent)).toEqual(["+ Run all tests."]);
    expect(q("[data-section='changes']")!.textContent).toBe("Changes (1)");
    expect(q<HTMLButtonElement>("[data-commit]")!.disabled).toBe(true);

    const input = q<HTMLInputElement>("[data-commit-message]")!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "Run all tests");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    click(q("[data-commit]"));
    await tick(30);
    expect(calls).toContainEqual(["git_commit", { path, message: "Run all tests" }]);
    expect(q("[data-git-summary]")!.textContent).toBe("No changes since the last commit.");
    expect(row(path)!.querySelector("[data-changed-dot]")).toBeNull();
    expect(q("[data-push]")!.textContent).toBe("Push (1)");

    click(q("[data-push]"));
    await tick(30);
    expect(calls).toContainEqual(["git_push", { path }]);
    expect(q("[data-push]")).toBeNull();
  });

  it("shows the branch in the status bar whichever section is open", async () => {
    await boot();
    await openClaude();
    click(q("[data-section='changes']"));
    openSection("outline");
    await tick(30);
    expect(q("[data-git-changes]")).toBeNull();
    expect(q("footer [data-git-branch]")!.textContent).toBe("main");
  });

  it("a failed push shows a warning triangle in place of the branch, with the reason on hover", async () => {
    ahead = 1;
    pushFails = "fatal: could not read Username for 'https://github.com': terminal prompts disabled";
    await boot();
    await openClaude();
    openSection("changes");
    await tick(30);
    click(q("[data-push]"));
    await tick(30);
    const warning = q("footer [data-git-warning]")!;
    expect(warning.getAttribute("title")).toBe(
      "GitHub didn't accept the push. Push once from Terminal to save your login.",
    );
    expect(q("footer [data-git-branch]")).toBeNull();
    expect(useStore.getState().error).toBeNull();

    // The next push that works brings the branch back.
    pushFails = "";
    click(q("[data-push]"));
    await tick(30);
    expect(q("footer [data-git-warning]")).toBeNull();
    expect(q("footer [data-git-branch]")!.textContent).toBe("main");
  });

  it("shows Pull with the remote's new commits, and pulling reloads the note", async () => {
    behind = 2;
    await boot();
    await openClaude();
    openSection("changes");
    await tick(30);
    expect(q("[data-pull]")!.textContent).toBe("Pull (2)");
    click(q("[data-pull]"));
    await tick(30);
    expect(calls).toContainEqual(["git_pull", { path }]);
    expect(useStore.getState().diskText).toContain("Agent line.");
    expect(q("[data-pull]")).toBeNull();
    expect(q("[data-git-summary]")!.textContent).toBe("No changes since the last commit.");
  });

  it("a deleted open note shows a notice and is never written back", async () => {
    const fs = await import("./lib/fs");
    await boot();
    await openClaude();
    const editorEl = q(".tiptap")!;
    const ed = (editorEl as unknown as {
      editor: { commands: { insertContent: (text: string) => boolean } };
    }).editor;
    act(() => {
      ed.commands.insertContent("Unsaved ");
    });
    const path = `${ROOT}/CLAUDE.md`;
    vi.mocked(fs.readNote).mockRejectedValueOnce(new Error("No such file or directory"));
    await act(async () => {
      await useStore.getState().handleFsChange([path]);
    });
    await tick(30);
    expect(useStore.getState().changes[path]?.gone).toBe(true);
    expect(q("[data-change-notice]")!.textContent).toMatch(/Deleted or moved/i);
    await tick(1200);
    expect(fsMock.writes).toEqual([]);
    // Typing after the deletion still must not recreate the old path.
    act(() => {
      ed.commands.insertContent("More ");
    });
    await tick(1200);
    expect(fsMock.writes).toEqual([]);
  });

  it("Revert all on a deleted note writes what was typed in the editor (T131)", async () => {
    const fs = await import("./lib/fs");
    await boot();
    await openClaude();
    openSection("changes");
    const ed = (q(".tiptap") as unknown as {
      editor: { commands: { insertContent: (text: string) => boolean } };
    }).editor;
    act(() => {
      ed.commands.insertContent("Unsaved ");
    });
    const path = `${ROOT}/CLAUDE.md`;
    vi.mocked(fs.readNote).mockRejectedValueOnce(new Error("No such file or directory"));
    await act(async () => {
      await useStore.getState().handleFsChange([path]);
    });
    await tick(30);
    expect(document.body.textContent).toContain("Keep all closes it and drops that typing.");
    await act(async () => {
      q<HTMLButtonElement>("[data-revert-change]")!.click();
    });
    await tick(30);
    expect(fsMock.writes).toHaveLength(1);
    expect(JSON.stringify(fsMock.writes[0])).toContain("Unsaved ");
    expect(useStore.getState().changes[path]).toBeUndefined();
    expect(q(".tiptap")!.textContent).toContain("Unsaved ");
  });

  it("a half-typed commit message does not carry over to another note", async () => {
    await boot();
    await openClaude();
    openSection("changes");
    await tick(30);
    TEXTS[path] = CLAUDE.replace("Run tests.", "Run all tests.");
    await act(async () => {
      await useStore.getState().handleFsChange([path]);
    });
    await tick(30);
    const input = q<HTMLInputElement>("[data-commit-message]")!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "Half typed");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.value).toBe("Half typed");
    await act(async () => {
      await useStore.getState().openNote(`${ROOT}/README.md`);
    });
    await tick(30);
    expect(q<HTMLInputElement>("[data-commit-message]")?.value ?? "").toBe("");
  });

  it("hides Push on a detached HEAD", async () => {
    await boot();
    await openClaude();
    act(() => {
      const git = useStore.getState().git!;
      useStore.setState({ git: { ...git, branch: null, ahead: 2 } });
    });
    await tick(20);
    expect(q("[data-push]")).toBeNull();
  });

  it("clears on its own when a commit is made elsewhere", async () => {
    await boot();
    await openClaude();
    openSection("changes");
    TEXTS[path] = CLAUDE.replace("Run tests.", "Run all tests.");
    await act(async () => {
      await useStore.getState().handleFsChange([path]);
    });
    await tick(30);
    expect(qa("[data-hunk]").length).toBe(1);
    head = TEXTS[path];
    await act(async () => {
      await useStore.getState().handleGitChange([ROOT]);
    });
    await tick(30);
    expect(qa("[data-hunk]").length).toBe(0);
    expect(q("[data-section='changes']")!.textContent).toBe("Changes");
  });

  it("discards one change back to the last commit", async () => {
    await boot();
    await openClaude();
    openSection("changes");
    TEXTS[path] = CLAUDE.replace("Run tests.", "Run all tests.");
    await act(async () => {
      await useStore.getState().handleFsChange([path]);
    });
    await tick(30);
    fsMock.writes.length = 0;
    click(q("[data-discard-hunk]"));
    await tick(30);
    expect(fsMock.writes).toEqual([[path, CLAUDE]]);
  });
});

describe("T12 folder dot", () => {
  it("a closed folder shows the dot of an uncommitted note inside, and an open one leaves it to the note", async () => {
    await boot();
    const note = `${ROOT}/docs/architecture.md`;
    act(() => useStore.setState({ gitDirty: new Set([note]) }));
    await tick();
    const folder = () => row(`${ROOT}/docs`)!;
    expect(useStore.getState().expanded.has(`${ROOT}/docs`)).toBe(false);
    expect(folder().querySelector("[data-changed-dot]")!.getAttribute("title")).toBe(
      "Uncommitted changes inside",
    );
    act(() => useStore.getState().toggleDir(`${ROOT}/docs`));
    await tick();
    expect(folder().querySelector("[data-changed-dot]")).toBeNull();
    expect(row(note)!.querySelector("[data-changed-dot]")).not.toBeNull();
    act(() => useStore.getState().toggleDir(`${ROOT}/docs`));
    act(() => useStore.setState({ gitDirty: new Set() }));
    await tick();
    expect(folder().querySelector("[data-changed-dot]")).toBeNull();
  });
});

describe("T102 brass on the selected row and the favorite star", () => {
  // jsdom resolves no custom properties, so match the elements against the
  // selectors styles.css paints with each brass ink.
  const css: string = readFileSync("src/styles.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const painted = (ink: string) =>
    [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => new RegExp(`(^|[;\\s])color: var\\(${ink}\\)`).test(m[2]))
      .map((m) => m[1].trim())
      .filter((selector) => !selector.includes("::selection") && !selector.includes(":hover"));
  const brass = (el: Element) =>
    [...painted("--row-selected-ink"), ...painted("--accent")].some((s) => el.matches(s));
  const brassIn = (scope: Element) => [scope, ...scope.querySelectorAll("*")].filter(brass);
  const names = (scope: Element) => brassIn(scope).map((el) => el.textContent);

  it("turns only the open note's name brass, in the tree and in Favorites", async () => {
    await boot({
      favorites: [
        { path: `${ROOT}/README.md`, kind: "note" },
        { path: `${ROOT}/CLAUDE.md`, kind: "note" },
      ],
    });
    await act(async () => {
      (row(`${ROOT}/README.md`) as HTMLElement).click();
    });
    await tick();
    expect(names(row(`${ROOT}/README.md`)!)).toEqual(["README.md"]);
    expect(names(row(`${ROOT}/CLAUDE.md`)!)).toEqual([]);
    expect(names(row(`${ROOT}/docs`)!)).toEqual([]);
    expect(names(q(`[data-favorite="${ROOT}/README.md"]`)!)).toEqual(["README.md"]);
    expect(names(q(`[data-favorite="${ROOT}/CLAUDE.md"]`)!)).toEqual([]);
  });

  it("turns the open folder's name brass, in the tree and in Favorites", async () => {
    await boot({ favorites: [{ path: `${ROOT}/docs`, kind: "folder" }] });
    await act(async () => {
      (row(`${ROOT}/docs`) as HTMLElement).click();
    });
    await tick();
    expect(names(row(`${ROOT}/docs`)!)).toEqual(["docs"]);
    expect(names(q(`[data-favorite="${ROOT}/docs"]`)!)).toEqual(["docs"]);
    expect(names(row(`${ROOT}/README.md`)!)).toEqual([]);
  });

  it("turns a selected Place header's name brass, not its chevron or icon", async () => {
    await boot();
    await act(async () => {
      (row(ROOT) as HTMLElement).click();
    });
    await tick();
    expect(names(row(ROOT)!)).toEqual(["Projects"]);
  });

  it("paints the star of a live favorite, and nothing else on a missing one", async () => {
    const gone = `${ROOT}/gone.md`;
    await boot({
      favorites: [
        { path: gone, kind: "note" },
        { path: `${ROOT}/README.md`, kind: "note" },
      ],
    });
    const live = q(`[data-favorite-remove="${ROOT}/README.md"]`)!;
    expect(brassIn(live)).toHaveLength(1);
    expect(brassIn(live)[0].querySelector("svg.fill-current")).not.toBeNull();
    expect(brassIn(q(`[data-favorite-remove="${gone}"]`)!)).toEqual([]);
    act(() => useStore.setState({ activePath: gone }));
    expect(brassIn(q(`[data-favorite="${gone}"]`)!)).toEqual([]);
  });

  it("leaves search results neutral", async () => {
    await boot();
    await act(async () => {
      (row(`${ROOT}/README.md`) as HTMLElement).click();
    });
    await openSearch();
    const input = q<HTMLInputElement>("input[data-search]")!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "README");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await tick();
    expect(q("[data-row-tokens]")).not.toBeNull();
    expect(row(`${ROOT}/README.md`)).not.toBeNull();
    expect(names(row(`${ROOT}/README.md`)!)).toEqual([]);
  });
});

/** The path the first tab shows above its name. */
function tabPath(): string {
  return qa("[data-tab-folder] > :not([data-cut])").map((part) => part.textContent).join("");
}

describe("T105 path bar", () => {
  const bar = () => q("[data-path-bar]");
  const trail = () => bar()!.querySelector("nav")!.textContent;
  const open = async (path: string) => {
    await act(async () => {
      await useStore.getState().openNote(path);
    });
    await tick(20);
  };
  const menu = async (payload: string) => {
    act(() => listenHandlers.get("menu")!({ payload }));
    await tick();
  };
  // Each change of the tick, from the menu states sent.
  const ticks = () =>
    emit.mock.calls
      .filter(([name]) => name === "menu-state")
      .map(([, state]) => (state as { checked: string[] }).checked.includes("toggle-path-bar"))
      .filter((on, index, all) => on !== all[index - 1]);
  const ARCH = `${ROOT}/docs/architecture.md`;

  it("sits under the tab bar in every view, naming the folders and the note", async () => {
    await boot();
    await open(ARCH);
    for (const view of ["rich", "source", "split"] as const) {
      act(() => useStore.getState().setView(view));
      await tick();
      expect(trail()).toBe("Projects/docs/architecture");
      expect(q("[data-tab-folder]")).toBeNull();
    }
    expect(bar()!.previousElementSibling!.querySelector("[data-tab-strip]")).not.toBeNull();
    expect(q("[data-view='rich']")).not.toBeNull();
    expect(q("[data-copy-button]")).not.toBeNull();
  });

  it("shows the Place of a note at its root, and follows the title as it is typed", async () => {
    await boot();
    await openClaude();
    expect(trail()).toBe("Projects/CLAUDE");
    act(() => useStore.getState().setTitleDraft({ path: `${ROOT}/CLAUDE.md`, name: "Agents" }));
    expect(trail()).toBe("Projects/Agents");
  });

  it("its folders open folder pages, where the folder's name comes last", async () => {
    await boot();
    await open(ARCH);
    click(Array.from(bar()!.querySelectorAll("button")).find((b) => b.textContent === "docs")!);
    await tick();
    expect(useStore.getState().folderPage).toBe(`${ROOT}/docs`);
    expect(trail()).toBe("Projects/docs");
    expect(q("[data-tab-folder]")).toBeNull();
    act(() => useStore.getState().togglePathBar());
    expect(bar()).toBeNull();
    expect(tabPath()).toBe("Projects");
  });

  it("offers to add the folder of a file outside every Place", async () => {
    await boot();
    await open("/Users/me/.claude/skills/x/SKILL.md");
    expect(trail()).toBe("skills/x/SKILL");
    click(bar()!.querySelector("[data-add-place-crumb]"));
    await tick();
    expect(useStore.getState().places).toContain("/Users/me/.claude/skills/x");
  });

  it("is absent with nothing open", async () => {
    await boot();
    act(() => useStore.setState({ activePath: null, folderPage: null }));
    expect(bar()).toBeNull();
  });

  it("hides from its own button, which moves the path into the tab, and remembers it", async () => {
    await boot();
    await open(ARCH);
    click(q("[aria-label='Hide path bar']"));
    await tick();
    expect(bar()).toBeNull();
    expect(tabPath()).toBe("Projects/docs");
    expect(q("[data-add-place-crumb]")).toBeNull();
    expect(localStorage.getItem("monocle:pathBarOpen")).toBe("0");
    expect(ticks().slice(-1)).toEqual([false]);
  });

  it("View ▸ Show Path Bar toggles it both ways, and the tick is sent each change", async () => {
    emit.mockClear();
    await boot();
    await open(ARCH);
    expect(ticks()).toEqual([true]);
    await menu("toggle-path-bar");
    expect(bar()).toBeNull();
    await menu("toggle-path-bar");
    expect(bar()).not.toBeNull();
    expect(localStorage.getItem("monocle:pathBarOpen")).toBe("1");
    expect(ticks()).toEqual([true, false, true]);
  });

  it("sends the tick at launch when the bar was left hidden", async () => {
    emit.mockClear();
    await boot({ pathBarOpen: false });
    expect(ticks()).toEqual([false]);
    expect(bar()).toBeNull();
  });

  it("is left alone by the menu while Settings is open, and sends nothing", async () => {
    await boot();
    act(() => useStore.getState().openSettings());
    emit.mockClear();
    await menu("toggle-path-bar");
    expect(useStore.getState().pathBarOpen).toBe(true);
    expect(ticks()).toEqual([]);
  });
});
