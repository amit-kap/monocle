import { getCurrentWindow } from "@tauri-apps/api/window";
import { emit } from "@tauri-apps/api/event";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import type { Editor } from "@tiptap/core";
import { duplicateSelection, moveSelection } from "../editor/extensions/BlockShortcuts";
import { toggleAllFolds, toggleFoldAtCaret } from "../editor/extensions/Folding";
import { selectedBlocks } from "../editor/blockUtils";
import { insertFootnote, insertImageFile } from "../editor/slashItems";
import { useModalPrompt } from "../store/useModalPrompt";
import { useStore } from "../store/useStore";
import type { ViewMode } from "../types";
import { bufferMarkdown, runHistory } from "./editorBuffer";
import { EDIT_LINK_EVENT } from "./linkEdit";
import { modalOpen } from "./modalFocus";
import { stripNoteExt } from "./noteName";
import { pasteNextAsText } from "./pasteLink";
import { menuItemFor } from "./shortcuts";
import { getStoredTheme, storeTheme, THEME_EVENT, type Theme } from "./theme";
import { baseName, parentDir, placeOf } from "./treeView";

// The macOS menu bar. `src/menu.json` lists the items; Rust builds the menu
// from it and only reports clicks. Here is what each item does, and when it can
// act or is ticked, which is sent back to Rust on every change.

/** Sent to the window by File ▸ Search, for the sidebar. */
export const SEARCH_EVENT = "monocle:search";
/** Sent to the window by File ▸ Copy for Agent, for the top bar; its detail is what to copy. */
export const COPY_EVENT = "monocle:copy";

const LINKS: Record<string, string> = {
  website: "https://monocle.amitkap.com",
  releases: "https://github.com/amit-kap/monocle/releases",
};

const RECENT_PREFIX = "recent:";
const RECENTS_SHOWN = 10;
const VIEWS: ViewMode[] = ["rich", "source", "split"];
const THEMES: Theme[] = ["system", "light", "dark"];

type Item = {
  run: () => unknown;
  /** Whether the item can act now; always, when left out. */
  enabled?: (now: Now) => boolean;
  checked?: (now: Now) => boolean;
};

export type MenuState = {
  enabled: string[];
  checked: string[];
  recents: { path: string; label: string }[];
};

/** What the items ask about, read once for all of them. */
type Now = {
  store: ReturnType<typeof useStore.getState>;
  /** The rich editor, when it shows a note. */
  rich: Editor | null;
  /** The rich editor, when it also has the keyboard. */
  text: Editor | null;
  code: boolean;
  cell: boolean;
};

let editor: Editor | null = null;

function now(): Now {
  const store = useStore.getState();
  const rich =
    editor && !editor.isDestroyed && store.activePath && store.view !== "source" ? editor : null;
  const text = rich?.isFocused ? rich : null;
  const { $from } = text?.state.selection ?? {};
  let cell = false;
  for (let depth = $from?.depth ?? 0; depth > 0; depth -= 1) {
    if (/^table(Cell|Header)$/.test($from!.node(depth).type.name)) cell = true;
  }
  return { store, rich, text, cell, code: Boolean($from?.parent.type.spec.code) };
}

const store = () => useStore.getState();
/** The open note, or the folder whose page is open. */
const openItem = (s: Now["store"]) => s.folderPage ?? s.activePath;
const isNote = ({ store: s }: Now) => s.activePath !== null;
const inPlace = (s: Now["store"], path: string | null) =>
  path !== null && placeOf(s.places, path) !== null && !s.places.includes(path);

/** An item that changes blocks: the caret is in the text, outside a table. */
function block(name: string, attrs: object | undefined, run: (editor: Editor) => unknown): Item {
  return {
    run: () => editor && run(editor),
    enabled: ({ text, cell }) => text !== null && !cell,
    checked: ({ text }) => Boolean(text?.isActive(name, attrs)),
  };
}

function mark(name: string, run: (editor: Editor) => unknown): Item {
  return {
    run: () => editor && run(editor),
    enabled: ({ text, code }) => text !== null && !code,
    checked: ({ text }) => Boolean(text?.isActive(name)),
  };
}

const copy = (detail: "path" | "full" | "section"): Item => ({
  run: () => window.dispatchEvent(new CustomEvent(COPY_EVENT, { detail })),
  enabled: isNote,
});

const moveItem = (direction: 1 | -1): Item => ({
  run: () => editor && moveSelection(editor, direction),
  enabled: ({ text }) => text !== null && selectedBlocks(text.state) !== null,
});

/** Rename where the name is on screen: the note's title, else the sidebar row. */
function rename(): void {
  const s = store();
  const path = openItem(s);
  if (!path) return;
  const title = document.querySelector<HTMLTextAreaElement>(".doc-title");
  if (s.activePath && s.view !== "source" && title) {
    title.focus();
    title.select();
    return;
  }
  if (!s.leftOpen) s.toggleLeft();
  s.expandTo(path);
  s.startRename(path);
}

