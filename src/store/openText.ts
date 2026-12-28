import { utf8Length } from "../lib/treeView";
import type { State } from "./state";
import { rebase } from "./rebase";
import { applySize } from "./treeScan";
import { useStore } from "./useStore";

/** What the open note's file, and each note read, is believed to hold. */

/** Move the watcher's last-seen text for anything under a renamed folder. */
export function rebaseLastSeen(from: string, to: string): void {
  for (const [path, text] of [...lastSeen.entries()]) {
    const moved = rebase(path, from, to)!;
    if (moved !== path) {
      lastSeen.delete(path);
      lastSeen.set(moved, text);
    }
  }
}

// What each note held the last time we read or wrote it, so an outside edit to
// a note that is not open can still be shown as a diff.
export const lastSeen = new Map<string, string>();

// A save that landed while typing went on leaves `diskText` as it was until the
// next one: this is the text it wrote, for the same buffer over that `diskText`.
let landedSince: { loadId: number; diskText: string; text: string } | null = null;

/** What we take the open note's file to hold. */
export function believed(): string {
  const { loadId, diskText } = useStore.getState();
  return landedSince?.loadId === loadId && landedSince.diskText === diskText
    ? landedSince.text
    : diskText;
}

/** See `landedSince`: the save and Revert all set or clear it. */
export function setLanded(value: typeof landedSince): void {
  landedSince = value;
}

/** We wrote this text: remember it, and show its size. Our writes send no event. */
export function wrote(path: string, text: string): void {
  lastSeen.set(path, text);
  applySize(path, utf8Length(text));
}

/**
 * The fields that put `text`, as read or written, in the editor: to spread into
 * the caller's own `set`, which says what else changes. `loadId` is the current one.
 */
export function loadText(
  text: string,
  loadId: number,
): Pick<State, "activeContent" | "diskText" | "liveText" | "loadId"> {
  return { activeContent: text, diskText: text, liveText: text, loadId: loadId + 1 };
}
