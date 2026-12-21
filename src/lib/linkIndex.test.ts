import { describe, expect, it } from "vitest";
import { linkedFrom } from "./context";
import { LinkIndex } from "./linkIndex";

const FILES: Record<string, string> = {
  "/p/a.md": "---\ntitle: A\n---\n# A\n[b](b.md) [c](docs/c.md#top) ![i](img.png) [web](https://x.y)\n",
  "/p/b.md": "See [a](a.md) and [up](../p/docs/c.md) and [abs](/p/a.md).\n",
  "/p/docs/c.md": "# C\n[a](../a.md) [enc](my%20note.md) [bare](100%.md)\n```\n[fenced](../a.md)\n```\n`[code](../b.md)`\n",
  "/p/my note.md": "[a](a.md?x=1)\n",
  "/p/100%.md": "[b](b.md)\n",
  "/p/plain.md": "No links here at all.\n",
  "/p/fm.md": "---\nrelated: [x](a.md)\n---\nbody\n",
  "/p/d.md": "[a](a.md)\n```\n[nope](b.md)\n",
};
const notes = Object.keys(FILES).map((path) => ({ path }));

function setup(
  files: Record<string, string> = FILES,
  opts: { budgetMs?: number; step?: number } = {},
) {
  const reads: string[] = [];
  const fail = new Set<string>();
  let clock = 0;
  const slices = { yields: 0 };
  const index = new LinkIndex({
    read: async (path) => {
      reads.push(path);
      if (fail.has(path)) throw new Error("nope");
      return files[path];
    },
    // The clock moves on every read of it, so each step costs `step`.
    now: () => (clock += opts.step ?? 0),
    yieldNow: async () => {
      slices.yields++;
    },
    budgetMs: opts.budgetMs ?? 8,
    concurrency: 2,
  });
  return { index, reads, fail, slices };
}

const live = () => new AbortController().signal;

