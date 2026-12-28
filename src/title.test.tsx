import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import type { Editor } from "@tiptap/react";
import { get, mountApp, resetStore, unmountApp } from "./testing/app";
import { wait } from "./testing/dom";
import { closeWindow, quit, win } from "./testing/quit";
import type { TreeNode } from "./types";

// T134: a title still being typed is applied before the app quits or the window
// closes, against the whole app with the file system mocked.

const ROOT = "/Users/me/Notes";
const A = `${ROOT}/A.md`;
const B = `${ROOT}/B.md`;

const disk = vi.hoisted(() => ({
  files: new Map<string, string>(),
  renames: [] as [string, string][],
  refuse: false,
  /** Holds the next rename until it is resolved. */
  gate: null as Promise<void> | null,
}));

vi.mock("@tauri-apps/api/window", async () => (await import("./testing/quit")).closingWindowMock());
vi.mock("@tauri-apps/api/event", async () => (await import("./testing/mocks")).eventMock());
vi.mock("@tauri-apps/api/core", async () =>
  (await import("./testing/mocks")).coreMock(
    vi.fn(async (cmd: string) => (cmd === "check_watch" ? [] : undefined)),
  ),
);
vi.mock("@tauri-apps/api/path", async () => (await import("./testing/mocks")).pathMock());
vi.mock("@tauri-apps/plugin-opener", async () => (await import("./testing/mocks")).openerMock());
vi.mock("@tauri-apps/plugin-dialog", async () => (await import("./testing/mocks")).dialogMock());
vi.mock("@tauri-apps/plugin-fs", async () =>
  (await import("./testing/mocks")).pluginFsMock(async (p) => disk.files.has(p)),
);
vi.mock("./lib/fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/fs")>();
  return {
    ...actual,
    readTree: vi.fn(async () =>
      [...disk.files.keys()].map(
        (path): TreeNode => ({ name: path.slice(ROOT.length + 1), path, kind: "file", size: 1 }),
      ),
    ),
    readNote: vi.fn(async (p: string) => {
      const text = disk.files.get(p);
      if (text === undefined) throw new Error("No such file");
      return text;
    }),
    writeNote: vi.fn(async (p: string, c: string) => {
      disk.files.set(p, c);
    }),
    renameNoteFile: vi.fn(async (p: string, name: string) => {
      const gate = disk.gate;
      disk.gate = null;
      if (gate) await gate;
      const text = disk.files.get(p);
      if (disk.refuse || text === undefined) throw new Error("Not permitted");
      const to = `${ROOT}/${name}.md`;
      disk.files.delete(p);
      disk.files.set(to, text);
      disk.renames.push([p, to]);
      return to;
    }),
    pathExists: vi.fn(async (p: string) => disk.files.has(p)),
    startWatch: vi.fn(async () => {}),
  };
});

const { answerModal, useModalPrompt } = await import("./store/useModalPrompt");
const fs = await import("./lib/fs");

