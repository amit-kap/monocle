import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CodeBlockLanguage } from "./CodeBlockLanguage";
import { makeTestEditor } from "../editor/testEditor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  host.remove();
});

describe("CodeBlockLanguage", () => {
  it("shows for the code block at the caret and closes its picker from the keyboard", async () => {
    const editor = makeTestEditor("```js\nconst a = 1;\n```\n");
    host = document.createElement("div");
    container = document.createElement("div");
    document.body.append(host, container);
    host.append(editor.view.dom);
    root = createRoot(container);
    await act(async () => {
      root.render(<CodeBlockLanguage editor={editor} editorDom={host} />);
    });
    const label = container.querySelector<HTMLButtonElement>(".code-lang");
    expect(label).not.toBeNull();
    expect(label!.textContent).toBe("JavaScript");
    act(() => {
      label!.focus();
      label!.click();
    });
    await act(async () => {});
    expect(container.querySelector(".code-lang-menu")).not.toBeNull();
    const search = container.querySelector<HTMLInputElement>(".code-lang-search")!;
    expect(document.activeElement).toBe(search);
    act(() => {
      search.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(container.querySelector(".code-lang-menu")).toBeNull();
    expect(document.activeElement).toBe(label);
    editor.destroy();
  });
});
