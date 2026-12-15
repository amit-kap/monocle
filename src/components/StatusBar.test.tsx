import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "../store/useStore";
import { StatusBar } from "./StatusBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const summary = vi.hoisted(() => vi.fn(() => "1 line added, 1 line removed"));
vi.mock("./RightPanel", () => ({ changeSummary: summary }));

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("StatusBar change notice", () => {
  it("does not re-diff the notice on every keystroke", () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const notice = { before: "a\n", after: "b\n", at: Date.now() };
    act(() => {
      useStore.setState({
        activePath: "/p/a.md",
        changes: { "/p/a.md": notice },
        liveText: "a\n",
        status: "idle",
      });
      root.render(<StatusBar />);
    });
    expect(summary).toHaveBeenCalledTimes(1);
    expect(container.querySelector("[data-change-notice]")?.textContent).toContain(
      "1 line added, 1 line removed",
    );
    act(() => {
      useStore.setState({ liveText: "a\nsecond keystroke" });
    });
    act(() => {
      useStore.setState({ liveText: "a\nthird keystroke" });
    });
    expect(summary).toHaveBeenCalledTimes(1);
  });
});
