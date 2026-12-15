import { useEffect, useRef, type ReactNode } from "react";

export type MenuItem =
  | { separator: true }
  | {
      label: string;
      icon?: ReactNode;
      danger?: boolean;
      onSelect: () => void;
    };

/**
 * A menu at a screen position: the row's dots button and a right-click both
 * open this one. Closes on Escape, a click outside, or a choice.
 */
export function ContextMenu({
  x,
  y,
  items,
  onClose,
}: {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const menu = ref.current;
    const previous =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const items = (): HTMLElement[] =>
      Array.from(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

    function onDown(event: MouseEvent) {
      if (!menu?.contains(event.target as Node)) onClose();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
        return;
      }
      const buttons = items();
      if (buttons.length === 0) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
        event.preventDefault();
        event.stopImmediatePropagation();
        const current = buttons.indexOf(document.activeElement as HTMLElement);
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? buttons.length - 1
              : event.key === "ArrowDown"
                ? (current + 1) % buttons.length
                : (current - 1 + buttons.length) % buttons.length;
        buttons[next]?.focus();
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        const active = document.activeElement as HTMLElement | null;
        if (active?.getAttribute("role") === "menuitem") {
          event.preventDefault();
          event.stopImmediatePropagation();
          active.click();
        }
        return;
      }
      if (event.key === "Tab") {
        event.preventDefault();
        event.stopImmediatePropagation();
        const current = buttons.indexOf(document.activeElement as HTMLElement);
        const next = event.shiftKey
          ? (current - 1 + buttons.length) % buttons.length
          : (current + 1) % buttons.length;
        buttons[next]?.focus();
      }
    }
    items()[0]?.focus();
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onClose);
      if (
        previous?.isConnected &&
        (!document.activeElement ||
          document.activeElement === document.body ||
          Boolean(menu?.contains(document.activeElement)))
      ) {
        previous.focus();
      }
    };
  }, [onClose]);

  // Keep the menu on screen near the window's right and bottom edges.
  const left = Math.max(8, Math.min(x, window.innerWidth - 232));
  const top = Math.max(8, Math.min(y, window.innerHeight - 8 - items.length * 32));

  return (
    <div
      ref={ref}
      role="menu"
      className="block-menu"
      style={{ position: "fixed", left, top, zIndex: 70, minWidth: 210 }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {items.map((item, index) =>
        "separator" in item ? (
          <div key={`sep-${index}`} className="block-menu-sep" />
        ) : (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="block-menu-item"
            style={item.danger ? { color: "var(--danger)" } : undefined}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            <span className="grid w-[18px] shrink-0 place-items-center">{item.icon}</span>
            {item.label}
          </button>
        ),
      )}
    </div>
  );
}
