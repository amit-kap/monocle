import { openNextInNewTab, useStore } from "../store/useStore";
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

/**
 * Open the note a wiki link points at, by the store's normal open (so unsaved
 * edits are asked about), then scroll to its heading if it has that one.
 */
export async function followWikiLink(path: string, heading: string, newTab: boolean): Promise<void> {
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
  const found = findHeading(parseHeadings(now.liveText), heading);
  if (found) now.goToHeading(found.line, found.index);
}
