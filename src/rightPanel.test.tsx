import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { boot, openClaude, openSection, unmountApp } from "./testing/app";
import { click, q, qa, text, tick } from "./testing/dom";
import { CLAUDE, ROOT, TEXTS } from "./testing/sample";

// Plan conformance (brief-gap-plan.md), run against the whole app with the file
// system mocked: tokens and the right panel.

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

beforeEach(() => {
  document.body.innerHTML = "";
});
afterEach(unmountApp);

describe("G5 tokens and the right panel", () => {
  it("announces failures, makes git warnings focusable and names hunk buttons by line", async () => {
    await boot();
    await openClaude();
    act(() => useStore.getState().setError("Couldn't save the note."));
    const toast = q<HTMLElement>('[role="alert"]')!;
    expect(toast).not.toBeNull();
    expect(toast.getAttribute("aria-label")).toBe("Couldn't save the note.");
    click(toast);
    expect(useStore.getState().error).toBeNull();

    act(() => {
      useStore.setState({
        gitWarning: { kind: "action", text: "Git couldn't commit: index.lock exists." },
      });
    });
    const warning = q<HTMLElement>("[data-git-warning]")!;
    expect(warning.tabIndex).toBe(0);
    act(() => warning.focus());
    expect(document.activeElement).toBe(warning);

    TEXTS[`${ROOT}/CLAUDE.md`] = CLAUDE.replace("Run tests.", "Run all tests.");
    await act(async () => {
      await useStore.getState().handleFsChange([`${ROOT}/CLAUDE.md`]);
    });
    openSection("changes");
    await tick(30);
    expect(q("[data-keep-hunk]")!.getAttribute("aria-label")).toMatch(/Keep.*line \d+/);
    expect(q("[data-revert-hunk]")!.getAttribute("aria-label")).toMatch(/Revert.*line \d+/);
    TEXTS[`${ROOT}/CLAUDE.md`] = CLAUDE;
  });

  it("the status bar shows the save state and the file type on the right", async () => {
    await boot();
    await openClaude();
    expect(q("[data-slot='right']")!.textContent).toContain("Markdown");
    act(() => useStore.setState({ status: "saved" }));
    expect(q("[data-slot='right']")!.textContent).toBe("SavedMarkdown");
    act(() => useStore.setState({ status: "saving" }));
    expect(q("[data-slot='right']")!.textContent).toContain("Saving…");
  });

  it("the status bar shows tokens (characters / 3.5) and words", async () => {
    await boot();
    await openClaude();
    const tokens = q("[data-tokens]")!.textContent!;
    expect(tokens).toBe(`≈ ${Math.round(CLAUDE.length / 3.5).toLocaleString("en-US")} tokens`);
    expect(q("[data-words]")!.textContent).toMatch(/\d+ words/);
  });

  it("the Outline lists headings with tokens and the Checks name their sections", async () => {
    await boot();
    await openClaude();
    await tick(400);
    const items = qa("[data-outline-item]");
    expect(items.map((i) => i.querySelector("span")?.textContent)).toEqual([
      "Agent guide",
      "Build and run",
      "Testing rules",
    ]);
    expect(items.every((i) => /\d/.test(i.querySelector("em")?.textContent ?? ""))).toBe(true);
    const checks = qa("[data-check]").map((c) => c.textContent);
    expect(checks).toContain("Broken link to docs/setup.mdAgent guide");
    expect(checks).toContain("Image has no alt textBuild and run");
    expect(checks.some((c) => c.includes("architecture"))).toBe(false);
  });

  it("clicking an outline entry asks the editor to scroll to the heading", async () => {
    await boot();
    await openClaude();
    await tick(50);
    const before = useStore.getState().headingRequest.n;
    click(qa("[data-outline-item]")[1]);
    expect(useStore.getState().headingRequest.n).toBe(before + 1);
    expect(useStore.getState().headingRequest.index).toBe(1);
  });

  it("Outline and Context render a note with % and %zz in link targets", async () => {
    await boot();
    await openClaude();
    const original = TEXTS[`${ROOT}/CLAUDE.md`];
    TEXTS[`${ROOT}/CLAUDE.md`] = original + "\n\nSee [x](100%.md) and [y](%zz.md).\n";
    await act(async () => {
      await useStore.getState().handleFsChange([`${ROOT}/CLAUDE.md`]);
    });
    await tick(30);
    openSection("outline");
    await tick();
    expect(qa("[data-outline-item]").length).toBeGreaterThan(0);
    openSection("context");
    await tick();
    expect(q("[data-context-linked]") ?? q("[data-context-total]")).not.toBeNull();
    TEXTS[`${ROOT}/CLAUDE.md`] = original;
  });

  it("switching notes clears the Context section's old links and backlinks", async () => {
    await boot();
    await openClaude();
    openSection("context");
    await tick(80);
    expect(qa("[data-context-linked]").map((e) => e.textContent)).toEqual([
      expect.stringContaining("architecture.md"),
    ]);
    await act(async () => {
      await useStore.getState().openNote(`${ROOT}/README.md`);
    });
    await tick(30);
    expect(qa("[data-context-linked]").map((e) => e.textContent)).toEqual([
      expect.stringContaining("CLAUDE.md"),
    ]);
    expect(qa("[data-context-backlink]")).toEqual([]);
    expect(text()).toContain("No other file links here.");
  });

  it("Context backlinks include notes past the 400th", async () => {
    await boot();
    await openClaude();
    openSection("context");
    await tick(60);
    const many = Array.from({ length: 405 }, (_, i) => ({
      name: `n${i}.md`,
      path: `${ROOT}/n${i}.md`,
    }));
    const late = `${ROOT}/zlate.md`;
    TEXTS[late] = "See [guide](CLAUDE.md).\n";
    act(() => {
      useStore.setState({ notes: [...many, { name: "zlate.md", path: late }] });
    });
    await tick(120);
    expect(qa("[data-context-backlink]").map((e) => e.textContent)).toContain("zlate.md");
    delete TEXTS[late];
  });

  it("Context notes are not re-read on a rescan without file changes", async () => {
    const fs = await import("./lib/fs");
    await boot();
    await openClaude();
    openSection("context");
    await tick(80);
    const reads = vi.mocked(fs.readNote);
    reads.mockClear();
    await act(async () => {
      await useStore.getState().refreshDirs([ROOT]);
    });
    await tick(50);
    expect(reads).not.toHaveBeenCalled();
  });

  it("the Context section shows this file, linked files, the total, backlinks and the path", async () => {
    await boot();
    await openClaude();
    openSection("context");
    await tick(80);
    expect(q("[data-context-own]")).not.toBeNull();
    expect(qa("[data-context-linked]").map((e) => e.textContent)).toEqual([
      expect.stringContaining("architecture.md"),
    ]);
    const own = Math.round(CLAUDE.length / 3.5);
    const linked = Math.round(TEXTS[`${ROOT}/docs/architecture.md`].length / 3.5);
    expect(q("[data-context-total]")!.textContent).toBe(`≈ ${(own + linked).toLocaleString("en-US")}`);
    expect(qa("[data-context-backlink]").map((e) => e.textContent)).toEqual(["README.md"]);
    expect(text()).toContain(`${ROOT}/CLAUDE.md`);
  });
});