function pastePlain(): void {
  if (editor?.isFocused) pasteNextAsText(editor.view);
  // The web view pastes, so macOS does not ask about reading the clipboard.
  void emit("paste-plain");
}

const heading = (level: 1 | 2 | 3 | 4 | 5 | 6) =>
  block("heading", { level }, (e) => e.commands.toggleHeading({ level }));

const ITEMS: Record<string, Item> = {
  "new-note": { run: () => store().createNote(), enabled: ({ store: s }) => s.places.length > 0 },
  "new-folder": { run: () => store().createFolder(), enabled: ({ store: s }) => s.places.length > 0 },
  "new-tab": { run: () => store().newTab() },
  "add-place": { run: () => store().chooseFolder() },
  search: { run: () => window.dispatchEvent(new Event(SEARCH_EVENT)) },
  save: {
    run: () => {
      const markdown = bufferMarkdown();
      if (store().activePath && markdown !== null) void store().save(markdown);
    },
    enabled: isNote,
  },
  rename: {
    run: rename,
    enabled: ({ store: s }) =>
      (s.activePath !== null && s.view !== "source") || inPlace(s, openItem(s)),
  },
  "copy-reference": copy("path"),
  "copy-contents": copy("full"),
  "copy-section": copy("section"),
  "copy-path": {
    run: () => navigator.clipboard.writeText(openItem(store()) ?? ""),
    enabled: ({ store: s }) => openItem(s) !== null,
  },
  reveal: {
    run: () => revealItemInDir(openItem(store())!),
    enabled: ({ store: s }) => openItem(s) !== null,
  },
  trash: {
    run: () => store().trashEntry(openItem(store())!),
    enabled: ({ store: s }) => inPlace(s, openItem(s)),
  },
  "close-tab": {
    run: async () => {
      if (!(await store().closeTab())) await getCurrentWindow().close();
    },
  },

  undo: { run: () => runHistory("undo") },
  redo: { run: () => runHistory("redo") },
  "paste-plain": { run: pastePlain },
  duplicate: {
    run: () => editor && duplicateSelection(editor),
    enabled: ({ text }) => text !== null && selectedBlocks(text.state) !== null,
  },
  "move-up": moveItem(-1),
  "move-down": moveItem(1),
  link: {
    run: () => editor?.view.dom.dispatchEvent(new CustomEvent(EDIT_LINK_EVENT)),
    enabled: ({ text, code }) => text !== null && !code,
  },

  text: {
    ...block("paragraph", undefined, (e) => e.commands.setParagraph()),
    checked: ({ text }) =>
      Boolean(text?.isActive("paragraph")) &&
      !["bulletList", "orderedList", "taskList", "blockquote"].some((name) => text!.isActive(name)),
  },
  "heading-1": heading(1),
  "heading-2": heading(2),
  "heading-3": heading(3),
  "heading-4": heading(4),
  "heading-5": heading(5),
  "heading-6": heading(6),
  "bullet-list": block("bulletList", undefined, (e) => e.commands.toggleBulletList()),
  "numbered-list": block("orderedList", undefined, (e) => e.commands.toggleOrderedList()),
  "task-list": block("taskList", undefined, (e) => e.commands.toggleTaskList()),
  quote: block("blockquote", undefined, (e) => e.commands.toggleBlockquote()),
  "code-block": block("codeBlock", undefined, (e) => e.commands.toggleCodeBlock()),
  bold: mark("bold", (e) => e.commands.toggleBold()),
  italic: mark("italic", (e) => e.commands.toggleItalic()),
  strike: mark("strike", (e) => e.commands.toggleStrike()),
  code: mark("code", (e) => e.commands.toggleCode()),
  clear: {
    run: () => editor?.commands.unsetAllMarks(),
    enabled: ({ text, code }) => text !== null && !code && !text.state.selection.empty,
  },
  "insert-table": insert((e) => e.commands.insertTable({ rows: 3, cols: 3, withHeaderRow: true })),
  "insert-image": insert(insertImageFile),
  "insert-divider": insert((e) => e.commands.setHorizontalRule()),
  "insert-footnote": {
    run: () => editor && insertFootnote(editor),
    enabled: ({ text, code }) => text !== null && !code,
  },

  ...Object.fromEntries(
    VIEWS.map((view) => [
      `view-${view}`,
      { run: () => store().setView(view), enabled: isNote, checked: (n: Now) => n.store.view === view },
    ]),
  ),
  "toggle-sidebar": { run: () => store().toggleLeft(), checked: ({ store: s }) => s.leftOpen },
  "toggle-panel": { run: () => store().toggleRight(), checked: ({ store: s }) => s.rightOpen },
  "toggle-path-bar": { run: () => store().togglePathBar(), checked: ({ store: s }) => s.pathBarOpen },
  fold: { run: () => editor && toggleFoldAtCaret(editor.view), enabled: ({ text }) => text !== null },
  "fold-all": { run: () => editor && toggleAllFolds(editor.view), enabled: ({ rich }) => rich !== null },
  "collapse-folders": {
    run: () => store().collapseAll(),
    enabled: ({ store: s }) => s.expanded.size > 0,
  },
  ...Object.fromEntries(
    THEMES.map((theme) => [
      `theme-${theme}`,
      { run: () => storeTheme(theme), checked: () => getStoredTheme() === theme },
    ]),
  ),

  "next-tab": { run: () => store().cycleTab(1), enabled: ({ store: s }) => s.tabs.length > 1 },
  "previous-tab": { run: () => store().cycleTab(-1), enabled: ({ store: s }) => s.tabs.length > 1 },

  shortcuts: { run: () => store().openSettings("shortcuts") },
  website: { run: () => openUrl(LINKS.website) },
  releases: { run: () => openUrl(LINKS.releases) },
};

