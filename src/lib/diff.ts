// A line diff, small enough to read: longest common subsequence over lines.

export type DiffLine = { kind: "same" | "add" | "del"; text: string };

export function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  // A trailing newline ends the last line; it does not start another.
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Match table: lcs[i][j] = common length of a[i..] and b[j..]. */
function lcsTable(a: string[], b: string[]): number[][] {
  const table: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i][j] =
        a[i] === b[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  return table;
}

export function diffLines(before: string, after: string): DiffLine[] {
  const a = splitLines(before);
  const b = splitLines(after);
  const table = lcsTable(a, b);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      out.push({ kind: "del", text: a[i] });
      i += 1;
    } else {
      out.push({ kind: "add", text: b[j] });
      j += 1;
    }
  }
  while (i < a.length) out.push({ kind: "del", text: a[i++] });
  while (j < b.length) out.push({ kind: "add", text: b[j++] });
  return out;
}

export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === "add") added += 1;
    else if (line.kind === "del") removed += 1;
  }
  return { added, removed };
}

/** Indexes of `a` lines that match a line of `b`, as pairs (aIndex, bIndex). */
export function matchedPairs(a: string[], b: string[]): [number, number][] {
  const table = lcsTable(a, b);
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) i += 1;
    else j += 1;
  }
  return pairs;
}

/** One run of changed lines, with a little unchanged context for reading. */
export type Hunk = {
  /** Position among the note's hunks, 0-based. */
  index: number;
  /** Where the change starts in the new text, 1-based. */
  line: number;
  added: number;
  removed: number;
  /** The changed lines with up to `context` unchanged lines on each side. */
  lines: DiffLine[];
};

/** Group a diff into hunks: each maximal run of added and removed lines. */
export function groupHunks(lines: DiffLine[], context = 1): Hunk[] {
  const hunks: Hunk[] = [];
  let newLine = 1;
  let i = 0;
  while (i < lines.length) {
    if (lines[i].kind === "same") {
      newLine += 1;
      i += 1;
      continue;
    }
    const start = i;
    const line = newLine;
    let added = 0;
    let removed = 0;
    while (i < lines.length && lines[i].kind !== "same") {
      if (lines[i].kind === "add") {
        added += 1;
        newLine += 1;
      } else removed += 1;
      i += 1;
    }
    hunks.push({
      index: hunks.length,
      line,
      added,
      removed,
      lines: lines.slice(Math.max(0, start - context), Math.min(lines.length, i + context)),
    });
  }
  return hunks;
}

/**
 * Rebuild the text from a diff, taking each hunk from one side: "before" puts
 * its removed lines back, "after" keeps its added lines. The trailing newline
 * follows the `after` text.
 */
export function mergeHunks(
  before: string,
  after: string,
  pick: (index: number) => "before" | "after",
): string {
  const lines = diffLines(before, after);
  const out: string[] = [];
  let index = -1;
  let inHunk = false;
  for (const line of lines) {
    if (line.kind === "same") {
      inHunk = false;
      out.push(line.text);
      continue;
    }
    if (!inHunk) {
      inHunk = true;
      index += 1;
    }
    const side = pick(index);
    if ((line.kind === "del" && side === "before") || (line.kind === "add" && side === "after")) {
      out.push(line.text);
    }
  }
  if (out.length === 0) return "";
  const trailing = (after === "" ? before : after).endsWith("\n");
  return out.join("\n") + (trailing ? "\n" : "");
}
