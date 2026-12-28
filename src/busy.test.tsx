import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { boot, unmountApp } from "./testing/app";
import { q, qa, text, tick as wait } from "./testing/dom";
import { ROOT } from "./testing/sample";

// T99: the busy spinner in the sidebar, the search box and the editor pane,
// against the whole app with the file system mocked.

/** A path here is not read until `hold`'s release is called. */
const fsMock = vi.hoisted(() => ({ hold: new Map<string, Promise<void>>() }));

vi.mock("@tauri-apps/api/window", async () => (await import("./testing/mocks")).windowMock());
vi.mock("@tauri-apps/api/event", async () => {
  const { eventMock } = await import("./testing/mocks");
  return eventMock();
});
vi.mock("@tauri-apps/api/core", async () => {
  const { coreMock, invoke } = await import("./testing/mocks");
  return coreMock(invoke);
});
vi.mock("@tauri-apps/api/path", async () => (await import("./testing/mocks")).pathMock());
vi.mock("@tauri-apps/plugin-opener", async () => (await import("./testing/mocks")).openerMock());
vi.mock("@tauri-apps/plugin-dialog", async () => (await import("./testing/mocks")).dialogMock());
vi.mock("@tauri-apps/plugin-fs", async () => (await import("./testing/mocks")).pluginFsMock());
// Reads can be held, to keep a note opening.
vi.mock("./lib/fs", async (importOriginal) => {
  const { libFsMock } = await import("./testing/mocks");
  const { TEXTS } = await import("./testing/sample");
  return {
    ...libFsMock(await importOriginal()),
    readNote: vi.fn(async (p: string) => {
      const hold = fsMock.hold.get(p);
      if (hold) await hold;
      return TEXTS[p] ?? "";
    }),
  };
});

const { useStore } = await import("./store/useStore");

const spinners = () => qa(".spinner").length;
const region = (label: string) =>
  qa("[role='status']").find((e) => e.textContent === label);

function hold(path: string) {
  let release = () => {};
  fsMock.hold.set(
    path,
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );
  return () => {
    fsMock.hold.delete(path);
    release();
  };
}

beforeEach(async () => {
  document.body.innerHTML = "";
  fsMock.hold.clear();
  await boot({ rightOpen: false, openingPath: null }, 30);
});
afterEach(unmountApp);

describe("sidebar scan", () => {
  it("shows nothing before 200 ms, then the spinner, and is gone when the scan ends", async () => {
    act(() => useStore.setState({ loading: true }));
    await wait(60);
    expect(region("Scanning")).toBeUndefined();
    expect(spinners()).toBe(0);
    expect(text()).not.toContain("Scanning…");
    await wait(200);
    expect(region("Scanning")).toBeDefined();
    expect(q("nav[aria-busy='true']")).not.toBeNull();
    act(() => useStore.setState({ loading: false }));
    expect(region("Scanning")).toBeUndefined();
    expect(spinners()).toBe(0);
    expect(q("nav[aria-busy='true']")).toBeNull();
  });

  it("a quick scan never flashes", async () => {
    act(() => useStore.setState({ loading: true }));
    await wait(100);
    act(() => useStore.setState({ loading: false }));
    await wait(300);
    expect(spinners()).toBe(0);
  });

  it("is gone when the scan fails", async () => {
    act(() => useStore.setState({ loading: true }));
    await wait(260);
    expect(spinners()).toBe(1);
    act(() => useStore.setState({ loading: false, error: "Could not read the folder" }));
    expect(spinners()).toBe(0);
  });

  it("searching during the scan shows the spinner, not 'no matches'", async () => {
    act(() => useStore.setState({ loading: true }));
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", metaKey: true, bubbles: true }));
    });
    await wait(10);
    const input = q<HTMLInputElement>("input[data-search]")!;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      set.call(input, "zzzzqq");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await wait(260);
    expect(text()).not.toContain("No file or folder named");
    expect(region("Scanning")).toBeDefined();
  });
});

describe("search box", () => {
  it("keeps the search glyph while idle and has its live region ready", async () => {
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", metaKey: true, bubbles: true }));
    });
    await wait(10);
    expect(q("input[data-search]")).not.toBeNull();
    const box = q("input[data-search]")!.parentElement!;
    expect(box.querySelector("[role='status'] svg")).not.toBeNull();
    expect(box.querySelector(".spinner")).toBeNull();
  });
});

describe("opening a note", () => {
  const path = `${ROOT}/README.md`;
  const opening = () => region("Opening");

  it("shows nothing before 200 ms, the spinner after, and clears it on success", async () => {
    const release = hold(path);
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = useStore.getState().openNote(path);
    });
    await wait(60);
    expect(opening()).toBeUndefined();
    await wait(200);
    expect(opening()).toBeDefined();
    expect(spinners()).toBe(1);
    // The sidebar still answers while it spins.
    expect(q("[data-tree-row]")).not.toBeNull();
    release();
    await act(async () => {
      await done;
    });
    await wait(10);
    expect(opening()).toBeUndefined();
    expect(spinners()).toBe(0);
    expect(useStore.getState().activePath).toBe(path);
  });

  it("is gone on error", async () => {
    const fs = await import("./lib/fs");
    const release = hold(path);
    vi.mocked(fs.readNote).mockImplementationOnce(async () => {
      await fsMock.hold.get(path);
      throw new Error("unreadable");
    });
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = useStore.getState().openNote(path);
    });
    await wait(260);
    expect(spinners()).toBe(1);
    release();
    await act(async () => {
      await done;
    });
    expect(spinners()).toBe(0);
  });

  it("covers a folder page too, and clears when another open wins", async () => {
    await act(async () => {
      await useStore.getState().openFolder(`${ROOT}/docs`);
    });
    await wait(10);
    expect(q("[data-folder-page]")).not.toBeNull();
    hold(path);
    act(() => {
      void useStore.getState().openNote(path);
    });
    await wait(260);
    expect(opening()).toBeDefined();
    await act(async () => {
      await useStore.getState().openFolder(ROOT);
    });
    expect(spinners()).toBe(0);
    expect(useStore.getState().folderPage).toBe(ROOT);
  });
});
