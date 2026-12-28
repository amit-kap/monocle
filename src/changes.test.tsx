import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { boot, openClaude, openSection, unmountApp } from "./testing/app";
import { click, q, qa, row, tick } from "./testing/dom";
import { fsMock, invoke } from "./testing/mocks";
import { CLAUDE, ROOT, TEXTS } from "./testing/sample";

// Plan conformance (brief-gap-plan.md), run against the whole app with the file
// system mocked: outside edits and git.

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

describe("G6 changes", () => {
  it("watches every place", async () => {
    const fs = await import("./lib/fs");
    await boot();
    expect(fs.startWatch).toHaveBeenCalledWith([ROOT]);
  });

  const edited = CLAUDE.replace("Run tests.", "Run all tests.\nThen lint.");

  it("an outside edit shows a tree dot, a status notice and a Changes section diff", async () => {
    await boot();
    await openClaude();
    TEXTS[`${ROOT}/CLAUDE.md`] = edited;
    await act(async () => {
      await useStore.getState().handleFsChange([`${ROOT}/CLAUDE.md`]);
    });
    await tick(30);
    expect(row(`${ROOT}/CLAUDE.md`)!.querySelector("[data-changed-dot]")).not.toBeNull();
    expect(q("[data-change-notice]")!.textContent).toMatch(/Changed on disk .* · 2 lines added, 1 line removed/);
    click(q("[data-section='changes']"));
    expect(q("[data-diff-line]")).toBeNull();
    click(q("[data-review-diff]"));
    await tick();
    expect(useStore.getState().rightSections).toMatchObject({ outline: true, changes: true });
    expect(qa("[data-diff-line='add']").map((l) => l.textContent)).toEqual(["+ Run all tests.", "+ Then lint."]);
    expect(qa("[data-diff-line='del']").map((l) => l.textContent)).toEqual(["− Run tests."]);
    TEXTS[`${ROOT}/CLAUDE.md`] = CLAUDE;
  });

  it("reloading the open note keeps its scroll and caret", async () => {
    await boot();
    await openClaude();
    const scroller = q(".editor-scroll")!;
    scroller.scrollTop = 180;
    type TestEditor = {
      commands: { setTextSelection: (pos: number) => boolean };
      state: {
        doc: { descendants: (f: (n: { isText: boolean; text?: string }, p: number) => void) => void };
        selection: { from: number; to: number };
      };
    };
    const ed = (q(".tiptap") as unknown as { editor: TestEditor }).editor;
    let caret = -1;
    ed.state.doc.descendants((node, pos) => {
      if (caret >= 0 || !node.isText) return;
      const at = node.text?.indexOf("Run tests.") ?? -1;
      if (at >= 0) caret = pos + at + 4;
    });
    expect(caret).toBeGreaterThan(0);
    act(() => {
      ed.commands.setTextSelection(caret);
    });
    expect(ed.state.selection.from).toBe(caret);

    TEXTS[`${ROOT}/CLAUDE.md`] = edited;
    await act(async () => {
      await useStore.getState().handleFsChange([`${ROOT}/CLAUDE.md`]);
    });
    await tick(30);
    expect(scroller.scrollTop).toBe(180);
    // The edit was below the caret, so it lands on the same text position.
    const now = (q(".tiptap") as unknown as { editor: TestEditor }).editor;
    expect(now.state.selection.from).toBe(caret);
    TEXTS[`${ROOT}/CLAUDE.md`] = CLAUDE;
  });

  it("the Changes section counts the changes and keeps or reverts one at a time", async () => {
    await boot();
    await openClaude();
    const two = edited.replace("# ", "# New: ");
    TEXTS[`${ROOT}/CLAUDE.md`] = two;
    await act(async () => {
      await useStore.getState().handleFsChange([`${ROOT}/CLAUDE.md`]);
    });
    openSection("changes");
    await tick();
    const hunks = qa("[data-hunk]").length;
    expect(hunks).toBeGreaterThan(1);
    expect(q("[data-section='changes']")!.textContent).toBe(`Changes (${hunks})`);
    click(q("[data-hunk-toggle]"));
    await tick();
    expect(q("[data-hunk-toggle]")!.getAttribute("aria-expanded")).toBe("false");
    click(q("[data-keep-hunk]"));
    await tick();
    expect(qa("[data-hunk]").length).toBe(hunks - 1);
    expect(fsMock.writes).toEqual([]);
    click(q("[data-revert-hunk]"));
    await tick();
    expect(fsMock.writes.length).toBe(1);
    expect(fsMock.writes[0][1]).toContain("Run tests.");
    TEXTS[`${ROOT}/CLAUDE.md`] = CLAUDE;
  });

  it("Keep change clears the dot and the notice", async () => {
    await boot();
    await openClaude();
    TEXTS[`${ROOT}/CLAUDE.md`] = edited;
    await act(async () => {
      await useStore.getState().handleFsChange([`${ROOT}/CLAUDE.md`]);
    });
    openSection("changes");
    await tick();
    click(q("[data-keep-change]"));
    await tick();
    expect(q("[data-change-notice]")).toBeNull();
    expect(row(`${ROOT}/CLAUDE.md`)!.querySelector("[data-changed-dot]")).toBeNull();
    TEXTS[`${ROOT}/CLAUDE.md`] = CLAUDE;
  });

  it("Revert puts the earlier text back on disk", async () => {
    await boot();
    await openClaude();
    TEXTS[`${ROOT}/CLAUDE.md`] = edited;
    await act(async () => {
      await useStore.getState().handleFsChange([`${ROOT}/CLAUDE.md`]);
    });
    openSection("changes");
    await tick();
    click(q("[data-revert-change]"));
    await tick();
    expect(fsMock.writes).toEqual([[`${ROOT}/CLAUDE.md`, CLAUDE]]);
    expect(q("[data-change-notice]")).toBeNull();
    TEXTS[`${ROOT}/CLAUDE.md`] = CLAUDE;
  });
});

