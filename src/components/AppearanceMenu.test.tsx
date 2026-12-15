import { beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppearanceControls } from "./AppearanceMenu";
import { useStore } from "../store/useStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function render() {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<AppearanceControls />));
}

describe("AppearanceControls", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
    useStore.setState({ activePath: null, tint: "bone", contentWidth: 860 });
  });

  it("keeps theme live but disables the page settings with no note open", () => {
    render();
    const themed = [...container.querySelectorAll<HTMLButtonElement>(".theme-switch button")];
    expect(themed.every((b) => !b.disabled)).toBe(true);
    const chips = [...container.querySelectorAll<HTMLButtonElement>(".tint-chip")];
    expect(chips.every((c) => c.disabled)).toBe(true);
    expect(container.querySelector<HTMLInputElement>(".width-input")!.disabled).toBe(true);
  });

  it("enables the page settings once a note is open", () => {
    useStore.setState({ activePath: "/notes/A.md" });
    render();
    const chips = [...container.querySelectorAll<HTMLButtonElement>(".tint-chip")];
    expect(chips.every((c) => !c.disabled)).toBe(true);
    expect(container.querySelector<HTMLInputElement>(".width-input")!.disabled).toBe(false);
  });
});
