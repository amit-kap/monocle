import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Editor } from "@tiptap/core";
import { TableControls } from "./TableControls";
import { makeTestEditor } from "../editor/testEditor";
import { toMarkdown } from "../lib/markdown";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let container: HTMLDivElement;
let root: Root;
let editor: Editor | null = null;

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", () => 0);
  document.body.innerHTML = "";
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  editor = null;
  host?.remove();
});

const click = (el: Element) =>
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

async function setup(markdown: string, text: string) {
  editor = makeTestEditor(markdown);
  host = document.createElement("div");
  document.body.append(host);
  host.append(editor.view.dom);
  await act(async () => {
    editor!.view.dom.dispatchEvent(new FocusEvent("focus"));
  });
  await act(async () => {
    root.render(<TableControls editor={editor} />);
  });
  let at = -1;
  editor.state.doc.descendants((n, p) => {
    if (at < 0 && n.isText && n.text?.includes(text)) at = p + n.text.indexOf(text);
  });
  await act(async () => {
    editor!.commands.setTextSelection(at);
  });
  return editor;
}

const action = (label: string) =>
  container.querySelector<HTMLButtonElement>(`[data-table-action="${label}"]`)!;

async function openRowMenu(_current: Editor) {
  const grip = container.querySelector<HTMLButtonElement>('[aria-label="Row options"]')!;
  expect(grip).not.toBeNull();
  await act(async () => {
    grip.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  return grip;
}

describe("table row controls", () => {
  const table = "| a | b |\n| --- | --- |\n| 1 | 2 |\n";

  it("disables Insert above and Delete row on the header row", async () => {
    const ed = await setup(table, "a");
    await openRowMenu(ed);
    expect(action("Insert above").disabled).toBe(true);
    expect(action("Delete row").disabled).toBe(true);
    expect(action("Insert below").disabled).toBe(false);
    expect(toMarkdown(ed)).toContain("| --- | --- |");
  });

  it("keeps the table's delimiter line when adding a row from the menu", async () => {
    const ed = await setup(table, "a");
    await openRowMenu(ed);
    click(action("Insert below"));
    await act(async () => {});
    expect(toMarkdown(ed).trimEnd().split("\n")).toHaveLength(4);
    expect(toMarkdown(ed)).toContain("| --- | --- |");
  });

  it("enables Insert above and Delete row on a body row", async () => {
    const ed = await setup(table, "1");
    await openRowMenu(ed);
    expect(action("Insert above").disabled).toBe(false);
    expect(action("Delete row").disabled).toBe(false);
    click(action("Insert above"));
    await act(async () => {});
    expect(toMarkdown(ed).trimEnd().split("\n")).toHaveLength(4);
    expect(toMarkdown(ed)).toContain("| --- | --- |");
  });

  it("row menu takes focus, arrows move and Escape returns to the grip", async () => {
    const ed = await setup(table, "1");
    const grip = container.querySelector<HTMLButtonElement>('[aria-label="Row options"]')!;
    await act(async () => {
      grip.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const items = Array.from(
      container.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])'),
    );
    expect(items.map((item) => item.textContent)).toEqual([
      "Insert above",
      "Insert below",
      "Delete row",
    ]);
    expect(document.activeElement).toBe(items[0]);
    act(() => {
      items[0].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(items[1]);
    act(() => {
      items[1].dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(container.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(grip);
    expect(ed).not.toBeNull();
  });
});