/** An item that puts a block of its own at the caret. */
function insert(run: (editor: Editor) => unknown): Item {
  return {
    run: () => editor && run(editor),
    enabled: ({ text, code, cell }) => text !== null && !code && !cell,
  };
}

/** Every id with an action here, for the test that matches them to the list. */
export const menuItemIds = Object.keys(ITEMS);

const dialogOpen = () =>
  modalOpen() || store().settingsOpen || useModalPrompt.getState().pending !== null;

/** Which items can act, which are ticked, and the notes for Open Recent. */
export function menuState(): MenuState {
  const current = now();
  const entries = Object.entries(ITEMS);
  const { recents, activePath } = current.store;
  const dialog = dialogOpen();
  return {
    // A dialog owns the keyboard, so nothing in the menu acts behind it.
    enabled: dialog
      ? []
      : entries.filter(([, item]) => item.enabled?.(current) ?? true).map(([id]) => id),
    checked: entries.filter(([, item]) => item.checked?.(current)).map(([id]) => id),
    recents: dialog
      ? []
      : recents
          .filter((path) => path !== activePath)
          .slice(0, RECENTS_SHOWN)
          .map((path) => ({
            path,
            label: `${stripNoteExt(baseName(path))} — ${baseName(parentDir(path)) || "/"}`,
          })),
  };
}

/** Do what a menu item says. An item that can't act now does nothing. */
export function runMenuItem(id: string): void {
  const s = store();
  if (useModalPrompt.getState().pending) return;
  // Settings… (⌘,) opens Settings, or closes it if open.
  if (id === "settings") {
    if (s.settingsOpen) s.closeSettings();
    else s.openSettings();
    return;
  }
  if (dialogOpen()) return;
  if (id.startsWith(RECENT_PREFIX)) {
    void s.openNote(id.slice(RECENT_PREFIX.length));
    return;
  }
  const item = ITEMS[id];
  if (!item || !(item.enabled?.(now()) ?? true)) return;
  void (async () => {
    try {
      await item.run();
    } catch (error) {
      store().setError(String(error));
    }
  })();
}

/** Keeps the menu's state in step from now on. Returns the way to stop. */
export function followMenuState(): () => void {
  let last = "";
  let timer: number | undefined;
  const send = () => {
    window.clearTimeout(timer);
    timer = undefined;
    const state = menuState();
    const text = JSON.stringify(state);
    if (text === last) return;
    last = text;
    void (async () => {
      try {
        await emit("menu-state", state);
      } catch {
        // not running under Tauri
      }
    })();
  };
  // Typing asks at every key, so the text's answer waits for a pause.
  const later = (delay: number) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(send, delay);
  };
  const soon = () => later(0);
  scheduleText = () => later(120);

  const relevant = (s: Now["store"]) => [
    s.activePath, s.folderPage, s.view, s.leftOpen, s.rightOpen, s.pathBarOpen,
    s.tabs, s.expanded, s.recents, s.places, s.settingsOpen,
  ];
  const stops = [
    useStore.subscribe((state, before) => {
      const was = relevant(before);
      if (relevant(state).some((value, index) => value !== was[index])) soon();
    }),
    useModalPrompt.subscribe(soon),
  ];
  window.addEventListener(THEME_EVENT, soon);
  // A held key does not repeat an app command. The app's own handlers let a
  // repeat go by, and macOS would then give it to the menu.
  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.repeat) return;
    const id = menuItemFor(event);
    if (id && id !== "undo" && id !== "redo") event.preventDefault();
  };
  window.addEventListener("keydown", onKeyDown);
  send();
  return () => {
    window.clearTimeout(timer);
    scheduleText = () => {};
    stops.forEach((stop) => stop());
    window.removeEventListener(THEME_EVENT, soon);
    window.removeEventListener("keydown", onKeyDown);
  };
}

let scheduleText = () => {};

/** The editor the Edit and Format items act on. Returns the way to let it go. */
export function setMenuEditor(next: Editor): () => void {
  editor = next;
  const changed = () => scheduleText();
  next.on("transaction", changed);
  next.on("focus", changed);
  next.on("blur", changed);
  return () => {
    next.off("transaction", changed);
    next.off("focus", changed);
    next.off("blur", changed);
    if (editor === next) editor = null;
  };
}