const field = () => document.querySelector<HTMLTextAreaElement>("textarea.doc-title")!;
/** Types into the title and leaves the caret there. */
function typeTitle(name: string) {
  act(() => {
    field().focus();
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    set.call(field(), name);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
/** Types at the end of the body; autosave has not run yet. */
function typeBody(text: string) {
  const body = document.querySelector(".ProseMirror") as HTMLElement & { editor: Editor };
  act(() => {
    body.editor.commands.insertContentAt(body.editor.state.doc.content.size - 1, text);
  });
  expect(get().status).toBe("dirty");
}

beforeEach(async () => {
  document.body.innerHTML = "";
  disk.files = new Map([[A, "one\n"]]);
  disk.renames = [];
  disk.refuse = false;
  disk.gate = null;
  win.destroy.mockClear();
  win.close = null;
  vi.mocked(fs.writeNote).mockClear();
  vi.mocked(fs.renameNoteFile).mockClear();
  resetStore(ROOT, { titleDraft: null, openingPath: null });
  await mountApp(30);
  await act(async () => {
    await get().openNote(A);
  });
  await wait();
});
afterEach(unmountApp);

describe("a title still being typed", () => {
  it("is applied when the app quits", async () => {
    typeTitle("B");
    await quit();
    expect(disk.files.get(B)).toBe("one\n");
    expect(disk.files.has(A)).toBe(false);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it("is applied when the window closes, with the note saved", async () => {
    typeTitle("B");
    const preventDefault = await closeWindow();
    expect(preventDefault).toHaveBeenCalled();
    expect(disk.files.get(B)).toBe("one\n");
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it("goes with the unsaved text on quit", async () => {
    typeTitle("B");
    typeBody(" mine");
    await quit();
    expect([...disk.files]).toEqual([[B, "one mine\n"]]);
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  for (const [choice, kept] of [["save", "one mine\n"], ["discard", "one\n"]] as const) {
    it(`follows a refused save when the window closes (${choice})`, async () => {
      // Focusing the title saves the body, and that save is refused.
      vi.mocked(fs.writeNote).mockRejectedValueOnce(new Error("Disk full"));
      typeBody(" mine");
      typeTitle("B");
      await wait();
      let closing: Promise<unknown> = Promise.resolve();
      await act(async () => {
        closing = win.close!({ preventDefault: () => {} });
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(useModalPrompt.getState().pending).not.toBeNull();
      await act(async () => {
        answerModal(choice);
        await closing;
      });
      // Past the autosave delay: nothing brings the old name back.
      await wait(1100);
      expect([...disk.files]).toEqual([[B, kept]]);
      expect(win.destroy).toHaveBeenCalledTimes(1);
    });
  }

  it("is renamed once when the field blurs as the window goes", async () => {
    let release = () => {};
    disk.gate = new Promise<void>((resolve) => (release = resolve));
    typeTitle("B");
    await quit();
    act(() => field().blur());
    expect(win.destroy).not.toHaveBeenCalled();
    await act(async () => release());
    await wait();
    expect(fs.renameNoteFile).toHaveBeenCalledTimes(1);
    expect(get().error).toBeNull();
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it("holds the window once when a blur's rename is failing", async () => {
    disk.refuse = true;
    let release = () => {};
    disk.gate = new Promise<void>((resolve) => (release = resolve));
    typeTitle("B");
    act(() => field().blur());
    await quit();
    await act(async () => release());
    await wait();
    expect(fs.renameNoteFile).toHaveBeenCalledTimes(1);
    expect(win.destroy).not.toHaveBeenCalled();
  });

  for (const [how, leave] of [["quit", quit], ["close", closeWindow]] as const) {
    it(`holds once when the rename fails, then lets go (${how})`, async () => {
      disk.refuse = true;
      typeTitle("B");
      await leave();
      await wait();
      expect(win.destroy).not.toHaveBeenCalled();
      expect(get().error).toContain("Not permitted");
      expect(field().value).toBe("A");
      const preventDefault = vi.fn();
      if (how === "quit") await quit();
      else await act(async () => win.close!({ preventDefault }));
      // Nothing pending: quit destroys, close is left to the window.
      expect(preventDefault).not.toHaveBeenCalled();
      expect(win.destroy).toHaveBeenCalledTimes(how === "quit" ? 1 : 0);
      expect(fs.renameNoteFile).toHaveBeenCalledTimes(1);
      expect(disk.files.get(A)).toBe("one\n");
    });
  }

  it("that is empty or unchanged renames nothing", async () => {
    for (const name of ["", "  ", "A"]) {
      typeTitle(name);
      const preventDefault = await closeWindow();
      expect(preventDefault).not.toHaveBeenCalled();
      await quit();
    }
    expect(fs.renameNoteFile).not.toHaveBeenCalled();
    expect(fs.writeNote).not.toHaveBeenCalled();
    expect(win.destroy).toHaveBeenCalledTimes(3);
  });
});
