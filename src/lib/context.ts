import {
  extractReferences,
  isRelativeFile,
  scanReferences,
  stripAnchor,
  type Reference,
} from "./outline";
import { isNote } from "./noteName";
import { parentDir } from "./treeView";
import { NoteIndex } from "./wikiLink";

/** Where a link in `fromFile` points, as an absolute path. */
export function resolveTarget(fromFile: string, target: string): string {
  const clean = stripAnchor(target);
  const parts = clean.startsWith("/") ? [] : parentDir(fromFile).split("/").filter(Boolean);
  for (const part of clean.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `/${parts.join("/")}`;
}

export type Scanned = {
  /** Markdown links to other notes, resolved and de-duplicated. */
  links: string[];
  /**
   * The notes named by `[[wiki links]]`, as written. Not resolved: what they
   * point at changes as notes come and go.
   */
  wiki: string[];
};

/**
 * What a note links to. A generator that yields null at checkpoints, so a
 * caller can pause inside a huge note. No headings are parsed: only the targets
 * matter here.
 */
export function* scanLinkedFiles(text: string, fromFile: string): Generator<null, Scanned> {
  // Every link has `](` or `[[`; most notes have neither.
  if (!text.includes("](") && !text.includes("[[")) return { links: [], wiki: [] };
  const links = new Set<string>();
  const wiki = new Set<string>();
  for (const ref of scanReferences(text, false)) {
    if (ref === null) {
      yield null;
      continue;
    }
    if (ref.kind === "wiki") {
      wiki.add(ref.target);
      continue;
    }
    if (ref.kind !== "link" || !isRelativeFile(ref.target)) continue;
    if (stripAnchor(ref.target) === "") continue;
    const path = resolveTarget(fromFile, ref.target);
    if (isNote(path) && path !== fromFile) links.add(path);
  }
  return { links: [...links], wiki: [...wiki] };
}

/**
 * Links from a note to other markdown files, resolved and de-duplicated. Wiki
 * links count when `notes` says what they point at.
 */
export function linkedFiles(text: string, fromFile: string, notes?: () => NoteIndex): string[] {
  const steps = scanLinkedFiles(text, fromFile);
  let step = steps.next();
  while (!step.done) step = steps.next();
  const { links, wiki } = step.value;
  if (!notes || wiki.length === 0) return links;
  const index = notes();
  const seen = new Set(links);
  for (const target of wiki) {
    const path = index.resolve(target, fromFile);
    if (path !== null && path !== fromFile) seen.add(path);
  }
  return [...seen];
}

export type Check = { message: string; section: string | null };

/**
 * Problems in a note: relative links to files that do not exist, wiki links that
 * match no note, and images with no alt text. Each names the section it is in.
 */
export async function runChecks(
  text: string,
  fromFile: string,
  exists: (path: string) => Promise<boolean>,
  notes?: () => NoteIndex,
): Promise<Check[]> {
  const checks: Check[] = [];
  const refs: Reference[] = extractReferences(text);
  for (const ref of refs) {
    if (ref.kind === "wiki" && notes && notes().resolve(ref.target, fromFile) === null) {
      checks.push({ message: `Broken link to ${ref.target}`, section: ref.section });
    }
    if (ref.kind === "image" && ref.alt.trim() === "") {
      checks.push({ message: "Image has no alt text", section: ref.section });
    }
    if (ref.kind === "link" && isRelativeFile(ref.target) && stripAnchor(ref.target) !== "") {
      if (!(await exists(resolveTarget(fromFile, ref.target)))) {
        checks.push({
          message: `Broken link to ${stripAnchor(ref.target)}`,
          section: ref.section,
        });
      }
    }
  }
  return checks;
}

/** Which of `texts` (path → contents) link to `target`. */
export function linkedFrom(texts: Map<string, string>, target: string): string[] {
  const out: string[] = [];
  const index = new NoteIndex(texts.keys());
  for (const [path, text] of texts) {
    if (path !== target && linkedFiles(text, path, () => index).includes(target)) out.push(path);
  }
  return out.sort();
}