describe("LinkIndex", () => {
  it("matches linkedFrom for every note", async () => {
    const { index } = setup();
    index.sync(notes, {});
    await index.run(live());
    const texts = new Map(Object.entries(FILES));
    for (const { path } of notes) {
      expect(index.backlinks(path)).toEqual(linkedFrom(texts, path));
    }
    expect(index.backlinks("/p/a.md").length).toBeGreaterThan(2);
    expect(index.indexing).toBe(false);
  });

  it("answers a note switch without reading again", async () => {
    const { index, reads } = setup();
    index.sync(notes, {});
    await index.run(live());
    const before = reads.length;
    index.backlinks("/p/a.md");
    index.backlinks("/p/b.md");
    index.sync(notes, {});
    await index.run(live());
    expect(reads.length).toBe(before);
  });

  it("re-reads only the notes whose revision changed or that are new", async () => {
    const files = { ...FILES };
    const { index, reads } = setup(files);
    index.sync(notes, {});
    await index.run(live());
    reads.length = 0;
    files["/p/plain.md"] = "now [a](a.md)";
    index.sync(notes, { "/p/plain.md": 1 });
    await index.run(live());
    expect(reads).toEqual(["/p/plain.md"]);
    expect(index.backlinks("/p/a.md")).toContain("/p/plain.md");
    reads.length = 0;
    files["/p/new.md"] = "[b](b.md)";
    index.sync([...notes, { path: "/p/new.md" }], { "/p/plain.md": 1 });
    await index.run(live());
    expect(reads).toEqual(["/p/new.md"]);
  });

  it("drops removed and renamed notes", async () => {
    const files = { ...FILES };
    const { index } = setup(files);
    index.sync(notes, {});
    await index.run(live());
    expect(index.backlinks("/p/a.md")).toContain("/p/d.md");
    files["/p/e.md"] = files["/p/d.md"];
    index.sync(
      notes.filter((n) => n.path !== "/p/d.md").concat({ path: "/p/e.md" }),
      {},
    );
    await index.run(live());
    const back = index.backlinks("/p/a.md");
    expect(back).not.toContain("/p/d.md");
    expect(back).toContain("/p/e.md");
  });

  it("keeps what was done when aborted, and resumes", async () => {
    const { index, reads } = setup();
    index.sync(notes, {});
    const stop = new AbortController();
    // Abort once two notes were read.
    const original = reads.push.bind(reads);
    reads.push = (...items: string[]) => {
      const n = original(...items);
      if (reads.length >= 2) stop.abort();
      return n;
    };
    await index.run(stop.signal);
    expect(index.indexing).toBe(true);
    expect(reads.length).toBeLessThan(notes.length);
    const done = reads.length;
    await index.run(live());
    expect(index.indexing).toBe(false);
    // Only the unfinished notes are read again: at most the ones in flight.
    expect(done).toBeGreaterThanOrEqual(2);
    expect(reads.length).toBeLessThanOrEqual(notes.length + 2);
    const texts = new Map(Object.entries(FILES));
    expect(index.backlinks("/p/a.md")).toEqual(linkedFrom(texts, "/p/a.md"));
  });

  it("does not retry a failed read inside a run, only on the next", async () => {
    const { index, reads, fail } = setup();
    fail.add("/p/b.md");
    index.sync(notes, {});
    await index.run(live());
    expect(reads.filter((p) => p === "/p/b.md")).toHaveLength(1);
    expect(index.indexing).toBe(false);
    // b links to a, but it could not be read.
    expect(index.backlinks("/p/a.md")).not.toContain("/p/b.md");
    // Same revision, same run state: a sync alone does not retry it.
    index.sync(notes, {});
    expect(index.indexing).toBe(false);
    fail.clear();
    await index.run(live());
    expect(reads.filter((p) => p === "/p/b.md")).toHaveLength(2);
    expect(index.backlinks("/p/a.md")).toContain("/p/b.md");
  });

  it("yields to the event loop when a slice uses its budget", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 20; i++) files[`/p/n${i}.md`] = `[x](n${(i + 1) % 20}.md)`;
    // Each note costs 5 on the clock and a slice may use 8: a yield per 2 notes.
    const ctx = setup(files, { budgetMs: 8, step: 5 });
    ctx.index.sync(Object.keys(files).map((path) => ({ path })), {});
    await ctx.index.run(live());
    expect(ctx.slices.yields).toBeGreaterThanOrEqual(8);
    expect(ctx.index.backlinks("/p/n1.md")).toEqual(["/p/n0.md"]);
  });

  it("slices inside one huge note", async () => {
    const lines = Array.from({ length: 9000 }, (_, i) => `line ${i} [x](t${i % 3}.md)`);
    const ctx = setup({ "/p/big.md": lines.join("\n") }, { budgetMs: 1, step: 1 });
    ctx.index.sync([{ path: "/p/big.md" }], {});
    await ctx.index.run(live());
    // 9000 lines, a checkpoint every 2000: one yield at each of the four.
    expect(ctx.slices.yields).toBeGreaterThanOrEqual(4);
    expect(ctx.index.backlinks("/p/t0.md")).toEqual(["/p/big.md"]);
  });

  it("never lists a note as its own backlink", async () => {
    const { index } = setup({ "/p/a.md": "[me](a.md) [me2](./a.md#x)" });
    index.sync([{ path: "/p/a.md" }], {});
    await index.run(live());
    expect(index.backlinks("/p/a.md")).toEqual([]);
  });

  it("reports indexing until the first run is done", async () => {
    const { index } = setup();
    expect(index.indexing).toBe(true);
    index.sync(notes, {});
    expect(index.indexing).toBe(true);
    await index.run(live());
    expect(index.indexing).toBe(false);
    expect(index.getState().indexing).toBe(false);
  });

  // An aborted run's read can land after the newer run finished.
  it.each(["resolves", "fails"])("ignores a stopped run's late read that %s", async (how) => {
    const settle: { ok: (text: string) => void; no: (e: Error) => void }[] = [];
    const index = new LinkIndex({
      read: () => new Promise((ok, no) => settle.push({ ok, no })),
      yieldNow: async () => {},
    });
    index.sync([{ path: "/p/b.md" }], {});
    const stop = new AbortController();
    const old = index.run(stop.signal);
    stop.abort();
    index.sync([{ path: "/p/b.md" }], {});
    const next = index.run(live());
    settle[1].ok("[a](a.md)");
    await next;
    if (how === "resolves") settle[0].ok("[a](a.md)");
    else settle[0].no(new Error("gone"));
    await old;
    expect(index.getState().indexing).toBe(false);
    expect(index.backlinks("/p/a.md")).toEqual(["/p/b.md"]);
  });
});
