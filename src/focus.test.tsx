import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { boot, unmountApp } from "./testing/app";
import { listenHandlers } from "./testing/mocks";
import { ROOT } from "./testing/sample";

// T98: coming back to the window, and the watcher's events, against the whole
// app with the file system mocked.

const watch = vi.hoisted(() => ({ untrusted: (): unknown => [] as string[] }));
const destroy = vi.hoisted(() => vi.fn(async () => {}));
const emit = vi.hoisted(() => vi.fn(async (_name: string, _payload?: unknown) => {}));
const invoke = vi.hoisted(() =>
  vi.fn(async (cmd: string, _args?: unknown): Promise<unknown> => {
    if (cmd === "check_watch") return watch.untrusted();
    return undefined;
  }),
);

vi.mock("@tauri-apps/api/window", async () => (await import("./testing/mocks")).windowMock({ destroy }));
vi.mock("@tauri-apps/api/event", async () => (await import("./testing/mocks")).eventMock({ emit }));
vi.mock("@tauri-apps/api/core", async () => (await import("./testing/mocks")).coreMock(invoke));
vi.mock("@tauri-apps/api/path", async () => (await import("./testing/mocks")).pathMock());
vi.mock("@tauri-apps/plugin-opener", async () => (await import("./testing/mocks")).openerMock());
vi.mock("@tauri-apps/plugin-dialog", async () => (await import("./testing/mocks")).dialogMock());
vi.mock("@tauri-apps/plugin-fs", async () => (await import("./testing/mocks")).pluginFsMock());
// `startWatch` is mocked; the real `checkWatch` goes through the mocked `invoke`.
vi.mock("./lib/fs", async (importOriginal) =>
  (await import("./testing/mocks")).libFsMock(await importOriginal()),
);

const { useStore } = await import("./store/useStore");
const fs = await import("./lib/fs");

let now = Date.now();
async function focus(afterMs = 11_000) {
  now += afterMs;
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await new Promise((r) => setTimeout(r, 30));
  });
}
const scans = () => vi.mocked(fs.readTree).mock.calls.length;
const checks = () => invoke.mock.calls.filter(([cmd]) => cmd === "check_watch").length;

beforeEach(async () => {
  document.body.innerHTML = "";
  watch.untrusted = () => [];
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.mocked(fs.readTree).mockClear();
  invoke.mockClear();
  await boot({ rightOpen: false, openingPath: null }, 30);
});
afterEach(() => {
  unmountApp();
  vi.restoreAllMocks();
});

describe("returning to the window", () => {
  it("scans once at launch, and nothing when every Place is trusted", async () => {
    expect(scans()).toBe(1);
    await focus();
    expect(checks()).toBe(1);
    expect(scans()).toBe(1);
  });

  it("scans the untrusted Place, silently", async () => {
    watch.untrusted = () => [ROOT];
    const seen: boolean[] = [];
    const stop = useStore.subscribe((s) => seen.push(s.loading));
    await focus();
    stop();
    expect(scans()).toBe(2);
    expect(seen.every((loading) => !loading)).toBe(true);
  });

  it("scans everything, as before, when the watcher can't be asked", async () => {
    watch.untrusted = () => {
      throw new Error("not under Tauri");
    };
    await focus();
    expect(scans()).toBe(2);
  });

  it("asks at most every 10 seconds", async () => {
    watch.untrusted = () => [ROOT];
    await focus(3_000);
    expect(checks()).toBe(0);
    expect(scans()).toBe(1);
    await focus(8_000);
    expect(scans()).toBe(2);
    await focus(2_000);
    expect(scans()).toBe(2);
  });
});

describe("the watcher's events", () => {
  it("lost events scan the Place at once, without waiting for focus", async () => {
    await act(async () => {
      listenHandlers.get("fs-rescan")!({ payload: [ROOT] });
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(scans()).toBe(2);
  });

  it("a temporary file renamed away causes no scan; a folder the tree holds does", async () => {
    await act(async () => {
      listenHandlers.get("fs-gone")!({ payload: [`${ROOT}/x.json.tmp.123`] });
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(scans()).toBe(1);
    await act(async () => {
      listenHandlers.get("fs-gone")!({ payload: [`${ROOT}/pipeline`] });
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(scans()).toBe(2);
  });
});

describe("the Quit item", () => {
  it("closes the window with Settings open, when other items do nothing", async () => {
    destroy.mockClear();
    act(() => useStore.getState().openSettings());
    await act(async () => {
      listenHandlers.get("menu")!({ payload: "quit" });
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("answers a quit that macOS started, with Settings open too", async () => {
    destroy.mockClear();
    act(() => useStore.getState().openSettings());
    await act(async () => {
      listenHandlers.get("menu")!({ payload: "terminate" });
      await new Promise((r) => setTimeout(r, 30));
    });
    const told = emit.mock.calls.filter(([name]) => name === "terminate-state");
    expect(told.map(([, state]) => state)).toEqual(["heard", "go"]);
    expect(destroy).not.toHaveBeenCalled();
  });
});
