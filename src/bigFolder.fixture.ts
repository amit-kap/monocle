import type { NoteFile, TreeNode } from "./types";

// Test-only: a deterministic, nested set of notes built in memory, sized like
// a home folder (T96). Most notes have no links; a few link to a neighbour and
// a few to a note in the next top folder, so there are real backlinks.

export type BigFolder = {
  root: string;
  tree: TreeNode[];
  notes: NoteFile[];
  text: Map<string, string>;
  /** Path of note `n` in folder `f`, sub-folder `s`. */
  at: (f: number, s: number, n: number) => string;
};

export function buildBigFolder(
  root = "/big",
  tops = 26,
  subs = 20,
  perSub = 50,
): BigFolder {
  const at = (f: number, s: number, n: number) => `${root}/f${f}/s${s}/n${n}.md`;
  const tree: TreeNode[] = [];
  const notes: NoteFile[] = [];
  const text = new Map<string, string>();
  for (let f = 0; f < tops; f++) {
    const top: TreeNode = { name: `f${f}`, path: `${root}/f${f}`, kind: "dir", children: [] };
    for (let s = 0; s < subs; s++) {
      const sub: TreeNode = {
        name: `s${s}`,
        path: `${root}/f${f}/s${s}`,
        kind: "dir",
        hasNotes: true,
        children: [],
      };
      for (let n = 0; n < perSub; n++) {
        const path = at(f, s, n);
        let body = `# Note ${f}.${s}.${n}\n\nPlain words, no links.\n`;
        if (n % 10 === 3) body += `\nSee [before](n${n - 1}.md).\n`;
        if (n % 50 === 7 && f + 1 < tops) body += `\nAnd [next](../../f${f + 1}/s${s}/n1.md).\n`;
        text.set(path, body);
        sub.children!.push({ name: `n${n}.md`, path, kind: "file", size: body.length });
        notes.push({ name: `n${n}.md`, path });
      }
      top.children!.push(sub);
    }
    tree.push(top);
  }
  return { root, tree, notes, text, at };
}
