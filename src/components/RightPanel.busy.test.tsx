import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "../store/useStore";
import { RightPanel } from "./RightPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Reads of the other notes wait here until a test lets them go.
const files = vi.hoisted(() => ({
  text: {} as Record<string, string>,
  held: true,
  fail: false,
  waiting: [] as (() => void)[],
}));
vi.mock("../lib/fs", async (original) => ({
  ...(await original<typeof import("../lib/fs")>()),
  readNote: async (path: string) => {
    if (files.held) await new Promise<void>((resolve) => files.waiting.push(resolve));
    if (files.fail) throw new Error("unreadable");
    return files.text[path] ?? "";
  },
  pathExists: async () => false,
}));

let container: HTMLDivElement;
let root: Root;
const paths = ["/p/a.md", "/p/b.md"];

const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const status = () => container.querySelector<HTMLElement>("[role='status']");
const release = () =>
  act(async () => {
    files.held = false;
    for (const go of files.waiting.splice(0)) go();
    await new Promise((r) => setTimeout(r, 30));
  });

beforeEach(() => {
  files.held = true;
  files.fail = false;
  files.waiting.length = 0;
  files.text = { "/p/a.md": "# A\n", "/p/b.md": "See [a](a.md).\n" };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  useStore.setState({
    notes: paths.map((path) => ({ path, name: path.slice(3) })) as never,
    fileRevs: {},
    activePath: "/p/a.md",
    liveText: "# A\n",
    rightOpen: true,
    rightSections: { outline: false, changes: false, context: true },
  });
});
afterEach(() => {
  files.held = false;
  for (const go of files.waiting.splice(0)) go();
  act(() => root.unmount());
  container.remove();
});

describe("Context section while the index builds", () => {
  it("shows nothing before 200 ms, never claiming there are no links", async () => {
    act(() => root.render(<RightPanel />));
    await wait(60);
    expect(status()).not.toBeNull();
    expect(status()!.textContent).toBe("");
    expect(container.querySelector(".spinner")).toBeNull();
    expect(container.textContent).not.toContain("No other file links here.");
    expect(container.textContent).not.toContain("SEARCHING");
  });

  it("shows the spinner after 200 ms, and gone on success with the links", async () => {
    act(() => root.render(<RightPanel />));
    await wait(260);
    expect(status()!.textContent).toBe("Searching");
    expect(container.querySelector(".spinner")).not.toBeNull();
    expect(container.querySelector("[aria-busy='true']")).not.toBeNull();
    expect(container.textContent).not.toContain("No other file links here.");
    await release();
    expect(status()!.textContent).toBe("");
    expect(container.querySelector(".spinner")).toBeNull();
    expect(container.querySelector("[aria-busy='true']")).toBeNull();
    expect([...container.querySelectorAll("[data-context-backlink]")].map((e) => e.textContent)).toEqual([
      "b.md",
    ]);
  });

  it("is gone on error, and then says no links", async () => {
    act(() => root.render(<RightPanel />));
    await wait(260);
    expect(container.querySelector(".spinner")).not.toBeNull();
    files.fail = true;
    await release();
    expect(container.querySelector(".spinner")).toBeNull();
    expect(container.textContent).toContain("No other file links here.");
  });

  it("is gone when the panel is hidden", async () => {
    act(() => root.render(<RightPanel />));
    await wait(260);
    expect(container.querySelector(".spinner")).not.toBeNull();
    act(() => useStore.setState({ rightOpen: false }));
    expect(container.querySelector(".spinner")).toBeNull();
  });

  it("does not flicker when one saved note is read again", async () => {
    files.held = false;
    act(() => root.render(<RightPanel />));
    await wait(60);
    expect(container.querySelector(".spinner")).toBeNull();
    files.held = true;
    act(() => useStore.setState({ fileRevs: { "/p/b.md": 1 } }));
    await wait(100);
    expect(container.querySelector(".spinner")).toBeNull();
    await release();
    await wait(260);
    expect(container.querySelector(".spinner")).toBeNull();
  });
});
