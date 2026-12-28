import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { boot, openClaude, unmountApp } from "./testing/app";
import { click, q, qa, tick } from "./testing/dom";
import { fsMock, invoke, listenHandlers } from "./testing/mocks";
import { CLAUDE, ROOT, TEXTS } from "./testing/sample";

// Plan conformance (brief-gap-plan.md), run against the whole app with the file
// system mocked: the editor views and editing.

vi.mock("@tauri-apps/api/window", async () => (await import("./testing/mocks")).windowMock());
vi.mock("@tauri-apps/api/event", async () => {
  const { eventMock, emit } = await import("./testing/mocks");
  return eventMock({ emit });
});
vi.mock("@tauri-apps/api/core", async () => {
  const { coreMock, invoke } = await import("./testing/mocks");
  return coreMock(invoke);
});
vi.mock("@tauri-apps/api/path", async () => (await import("./testing/mocks")).pathMock());
vi.mock("@tauri-apps/plugin-opener", async () => (await import("./testing/mocks")).openerMock());
vi.mock("@tauri-apps/plugin-dialog", async () => (await import("./testing/mocks")).dialogMock());
vi.mock("@tauri-apps/plugin-fs", async () => (await import("./testing/mocks")).pluginFsMock());
vi.mock("./lib/fs", async (importOriginal) =>
  (await import("./testing/mocks")).libFsMock(await importOriginal()),
);

const { useStore } = await import("./store/useStore");

beforeEach(() => {
  document.body.innerHTML = "";
});
afterEach(unmountApp);

