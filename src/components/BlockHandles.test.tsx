import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Editor } from "@tiptap/core";
import { BlockHandles } from "./BlockHandles";
import { makeTestEditor } from "../editor/testEditor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let container: HTMLDivElement;
let root: Root;
let editor: Editor | null = null;

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
  document.body.innerHTML = "";
  host = document.createElement("div");
  container = document.createElement("div");
  document.body.append(host, container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  editor?.destroy();
  editor = null;
  host.remove();
});

describe("BlockHandles", () => {
  it("shows the handle for the caret block and opens a keyboard-navigable menu", async () => {
    editor = makeTestEditor("first paragraph\n\nsecond paragraph\n");
    host.append(editor.view.dom);
    const first = editor.view.nodeDOM(0) as HTMLElement;
    first.getBoundingClientRect = () =>
      ({ top: 10, left: 0, width: 300, height: 30, bottom: 40, right: 300 }) as DOMRect;
    await act(async () => {
      root.render(<BlockHandles editor={editor} editorDom={host} />);
    });
    await act(async () => {
      editor!.commands.setTextSelection(5);
    });
    if (!container.querySelector(".block-handle")) {
      await act(async () => {
        editor!.emit("selectionUpdate", { editor: editor!, transaction: editor!.state.tr });
      });
    }
    const handle = container.querySelector<HTMLButtonElement>(".block-handle");
    expect(handle).not.toBeNull();
    act(() => {
      handle!.focus();
      handle!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }),
      );
    });
    await act(async () => {});
    const menu = container.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    const items = Array.from(
      container.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]'),
    );
    expect(items[0].textContent).toContain("Text");
    expect(document.activeElement).toBe(items[0]);
    act(() => {
      items[0].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(items[1]);
    act(() => {
      (document.activeElement as HTMLElement).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    await act(async () => {});
    expect(container.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(handle);
  });
});
