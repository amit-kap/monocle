import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import type { Editor } from "@tiptap/react";
import { get, mountApp, resetStore, unmountApp } from "./testing/app";
import { wait } from "./testing/dom";
import { closeWindow, quit, win } from "./testing/quit";
import type { TreeNode } from "./types";

// T135: a sidebar name or a property value still being typed is applied before
// the app quits or the window closes, against the whole app with the file system
// mocked.

const ROOT = "/Users/me/Notes";
const A = `${ROOT}/A.md`;
const B = `${ROOT}/B.md`;
const DIR = `${ROOT}/sub`;
const PROPS = "---\nname: old\n---\none\n";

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
    readTree: vi.fn(async () => {
      const file = (path: string): TreeNode => ({
        name: path.slice(path.lastIndexOf("/") + 1),
        path,
        kind: "file",
        size: 1,
      });
      const paths = [...disk.files.keys()];
      const inner = paths.filter((p) => p.slice(ROOT.length + 1).includes("/"));
      const top = paths.filter((p) => !inner.includes(p)).map(file);
      if (inner.length === 0) return top;
      const path = inner[0].slice(0, inner[0].lastIndexOf("/"));
      const name = path.slice(ROOT.length + 1);
      return [{ name, path, kind: "dir", children: inner.map(file) } as TreeNode, ...top];
    }),
    renameDirectory: vi.fn(async (p: string, name: string) => {
      const gate = disk.gate;
      disk.gate = null;
      if (gate) await gate;
      if (disk.refuse) throw new Error("Not permitted");
      const to = `${ROOT}/${name}`;
      for (const [path, text] of [...disk.files]) {
        if (!path.startsWith(`${p}/`)) continue;
        disk.files.delete(path);
        disk.files.set(to + path.slice(p.length), text);
      }
      return to;
    }),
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

const nameInput = () => document.querySelector<HTMLInputElement>('input[aria-label="Name"]');
const propInput = () => document.querySelector<HTMLInputElement>("input[data-prop-input]")!;
/** Types into a field and leaves the caret there. */
function type(input: HTMLInputElement, value: string) {
  act(() => {
    input.focus();
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
/** Opens the row's name in the sidebar and types into it. */
async function typeName(path: string, name: string) {
  await act(async () => get().startRename(path));
  await wait();
  type(nameInput()!, name);
}
beforeEach(async () => {
  document.body.innerHTML = "";
  disk.files = new Map([[A, PROPS], [`${DIR}/C.md`, "c\n"]]);
  disk.renames = [];
  disk.refuse = false;
  disk.gate = null;
  win.destroy.mockClear();
  win.close = null;
  vi.mocked(fs.writeNote).mockClear();
  vi.mocked(fs.renameNoteFile).mockClear();
  vi.mocked(fs.renameDirectory).mockClear();
  resetStore(ROOT, { titleDraft: null, renamingPath: null, openingPath: null });
  await mountApp(30);
  await act(async () => {
    await get().openNote(A);
  });
  await wait();
});
afterEach(unmountApp);

const named = (name: string) => PROPS.replace("name: old", `name: ${name}`);

describe("a property value still being typed", () => {
  it("is saved when the app quits", async () => {
    type(propInput(), "new");
    await quit();
    expect(disk.files.get(A)).toBe(named("new"));
    expect(win.destroy).toHaveBeenCalledTimes(1);
    // Past the autosave delay, and the field's own blur: one write only.
    await wait(1100);
    expect(fs.writeNote).toHaveBeenCalledTimes(1);
  });

  for (const [choice, kept] of [["save", "new"], ["discard", "old"]] as const) {
    it(`is asked about when the window closes (${choice})`, async () => {
      type(propInput(), "new");
      let closing: Promise<unknown> = Promise.resolve();
      const preventDefault = vi.fn();
      await act(async () => {
        closing = win.close!({ preventDefault });
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(preventDefault).toHaveBeenCalled();
      expect(useModalPrompt.getState().pending).not.toBeNull();
      await act(async () => {
        answerModal(choice);
        await closing;
      });
      expect(disk.files.get(A)).toBe(named(kept));
      expect(win.destroy).toHaveBeenCalledTimes(1);
    });
  }
});

describe("a sidebar name still being typed", () => {
  for (const [how, leave] of [["quit", quit], ["close", closeWindow]] as const) {
    it(`renames the note (${how})`, async () => {
      await typeName(A, "B");
      await leave();
      await wait();
      expect(disk.files.get(B)).toBe(PROPS);
      expect(disk.files.has(A)).toBe(false);
      expect(fs.renameNoteFile).toHaveBeenCalledTimes(1);
      expect(win.destroy).toHaveBeenCalledTimes(1);
    });

    it(`renames the folder (${how})`, async () => {
      await typeName(DIR, "other");
      await leave();
      await wait();
      expect(disk.files.has(`${ROOT}/other/C.md`)).toBe(true);
      expect(fs.renameDirectory).toHaveBeenCalledTimes(1);
      expect(win.destroy).toHaveBeenCalledTimes(1);
    });

    for (const [what, path, name] of [["note", A, "B"], ["folder", DIR, "other"], ["bad name", A, "a/b"]]) {
      it(`holds once when the rename fails (${what}, ${how})`, async () => {
        disk.refuse = true;
        await typeName(path, name);
        await leave();
        await wait();
        expect(win.destroy).not.toHaveBeenCalled();
        expect(get().error).not.toBeNull();
        expect(nameInput()).toBeNull();
        await quit();
        expect(win.destroy).toHaveBeenCalledTimes(1);
      });
    }
  }

  it("goes after the unsaved text", async () => {
    const body = document.querySelector(".ProseMirror") as HTMLElement & { editor: Editor };
    await typeName(A, "B");
    act(() => {
      body.editor.commands.insertContentAt(body.editor.state.doc.content.size - 1, " mine");
    });
    await quit();
    expect(disk.files.get(B)).toBe(PROPS.replace("one", "one mine"));
    expect(disk.files.has(A)).toBe(false);
  });

  for (const [what, path, name] of [["note", A, "B"], ["folder", DIR, "other"]]) {
    it(`is waited for when the field was already left (${what})`, async () => {
      let release = () => {};
      disk.gate = new Promise<void>((resolve) => (release = resolve));
      await typeName(path, name);
      act(() => nameInput()!.blur());
      const preventDefault = await (async () => {
        const stop = vi.fn();
        await act(async () => {
          void win.close!({ preventDefault: stop });
        });
        return stop;
      })();
      expect(preventDefault).toHaveBeenCalled();
      expect(win.destroy).not.toHaveBeenCalled();
      await act(async () => release());
      await wait();
      expect(win.destroy).toHaveBeenCalledTimes(1);
    });
  }

  it("that is unchanged or cancelled renames nothing", async () => {
    await typeName(A, "A.md");
    expect(await closeWindow()).not.toHaveBeenCalled();
    await quit();
    await typeName(A, "B");
    act(() => {
      nameInput()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await quit();
    expect(fs.renameNoteFile).not.toHaveBeenCalled();
    expect(get().error).toBeNull();
    expect(win.destroy).toHaveBeenCalledTimes(2);
  });
});