describe("G3 editor views", () => {
  it("has a view switch for rich text, markdown source and side by side", async () => {
    await boot();
    await openClaude();
    expect(qa("[data-view]").filter((b) => b.tagName === "BUTTON").map((b) => b.dataset.view)).toEqual([
      "rich",
      "source",
      "split",
    ]);
    click(q("button[data-view='source']"));
    await tick();
    expect(q("[data-source-pane]")).not.toBeNull();
    click(q("button[data-view='split']"));
    await tick();
    expect(q("[data-source-pane]")).not.toBeNull();
    expect(q(".tiptap")).not.toBeNull();
    click(q("button[data-view='rich']"));
    await tick();
    expect(q("[data-source-pane]")).toBeNull();
  });

  it("switching views keeps source caret, scroll and undo", async () => {
    const { EditorView } = await import("@codemirror/view");
    await boot();
    await openClaude();
    click(q("button[data-view='source']"));
    await tick();
    const view = EditorView.findFromDOM(q("[data-source-pane] .cm-editor")!)!;
    expect(view).not.toBeNull();
    act(() => {
      view.dispatch({ changes: { from: 0, insert: "X" }, selection: { anchor: 8 } });
    });
    const scroller = q<HTMLElement>("[data-source-pane] .cm-scroller")!;
    scroller.scrollTop = 42;
    click(q("button[data-view='rich']"));
    await tick();
    click(q("button[data-view='source']"));
    await tick();
    const again = EditorView.findFromDOM(q("[data-source-pane] .cm-editor")!)!;
    expect(again).toBe(view);
    expect(again.state.selection.main.head).toBe(8);
    expect(q<HTMLElement>("[data-source-pane] .cm-scroller")!.scrollTop).toBe(42);
    const content = q<HTMLElement>("[data-source-pane] .cm-content")!;
    expect(content.textContent).toContain("X");
    act(() => {
      content.focus();
      content.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", ctrlKey: true, code: "KeyZ", bubbles: true, cancelable: true }),
      );
    });
    await tick();
    expect(q("[data-source-pane] .cm-content")!.textContent).not.toContain("X");
  });

  it("source undo after a note switch changes nothing", async () => {
    await boot();
    await openClaude();
    click(q("button[data-view='source']"));
    await tick();
    expect(q("[data-source-pane] .cm-content")!.textContent).toContain("Agent guide");
    await act(async () => {
      await useStore.getState().openNote(`${ROOT}/README.md`);
    });
    await tick(30);
    const content = q<HTMLElement>("[data-source-pane] .cm-content")!;
    expect(content.textContent).toContain("See [guide](CLAUDE.md).");
    act(() => {
      content.focus();
      // jsdom reports a non-Mac platform, so CodeMirror binds undo to Ctrl+Z.
      content.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", ctrlKey: true, code: "KeyZ", bubbles: true, cancelable: true }),
      );
    });
    await tick();
    expect(q("[data-source-pane] .cm-content")!.textContent).toContain("See [guide](CLAUDE.md).");
    expect(q("[data-source-pane] .cm-content")!.textContent).not.toContain("Agent guide");
  });

  it("a properties edit soon after a source edit keeps the source edit", async () => {
    const { EditorView } = await import("@codemirror/view");
    await boot();
    await openClaude();
    click(q("button[data-view='split']"));
    await tick();
    const cm = EditorView.findFromDOM(q("[data-source-pane] .cm-editor")!);
    expect(cm).not.toBeNull();
    act(() => {
      cm!.dispatch({
        changes: { from: cm!.state.doc.length, insert: "\nSource edit.\n" },
      });
    });
    // Before the 250 ms source-to-rich timer fires, edit a property.
    const field = q<HTMLInputElement>("input[aria-label='description']")!;
    act(() => {
      field.focus();
      field.value = "Changed";
      field.blur();
    });
    await tick(320);
    expect(q("[data-source-pane] .cm-content")!.textContent).toContain("Source edit.");
    expect(q("[data-source-pane] .cm-content")!.textContent).toContain("description: Changed");
    expect(q(".tiptap")!.textContent).toContain("Source edit.");
  });

  it("shows YAML frontmatter as a properties block with editable values", async () => {
    await boot();
    await openClaude();
    const props = q("[data-properties]")!;
    expect(props.textContent).toContain("description");
    expect(props.textContent).toContain("Claude Code");
    expect(props.querySelector("[data-prop-input]")).not.toBeNull();
    expect(q(".tiptap")!.textContent).not.toContain("applies to");
  });

  it("opening a note writes nothing", async () => {
    await boot();
    await openClaude();
    await tick(1300);
    expect(fsMock.writes).toEqual([]);
  });
});

