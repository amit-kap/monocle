import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PropertiesBlock } from "./PropertiesBlock";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHIFT = "---\ntitle: Shift\nyear: 2025\n---\n";
const VERITI = "---\ntitle: Veriti\nyear: 2024\n---\n";

let container: HTMLDivElement;
let root: Root;

function render(frontmatter: string, onChange: (next: string) => void) {
  act(() => root.render(<PropertiesBlock frontmatter={frontmatter} onChange={onChange} />));
}

function input(key: string): HTMLInputElement {
  return container.querySelector<HTMLInputElement>(`input[aria-label='${key}']`)!;
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("PropertiesBlock", () => {
  it("shows the new note's values when the header layout is the same", () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const onChange = vi.fn();

    render(SHIFT, onChange);
    expect(input("title").value).toBe("Shift");

    render(VERITI, onChange);
    expect(input("title").value).toBe("Veriti");
    expect(input("year").value).toBe("2024");

    // Leaving a field untouched must not write the previous note's value back.
    act(() => {
      input("title").focus();
      input("title").blur();
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("gives an empty list a click target and edits it", () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const onChange = vi.fn();

    render("---\ntags: []\n---\n", onChange);
    const field = input("tags");
    expect(field.value).toBe("[]");
    act(() => {
      field.focus();
      field.value = "[a]";
      field.blur();
    });
    expect(onChange).toHaveBeenCalledWith("---\ntags: [a]\n---\n");
  });

  it("renders duplicate tags without a key warning", () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const errors: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(" "));
    });

    render("---\ntags: [a, a]\n---\n", vi.fn());
    const chips = [...container.querySelectorAll("[data-prop-tags] span")].map((s) => s.textContent);
    expect(chips).toEqual(["a", "a"]);
    expect(errors).toEqual([]);
    spy.mockRestore();
  });
});
