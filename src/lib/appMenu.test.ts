import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import menu from "../menu.json";
import { makeTestEditor } from "../editor/testEditor";
import { toMarkdown } from "./markdown";
import { useStore } from "../store/useStore";
import { useModalPrompt } from "../store/useModalPrompt";
import { followMenuState, menuItemIds, menuState, runMenuItem, setMenuEditor } from "./appMenu";
import { keysLabel, menuItemFor, shortcutGroups, type MenuEntry } from "./shortcuts";

const emit = vi.hoisted(() => vi.fn(async (_name: string, _payload?: unknown) => {}));
vi.mock("@tauri-apps/api/event", () => ({ emit, listen: vi.fn(async () => () => {}) }));

const initial = useStore.getState();
let editor: Editor;
let letGo: () => void;

function open(markdown: string, focus = true) {
  editor.commands.setContent(markdown);
  vi.spyOn(editor, "isFocused", "get").mockReturnValue(focus);
}
const enabled = (id: string) => menuState().enabled.includes(id);
const checked = (id: string) => menuState().checked.includes(id);

beforeEach(() => {
  emit.mockClear();
  localStorage.clear();
  useModalPrompt.setState({ pending: null });
  useStore.setState({
    ...initial,
    places: ["/p"],
    activePath: "/p/docs/a.md",
    folderPage: null,
    recents: ["/p/docs/a.md", "/p/duet/AGENTS.md"],
    tabs: [{ id: 1, path: "/p/docs/a.md", folder: null }],
    activeTab: 1,
    view: "rich",
  });
  editor = makeTestEditor("");
  letGo = setMenuEditor(editor);
});

afterEach(() => {
  letGo();
  editor.destroy();
  vi.restoreAllMocks();
});

function idsOf(items: MenuEntry[]): string[] {
  return items.flatMap((entry) => {
    if (typeof entry === "string" || "native" in entry) return [];
    if ("items" in entry) return idsOf(entry.items);
    return entry.recent ? [] : [entry.id];
  });
}

describe("the shared menu list", () => {
  it("has an action here for every item, and no others", () => {
    const ids = (menu as { items: MenuEntry[] }[]).flatMap(({ items }) => idsOf(items));
    expect([...ids].sort()).toEqual([...menuItemIds].sort());
  });

  it("writes shortcuts as macOS does and finds the item of a key press", () => {
    expect(keysLabel("CmdOrCtrl+Alt+\\")).toBe("⌥⌘\\");
    expect(keysLabel("CmdOrCtrl+Shift+Up")).toBe("⇧⌘↑");
    const key = (code: string, more = {}) =>
      menuItemFor(new KeyboardEvent("keydown", { code, metaKey: true, ...more }));
    expect(key("KeyN")).toBe("new-note");
    expect(key("KeyN", { shiftKey: true })).toBe("new-folder");
    expect(key("Digit2", { altKey: true })).toBe("heading-2");
    expect(key("KeyN", { ctrlKey: true })).toBeNull();
    expect(shortcutGroups.map((group) => group.label)).toEqual(["File", "Edit", "Format", "View", "Window"]);
  });
});

