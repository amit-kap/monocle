// The browser pieces jsdom lacks, and helpers to read and drive the mounted app.
// Importing this file installs the stubs.
import { act } from "react";
import { vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = RO;
Range.prototype.getBoundingClientRect = () => new DOMRect();
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Element.prototype.scrollIntoView = vi.fn();
Object.defineProperty(navigator, "clipboard", {
  value: { writeText: vi.fn(async () => {}) },
  configurable: true,
});

/** The element the app is mounted in. */
let container: HTMLDivElement;
export function newContainer() {
  container = document.createElement("div");
  document.body.append(container);
  return container;
}

export const q = <T extends Element = HTMLElement>(sel: string) => container.querySelector<T>(sel);
export const qa = <T extends Element = HTMLElement>(sel: string) => Array.from(container.querySelectorAll<T>(sel));
export const text = () => container.textContent ?? "";
export async function tick(ms = 0) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}
/** `tick`, long enough by default for the app to settle. */
export const wait = (ms = 30) => tick(ms);
export function click(el: Element | null) {
  if (!el) throw new Error("element not found");
  act(() => {
    (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}
export function key(init: KeyboardEventInit) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  });
}
export const row = (path: string) => q(`[data-tree-row="${path}"]`);
export const rowPaths = () => qa("[data-tree-row]").map((r) => r.dataset.treeRow);

/** The path the first tab shows above its name. */
export function tabPath(): string {
  return qa("[data-tab-folder] > :not([data-cut])").map((part) => part.textContent).join("");
}

export async function openSearch() {
  if (!q("input[data-search]")) {
    click(q("[data-search-button]"));
    await tick();
  }
}
