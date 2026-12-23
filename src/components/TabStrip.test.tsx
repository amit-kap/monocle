import { afterEach, beforeEach, describe, expect, it } from "vitest";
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

describe("TabStrip folder hint", () => {
  it("shows the folder above a shared name and says it in both labels", () => {
    expect(tab(1).querySelector("[data-tab-folder]")?.textContent).toBe("monocle");
    expect(tab(1).textContent).toBe("monocleAGENTS");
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

  it("writes a longer path from the folder that differs", () => {
    act(() => {
      useStore.setState({
        notes: [note("/p/monocle/docs/AGENTS.md"), note("/p/duet/docs/AGENTS.md")],
        tabs: [{ id: 1, path: "/p/monocle/docs/AGENTS.md", folder: null }],
      });
    });
    const folder = tab(1).querySelector("[data-tab-folder]")!;
    expect(folder.textContent).toBe("monocle/docs");
  });
});
