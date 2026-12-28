import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { boot, openClaude, unmountApp } from "./testing/app";
import { click, key, q, qa, text, tick } from "./testing/dom";

// Plan conformance (brief-gap-plan.md), run against the whole app with the file
// system mocked: the decisions kept, and the shell.

vi.mock("@tauri-apps/api/window", async () => (await import("./testing/mocks")).windowMock());
vi.mock("@tauri-apps/api/event", async () => {
  const { eventMock, emit } = await import("./testing/mocks");
  return eventMock({ emit });
});
vi.mock("@tauri-apps/api/core", async () => {
  const { coreMock, invoke } = await import("./testing/mocks");
  return coreMock(invoke);
});
vi.mock("@tauri-apps/api/path", async () => (await import("./testing/mocks")).pathMock());
vi.mock("@tauri-apps/plugin-opener", async () => (await import("./testing/mocks")).openerMock());
vi.mock("@tauri-apps/plugin-dialog", async () => (await import("./testing/mocks")).dialogMock());
vi.mock("@tauri-apps/plugin-fs", async () => (await import("./testing/mocks")).pluginFsMock());
vi.mock("./lib/fs", async (importOriginal) =>
  (await import("./testing/mocks")).libFsMock(await importOriginal()),
);

const { useStore } = await import("./store/useStore");
const { askModal } = await import("./store/useModalPrompt");

beforeEach(() => {
  document.body.innerHTML = "";
});
afterEach(unmountApp);

describe("G0 decisions are honoured", () => {
  it("keeps the current search (⌘P, a filter in the sidebar), not a ⌘K overlay", async () => {
    await boot();
    expect(text()).not.toContain("⌘K");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", metaKey: true, bubbles: true }));
    });
    await tick();
    const input = q<HTMLInputElement>("input[placeholder='Search']");
    expect(input).not.toBeNull();
  });

  it("has no appearance button in the top bar: appearance lives in Settings", async () => {
    await boot();
    expect(q("button[aria-label='Appearance']")).toBeNull();
    act(() => useStore.getState().openSettings());
    await tick();
    click(q("[data-settings-section='appearance']"));
    await tick();
    expect(q("[data-appearance-section]")).not.toBeNull();
    expect(text()).toContain("Theme");
    expect(text()).toContain("Page tint");
    expect(text()).toContain("Page width");
  });
  it("Settings focuses in, traps Tab, turns shortcuts off and restores focus on Esc", async () => {
    await boot();
    await openClaude();
    const opener = q<HTMLButtonElement>("[data-section='outline']")!;
    const tabsBefore = useStore.getState().tabs.length;
    act(() => {
      opener.focus();
      useStore.getState().openSettings();
    });
    await tick();
    const dialog = q<HTMLElement>("[data-settings]")!;
    expect(dialog.contains(document.activeElement)).toBe(true);
    const items = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    );
    expect(items.length).toBeGreaterThan(1);
    act(() => {
      items[items.length - 1].focus();
      items[items.length - 1].dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(items[0]);
    act(() => {
      items[0].focus();
      items[0].dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(items[items.length - 1]);

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "n", metaKey: true, bubbles: true, cancelable: true }),
      );
    });
    await tick(20);
    expect(useStore.getState().tabs.length).toBe(tabsBefore);

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    await tick();
    expect(useStore.getState().settingsOpen).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it("Escape closes only the top stacked dialog", async () => {
    await boot();
    await openClaude();
    const opener = q<HTMLButtonElement>("[data-section='outline']")!;
    act(() => {
      opener.focus();
      useStore.getState().openSettings();
    });
    await tick();
    let answer = "";
    act(() => {
      void askModal({
        title: "Test prompt",
        body: "Body",
        actions: [{ value: "ok", label: "OK", tone: "primary" }],
      }).then((value) => {
        answer = value;
      });
    });
    await tick();
    expect(q("[data-settings]")).not.toBeNull();
    const prompt = q<HTMLElement>(".modal-card")!;
    expect(prompt.contains(document.activeElement)).toBe(true);
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    await tick();
    expect(answer).toBe("dismiss");
    expect(q(".modal-card")).toBeNull();
    expect(useStore.getState().settingsOpen).toBe(true);
    expect(q("[data-settings]")).not.toBeNull();
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    await tick();
    expect(useStore.getState().settingsOpen).toBe(false);
    expect(document.activeElement).toBe(opener);
  });
});

