import { useEffect, useRef, type RefObject } from "react";

// One stack for every open modal, so Escape and Tab reach only the top one and
// app shortcuts know when a modal owns the keyboard.
type Entry = {
  id: number;
  onEscape: () => void;
  container: () => HTMLElement | null;
};

const stack: Entry[] = [];
let nextId = 0;

export function modalOpen(): boolean {
  return stack.length > 0;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusables(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.hasAttribute("hidden") && el.getAttribute("aria-hidden") !== "true",
  );
}

/**
 * Put focus inside an open modal, keep Tab within it, send Escape only to the
 * top-most modal, and restore focus when it closes.
 */
export function useModalFocus<T extends HTMLElement>(
  open: boolean,
  containerRef: RefObject<T | null>,
  onEscape: () => void,
  focusKey: unknown = open,
  initialFocus?: () => HTMLElement | null,
): void {
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;
  const initialRef = useRef(initialFocus);
  initialRef.current = initialFocus;

  useEffect(() => {
    if (!open) return;
    const previous =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const entry: Entry = {
      id: ++nextId,
      onEscape: () => escapeRef.current(),
      container: () => containerRef.current,
    };
    stack.push(entry);

    function onKeyDown(event: KeyboardEvent) {
      if (stack[stack.length - 1] !== entry) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        escapeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables(containerRef.current);
      if (items.length === 0) {
        event.preventDefault();
        containerRef.current?.focus();
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      const active = document.activeElement;
      const current = items.indexOf(active as HTMLElement);
      const next = event.shiftKey
        ? current <= 0
          ? items.length - 1
          : current - 1
        : current < 0 || current === items.length - 1
          ? 0
          : current + 1;
      items[next]?.focus();
    }

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      const at = stack.indexOf(entry);
      if (at >= 0) stack.splice(at, 1);
      if (previous?.isConnected) previous.focus();
    };
  }, [open, containerRef]);

  useEffect(() => {
    if (!open) return;
    const container = containerRef.current;
    const target = initialRef.current?.() ?? focusables(container)[0] ?? container;
    target?.focus();
  }, [open, focusKey, containerRef]);
}
