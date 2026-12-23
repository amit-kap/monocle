import menu from "../menu.json";

export type MenuEntry =
  | string
  | { native: string }
  | { label: string; items: MenuEntry[] }
  | { id: string; label: string; accel?: string; check?: boolean; recent?: boolean };

type Shortcut = { id: string; label: string; accel: string };

function collect(items: MenuEntry[]): Shortcut[] {
  return items.flatMap((entry) => {
    if (typeof entry === "string" || "native" in entry) return [];
    if ("items" in entry) return collect(entry.items);
    return entry.accel ? [{ id: entry.id, label: entry.label, accel: entry.accel }] : [];
  });
}

const GLYPHS: Record<string, string> = { Up: "↑", Down: "↓", Enter: "↩" };

/** "CmdOrCtrl+Shift+N" as macOS writes it: "⇧⌘N". */
export function keysLabel(accel: string): string {
  const parts = accel.split("+");
  const key = parts.pop()!;
  const has = (name: string) => parts.includes(name);
  return `${has("Alt") ? "⌥" : ""}${has("Shift") ? "⇧" : ""}⌘${GLYPHS[key] ?? key}`;
}

/** Keys the app owns that are not a menu item's. */
const OTHERS: Record<string, { label: string; keys: string }[]> = {
  File: [{ label: "Settings", keys: "⌘," }],
  Edit: [
    { label: "Select the line, then the whole note", keys: "⌘A" },
    { label: "Tick a task", keys: "⌘↩" },
  ],
  Window: [
    { label: "Go to a tab", keys: "⌘1 to ⌘8" },
    { label: "Go to the last tab", keys: "⌘9" },
  ],
};

/** Every shortcut, by menu, for Settings ▸ Shortcuts. */
export const shortcutGroups = (menu as { label: string; items: MenuEntry[] }[])
  .map(({ label, items }) => ({
    label,
    items: [
      ...collect(items).map((item) => ({ label: item.label.replace("…", ""), keys: keysLabel(item.accel) })),
      ...(OTHERS[label] ?? []),
    ],
  }))
  .filter((group) => group.items.length > 0);

const CODES: Record<string, string> = {
  Up: "ArrowUp",
  Down: "ArrowDown",
  Enter: "Enter",
  "\\": "Backslash",
  "[": "BracketLeft",
  "]": "BracketRight",
};

const byChord = new Map(
  (menu as { items: MenuEntry[] }[])
    .flatMap(({ items }) => collect(items))
    .map(({ id, accel }) => {
      const parts = accel.split("+");
      const key = parts.pop()!;
      const code = CODES[key] ?? (/\d/.test(key) ? `Digit${key}` : `Key${key}`);
      return [`${parts.includes("Alt")}${parts.includes("Shift")}${code}`, id];
    }),
);

/** The menu item whose shortcut this key press is. */
export function menuItemFor(event: KeyboardEvent): string | null {
  if (!event.metaKey || event.ctrlKey) return null;
  return byChord.get(`${event.altKey}${event.shiftKey}${event.code}`) ?? null;
}
