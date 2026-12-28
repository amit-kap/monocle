import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { boot, unmountApp } from "./testing/app";
import { click, key, openSearch, q, qa, row, rowPaths, tick } from "./testing/dom";
import { ROOT } from "./testing/sample";

// Plan conformance (brief-gap-plan.md), run against the whole app with the file
// system mocked: search, with favorites and recents.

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
});
afterEach(unmountApp);

describe("sidebar search", () => {
  it("has no sort button", async () => {
    await boot();
    expect(q("[data-sort-button]")).toBeNull();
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
