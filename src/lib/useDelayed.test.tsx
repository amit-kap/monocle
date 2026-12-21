import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useDelayed } from "./useDelayed";
import { BusyStatus } from "../components/Spinner";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

function Probe({ active }: { active: boolean }) {
  return <i data-shown={String(useDelayed(active))} />;
}
const shown = () => container.querySelector("i")!.dataset.shown;
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe("useDelayed", () => {
  it("is false until active has held for 200 ms, then true", () => {
    act(() => root.render(<Probe active />));
    expect(shown()).toBe("false");
    advance(199);
    expect(shown()).toBe("false");
    advance(1);
    expect(shown()).toBe("true");
  });

  it("is false at once when active ends, and a short wait never shows", () => {
    act(() => root.render(<Probe active />));
    advance(150);
    act(() => root.render(<Probe active={false} />));
    advance(500);
    expect(shown()).toBe("false");
    act(() => root.render(<Probe active />));
    advance(200);
    expect(shown()).toBe("true");
    act(() => root.render(<Probe active={false} />));
    expect(shown()).toBe("false");
  });

  it("restarts the wait when it begins again", () => {
    act(() => root.render(<Probe active />));
    advance(150);
    act(() => root.render(<Probe active={false} />));
    act(() => root.render(<Probe active />));
    advance(150);
    expect(shown()).toBe("false");
    advance(50);
    expect(shown()).toBe("true");
  });

  it("clears its timer on unmount", () => {
    act(() => root.render(<Probe active />));
    expect(vi.getTimerCount()).toBe(1);
    act(() => root.unmount());
    expect(vi.getTimerCount()).toBe(0);
    root = createRoot(container);
  });
});

describe("BusyStatus", () => {
  const status = () => container.querySelector<HTMLElement>("[role='status']");

  it("keeps an empty live region, then holds a labelled, hidden-icon spinner", () => {
    act(() => root.render(<BusyStatus active label="Opening" />));
    expect(status()).not.toBeNull();
    expect(status()!.textContent).toBe("");
    expect(container.querySelector(".spinner")).toBeNull();
    advance(200);
    expect(status()!.textContent).toBe("Opening");
    const icon = container.querySelector(".spinner")!;
    expect(icon.getAttribute("aria-hidden")).toBe("true");
    expect(status()!.className).not.toContain("accent");
    expect(icon.getAttribute("class")).not.toContain("accent");
  });

  it("empties again when the wait ends, keeping the same region", () => {
    act(() => root.render(<BusyStatus active label="Scanning" />));
    const region = status();
    advance(200);
    act(() => root.render(<BusyStatus active={false} label="Scanning" />));
    expect(status()).toBe(region);
    expect(region!.textContent).toBe("");
  });

  it("shows what is idle while not busy", () => {
    act(() => root.render(<BusyStatus active label="Searching" idle={<b>glyph</b>} />));
    expect(container.querySelector("b")).not.toBeNull();
    advance(200);
    expect(container.querySelector("b")).toBeNull();
  });
});
