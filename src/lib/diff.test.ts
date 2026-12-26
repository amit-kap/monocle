import { describe, expect, it } from "vitest";
import { diffLines, diffStats, groupHunks, matchedPairs, mergeHunks, mergeTexts, splitLines } from "./diff";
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

describe("the banded table", () => {
  // The plain full table, which the banded one has to agree with exactly.
  function fullPairs(a: string[], b: string[]): [number, number][] {
    const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i -= 1) {
      for (let j = b.length - 1; j >= 0; j -= 1) {
        t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
      }
    }
    const pairs: [number, number][] = [];
    for (let i = 0, j = 0; i < a.length && j < b.length; ) {
      if (a[i] === b[j]) pairs.push([i++, j++]);
      else if (t[i + 1][j] >= t[i][j + 1]) i += 1;
      else j += 1;
    }
    return pairs;
  }

  // Repeatable numbers, so a failure can be run again.
  function random(seed: number): () => number {
    let x = seed;
    return () => (x = (x * 48271) % 2147483647) / 2147483647;
  }

  it("matches the same lines as the full table", () => {
    const next = random(7);
    for (let round = 0; round < 300; round += 1) {
      const kinds = 2 + Math.floor(next() * 30);
      const line = () => String(Math.floor(next() * kinds));
      const a = ["start", ...Array.from({ length: Math.floor(next() * 160) }, line), "end"];
      const rate = next() * next();
      const b = a.flatMap((l) => (next() > rate ? [l] : next() < 0.5 ? [] : [line(), line()]));
      // Different ends, so nothing is trimmed off before the table.
      a.unshift("a");
      b.unshift("b");
      a.push("a");
      b.push("b");
      expect(matchedPairs(a, b)).toEqual(fullPairs(a, b));
    }
  });

  it("handles a side with nothing in common", () => {
    const a = Array.from({ length: 120 }, (_, i) => `a${i}`);
    const b = Array.from({ length: 7 }, (_, i) => `b${i}`);
    expect(matchedPairs(a, b)).toEqual([]);
    expect(matchedPairs(b, a)).toEqual([]);
  });
});

describe("mergeTexts", () => {
  const base = "one\ntwo\nthree\nfour\nfive\n";
  const outside = base.replace("three", "THREE");

  it.each([
    ["typing below", base.replace("five", "FIVE"), "one\ntwo\nTHREE\nfour\nFIVE\n"],
    ["typing above", base.replace("one", "ONE"), "ONE\ntwo\nTHREE\nfour\nfive\n"],
    ["typing at the start", `new\n${base}`, `new\n${outside}`],
    ["typing at the end", `${base}new\n`, `${outside}new\n`],
    ["no typing", base, outside],
  ])("keeps both sides: %s", (_, ours, merged) => {
    expect(mergeTexts(base, ours, outside)).toBe(merged);
    expect(mergeTexts(base, outside, ours)).toBe(merged);
  });

  it.each([
    ["the same line", base.replace("three", "drei")],
    ["the line above", base.replace("two", "TWO")],
    ["the line below", base.replace("four", "FOUR")],
    ["an insertion just above", base.replace("three", "new\nthree")],
    ["an insertion just below", base.replace("four", "new\nfour")],
    ["a deletion just below", base.replace("four\n", "")],
  ])("refuses a change touching %s", (_, ours) => {
    expect(mergeTexts(base, ours, outside)).toBeNull();
    expect(mergeTexts(base, outside, ours)).toBeNull();
  });

  it("refuses two different insertions at one place", () => {
    expect(mergeTexts("a\nb\n", "a\nx\nb\n", "a\ny\nb\n")).toBeNull();
  });

  it("takes a change both sides made once", () => {
    const both = base.replace("one", "ONE");
    expect(mergeTexts(base, both.replace("five", "FIVE"), both)).toBe("ONE\ntwo\nthree\nfour\nFIVE\n");
    expect(mergeTexts(base, outside, outside)).toBe(outside);
  });

  it("keeps the final newline, or its absence, byte for byte", () => {
    expect(mergeTexts("a\nb\nc", "A\nb\nc", "a\nb\nC")).toBe("A\nb\nC");
    expect(mergeTexts("a\nb\nc\n", "A\nb\nc\n", "a\nb\nc")).toBe("A\nb\nc");
    expect(mergeTexts("a\nb\nc", "A\nb\nc", "a\nb\nc\n")).toBe("A\nb\nc\n");
    // The last line gaining its newline is a change to it.
    expect(mergeTexts("a\nb", "a\nB", "a\nb\n")).toBeNull();
  });

  it("keeps CRLF byte for byte", () => {
    expect(mergeTexts("a\r\nb\r\nc\r\n", "A\r\nb\r\nc\r\n", "a\r\nb\r\nC\r\n")).toBe(
      "A\r\nb\r\nC\r\n",
    );
    expect(mergeTexts("a\r\nb\nc\r\n", "a\r\nb\nc\r\nd", "A\r\nb\nc\r\n")).toBe(
      "A\r\nb\nc\r\nd",
    );
  });

  it("handles empty texts", () => {
    expect(mergeTexts("", "", "")).toBe("");
    expect(mergeTexts("", "typed\n", "")).toBe("typed\n");
    expect(mergeTexts("", "", "old\n")).toBe("old\n");
    expect(mergeTexts("", "typed\n", "old\n")).toBeNull();
    expect(mergeTexts("a\n", "a\n", "")).toBe("");
    expect(mergeTexts("a\n", "", "a\n")).toBe("");
  });
});