describe("which items can act", () => {
  it("needs the caret in the text for Format, and only a note for Save", () => {
    open("hello", false);
    expect([enabled("bold"), enabled("heading-1"), enabled("save")]).toEqual([false, false, true]);
    open("hello");
    expect([enabled("bold"), enabled("heading-1"), enabled("insert-table")]).toEqual([true, true, true]);
    useStore.setState({ view: "source" });
    expect([enabled("bold"), enabled("fold-all"), enabled("save")]).toEqual([false, false, true]);
  });

  it("offers no text styles in code, and no blocks in a table", () => {
    open("```\nx\n```");
    editor.commands.setTextSelection(1);
    expect([enabled("bold"), enabled("link"), enabled("code-block")]).toEqual([false, false, true]);
    open("| a |\n| --- |\n| b |");
    editor.commands.setTextSelection(4);
    expect([enabled("bold"), enabled("heading-1"), enabled("insert-table")]).toEqual([true, false, false]);
  });

  it("with nothing open, or a Place's own page, leaves the file items off", () => {
    useStore.setState({ activePath: null });
    for (const id of ["save", "rename", "copy-path", "reveal", "trash", "view-source", "bold"]) {
      expect(enabled(id), id).toBe(false);
    }
    useStore.setState({ folderPage: "/p" });
    expect([enabled("reveal"), enabled("rename"), enabled("trash")]).toEqual([true, false, false]);
    useStore.setState({ folderPage: "/p/docs" });
    expect([enabled("rename"), enabled("trash"), enabled("save")]).toEqual([true, true, false]);
  });

  it("is all off behind a dialog", () => {
    useStore.setState({ settingsOpen: true });
    expect(menuState().enabled).toEqual([]);
    expect(menuState().recents).toEqual([]);
    runMenuItem("view-source");
    expect(useStore.getState().view).toBe("rich");
    runMenuItem("settings");
    expect(useStore.getState().settingsOpen).toBe(false);
  });
});

describe("ticks and recent notes", () => {
  it("ticks the view, the panels, the theme and the caret's formatting", () => {
    open("- **hello**");
    editor.commands.setTextSelection(5);
    expect([checked("bullet-list"), checked("bold"), checked("text")]).toEqual([true, true, false]);
    expect([checked("view-rich"), checked("view-split"), checked("theme-system")]).toEqual([true, false, true]);
    runMenuItem("view-split");
    runMenuItem("theme-dark");
    expect([checked("view-split"), checked("view-rich"), checked("theme-dark")]).toEqual([true, false, true]);
  });

  it("names each recent note with its folder, without the open one", () => {
    expect(menuState().recents).toEqual([{ path: "/p/duet/AGENTS.md", label: "AGENTS — duet" }]);
  });
});

describe("actions", () => {
  it("change the text as their shortcuts do", () => {
    open("one\n\ntwo");
    editor.commands.setTextSelection(2);
    runMenuItem("heading-2");
    expect(toMarkdown(editor).trim()).toBe("## one\n\ntwo");
    runMenuItem("move-down");
    expect(toMarkdown(editor).trim()).toBe("two\n\n## one");
    runMenuItem("duplicate");
    expect(toMarkdown(editor).trim()).toBe("two\n\n## one\n\n## one");
    runMenuItem("text");
    expect(toMarkdown(editor).trim()).toBe("two\n\n## one\n\none");
  });

  it("do nothing when they can't act", () => {
    open("one", false);
    runMenuItem("heading-1");
    expect(toMarkdown(editor).trim()).toBe("one");
  });

  it("opens Settings at the shortcuts, and asks the web view to paste plain text", () => {
    runMenuItem("paste-plain");
    expect(emit).toHaveBeenCalledWith("paste-plain");
    runMenuItem("shortcuts");
    expect(useStore.getState()).toMatchObject({ settingsOpen: true, settingsSection: "shortcuts" });
  });
});

describe("following the state", () => {
  it("sends it at once, then once per change that matters", async () => {
    vi.useFakeTimers();
    open("hello");
    const stop = followMenuState();
    const sent = () => emit.mock.calls.filter(([name]) => name === "menu-state").length;
    expect(sent()).toBe(1);
    useStore.setState({ liveText: "typing" });
    editor.commands.insertContent("x");
    vi.advanceTimersByTime(500);
    expect(sent()).toBe(1);
    editor.commands.toggleBold();
    vi.advanceTimersByTime(60);
    expect(sent()).toBe(1);
    vi.advanceTimersByTime(100);
    expect(sent()).toBe(2);
    useStore.getState().togglePathBar();
    vi.advanceTimersByTime(1);
    expect(sent()).toBe(3);
    stop();
    useStore.getState().togglePathBar();
    vi.advanceTimersByTime(500);
    expect(sent()).toBe(3);
    vi.useRealTimers();
  });
});
