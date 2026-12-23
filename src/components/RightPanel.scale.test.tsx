import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "../store/useStore";
import { buildBigFolder } from "../bigFolder.fixture";
import { LinkIndex } from "../lib/linkIndex";
import { RightPanel } from "./RightPanel";

// T96: the Context section on 26,000 notes. These count WORK (notes read, notes
// parsed), not time, so a change that re-reads or re-parses unchanged notes
// fails here however fast the machine is (the old T45 did that on every save).

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const big = buildBigFolder();
const COUNT = big.notes.length;

const io = vi.hoisted(() => ({
  reads: [] as string[],
  parses: [] as string[],
  text: new Map<string, string>(),
  /** With a gate set, every read from this count on waits for it. */
  stopAt: -1,
  gate: null as Promise<void> | null,
}));

vi.mock("../lib/fs", async (original) => ({
  ...(await original<typeof import("../lib/fs")>()),
  readNote: async (path: string) => {
    io.reads.push(path);
    if (io.gate && io.reads.length >= io.stopAt) await io.gate;
    return io.text.get(path) ?? "";
  },
  writeNote: async (path: string, text: string) => {
    io.text.set(path, text);
  },
  pathExists: async (path: string) => io.text.has(path),
  allowNote: async () => {},
  gitInRepo: async () => [],
}));
// Count parses at the one place the index parses a note.
vi.mock("../lib/context", async (original) => {
  const actual = await original<typeof import("../lib/context")>();
  return {
    ...actual,
    scanLinkedFiles: (text: string, fromFile: string) => {
      io.parses.push(fromFile);
      return actual.scanLinkedFiles(text, fromFile);
    },
  };
});

let container: HTMLDivElement;
let root: Root;

const A = big.at(0, 0, 2); // no links in it; n3 in its folder links to it
const B = big.at(1, 1, 1);
const C = big.at(2, 2, 5);

async function settle(rounds = 4) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
  }
}

/** Waits (in small steps) until the reads stop growing. */
async function untilQuiet() {
  let last = -1;
  while (io.reads.length !== last) {
    last = io.reads.length;
    await settle(3);
  }
}

const reset = () => {
  io.reads.length = 0;
  io.parses.length = 0;
};

