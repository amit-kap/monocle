import { describe, expect, it } from "vitest";
import { diffLines, diffStats, groupHunks, matchedPairs, mergeHunks, splitLines } from "./diff";
import { timeAgo } from "./time";

describe("diffLines", () => {
  it("marks added and removed lines", () => {
    const lines = diffLines("a\nb\nc\n", "a\nB\nc\nd\n");
    expect(lines.filter((l) => l.kind === "del").map((l) => l.text)).toEqual(["b"]);
    expect(lines.filter((l) => l.kind === "add").map((l) => l.text)).toEqual(["B", "d"]);
    expect(diffStats(lines)).toEqual({ added: 2, removed: 1 });
  });

  it("is empty of changes for identical text", () => {
    expect(diffStats(diffLines("a\nb\n", "a\nb\n"))).toEqual({ added: 0, removed: 0 });
  });

  it("does not count the trailing newline as a line", () => {
    expect(splitLines("a\nb\n")).toEqual(["a", "b"]);
    expect(splitLines("")).toEqual([]);
  });
});

describe("groupHunks", () => {
  it("splits separate changes, with their position in the new text", () => {
    const hunks = groupHunks(diffLines("a\nb\nc\nd\ne\n", "a\nB\nc\nd\ne\nf\n"));
    expect(hunks.map((h) => [h.index, h.line, h.added, h.removed])).toEqual([
      [0, 2, 1, 1],
      [1, 6, 1, 0],
    ]);
    expect(hunks[0].lines.map((l) => l.text)).toEqual(["a", "b", "B", "c"]);
  });
});

describe("mergeHunks", () => {
  const before = "a\nb\nc\n";
  const after = "A\nb\nc\nd\n";
  it("takes each hunk from the side picked", () => {
    expect(mergeHunks(before, after, () => "after")).toBe(after);
    expect(mergeHunks(before, after, () => "before")).toBe(before);
    expect(mergeHunks(before, after, (i) => (i === 0 ? "before" : "after"))).toBe("a\nb\nc\nd\n");
  });

  it("restores HEAD byte for byte when every hunk is discarded, newline included", () => {
    expect(mergeHunks("a\nb", "a\nB\n", () => "before")).toBe("a\nb");
    expect(mergeHunks("a\nb\n", "a\nB", () => "after")).toBe("a\nB");
  });
});

describe("timeAgo", () => {
  const now = 1_000_000_000;
  it("reads naturally", () => {
    expect(timeAgo(now - 10_000, now)).toBe("just now");
    expect(timeAgo(now - 120_000, now)).toBe("2 min ago");
    expect(timeAgo(now - 3 * 3_600_000, now)).toBe("3 hr ago");
    expect(timeAgo(now - 86_400_000, now)).toBe("1 day ago");
  });
});

describe("diffLines on large notes", () => {
  it("diffs two 10k-line texts with a one-line change in under 50 ms", () => {
    const before = Array.from({ length: 10000 }, (_, i) => `line ${i}`).join("\n") + "\n";
    const after = before.replace("line 5000", "LINE 5000");
    const started = performance.now();
    const lines = diffLines(before, after);
    const elapsed = performance.now() - started;
    expect(diffStats(lines)).toEqual({ added: 1, removed: 1 });
    expect(lines.filter((l) => l.kind === "same")).toHaveLength(9999);
    expect(elapsed).toBeLessThan(50);
  });

  it("keeps matchedPairs aligned after trimming the ends", () => {
    const a = ["same", "old", "tail"];
    const b = ["same", "new", "tail"];
    expect(matchedPairs(a, b)).toEqual([
      [0, 0],
      [2, 2],
    ]);
  });
});
