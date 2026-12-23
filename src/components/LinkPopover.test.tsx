import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Editor } from "@tiptap/core";
import { LinkPopover, shortAddress } from "./LinkPopover";
import { SelectionToolbar } from "./SelectionToolbar";
import { makeTestEditor, onDisk } from "../editor/testEditor";
import { toMarkdown } from "../lib/markdown";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let editor: Editor;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  editor.view.dom.remove();
  vi.useRealTimers();
});

async function mount(content = "a [link](other.md) b\n\n```\ncode\n```\n") {
  editor = makeTestEditor(content);
  editor.isFocused = true;
  vi.spyOn(editor.view, "coordsAtPos").mockReturnValue({ left: 10, right: 20, top: 10, bottom: 30 });
  container = document.createElement("div");
  document.body.append(editor.view.dom, container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <>
        <SelectionToolbar editor={editor} editorDom={editor.view.dom} />
        <LinkPopover editor={editor} editorDom={editor.view.dom} />
      </>,
    );
  });
}

const popover = () => container.querySelector("[data-link-popover]");
const toolbar = () => container.querySelector("[data-selection-toolbar]");
const field = () => container.querySelector<HTMLInputElement>('input[aria-label="Link address"]');
const button = (label: string) =>
  container.querySelector<HTMLButtonElement>(`[data-link-popover] [aria-label="${label}"]`)!;
const caret = (from: number, to = from) =>
  act(() => void editor.commands.setTextSelection({ from, to }));
const key = (target: EventTarget, init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => void target.dispatchEvent(event));
  return event;
};
const cmdK = () => key(editor.view.dom, { key: "k", metaKey: true });
const enter = (value: string) => {
  const input = field()!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  key(input, { key: "Enter" });
};
const mouse = (type: string, target: Element) =>
  act(() => void target.dispatchEvent(new MouseEvent(type, { bubbles: true })));
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const IN_LINK = 5;

describe("LinkPopover", () => {
  // useEditor destroys an editor it made if React takes a moment to show it,
  // then makes another. In the built app that took the whole window down.
  it("survives an editor that was destroyed before it was shown", async () => {
    await mount();
    const gone = makeTestEditor("a");
    gone.destroy();
    await act(async () => {
      root.render(
        <>
          <SelectionToolbar editor={gone} editorDom={container} />
          <LinkPopover editor={gone} editorDom={container} />
        </>,
      );
    });
    expect(container.isConnected).toBe(true);
    expect(popover()).toBeNull();
  });

  it("shows for the caret in a link without taking focus, and not outside one", async () => {
    await mount();
    caret(IN_LINK);
    expect(popover()!.textContent).toContain("other.md");
    expect(popover()!.contains(document.activeElement)).toBe(false);
    for (const label of ["Open", "Copy link", "Edit", "Remove"]) expect(button(label)).not.toBeNull();
    caret(1);
    expect(popover()).toBeNull();
  });

  it("hides while typing, on Escape, and while the selection toolbar is open", async () => {
    await mount();
    caret(IN_LINK);
    act(() => void editor.commands.insertContent("z"));
    expect(popover()).toBeNull();
    caret(IN_LINK);
    key(window, { key: "Escape" });
    expect(popover()).toBeNull();
    caret(3, 6);
    expect(toolbar()).not.toBeNull();
    expect(popover()).toBeNull();
    mouse("mouseover", editor.view.dom.querySelector("a")!);
    wait(400);
    expect(popover()).toBeNull();
  });

  it("shows on hover after a delay and stays while the pointer is in it", async () => {
    await mount();
    const link = editor.view.dom.querySelector("a")!;
    mouse("mouseover", link);
    wait(200);
    expect(popover()).toBeNull();
    wait(150);
    expect(popover()).not.toBeNull();
    mouse("mouseout", link);
    mouse("mouseover", popover()!);
    wait(400);
    expect(popover()).not.toBeNull();
    mouse("mouseout", popover()!);
    wait(400);
    expect(popover()).toBeNull();
  });

  it("copies the address and removes the link", async () => {
    await mount();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    caret(IN_LINK);
    await act(async () => button("Copy link").click());
    expect(writeText).toHaveBeenCalledWith("other.md");
    act(() => button("Remove").click());
    expect(toMarkdown(editor)).toBe(onDisk("a link b\n\n```\ncode\n```"));
    expect(popover()).toBeNull();
  });

  it("⌘K in a link edits it; Escape changes nothing and Enter saves", async () => {
    await mount();
    caret(IN_LINK);
    expect(cmdK().defaultPrevented).toBe(true);
    expect(field()!.value).toBe("other.md");
    expect(document.activeElement).toBe(field());
    key(field()!, { key: "Escape" });
    expect(field()).toBeNull();
    act(() => button("Edit").click());
    enter("new.md");
    expect(toMarkdown(editor)).toContain("a [link](new.md) b");
  });

  it("⌘K outside a link inserts the address as linked text", async () => {
    await mount();
    caret(1);
    cmdK();
    enter("https://x.com");
    expect(toMarkdown(editor).startsWith("<https://x.com>a ")).toBe(true);
  });

  it("⌘K over a selection opens the toolbar's field", async () => {
    await mount();
    caret(1, 2);
    cmdK();
    expect(toolbar()!.contains(field())).toBe(true);
    enter("x.md");
    expect(toMarkdown(editor).startsWith("[a](x.md) ")).toBe(true);
  });

  it("⌘K does nothing in a code block", async () => {
    await mount();
    let pos = 0;
    editor.state.doc.descendants((n, p) => void (n.type.name === "codeBlock" && (pos = p + 2)));
    caret(pos);
    cmdK();
    expect(field()).toBeNull();
    caret(pos, pos + 2);
    cmdK();
    expect(field()).toBeNull();
  });

  it("cuts a long address in the middle", async () => {
    await mount();
    const long = `https://example.com/${"a".repeat(60)}/end.html`;
    expect(shortAddress(long)).toHaveLength(44);
    expect(shortAddress(long).endsWith("/end.html")).toBe(true);
  });
});