describe("T10 branch for plain notes", () => {
  it("shows no branch for a note outside a repository", async () => {
    await boot();
    await openClaude();
    expect(q("[data-git-branch]")).toBeNull();
  });
});

describe("T8 git changes", () => {
  const path = `${ROOT}/CLAUDE.md`;
  let head: string;
  let ahead: number;
  let calls: [string, unknown][];
  let pushFails = "";
  let behind = 0;

  beforeEach(() => {
    pushFails = "";
    behind = 0;
    head = CLAUDE;
    ahead = 0;
    calls = [];
    invoke.mockImplementation(async (cmd: string, args?: unknown) => {
      calls.push([cmd, args]);
      if (cmd === "git_note")
        return { root: ROOT, head, branch: "main", remote: true, ahead, behind, host: "github.com" };
      if (cmd === "git_pull") {
        head = TEXTS[path] = CLAUDE.replace("Run tests.", "Run tests.\nAgent line.");
        behind = 0;
      }
      if (cmd === "git_push" && pushFails) throw new Error(pushFails);
      if (cmd === "git_in_repo") return (args as { paths: string[] }).paths.map(() => true);
      if (cmd === "git_dirty") return { notes: TEXTS[path] !== head ? [path] : [], problem: null };
      if (cmd === "git_commit") {
        head = TEXTS[path];
        ahead += 1;
      }
      if (cmd === "git_push") ahead = 0;
      return undefined;
    });
  });

  afterEach(() => {
    invoke.mockImplementation(async (cmd: string) =>
      cmd === "save_asset" ? "assets/image-1.png" : undefined,
    );
    TEXTS[path] = CLAUDE;
  });

  it("shows what changed since the last commit and commits the note alone, then pushes", async () => {
    await boot();
    await openClaude();
    openSection("changes");
    await tick(30);
    expect(q("[data-git-summary]")!.textContent).toBe("No changes since the last commit.");
    expect(q("[data-changes-footer]")).toBeNull();

    expect(row(path)!.querySelector("[data-changed-dot]")).toBeNull();

    // An agent edits the note: no notice, git shows it, and the tree dot says
    // it is uncommitted.
    TEXTS[path] = CLAUDE.replace("Run tests.", "Run all tests.");
    await act(async () => {
      await useStore.getState().handleFsChange([path]);
    });
    await tick(30);
    expect(row(path)!.querySelector("[data-changed-dot]")!.getAttribute("title")).toBe(
      "Uncommitted changes",
    );
    expect(q("[data-change-notice]")).toBeNull();
    expect(q("[data-git-changes]")!.textContent).toContain("main");
    expect(qa("[data-diff-line='add']").map((l) => l.textContent)).toEqual(["+ Run all tests."]);
    expect(q("[data-section='changes']")!.textContent).toBe("Changes (1)");
    expect(q<HTMLButtonElement>("[data-commit]")!.disabled).toBe(true);

    const input = q<HTMLInputElement>("[data-commit-message]")!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "Run all tests");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    click(q("[data-commit]"));
    await tick(30);
    expect(calls).toContainEqual(["git_commit", { path, message: "Run all tests" }]);
    expect(q("[data-git-summary]")!.textContent).toBe("No changes since the last commit.");
    expect(row(path)!.querySelector("[data-changed-dot]")).toBeNull();
    expect(q("[data-push]")!.textContent).toBe("Push (1)");

    click(q("[data-push]"));
    await tick(30);
    expect(calls).toContainEqual(["git_push", { path }]);
    expect(q("[data-push]")).toBeNull();
  });

  it("shows the branch in the status bar whichever section is open", async () => {
    await boot();
    await openClaude();
    click(q("[data-section='changes']"));
    openSection("outline");
    await tick(30);
    expect(q("[data-git-changes]")).toBeNull();
    expect(q("footer [data-git-branch]")!.textContent).toBe("main");
  });

  it("a failed push shows a warning triangle in place of the branch, with the reason on hover", async () => {
    ahead = 1;
    pushFails = "fatal: could not read Username for 'https://github.com': terminal prompts disabled";
    await boot();
    await openClaude();
    openSection("changes");
    await tick(30);
    click(q("[data-push]"));
    await tick(30);
    const warning = q("footer [data-git-warning]")!;
    expect(warning.getAttribute("title")).toBe(
      "GitHub didn't accept the push. Push once from Terminal to save your login.",
    );
    expect(q("footer [data-git-branch]")).toBeNull();
    expect(useStore.getState().error).toBeNull();

    // The next push that works brings the branch back.
    pushFails = "";
    click(q("[data-push]"));
    await tick(30);
    expect(q("footer [data-git-warning]")).toBeNull();
    expect(q("footer [data-git-branch]")!.textContent).toBe("main");
  });

  it("shows Pull with the remote's new commits, and pulling reloads the note", async () => {
    behind = 2;
    await boot();
    await openClaude();
    openSection("changes");
    await tick(30);
    expect(q("[data-pull]")!.textContent).toBe("Pull (2)");
    click(q("[data-pull]"));
    await tick(30);
    expect(calls).toContainEqual(["git_pull", { path }]);
    expect(useStore.getState().diskText).toContain("Agent line.");
    expect(q("[data-pull]")).toBeNull();
    expect(q("[data-git-summary]")!.textContent).toBe("No changes since the last commit.");
  });

  it("a deleted open note shows a notice and is never written back", async () => {
    const fs = await import("./lib/fs");
    await boot();
    await openClaude();
    const editorEl = q(".tiptap")!;
    const ed = (editorEl as unknown as {
      editor: { commands: { insertContent: (text: string) => boolean } };
    }).editor;
    act(() => {
      ed.commands.insertContent("Unsaved ");
    });
    const path = `${ROOT}/CLAUDE.md`;
    vi.mocked(fs.readNote).mockRejectedValueOnce(new Error("No such file or directory"));
    await act(async () => {
      await useStore.getState().handleFsChange([path]);
    });
    await tick(30);
    expect(useStore.getState().changes[path]?.gone).toBe(true);
    expect(q("[data-change-notice]")!.textContent).toMatch(/Deleted or moved/i);
    await tick(1200);
    expect(fsMock.writes).toEqual([]);
    // Typing after the deletion still must not recreate the old path.
    act(() => {
      ed.commands.insertContent("More ");
    });
    await tick(1200);
    expect(fsMock.writes).toEqual([]);
  });

  it("Revert all on a deleted note writes what was typed in the editor (T131)", async () => {
    const fs = await import("./lib/fs");
    await boot();
    await openClaude();
    openSection("changes");
    const ed = (q(".tiptap") as unknown as {
      editor: { commands: { insertContent: (text: string) => boolean } };
    }).editor;
    act(() => {
      ed.commands.insertContent("Unsaved ");
    });
    const path = `${ROOT}/CLAUDE.md`;
    vi.mocked(fs.readNote).mockRejectedValueOnce(new Error("No such file or directory"));
    await act(async () => {
      await useStore.getState().handleFsChange([path]);
    });
    await tick(30);
    expect(document.body.textContent).toContain("Keep all closes it and drops that typing.");
    await act(async () => {
      q<HTMLButtonElement>("[data-revert-change]")!.click();
    });
    await tick(30);
    expect(fsMock.writes).toHaveLength(1);
    expect(JSON.stringify(fsMock.writes[0])).toContain("Unsaved ");
    expect(useStore.getState().changes[path]).toBeUndefined();
    expect(q(".tiptap")!.textContent).toContain("Unsaved ");
  });

  it("a half-typed commit message does not carry over to another note", async () => {
    await boot();
    await openClaude();
    openSection("changes");
    await tick(30);
    TEXTS[path] = CLAUDE.replace("Run tests.", "Run all tests.");
    await act(async () => {
      await useStore.getState().handleFsChange([path]);
    });
    await tick(30);
    const input = q<HTMLInputElement>("[data-commit-message]")!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "Half typed");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.value).toBe("Half typed");
    await act(async () => {
      await useStore.getState().openNote(`${ROOT}/README.md`);
    });
    await tick(30);
    expect(q<HTMLInputElement>("[data-commit-message]")?.value ?? "").toBe("");
  });

  it("hides Push on a detached HEAD", async () => {
    await boot();
    await openClaude();
    act(() => {
      const git = useStore.getState().git!;
      useStore.setState({ git: { ...git, branch: null, ahead: 2 } });
    });
    await tick(20);
    expect(q("[data-push]")).toBeNull();
  });

  it("clears on its own when a commit is made elsewhere", async () => {
    await boot();
    await openClaude();
    openSection("changes");
    TEXTS[path] = CLAUDE.replace("Run tests.", "Run all tests.");
    await act(async () => {
      await useStore.getState().handleFsChange([path]);
    });
    await tick(30);
    expect(qa("[data-hunk]").length).toBe(1);
    head = TEXTS[path];
    await act(async () => {
      await useStore.getState().handleGitChange([ROOT]);
    });
    await tick(30);
    expect(qa("[data-hunk]").length).toBe(0);
    expect(q("[data-section='changes']")!.textContent).toBe("Changes");
  });

  it("discards one change back to the last commit", async () => {
    await boot();
    await openClaude();
    openSection("changes");
    TEXTS[path] = CLAUDE.replace("Run tests.", "Run all tests.");
    await act(async () => {
      await useStore.getState().handleFsChange([path]);
    });
    await tick(30);
    fsMock.writes.length = 0;
    click(q("[data-discard-hunk]"));
    await tick(30);
    expect(fsMock.writes).toEqual([[path, CLAUDE]]);
  });
});

describe("T12 folder dot", () => {
  it("a closed folder shows the dot of an uncommitted note inside, and an open one leaves it to the note", async () => {
    await boot();
    const note = `${ROOT}/docs/architecture.md`;
    act(() => useStore.setState({ gitDirty: new Set([note]) }));
    await tick();
    const folder = () => row(`${ROOT}/docs`)!;
    expect(useStore.getState().expanded.has(`${ROOT}/docs`)).toBe(false);
    expect(folder().querySelector("[data-changed-dot]")!.getAttribute("title")).toBe(
      "Uncommitted changes inside",
    );
    act(() => useStore.getState().toggleDir(`${ROOT}/docs`));
    await tick();
    expect(folder().querySelector("[data-changed-dot]")).toBeNull();
    expect(row(note)!.querySelector("[data-changed-dot]")).not.toBeNull();
    act(() => useStore.getState().toggleDir(`${ROOT}/docs`));
    act(() => useStore.setState({ gitDirty: new Set() }));
    await tick();
    expect(folder().querySelector("[data-changed-dot]")).toBeNull();
  });
});
