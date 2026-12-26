// A line diff, small enough to read: longest common subsequence over lines.

export type DiffLine = { kind: "same" | "add" | "del"; text: string };

export function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  // A trailing newline ends the last line; it does not start another.
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * Whether, at a mismatch, dropping a[i] keeps at least as much in common as
 * dropping b[j]: the longest-common-subsequence table, asked only along the
 * path from (0, 0).
 *
 * Only a band of the table is filled. A path that drops D lines of `a` and I
 * lines of `b` never leaves the diagonals -D to I, and a cell cut off by the
 * band only reads too low, so once the band holds the best path the answers are
 * those of the full table. The band doubles until it does.
 */
function lcsTable(a: string[], b: string[]): (i: number, j: number) => boolean {
  const n = a.length;
  const m = b.length;
  const ids = new Map<string, number>();
  const idOf = (line: string): number => {
    let id = ids.get(line);
    if (id === undefined) ids.set(line, (id = ids.size));
    return id;
  };
  const x = Int32Array.from(a, idOf);
  const y = Int32Array.from(b, idOf);
  const Cells = Math.min(n, m) < 65535 ? Uint16Array : Uint32Array;
  for (let reach = 32 + Math.abs(n - m); ; reach *= 2) {
    const lo = Math.min(reach, n);
    const hi = Math.min(reach, m);
    // One spare column on each side, always 0. Column c of row i is j = i + c - lo - 1.
    const width = lo + hi + 3;
    const table = new Cells((n + 1) * width);
    for (let i = n - 1; i >= 0; i -= 1) {
      const row = i * width;
      const below = row + width;
      const shift = i - lo - 1;
      for (let c = Math.min(lo + hi + 1, m - 1 - shift); c >= 1 && c + shift >= 0; c -= 1) {
        table[row + c] =
          x[i] === y[c + shift]
            ? table[below + c] + 1
            : Math.max(table[below + c - 1], table[row + c + 1]);
      }
    }
    const common = table[lo + 1];
    if ((lo === n && hi === m) || (n - common <= lo && m - common <= hi)) {
      return (i, j) => {
        const c = j - i + lo + 1;
        return table[(i + 1) * width + c - 1] >= table[i * width + c + 1];
      };
    }
  }
}

/** The unchanged lines at both ends, trimmed before the O(N×M) table runs. */
function trimEnds(a: string[], b: string[]): { prefix: number; aEnd: number; bEnd: number } {
  let prefix = 0;
  const maxPrefix = Math.min(a.length, b.length);
  while (prefix < maxPrefix && a[prefix] === b[prefix]) prefix += 1;
  let aEnd = a.length;
  let bEnd = b.length;
  while (aEnd > prefix && bEnd > prefix && a[aEnd - 1] === b[bEnd - 1]) {
    aEnd -= 1;
    bEnd -= 1;
  }
  return { prefix, aEnd, bEnd };
}

export function diffLines(before: string, after: string): DiffLine[] {
  const a = splitLines(before);
  const b = splitLines(after);
  const { prefix, aEnd, bEnd } = trimEnds(a, b);
  const out: DiffLine[] = [];
  for (let k = 0; k < prefix; k += 1) out.push({ kind: "same", text: a[k] });

  const midA = a.slice(prefix, aEnd);
  const midB = b.slice(prefix, bEnd);
  const dropA = lcsTable(midA, midB);
  let i = 0;
  let j = 0;
  while (i < midA.length && j < midB.length) {
    if (midA[i] === midB[j]) {
      out.push({ kind: "same", text: midA[i] });
      i += 1;
      j += 1;
    } else if (dropA(i, j)) {
      out.push({ kind: "del", text: midA[i] });
      i += 1;
    } else {
      out.push({ kind: "add", text: midB[j] });
      j += 1;
    }
  }
  while (i < midA.length) out.push({ kind: "del", text: midA[i++] });
  while (j < midB.length) out.push({ kind: "add", text: midB[j++] });

  for (let k = aEnd; k < a.length; k += 1) out.push({ kind: "same", text: a[k] });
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
  const { prefix, aEnd, bEnd } = trimEnds(a, b);
  const pairs: [number, number][] = [];
  for (let k = 0; k < prefix; k += 1) pairs.push([k, k]);
  const midA = a.slice(prefix, aEnd);
  const midB = b.slice(prefix, bEnd);
  const dropA = lcsTable(midA, midB);
  let i = 0;
  let j = 0;
  while (i < midA.length && j < midB.length) {
    if (midA[i] === midB[j]) {
      pairs.push([prefix + i, prefix + j]);
      i += 1;
      j += 1;
    } else if (dropA(i, j)) i += 1;
    else j += 1;
  }
  for (let k = aEnd; k < a.length; k += 1) {
    pairs.push([k, bEnd + (k - aEnd)]);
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
  let lastSide: "before" | "after" | null = null;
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
      lastSide = side;
    }
  }
  if (out.length === 0) return "";
  // The final newline follows the side of the last kept change, so discarding
  // every hunk gives back `before` byte for byte even when it had no newline.
  const source =
    lastSide === "before" ? before : lastSide === "after" ? after : after || before;
  const trailing = source.endsWith("\n");
  return out.join("\n") + (trailing ? "\n" : "");
}

/** A run of base lines, [start, end), and what one side put there instead. */
type Change = { start: number; end: number; lines: string[] };

function changesFrom(base: string[], side: string[]): Change[] {
  const out: Change[] = [];
  let i = 0;
  let j = 0;
  for (const [bi, sj] of [...matchedPairs(base, side), [base.length, side.length]]) {
    if (bi > i || sj > j) out.push({ start: i, end: bi, lines: side.slice(j, sj) });
    i = bi + 1;
    j = sj + 1;
  }
  return out;
}

/** The same lines replaced by the same text. */
function sameChange(a: Change, b: Change): boolean {
  return a.start === b.start && a.end === b.end && a.lines.join("") === b.lines.join("");
}

/**
 * A three-way merge by line: `base` with both sides' changes to it. Null when
 * the two changed the same or directly adjoining lines in different ways, so
 * nothing is guessed. A line keeps its ending, so CRLF and a missing final
 * newline come through byte for byte.
 */
export function mergeTexts(base: string, ours: string, theirs: string): string | null {
  if (ours === base || ours === theirs) return theirs;
  if (theirs === base) return ours;
  const split = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const lines = split(base);
  const mine = changesFrom(lines, split(ours));
  const other: Change[] = [];
  for (const change of changesFrom(lines, split(theirs))) {
    if (mine.some((m) => sameChange(m, change))) continue;
    if (mine.some((m) => m.start <= change.end && change.start <= m.end)) return null;
    other.push(change);
  }
  let out = "";
  let at = 0;
  for (const change of [...mine, ...other].sort((a, b) => a.start - b.start)) {
    out += lines.slice(at, change.start).join("") + change.lines.join("");
    at = change.end;
  }
  return out + lines.slice(at).join("");
}
