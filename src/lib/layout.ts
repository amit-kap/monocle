import { RIGHT_SECTIONS, type RightSection } from "../types";

// Widths for the two resizable panes. Both are dragged by the user and
// persisted, so the bounds and defaults live together.

export const SIDEBAR = {
  key: "monocle:sidebarWidth",
  min: 200,
  max: 440,
  default: 240,
} as const;

export const RIGHT_PANEL = {
  key: "monocle:rightWidth",
  min: 220,
  max: 460,
  default: 280,
} as const;

/** The editor column never gets narrower than this when side panes fit. */
export const MIN_EDITOR_WIDTH = 300;

export const LEFT_OPEN_KEY = "monocle:leftOpen";
export const RIGHT_OPEN_KEY = "monocle:rightOpen";
export const PATH_BAR_KEY = "monocle:pathBarOpen";
export const RIGHT_SECTIONS_KEY = "monocle:rightSections";
/** The tab remembered before the panel had sections; read once to migrate. */
const RIGHT_TAB_KEY = "monocle:rightTab";

/**
 * Which sections of the right panel are open. With nothing saved yet, Outline
 * and Changes are, and Context too for someone who was on the Context tab.
 * Anything unreadable means the default.
 */
export function readRightSections(store: Storage | null): Record<RightSection, boolean> {
  const fallback = { outline: true, changes: true, context: false };
  try {
    const saved = store?.getItem(RIGHT_SECTIONS_KEY);
    if (saved == null) {
      return { ...fallback, context: store?.getItem(RIGHT_TAB_KEY) === "context" };
    }
    const value = JSON.parse(saved);
    if (RIGHT_SECTIONS.every((id) => typeof value?.[id] === "boolean")) {
      return { outline: value.outline, changes: value.changes, context: value.context };
    }
  } catch {
    // Blocked storage or a garbled value.
  }
  return fallback;
}

// A pane is open unless the user closed it, so anything unreadable means open.
export function readOpen(key: string, store: Storage | null): boolean {
  try {
    return store?.getItem(key) !== "0";
  } catch {
    return true;
  }
}

export function storeOpen(key: string, store: Storage | null, open: boolean): void {
  try {
    store?.setItem(key, open ? "1" : "0");
  } catch {
    // Storage can be blocked; the pane just won't be remembered.
  }
}

export const CONTENT = {
  key: "monocle:contentWidth",
  min: 560,
  // Wider than a typical prose measure: code blocks, tables and wide quotes
  // all need the room, and the column stays centred so extra width costs
  // nothing on a large display. (A test pins this: the old fixed 720 was
  // deliberately widened.)
  max: 1200,
  default: 860,
} as const;

export type WidthSpec = { key: string; min: number; max: number; default: number };

export type ColumnSide = "left" | "right";

// The content column is centred in its pane, so its edges sit at centre ± half
// the width. This returns the CSS `left` value that puts a grab handle on the
// given edge.
export function columnEdgeLeft(width: number, side: ColumnSide): string {
  const half = width / 2;
  return side === "left" ? `calc(50% - ${half}px)` : `calc(50% + ${half}px)`;
}

// Dragging an edge of a centred column by `deltaX` pixels changes the width by
// twice the delta: the column stays centred, so each edge moves half the total.
// Pulling the right edge rightwards widens it; pulling the left edge rightwards
// narrows it.
export function widthFromDrag(
  startWidth: number,
  deltaX: number,
  side: ColumnSide,
): number {
  const direction = side === "left" ? -1 : 1;
  return startWidth + deltaX * 2 * direction;
}

export function clampWidth(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function readWidth(spec: WidthSpec, store: Storage | null): number {
  try {
    const saved = Number(store?.getItem(spec.key));
    return saved >= spec.min && saved <= spec.max ? saved : spec.default;
  } catch {
    return spec.default;
  }
}

export function storeWidth(spec: WidthSpec, store: Storage | null, value: number): void {
  try {
    store?.setItem(spec.key, String(value));
  } catch {
    // Storage can be blocked; the width still applies for this session.
  }
}
// The window's top row is 40px (`h-10`) in the sidebar, the note's top bar and
// the right panel. The macOS traffic lights are centred on that row by
// src-tauri/src/traffic_lights.rs, which has its own TOP_ROW_HEIGHT; a test
// fails if the two differ, so the lights follow the row and need no tuning.
export const TOP_ROW_HEIGHT = 40;
export const TRAFFIC_LIGHT_SLOT_WIDTH = 72;

/**
 * Fit the side panes to the window: each keeps its own bounds, but together
 * they never take the editor below `MIN_EDITOR_WIDTH`. The stored width is
 * kept for a wider window; only the drawn width shrinks.
 */
export function fitPaneWidths(
  windowWidth: number,
  leftOpen: boolean,
  rightOpen: boolean,
  sidebar: number,
  right: number,
): { sidebar: number; right: number } {
  const left = leftOpen ? clampWidth(sidebar, SIDEBAR.min, SIDEBAR.max) : 0;
  const rightWidth = rightOpen ? clampWidth(right, RIGHT_PANEL.min, RIGHT_PANEL.max) : 0;
  if (!leftOpen && !rightOpen) return { sidebar: 0, right: 0 };
  const available = Math.max(0, windowWidth - MIN_EDITOR_WIDTH);
  if (left + rightWidth <= available) return { sidebar: left, right: rightWidth };
  const minLeft = leftOpen ? Math.min(left, SIDEBAR.min) : 0;
  const minRight = rightOpen ? Math.min(rightWidth, RIGHT_PANEL.min) : 0;
  if (available <= minLeft + minRight) {
    // Below the app's minimum window: keep both at their minimum share.
    return { sidebar: minLeft, right: minRight };
  }
  const excess = left + rightWidth - available;
  const leftSlack = left - minLeft;
  const rightSlack = rightWidth - minRight;
  const totalSlack = leftSlack + rightSlack;
  let takeLeft = Math.min(
    leftSlack,
    Math.round(totalSlack === 0 ? 0 : (excess * leftSlack) / totalSlack),
  );
  let remaining = excess - takeLeft;
  let takeRight = Math.min(rightSlack, remaining);
  remaining -= takeRight;
  if (remaining > 0) {
    const extraLeft = Math.min(leftSlack - takeLeft, remaining);
    takeLeft += extraLeft;
    remaining -= extraLeft;
    takeRight += Math.min(rightSlack - takeRight, remaining);
  }
  return { sidebar: left - takeLeft, right: rightWidth - takeRight };
}
