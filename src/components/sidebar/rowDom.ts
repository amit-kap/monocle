import { scrollDelta } from "../../lib/scroll";

/** The tree renders its rows in visual order, so the DOM is the row list. */
function rowElement(nav: HTMLElement | null, path: string): HTMLElement | null {
  const rows = Array.from(
    nav?.querySelectorAll<HTMLElement>("[data-tree-row]") ?? [],
  );
  return rows.find((row) => row.dataset.treeRow === path) ?? null;
}

/** A row by its Place + path identity, so duplicate paths stay apart. */
export function rowElementByKey(nav: HTMLElement | null, key: string): HTMLElement | null {
  const rows = Array.from(
    nav?.querySelectorAll<HTMLElement>("[data-row-key]") ?? [],
  );
  return rows.find((row) => row.dataset.rowKey === key) ?? null;
}

export function scrollToRow(nav: HTMLElement | null, row: HTMLElement | null): void {
  if (!nav || !row) return;
  nav.scrollTop += scrollDelta(
    nav.getBoundingClientRect(),
    row.getBoundingClientRect(),
  );
}

/** Bring a row into view, moving the sidebar's scroller and nothing else. */
export function revealRow(nav: HTMLElement | null, path: string): void {
  scrollToRow(nav, rowElement(nav, path));
}
