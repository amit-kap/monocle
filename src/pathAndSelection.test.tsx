import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
// @ts-expect-error type error without @types/node package
import { readFileSync } from "node:fs";
import { boot, openClaude, unmountApp } from "./testing/app";
import { click, openSearch, q, row, tabPath, tick } from "./testing/dom";
import { emit, listenHandlers } from "./testing/mocks";
import { ROOT } from "./testing/sample";

// Plan conformance (brief-gap-plan.md), run against the whole app with the file
// system mocked: the selected row and the path bar.

vi.mock("@tauri-apps/api/window", async () => (await import("./testing/mocks")).windowMock());
vi.mock("@tauri-apps/api/event", async () => {
  const { eventMock, emit } = await import("./testing/mocks");
  return eventMock({ emit });
});
vi.mock("@tauri-apps/api/core", async () => {
  const { coreMock, invoke } = await import("./testing/mocks");
  return coreMock(invoke);
});
vi.mock("@tauri-apps/api/path", async () => (await import("./testing/mocks")).pathMock());
vi.mock("@tauri-apps/plugin-opener", async () => (await import("./testing/mocks")).openerMock());
vi.mock("@tauri-apps/plugin-dialog", async () => (await import("./testing/mocks")).dialogMock());
vi.mock("@tauri-apps/plugin-fs", async () => (await import("./testing/mocks")).pluginFsMock());
vi.mock("./lib/fs", async (importOriginal) =>
  (await import("./testing/mocks")).libFsMock(await importOriginal()),
);

const { useStore } = await import("./store/useStore");

beforeEach(() => {
  document.body.innerHTML = "";
  // A note was opened from ⌘P earlier in the session, so the editor takes the
  // caret when it mounts. "is left alone by the menu" relies on it: opening
  // Settings then blurs the editor, which holds the menu state back 120 ms.
  useStore.setState({ editorFocusRequest: 1 });
});
afterEach(unmountApp);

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
