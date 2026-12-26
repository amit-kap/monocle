import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "../store/useStore";
import { readRightSections } from "../lib/layout";
import { RightPanel } from "./RightPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const files = vi.hoisted(() => ({
  text: {} as Record<string, string>,
  reads: [] as string[],
}));
vi.mock("../lib/fs", async (original) => ({
  ...(await original<typeof import("../lib/fs")>()),
  readNote: async (path: string) => {
    files.reads.push(path);
    return files.text[path] ?? "";
  },
  pathExists: async (path: string) => path in files.text,
}));

let container: HTMLDivElement;
let root: Root;

const paths = ["/p/a.md", "/p/b.md", "/p/c.md"];

async function flush() {
  // Reads and the macrotask yields between index slices.
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
  }
}

beforeEach(() => {
  files.reads.length = 0;
  files.text = {
    "/p/a.md": "# A\n",
    "/p/b.md": "See [a](a.md).\n",
    "/p/c.md": "Nothing.\n",
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  useStore.setState({
    notes: paths.map((path) => ({ path, name: path.slice(3) })) as never,
    fileRevs: {},
    activePath: "/p/a.md",
    liveText: "# A\n",
    rightOpen: true,
    rightSections: { outline: false, changes: false, context: true },
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function backlinkNames() {
  return [...container.querySelectorAll("[data-context-backlink]")].map((e) => e.textContent);
}

describe("Context section backlinks", () => {
  it("lists who links here once indexed, and switches notes without reading", async () => {
    act(() => root.render(<RightPanel />));
    await flush();
    expect(backlinkNames()).toEqual(["b.md"]);
    const reads = files.reads.length;
    act(() => useStore.setState({ activePath: "/p/c.md", liveText: "Nothing.\n" }));
    await flush();
    expect(backlinkNames()).toEqual([]);
    expect(container.textContent).toContain("No other file links here.");
    expect(files.reads.length).toBe(reads);
  });

  it("reads nothing while the panel is hidden or Context is collapsed", async () => {
    useStore.setState({ rightOpen: false });
    act(() => root.render(<RightPanel />));
    await flush();
    expect(files.reads).toEqual([]);
    useStore.setState({
      rightOpen: true,
      rightSections: { outline: true, changes: true, context: false },
    });
    await flush();
    expect(files.reads).toEqual([]);
    act(() => useStore.getState().toggleSection("context"));
    await flush();
    expect(files.reads.sort()).toEqual(paths);
  });

  it("re-reads just the saved note when its revision bumps", async () => {
    act(() => root.render(<RightPanel />));
    await flush();
    files.reads.length = 0;
    files.text["/p/c.md"] = "Now [a](a.md).\n";
    act(() => useStore.setState({ fileRevs: { "/p/c.md": 1 } }));
    await flush();
    expect(files.reads).toEqual(["/p/c.md"]);
    expect(backlinkNames()).toEqual(["b.md", "c.md"]);
  });
});

describe("Context section, collapsed", () => {
  it("reads no notes, stops an index run when collapsed and resumes it when expanded", async () => {
    useStore.setState({ rightSections: { outline: true, changes: true, context: false } });
    act(() => root.render(<RightPanel />));
    await flush();
    act(() => useStore.setState({ fileRevs: { "/p/c.md": 1 } }));
    await flush();
    expect(files.reads).toEqual([]);
    // Expand, then collapse before the run can finish.
    const header = container.querySelector<HTMLButtonElement>("[data-section='context']")!;
    act(() => header.click());
    act(() => header.click());
    await flush();
    expect(backlinkNames()).toEqual([]);
    act(() => header.click());
    await flush();
    expect(new Set(files.reads)).toEqual(new Set(paths));
    expect(backlinkNames()).toEqual(["b.md"]);
  });
});

// jsdom has no layout, so these check which element scrolls, not heights.
describe("section layout", () => {
  const box = (id: string) => container.querySelector<HTMLElement>(`[data-right-section='${id}']`)!;
  const body = (id: string) => container.querySelector<HTMLElement>(`#right-section-${id}`)!;

  beforeEach(() => {
    useStore.setState({ rightSections: { outline: true, changes: true, context: false } });
    act(() => root.render(<RightPanel />));
  });

  it("scrolls each open section, not the panel, with the headers outside", () => {
    const panel = box("outline").parentElement!;
    expect(panel.className).toContain("overflow-hidden");
    expect(container.querySelector("[class*='overflow-y-auto'] h2")).toBeNull();
    const scrollers = [...container.querySelectorAll("[class*='overflow-y-auto']")];
    expect(scrollers).toEqual(["outline", "changes", "context"].map(body));
    expect(body("outline").tabIndex).toBe(0);
  });

  it("gives open sections a shared row and closed ones only a header", () => {
    expect(box("outline").parentElement!.style.gridTemplateRows).toBe(
      "minmax(33px, max-content) minmax(var(--changes-min, 33px), max-content) max-content",
    );
    expect(body("context").hidden).toBe(true);
    expect(body("context").childElementCount).toBe(0);
  });

  it("shows an asked-for section from its top and leaves the others", () => {
    body("outline").scrollTop = 40;
    body("changes").scrollTop = 70;
    act(() => useStore.getState().revealSection("changes"));
    expect(body("changes").scrollTop).toBe(0);
    expect(body("outline").scrollTop).toBe(40);
  });
});

describe("remembered sections", () => {
  const store = (values: Record<string, string>) =>
    ({ getItem: (key: string) => values[key] ?? null }) as Storage;
  const first = { outline: true, changes: true, context: false };

  it("starts with Outline and Changes open", () => {
    expect(readRightSections(store({}))).toEqual(first);
    expect(readRightSections(store({ "monocle:rightTab": "changes" }))).toEqual(first);
    expect(readRightSections(null)).toEqual(first);
  });

  it("opens Context too for someone who was on the Context tab", () => {
    expect(readRightSections(store({ "monocle:rightTab": "context" }))).toEqual({
      ...first,
      context: true,
    });
  });

  it("prefers the saved sections over the old tab", () => {
    const saved = { outline: false, changes: false, context: false };
    const values = {
      "monocle:rightTab": "context",
      "monocle:rightSections": JSON.stringify(saved),
    };
    expect(readRightSections(store(values))).toEqual(saved);
  });

  it("falls back to the default on anything unreadable", () => {
    for (const bad of ["nonsense", "null", "[]", '{"outline":1}']) {
      expect(readRightSections(store({ "monocle:rightSections": bad }))).toEqual(first);
    }
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
    } as unknown as Storage;
    expect(readRightSections(blocked)).toEqual(first);
  });
});

describe("Changes section after an outside edit (T129)", () => {
  const notice = { before: "# A\n", after: "# B\n", at: Date.now() };

  function show(changes: object, diskText: string) {
    useStore.setState({
      changes: changes as never,
      diskText,
      git: null,
      rightSections: { outline: false, changes: true, context: false },
    });
    act(() => root.render(<RightPanel />));
  }

  it("says typing since is kept, with no per-change buttons", () => {
    show({ "/p/a.md": notice }, "# B\nmine\n");
    expect(container.textContent).toContain(
      "Keep all keeps the outside edit and what you typed since.",
    );
    expect(container.textContent).not.toContain("replaces them");
    expect(container.querySelector("[data-keep-hunk]")).toBeNull();
    expect(container.querySelector("[data-revert-hunk]")).toBeNull();
  });

  it("hides the per-change buttons for typing that is not saved yet (T132)", () => {
    useStore.setState({ status: "dirty" });
    show({ "/p/a.md": notice }, "# B\n");
    expect(container.textContent).toContain("Revert all takes out only the outside edit.");
    expect(container.querySelector("[data-keep-hunk]")).toBeNull();
    expect(container.querySelector("[data-revert-hunk]")).toBeNull();
  });

  it("says unsaved edits are replaced when the editor never took the edit", () => {
    show({ "/p/a.md": { ...notice, clash: true } }, "# A\n");
    expect(container.textContent).toContain(
      "Keep all loads the outside version and replaces them.",
    );
    expect(container.textContent).not.toContain("what you typed since");
    expect(container.querySelector("[data-keep-hunk]")).toBeNull();
  });
});