beforeEach(async () => {
  reset();
  io.stopAt = -1;
  io.gate = null;
  io.text = new Map(big.text);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  useStore.setState({
    places: [big.root],
    tree: big.tree,
    notes: big.notes,
    fileRevs: {},
    changes: {},
    tabs: [],
    rightOpen: true,
    rightSections: { outline: false, changes: false, context: true },
  });
  await useStore.getState().openNote(A);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe(`Context section at ${COUNT} notes`, () => {
  it("builds the generated set as expected", () => {
    expect(COUNT).toBe(26_000);
    expect(new Set(big.notes.map((n) => n.path)).size).toBe(COUNT);
    expect(useStore.getState().activePath).toBe(A);
  });

  it("reads and parses only what changed, after the first index", async () => {
    reset(); // the open of A
    act(() => root.render(<RightPanel />));
    await untilQuiet();

    // First index: every note read once and parsed once.
    expect(io.reads.length).toBe(COUNT);
    expect(new Set(io.reads).size).toBe(COUNT);
    expect(io.parses.length).toBe(COUNT);
    expect(new Set(io.parses).size).toBe(COUNT);
    expect([...container.querySelectorAll("[data-context-backlink]")].map((e) => e.textContent)).toEqual(
      ["n3.md"],
    );

    // A save of the open note: that note is read and parsed again, nothing else.
    reset();
    await act(async () => {
      await useStore.getState().save("# A\n\nEdited, still no links.\n");
    });
    await untilQuiet();
    expect(io.reads).toEqual([A]);
    expect(io.parses).toEqual([A]);

    // A note switch: the opened note is read for display, nothing is parsed.
    reset();
    await act(async () => {
      await useStore.getState().openNote(B);
    });
    await untilQuiet();
    expect(useStore.getState().activePath).toBe(B);
    expect(io.reads).toEqual([B]);
    expect(io.parses).toEqual([]);

    // An outside edit to one note: the store reads it once to see what
    // changed, the index once more; only that note is parsed.
    reset();
    io.text.set(C, "# C\n\nEdited outside, with a [link](n1.md).\n");
    await act(async () => {
      await useStore.getState().handleFsChange([C]);
    });
    await untilQuiet();
    expect(io.reads.length).toBe(2);
    expect(new Set(io.reads)).toEqual(new Set([C]));
    expect(io.parses).toEqual([C]);

    // A tree refresh with the same notes in a new array: no work at all.
    reset();
    await act(async () => {
      useStore.setState({ notes: [...useStore.getState().notes] });
    });
    await untilQuiet();
    expect(io.reads).toEqual([]);
    expect(io.parses).toEqual([]);
  });

  it("resolves wiki backlinks among all of them, and moves them without reading a source", async () => {
    // n3 of every folder names n2 too: each means the one beside it.
    for (const [path, text] of big.text) {
      if (path.endsWith("/n3.md")) io.text.set(path, `${text}\nAnd [[n2]].\n`);
    }
    io.text.set(B, "Back to [[f0/s0/n2|the first]] and [[Added]].\n");
    reset();
    act(() => root.render(<RightPanel />));
    await untilQuiet();
    const shown = () =>
      [...container.querySelectorAll("[data-context-backlink]")].map((e) => e.textContent);
    expect(io.reads.length).toBeGreaterThanOrEqual(COUNT);
    expect(io.parses.length).toBe(COUNT);
    // The markdown link from n3 beside it, and B's wiki link: one row each.
    expect(shown()).toEqual(["n3.md", "n1.md"]);

    // A new note is read; the notes linking to it are not read again.
    reset();
    const added = `${big.root}/f0/Added.md`;
    await act(async () => {
      useStore.setState({ notes: [...big.notes, { name: "Added.md", path: added }] });
    });
    await untilQuiet();
    expect(io.reads).toEqual([added]);
    reset();
    await act(async () => {
      await useStore.getState().openNote(added);
    });
    await untilQuiet();
    expect(shown()).toEqual(["n1.md"]);
    await act(async () => {
      useStore.setState({ notes: big.notes });
    });
    await untilQuiet();
    expect(shown()).toEqual([]);
    expect(io.parses).toEqual([]);
  });

  it("stops reading soon after the panel is hidden mid-index", async () => {
    let release!: () => void;
    io.gate = new Promise<void>((r) => (release = r));
    io.stopAt = 1_000;
    reset();
    act(() => root.render(<RightPanel />));
    while (io.reads.length < io.stopAt) await settle(1);
    act(() => useStore.setState({ rightOpen: false }));
    release();
    await untilQuiet();
    // The 4 reads in flight when it was hidden land, nothing new starts.
    expect(io.reads.length).toBeLessThanOrEqual(io.stopAt + 4);
    expect(io.reads.length).toBeLessThan(COUNT / 2);
    // Showing it again carries on and finishes the rest, each note once.
    act(() => useStore.setState({ rightOpen: true }));
    await untilQuiet();
    expect(new Set(io.reads).size).toBe(COUNT);
    expect(io.reads.length).toBeLessThanOrEqual(COUNT + 4);
  });
});

describe("the first index never holds the event loop", () => {
  it("yields to the event loop every few notes, by an injected clock", async () => {
    let clock = 0;
    let handled = 0;
    let yields = 0;
    let worst = 0;
    let sinceYield = 0;
    const budgetMs = 8;
    const index = new LinkIndex({
      read: async (path) => {
        handled++;
        sinceYield++;
        worst = Math.max(worst, sinceYield);
        return big.text.get(path) ?? "";
      },
      // Every look at the clock costs 1 ms, so a note costs about 2 ms.
      now: () => ++clock,
      yieldNow: async () => {
        yields++;
        sinceYield = 0;
        await new Promise((r) => setTimeout(r, 0));
      },
      budgetMs,
    });
    index.sync(big.notes, {});
    await index.run(new AbortController().signal);
    expect(handled).toBe(COUNT);
    // Yields happen, and never far apart: at most the budget's worth of
    // notes per worker (4) plus the ones already in flight.
    expect(yields).toBeGreaterThan(COUNT / 20);
    expect(worst).toBeLessThanOrEqual(budgetMs * 4);
    expect(index.indexing).toBe(false);
  });
});