describe("G4 editing", () => {
  it("pasting an image saves it into assets/ beside the note and inserts a relative link", async () => {
    await boot();
    await openClaude();
    const editorEl = q(".tiptap")!;
    const file = new File([new Uint8Array([1, 2, 3])], "Screen Shot.png", { type: "image/png" });
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { files: [file], types: ["Files"], getData: () => "", items: [] },
    });
    await act(async () => {
      editorEl.dispatchEvent(event);
    });
    await tick(30);
    expect(invoke).toHaveBeenCalledWith(
      "save_asset",
      expect.objectContaining({ filePath: `${ROOT}/CLAUDE.md`, ext: "png" }),
    );
    expect(q(".tiptap")!.innerHTML).toContain("assets/image-1.png");
  });

  it("a dropped image lands at the drop point", async () => {
    await boot();
    await openClaude();
    const editorEl = q(".tiptap")!;
    const ed = (editorEl as unknown as {
      editor: {
        state: {
          doc: {
            descendants: (f: (n: { isText: boolean; text?: string }, p: number) => void) => void;
            toJSON: () => { content?: { content?: { type: string }[] }[] };
          };
        };
        view: { posAtCoords: (p: { left: number; top: number }) => { pos: number; inside: number } | null };
      };
    }).editor;
    let anchor = -1;
    ed.state.doc.descendants((node, pos) => {
      if (anchor >= 0 || !node.isText) return;
      if (node.text?.includes("Intro with")) anchor = pos;
    });
    expect(anchor).toBeGreaterThan(0);
    const spy = vi.spyOn(ed.view, "posAtCoords").mockReturnValue({ pos: anchor, inside: -1 });
    const file = new File([new Uint8Array([1, 2, 3])], "Dropped.png", { type: "image/png" });
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: { files: [file], types: ["Files"], getData: () => "" },
    });
    await act(async () => {
      editorEl.dispatchEvent(event);
    });
    await tick(30);
    expect(invoke).toHaveBeenCalledWith(
      "save_asset",
      expect.objectContaining({ filePath: `${ROOT}/CLAUDE.md` }),
    );
    const para = ed.state.doc
      .toJSON()
      .content?.find((n) => JSON.stringify(n).includes("Intro with"));
    expect(para?.content?.slice(0, 2).map((n) => n.type)).toEqual(["image", "text"]);
    spy.mockRestore();
  });

  it("a paste carrying text and an image pastes the text and leaves the image", async () => {
    await boot();
    await openClaude();
    const before = invoke.mock.calls.length;
    const editorEl = q(".tiptap")!;
    const file = new File([new Uint8Array([1, 2, 3])], "Shot.png", { type: "image/png" });
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: {
        files: [file],
        types: ["Files", "text/plain"],
        getData: (type: string) => (type === "text/plain" ? "Pasted words" : ""),
        items: [],
      },
    });
    await act(async () => {
      editorEl.dispatchEvent(event);
    });
    await tick(40);
    expect(invoke.mock.calls.length).toBe(before);
    expect(q(".tiptap")!.textContent).toContain("Pasted words");
  });

  it("an image whose save finishes after a note switch is not inserted into the new note", async () => {
    await boot();
    await openClaude();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const before = invoke.mock.calls.length;
    invoke.mockImplementationOnce(async (cmd: string) => {
      if (cmd === "save_asset") {
        await gate;
        return "assets/late.png";
      }
      return undefined;
    });
    const editorEl = q(".tiptap")!;
    const file = new File([new Uint8Array([1, 2, 3])], "Late.png", { type: "image/png" });
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { files: [file], types: ["Files"], getData: () => "", items: [] },
    });
    await act(async () => {
      editorEl.dispatchEvent(event);
    });
    for (let i = 0; i < 20 && invoke.mock.calls.length === before; i += 1) await tick(10);
    expect(invoke.mock.calls.length).toBeGreaterThan(before);
    await act(async () => {
      await useStore.getState().openNote(`${ROOT}/README.md`);
    });
    await tick(20);
    release();
    await tick(50);
    expect(q(".tiptap")!.textContent).toContain("Readme");
    expect(q(".tiptap")!.innerHTML).not.toContain("assets/late.png");
  });

  it("the selection toolbar offers turn into, bold, italic, strikethrough, code, link and clear", async () => {
    const { SelectionToolbar } = await import("./components/SelectionToolbar");
    const calls: string[] = [];
    const handlers = new Map<string, () => void>();
    const chain: Record<string, () => unknown> = {};
    for (const name of ["focus", "toggleBold", "toggleItalic", "toggleStrike", "toggleCode", "run"]) {
      chain[name] = () => {
        calls.push(name);
        return chain;
      };
    }
    const fake = {
      state: { selection: { from: 1, to: 5, empty: false } },
      isActive: () => false,
      isFocused: true,
      getAttributes: () => ({}),
      view: { coordsAtPos: () => ({ left: 100, top: 100 }) },
      on: (n: string, fn: () => void) => handlers.set(n, fn),
      off: () => {},
      chain: () => chain,
      commands: { focus: () => {} },
    };
    const host = document.createElement("div");
    document.body.append(host);
    const r = createRoot(host);
    await act(async () => {
      r.render(<SelectionToolbar editor={fake as never} editorDom={null} />);
    });
    await act(async () => {
      handlers.get("selectionUpdate")?.();
    });
    const buttons = Array.from(host.querySelectorAll<HTMLElement>("[data-format]"));
    expect(buttons.map((b) => b.dataset.format)).toEqual(["turn-into", "bold", "italic", "strike", "code", "link", "clear"]);
    click(buttons[1]);
    expect(calls).toContain("toggleBold");
    click(buttons[0]);
    await act(async () => {});
    const turnItems = Array.from(host.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
    expect(document.activeElement).toBe(turnItems.find((i) => i.getAttribute("aria-checked") === "true")!);
    act(() => {
      (document.activeElement as HTMLElement).dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
      );
    });
    expect(turnItems.indexOf(document.activeElement as HTMLElement)).toBe(
      turnItems.indexOf(turnItems.find((i) => i.getAttribute("aria-checked") === "true")!) + 1,
    );
    act(() => {
      (document.activeElement as HTMLElement).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(buttons[0]);
    act(() => r.unmount());
  });

  it("Edit menu Undo and Redo go through the rich and source editor histories", async () => {
    await boot();
    await openClaude();
    const ed = (q(".tiptap") as unknown as {
      editor: { commands: { insertContent: (text: string) => boolean } };
    }).editor;
    act(() => {
      ed.commands.insertContent("XYZ");
    });
    expect(q(".tiptap")!.textContent).toContain("XYZ");
    act(() => {
      listenHandlers.get("menu")?.({ payload: "undo" });
    });
    await tick();
    expect(q(".tiptap")!.textContent).not.toContain("XYZ");
    act(() => {
      listenHandlers.get("menu")?.({ payload: "redo" });
    });
    await tick();
    expect(q(".tiptap")!.textContent).toContain("XYZ");

    click(q("button[data-view='source']"));
    await tick();
    const { EditorView } = await import("@codemirror/view");
    const view = EditorView.findFromDOM(q("[data-source-pane] .cm-editor")!)!;
    act(() => {
      view.dispatch({ changes: { from: 0, insert: "SRC" } });
    });
    expect(q("[data-source-pane] .cm-content")!.textContent).toContain("SRC");
    act(() => {
      listenHandlers.get("menu")?.({ payload: "undo" });
    });
    await tick();
    expect(q("[data-source-pane] .cm-content")!.textContent).not.toContain("SRC");
    act(() => {
      listenHandlers.get("menu")?.({ payload: "redo" });
    });
    await tick();
    expect(q("[data-source-pane] .cm-content")!.textContent).toContain("SRC");
  });

  it("clicking a link in the editor opens it through the opener, never the webview", async () => {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    await boot();
    TEXTS[`${ROOT}/CLAUDE.md`] = `${CLAUDE}\n\n[site](https://example.com/page)\n`;
    await openClaude();
    const link = q<HTMLAnchorElement>('.tiptap a[href="https://example.com/page"]')!;
    expect(link).not.toBeNull();
    const ed = (q(".tiptap") as unknown as {
      editor: {
        view: {
          dom: HTMLElement;
          someProp: (
            name: string,
            f: (handler: (view: unknown, pos: number, event: MouseEvent) => boolean) => boolean,
          ) => boolean;
        };
      };
    }).editor;
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    Object.defineProperty(event, "target", { value: link });
    let handled = false;
    act(() => {
      handled = ed.view.someProp("handleClick", (handler) =>
        handler(ed.view, 1, event),
      );
    });
    await tick();
    expect(handled).toBe(true);
    expect(openUrl).toHaveBeenCalledWith("https://example.com/page");
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
    TEXTS[`${ROOT}/CLAUDE.md`] = CLAUDE;
  });

  it("the slash menu offers every block type", async () => {
    const { slashItems } = await import("./editor/slashItems");
    expect(slashItems.map((i) => i.title)).toEqual(expect.arrayContaining(["Table", "Task list", "Code block", "Heading 1", "Image", "Footnote"]));
  });
});
