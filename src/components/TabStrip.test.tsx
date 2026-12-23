import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "../store/useStore";
import { TabStrip } from "./TabStrip";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const note = (path: string) => ({ name: path.slice(path.lastIndexOf("/") + 1), path });

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    useStore.setState({
      notes: [note("/p/monocle/AGENTS.md"), note("/p/duet/AGENTS.md"), note("/p/duet/prd.md")],
      tabs: [
        { id: 1, path: "/p/monocle/AGENTS.md", folder: null },
        { id: 2, path: "/p/duet/prd.md", folder: null },
        { id: 3, path: null, folder: "/p/duet" },
      ],
      activeTab: 1,
      places: ["/p"],
      pathBarOpen: true,
      titleDraft: null,
    });
    root.render(<TabStrip />);
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const tab = (id: number) => container.querySelector<HTMLElement>(`[data-tab-button="${id}"]`)!;
const closeLabel = (id: number) =>
  container.querySelector(`[data-tab-id="${id}"] [data-tab-close]`)?.getAttribute("aria-label");

describe("TabStrip with the path bar shown", () => {
  it("shows the name only, and says a shared name's folder in both labels", () => {
    expect(container.querySelector("[data-tab-folder]")).toBeNull();
    expect(tab(1).textContent).toBe("AGENTS");
    expect(tab(1).getAttribute("aria-label")).toBe("AGENTS in monocle");
    expect(closeLabel(1)).toBe("Close AGENTS in monocle");
  });

  it("leaves unique names and folder tabs as they are", () => {
    for (const [id, label] of [[2, "prd"], [3, "duet"]] as const) {
      expect(tab(id).textContent).toBe(label);
      expect(tab(id).hasAttribute("aria-label")).toBe(false);
      expect(closeLabel(id)).toBe(`Close ${label}`);
    }
  });

  it("follows the title being typed", () => {
    act(() => {
      useStore.setState({ titleDraft: { path: "/p/monocle/AGENTS.md", name: "Guide" } });
    });
    expect(tab(1).getAttribute("aria-label")).toBe("Guide in monocle");
  });

  it("says a longer path from the folder that differs", () => {
    act(() => {
      useStore.setState({
        notes: [note("/p/monocle/docs/AGENTS.md"), note("/p/duet/docs/AGENTS.md")],
        tabs: [{ id: 1, path: "/p/monocle/docs/AGENTS.md", folder: null }],
      });
    });
    expect(tab(1).getAttribute("aria-label")).toBe("AGENTS in monocle/docs");
  });
});

describe("TabStrip with the path bar hidden", () => {
  const shown = (id: number) =>
    Array.from(tab(id).querySelectorAll("[data-tab-folder] > :not([data-cut])"), (e) => e.textContent).join("");

  it("shows every tab's path above its name, and switches with the bar", () => {
    act(() => useStore.setState({ pathBarOpen: false }));
    expect([1, 2, 3].map((id) => shown(id))).toEqual(["p/monocle", "p/duet", "p"]);
    expect(tab(2).lastElementChild!.textContent).toBe("prd");
    expect(tab(2).getAttribute("aria-label")).toBe("prd in p/duet");
    expect(closeLabel(2)).toBe("Close prd in p/duet");
    act(() => useStore.setState({ pathBarOpen: true }));
    expect(container.querySelector("[data-tab-folder]")).toBeNull();
    expect(tab(2).textContent).toBe("prd");
  });

  it("cuts whole folders from the far end when the tab is narrow", () => {
    const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return (this.textContent ?? "").length * 6;
    });
    const room = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(60);
    act(() => useStore.setState({ pathBarOpen: false }));
    expect(shown(1)).toBe("p/monocle");
    act(() =>
      useStore.setState({ tabs: [{ id: 1, path: "/p/work/monocle/AGENTS.md", folder: null }] }),
    );
    expect(shown(1)).toBe("…/monocle");
    width.mockRestore();
    room.mockRestore();
  });

  it("shows none for a Place's own page or an empty tab", () => {
    act(() =>
      useStore.setState({
        pathBarOpen: false,
        tabs: [{ id: 1, path: null, folder: "/p" }, { id: 2, path: null, folder: null }],
      }),
    );
    expect(tab(1).textContent).toBe("p");
    expect(container.querySelector("[data-tab-folder]")).toBeNull();
  });
});
