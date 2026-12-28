import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { boot, openClaude, unmountApp } from "./testing/app";
import { click, q, qa, row, rowPaths, tabPath, text, tick } from "./testing/dom";
import { fsMock } from "./testing/mocks";
import { ROOT, TREE, file } from "./testing/sample";

// Plan conformance (brief-gap-plan.md), run against the whole app with the file
// system mocked: places, the tree, tabs and folder pages.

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