describe("G1 shell", () => {
  it("has a sidebar, a note column with a top bar and status bar, and a right panel", async () => {
    await boot();
    expect(qa("aside")).toHaveLength(2);
    expect(q("[data-tab-strip]")).not.toBeNull();
    expect(q("[data-path-bar]")).not.toBeNull();
    expect(q("footer")).not.toBeNull();
    expect(q("aside[aria-label='Inspector']")).not.toBeNull();
  });

  it("⌘\\ toggles the sidebar and ⌥⌘\\ the right panel, and each toggle moves to the top bar", async () => {
    await boot();
    key({ code: "Backslash", metaKey: true });
    expect(useStore.getState().leftOpen).toBe(false);
    expect(q("button[aria-label='Show sidebar']")).not.toBeNull();
    key({ code: "Backslash", metaKey: true, altKey: true });
    expect(useStore.getState().rightOpen).toBe(false);
    expect(q("button[aria-label='Show panel']")).not.toBeNull();
    key({ code: "Backslash", metaKey: true });
    key({ code: "Backslash", metaKey: true, altKey: true });
    expect(useStore.getState().leftOpen && useStore.getState().rightOpen).toBe(true);
  });

  it("⌘P opens a hidden sidebar and focuses search", async () => {
    await boot();
    await openClaude();
    key({ code: "Backslash", metaKey: true });
    expect(useStore.getState().leftOpen).toBe(false);
    key({ key: "p", metaKey: true });
    await tick();
    expect(useStore.getState().leftOpen).toBe(true);
    const search = q<HTMLInputElement>("input[data-search]")!;
    expect(search).not.toBeNull();
    expect(document.activeElement).toBe(search);
  });

  it("at 720px with both panes at max, the editor and top bar stay usable", async () => {
    const original = window.innerWidth;
    try {
      await boot();
      act(() => {
        Object.defineProperty(window, "innerWidth", {
          value: 720,
          configurable: true,
          writable: true,
        });
        useStore.setState({ sidebarWidth: 440, rightWidth: 460 });
        window.dispatchEvent(new Event("resize"));
      });
      await tick();
      const rightAside = q<HTMLElement>('aside[aria-label="Inspector"]')!;
      const leftAside = qa<HTMLElement>("aside").find((a) => a !== rightAside)!;
      const leftWidth = parseFloat(leftAside.style.width);
      const rightWidth = parseFloat(rightAside.style.width);
      expect(leftWidth).toBe(200);
      expect(rightWidth).toBe(220);
      expect(720 - leftWidth - rightWidth).toBeGreaterThanOrEqual(300);
      expect(q("[data-tight-topbar]")).not.toBeNull();
      expect(qa("button[data-view]")).toHaveLength(3);
      expect(q("[data-copy-button]")).not.toBeNull();
    } finally {
      act(() => {
        Object.defineProperty(window, "innerWidth", {
          value: original,
          configurable: true,
          writable: true,
        });
        window.dispatchEvent(new Event("resize"));
      });
    }
  });

  it("both tab strips are keyboard operable with roving focus and reachable close buttons", async () => {
    await boot();
    await openClaude();
    click(q("[data-new-tab]"));
    await tick(30);
    const topTabs = qa<HTMLElement>('[data-tab-strip] [role="tab"]');
    expect(topTabs).toHaveLength(2);
    expect(topTabs.map((tab) => tab.getAttribute("aria-controls"))).toEqual([
      "note-panel",
      "note-panel",
    ]);
    expect(document.getElementById("note-panel")).not.toBeNull();
    const activeIndex = useStore.getState().tabs.findIndex(
      (tab) => tab.id === useStore.getState().activeTab,
    );
    expect(topTabs[activeIndex].tabIndex).toBe(0);
    expect(topTabs[1 - activeIndex].tabIndex).toBe(-1);
    act(() => {
      topTabs[activeIndex].focus();
      topTabs[activeIndex].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
      );
    });
    await tick(30);
    const afterTop = qa<HTMLElement>('[data-tab-strip] [role="tab"]');
    expect(afterTop[(activeIndex + 1) % 2].tabIndex).toBe(0);
    expect(afterTop[(activeIndex + 1) % 2].getAttribute("aria-selected")).toBe("true");
    const closeButtons = qa<HTMLButtonElement>("[data-tab-strip] [data-tab-close]");
    expect(closeButtons).toHaveLength(2);
    for (const button of closeButtons) {
      expect(button.className).not.toContain("invisible");
      act(() => button.focus());
      expect(document.activeElement).toBe(button);
    }

    const headers = qa<HTMLButtonElement>('aside[aria-label="Inspector"] h2 > button');
    expect(headers.map((button) => button.getAttribute("aria-controls"))).toEqual([
      "right-section-outline",
      "right-section-changes",
      "right-section-context",
    ]);
    for (const button of headers) {
      const region = document.getElementById(button.getAttribute("aria-controls")!)!;
      expect(region.getAttribute("role")).toBe("region");
      expect(region.getAttribute("aria-labelledby")).toBe(button.id);
      // Every header is in the tab order; there is no roving tabindex.
      expect(button.tabIndex).toBe(0);
    }
    expect(headers.map((button) => button.getAttribute("aria-expanded"))).toEqual([
      "true",
      "true",
      "false",
    ]);
  });

  it("the right panel stacks Outline, Changes and Context sections, with no tabs", async () => {
    await boot();
    expect(qa("aside[aria-label='Inspector'] h2 > button").map((t) => t.textContent)).toEqual([
      "Outline",
      "Changes",
      "Context",
    ]);
    expect(qa("aside[aria-label='Inspector'] :is([role='tab'], [role='tablist'])")).toEqual([]);
  });

  it("each section opens and closes on its own, and all may be open or closed", async () => {
    await boot();
    await openClaude();
    const expanded = () =>
      qa("[data-section]").map((b) => b.getAttribute("aria-expanded") === "true");
    click(q("[data-section='context']"));
    expect(expanded()).toEqual([true, true, true]);
    click(q("[data-section='changes']"));
    expect(expanded()).toEqual([true, false, true]);
    expect(document.getElementById("right-section-changes")!.hidden).toBe(true);
    expect(document.getElementById("right-section-changes")!.childElementCount).toBe(0);
    click(q("[data-section='outline']"));
    click(q("[data-section='context']"));
    expect(expanded()).toEqual([false, false, false]);
    expect(JSON.parse(localStorage.getItem("monocle:rightSections")!)).toEqual({
      outline: false,
      changes: false,
      context: false,
    });
  });

  it("section headers are native buttons that Enter and Space are left to press", async () => {
    await boot();
    await openClaude();
    const header = q<HTMLButtonElement>("[data-section='context']")!;
    expect(header.tagName).toBe("BUTTON");
    expect(header.type).toBe("button");
    act(() => header.focus());
    expect(document.activeElement).toBe(header);
    for (const [key, open] of [["Enter", "true"], [" ", "false"]]) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      act(() => {
        header.dispatchEvent(event);
      });
      // jsdom does not press a button for a key; a browser does unless the
      // keydown was cancelled, so check that and then press it.
      expect(event.defaultPrevented).toBe(false);
      click(header);
      expect(header.getAttribute("aria-expanded")).toBe(open);
      expect(document.activeElement).toBe(header);
    }
  });

  it("revealing a section opens the panel and shows it from its top without closing others", async () => {
    await boot({
      rightOpen: false,
      rightSections: { outline: true, changes: false, context: true },
    });
    const body = document.getElementById("right-section-changes")!;
    body.scrollTop = 70;
    act(() => useStore.getState().revealSection("changes"));
    await tick();
    expect(useStore.getState().rightOpen).toBe(true);
    expect(useStore.getState().rightSections).toEqual({
      outline: true,
      changes: true,
      context: true,
    });
    expect(body.hidden).toBe(false);
    expect(body.scrollTop).toBe(0);
  });
});
