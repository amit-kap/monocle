import { openNextInNewTab, useStore } from "../store/useStore";
import MarkdownIt from "markdown-it";
import { parseHeadings, type Heading } from "./outline";

/** A heading as compared with the `#…` of a link: no case, no markup. */
const plain = (title: string) =>
  title
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .normalize("NFC")
    .toLowerCase();

export function findHeading(headings: Heading[], wanted: string): Heading | null {
  return headings.find((h) => plain(h.title) === plain(wanted)) ?? null;
}

const inline = new MarkdownIt({ html: false });

/** GitHub's id for a heading: its text, lower case, spaces as hyphens. */
function slug(title: string): string {
  const source = title.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1");
  const text = (inline.parseInline(source, {})[0]?.children ?? [])
    .map((t) => (t.type === "text" || t.type === "code_inline" ? t.content : ""))
    .join("");
  return text
    .trim()
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

/** The heading a `#…` link means: by its slug, or by its plain text. */
export function findAnchor(headings: Heading[], wanted: string): Heading | null {
  const id = wanted.normalize("NFC").toLowerCase();
  const seen = new Map<string, number>();
  const taken = new Set<string>();
  for (const heading of headings) {
    const base = slug(heading.title);
    // A repeated heading gets `-1`, `-2`, …
    let count = seen.get(base) ?? 0;
    let own = count ? `${base}-${count}` : base;
    while (taken.has(own)) own = `${base}-${++count}`;
    seen.set(base, count + 1);
    taken.add(own);
    if (own === id) return heading;
  }
  return findHeading(headings, wanted);
}

/**
 * Open the note a wiki link points at, by the store's normal open (so unsaved
 * edits are asked about), then scroll to its heading if it has that one.
 */
export async function followWikiLink(
  path: string,
  heading: string,
  newTab: boolean,
  anchor = false,
): Promise<void> {
  // A link to the open note only scrolls: opening it again would reload it.
  if (path !== useStore.getState().activePath) {
    if (newTab) openNextInNewTab();
    await useStore.getState().openNote(path);
  }
  if (!heading) return;
  // Wait for the editor to load the note and settle its scroll.
  await new Promise((done) => setTimeout(done, 50));
  const now = useStore.getState();
  if (now.activePath !== path) return;
  const found = (anchor ? findAnchor : findHeading)(parseHeadings(now.liveText), heading);
  if (found) now.goToHeading(found.line, found.index);
}
