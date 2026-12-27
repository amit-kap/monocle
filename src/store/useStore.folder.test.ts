import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The folder holding the open note goes away outside Monocle (T137). Only Tauri
 * is mocked, by a disk that knows its folders: a write into a missing one fails,
 * as the Rust command does. What the watcher reports in each case was read from
 * the real one: a folder moved away (Finder's delete included) is reported alone,
 * through `fs-change`, or `fs-gone` when its name looks like a file's.
 */
const disk = vi.hoisted(() => ({
  dirs: new Set<string>(),
  files: new Map<string, string>(),
  made: [] as string[],
  /** Runs inside the native trash command, before it answers. */
  onTrashed: null as (() => Promise<void>) | null,
  /** Runs inside the next `create_dir`. */
  onMake: null as (() => void) | null,
}));

const parent = (path: string) => path.slice(0, path.lastIndexOf("/"));
const inside = (path: string, dir: string) => path === dir || path.startsWith(`${dir}/`);

function remove(dir: string): void {
  for (const d of [...disk.dirs]) if (inside(d, dir)) disk.dirs.delete(d);
  for (const f of [...disk.files.keys()]) if (inside(f, dir)) disk.files.delete(f);
}

function scan(dir: string): unknown[] {
  if (!disk.dirs.has(dir)) throw new Error("No such file or directory (os error 2)");
  const name = (p: string) => p.slice(dir.length + 1);
  return [
    ...[...disk.files.keys()]
      .filter((p) => parent(p) === dir)
      .map((path) => ({ kind: "file", name: name(path), path })),
    ...[...disk.dirs]
      .filter((p) => parent(p) === dir)
      .map((path) => ({ kind: "dir", name: name(path), path, children: scan(path) })),
  ];
}

vi.mock("@tauri-apps/api/path", () => ({
  dirname: vi.fn(async (p: string) => p.slice(0, p.lastIndexOf("/"))),
  join: vi.fn(async (...parts: string[]) => parts.join("/")),
  homeDir: vi.fn(async () => "/home/me"),
  normalize: vi.fn(async (p: string) => p),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: vi.fn(async (path: string) => disk.files.has(path) || disk.dirs.has(path)),
  readTextFile: vi.fn(async (path: string) => {
    const text = disk.files.get(path);
    if (text === undefined) throw new Error("No such file");
    return text;
  }),
  rename: vi.fn(async (from: string, to: string) => {
    const move = (p: string) => (inside(p, from) ? to + p.slice(from.length) : p);
    disk.dirs = new Set([...disk.dirs].map(move));
    disk.files = new Map([...disk.files].map(([p, text]) => [move(p), text]));
  }),
  stat: vi.fn(async () => ({ size: 0 })),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args: Record<string, unknown>) => {
    const path = args?.path as string;
    if (cmd === "write_file_atomic") {
      const { contents, expected } = args as { contents: string; expected?: string };
      if (!disk.dirs.has(parent(path))) throw "No such file or directory (os error 2)";
      const found = disk.files.get(path);
      if (expected !== undefined && found !== undefined && found !== expected) return found;
      disk.files.set(path, contents);
      return null;
    }
    if (cmd === "create_dir") {
      if (disk.dirs.has(path)) throw "already exists";
      if (!disk.dirs.has(parent(path))) throw "No such file or directory (os error 2)";
      disk.dirs.add(path);
      disk.made.push(path);
      disk.onMake?.();
      disk.onMake = null;
      return null;
    }
    if (cmd === "trash_path") {
      remove(path);
      await disk.onTrashed?.();
      return null;
    }
    if (cmd === "scan_tree") return scan(args.root as string);
    if (cmd === "git_in_repo") return (args.paths as string[]).map(() => false);
    if (cmd === "git_dirty") return { notes: [], problem: null };
    return null;
  }),
}));

const { readTextFile } = await import("@tauri-apps/plugin-fs");
const { useStore, settleToQuit } = await import("./useStore");
const { DISMISS, answerModal, useModalPrompt } = await import("./useModalPrompt");
const { setAutosaveStopper, setBufferSerializer } = await import("../lib/editorBuffer");

const PLACE = "/home/notes";
const TOP = `${PLACE}/top`;
const DIR = `${TOP}/mid`;
const A = `${DIR}/A.md`;
const B = `${DIR}/B.md`;
const DOTTED = `${PLACE}/old.bak`;
const D = `${DOTTED}/D.md`;
const ROOT_NOTE = `${PLACE}/R.md`;
const OLD = "one\ntwo\n";
const MINE = "one\ntwo\nmine\n";
const get = () => useStore.getState();

let buffer = "";
function type(text: string): void {
  buffer = text;
  get().markDirty();
}
const autosave = () => get().save(buffer);
const prompted = () => vi.waitFor(() => expect(useModalPrompt.getState().pending).not.toBeNull());

async function open(path: string): Promise<void> {
  await get().openNote(path);
  buffer = OLD;
}

beforeEach(async () => {
  disk.dirs = new Set([PLACE, TOP, DIR, DOTTED]);
  disk.files = new Map([A, B, D, ROOT_NOTE].map((path) => [path, OLD]));
  disk.made = [];
  disk.onTrashed = null;
  disk.onMake = null;
  localStorage.clear();
  setAutosaveStopper(null);
  setBufferSerializer(() => buffer);
  useModalPrompt.setState({ pending: null });
  useStore.setState({
    places: [PLACE],
    tree: [],
    notes: [],
    changes: {},
    git: null,
    gitBusy: null,
    error: null,
    status: "idle",
    activePath: null,
    folderPage: null,
    tabs: [{ id: 1, path: null, folder: null }],
    activeTab: 1,
  });
  await get().refresh();
  await open(A);
});

/** Move `dir` away and tell the store what the real watcher tells it. */
async function moveAway(dir: string): Promise<void> {
  remove(dir);
  if (dir === DOTTED) await get().handleFsGone([dir]);
  else await get().handleFsChange([dir]);
}

describe("the open note's folder goes away outside Monocle (T137)", () => {
  it.each([
    ["its folder moved away", A, DIR],
    ["a folder further up moved away", A, TOP],
    ["a folder named like a file moved away", D, DOTTED],
    ["the Place itself moved away", A, PLACE],
  ])("shows the deleted notice and keeps the typing: %s", async (_, note, dir) => {
    if (note !== A) await open(note);
    type(MINE);
    await moveAway(dir);
    expect(get().changes[note]).toMatchObject({ gone: true, before: OLD, after: "" });
    expect(get()).toMatchObject({ activePath: note, status: "error" });
    await autosave();
    expect(get().error).toContain("Revert all");
    expect(disk.files.has(note)).toBe(false);
    const quitting = settleToQuit();
    await prompted();
    answerModal(DISMISS);
    expect(await quitting).toBe(false);
  });

  it("shows the same notice after `rm -rf`, which reports each file too", async () => {
    type(MINE);
    remove(DIR);
    await get().handleFsChange([DIR, B, A]);
    expect(get().changes).toMatchObject({ [A]: { gone: true, before: OLD } });
    expect(get().status).toBe("error");
  });

  it("shows it for an untouched note, and says nothing about the other tabs' notes", async () => {
    await get().newTab({ path: B });
    await moveAway(DIR);
    expect(Object.keys(get().changes)).toEqual([B]);
    expect(get().changes[B]).toMatchObject({ gone: true, before: OLD });
    expect(get()).toMatchObject({ status: "idle", activePath: B });
    expect(get().tabs).toMatchObject([{ path: A }, { path: B }]);
  });

  it("says nothing when another folder goes away", async () => {
    type(MINE);
    await moveAway(DOTTED);
    remove(`${PLACE}/topping`);
    await get().handleFsChange([`${PLACE}/topping`]);
    expect(get()).toMatchObject({ changes: {}, status: "dirty" });
  });

  it.each([
    ["typed", MINE],
    ["untouched", OLD],
  ])("Revert all makes the folders again and writes the note (%s)", async (_, text) => {
    if (text !== OLD) type(text);
    await moveAway(TOP);
    await get().revertChange(A);
    expect(disk.made).toEqual([TOP, DIR]);
    expect(disk.files.get(A)).toBe(text);
    expect(get()).toMatchObject({ changes: {}, error: null, diskText: text, activePath: A });
    expect(get().status).toBe(text === OLD ? "idle" : "saved");
    // The report of the folders we made.
    await get().handleFsChange([TOP, DIR]);
    expect(get().changes).toEqual({});
    expect(get().notes.map((n) => n.path)).toContain(A);
    type(`${text}more\n`);
    await autosave();
    expect(disk.files.get(A)).toBe(`${text}more\n`);
  });

  it.each([
    ["typed", MINE],
    ["untouched", OLD],
  ])("Revert all does not make a missing Place, and works once it is back (%s)", async (_, text) => {
    if (text !== OLD) type(text);
    await moveAway(PLACE);
    const { loadId } = get();
    await get().revertChange(A);
    expect(disk.made).toEqual([]);
    expect(get().changes[A]).toMatchObject({ gone: true, before: OLD });
    expect(get().error).toBe(
      'The folder "notes" is missing, so this note can\'t be written back. Put the folder back, then choose Revert all.',
    );
    expect(get()).toMatchObject({ activePath: A, loadId });
    expect(buffer).toBe(text);
    disk.dirs.add(PLACE);
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe(text);
    expect(get()).toMatchObject({ changes: {}, error: null });
  });

  it("Revert all shows a note that came back while the folders were made", async () => {
    type(MINE);
    await moveAway(TOP);
    disk.onMake = () => {
      disk.dirs.add(DIR);
      disk.files.set(A, "back\n");
    };
    await get().revertChange(A);
    expect(disk.files.get(A)).toBe("back\n");
    await get().handleFsChange([TOP]);
    expect(get().changes[A]).toMatchObject({ before: OLD, after: "back\n", clash: true });
    expect(get().status).toBe("error");
    expect(buffer).toBe(MINE);
  });

  it("saves the typing when the folder is put back, which reports only the folder", async () => {
    type(MINE);
    await moveAway(TOP);
    for (const dir of [TOP, DIR]) disk.dirs.add(dir);
    disk.files.set(A, OLD);
    await get().handleFsChange([TOP]);
    expect(get()).toMatchObject({ changes: {}, status: "saved" });
    expect(disk.files.get(A)).toBe(MINE);
  });

  it("asks which to keep when the folder comes back with other text", async () => {
    type(MINE);
    await moveAway(DIR);
    disk.dirs.add(DIR);
    disk.files.set(A, "theirs\n");
    await get().handleFsChange([DIR]);
    expect(get().changes[A]).toMatchObject({ after: "theirs\n", clash: true });
    expect(get().status).toBe("error");
  });

  it("Keep all shows the nearest folder that is still there", async () => {
    await moveAway(TOP);
    await get().keepChange(A);
    expect(get()).toMatchObject({ activePath: null, folderPage: PLACE, changes: {} });
  });
});

describe("folder changes that are not a deletion (T137)", () => {
  it("a folder deleted and made again at once says nothing", async () => {
    type(MINE);
    // Everything lands in one report, after it is all back.
    await get().handleFsChange([A, B, DIR]);
    expect(get()).toMatchObject({ changes: {}, status: "dirty" });
  });

  it("the echo of a rename made in Monocle says nothing", async () => {
    type(MINE);
    await get().renameEntry(TOP, "renamed");
    const moved = `${PLACE}/renamed/mid/A.md`;
    expect(get().activePath).toBe(moved);
    await get().handleFsChange([`${PLACE}/renamed`, TOP]);
    expect(get()).toMatchObject({ changes: {}, status: "dirty", activePath: moved });
    await autosave();
    expect(disk.files.get(moved)).toBe(MINE);
  });

  it.each([
    ["the folder", TOP],
    ["the note", A],
  ])("trashing %s in Monocle says nothing, even when the watcher is first", async (_, path) => {
    const seen: unknown[] = [];
    const stop = useStore.subscribe((s) => seen.push(...Object.values(s.changes)));
    disk.onTrashed = () => get().handleFsChange([path]);
    const trashing = get().trashEntry(path);
    if (path === TOP) {
      await prompted();
      answerModal("trash");
    }
    await trashing;
    await get().handleFsChange([path]);
    stop();
    expect(seen).toEqual([]);
    expect(get()).toMatchObject({ activePath: null, changes: {}, status: "idle", error: null });
  });
});

describe("a tab whose note is gone (T139)", () => {
  const GONE = '"B" was deleted or moved outside Monocle.';

  /** A second tab on `path`, left in the background with A showing. */
  async function background(path: string): Promise<number> {
    await get().newTab({ path });
    const id = get().activeTab;
    await get().selectTab(1);
    return id;
  }

  it.each([
    ["only the note went", B, DIR],
    ["its folder went", DIR, TOP],
    ["a folder further up went", TOP, PLACE],
  ])("shows the nearest folder still there and says so: %s", async (_, away, shown) => {
    disk.files.set(`${PLACE}/C.md`, OLD);
    const id = await background(B);
    if (away === B) {
      disk.files.delete(B);
      await get().handleFsChange([B]);
    } else await moveAway(away);
    await get().selectTab(id);
    expect(get()).toMatchObject({ activePath: null, folderPage: shown, error: GONE });
    expect(get().openingPath).toBeNull();
    expect(get().tabs[1]).toMatchObject({ path: null, folder: shown });
  });

  it("says it when the watcher has not caught up, without a raw error left", async () => {
    const id = await background(B);
    remove(DIR);
    expect(get().notes.map((n) => n.path)).toContain(B);
    await get().selectTab(id);
    expect(get()).toMatchObject({ activePath: null, folderPage: TOP, error: GONE });
  });

  it("says it once: the tab is then a folder tab", async () => {
    const id = await background(B);
    await moveAway(DIR);
    await get().selectTab(id);
    get().setError(null);
    await get().selectTab(1);
    get().setError(null);
    await get().selectTab(id);
    expect(get()).toMatchObject({ folderPage: TOP, error: null });
  });

  it("shows no page when the only Place went", async () => {
    const id = await background(B);
    await moveAway(PLACE);
    await get().selectTab(id);
    expect(get()).toMatchObject({ activePath: null, folderPage: null, error: GONE });
    expect(get().openingPath).toBeNull();
  });

  it("shows another Place when the note's Place went", async () => {
    const other = "/home/other";
    disk.dirs.add(other);
    useStore.setState({ places: [PLACE, other] });
    const id = await background(B);
    await moveAway(PLACE);
    await get().selectTab(id);
    expect(get()).toMatchObject({ folderPage: other, error: GONE });
  });

  it("says it when closing a tab brings up a gone note", async () => {
    await get().newTab({ path: B });
    await get().newTab({ path: D });
    remove(DIR);
    await get().closeTab();
    expect(get()).toMatchObject({ folderPage: TOP, error: GONE });
  });

  it("says it at launch for a restored tab", async () => {
    remove(DIR);
    localStorage.setItem("monocle:places", JSON.stringify([PLACE]));
    useStore.setState({ activePath: null });
    localStorage.setItem(
      "monocle:tabs",
      JSON.stringify({ tabs: [{ path: B, folder: null }], active: 0 }),
    );
    await get().init();
    expect(get()).toMatchObject({ activePath: null, folderPage: TOP, error: GONE });
  });

  it("shows no page for a folder tab whose folder went, and names no note", async () => {
    await get().newTab({ folder: DIR });
    const id = get().activeTab;
    await get().selectTab(1);
    await moveAway(TOP);
    get().setError(null);
    await get().selectTab(id);
    expect(get()).toMatchObject({ activePath: null, folderPage: PLACE, error: null });
  });

  it("says nothing for a note renamed or trashed in Monocle", async () => {
    const id = await background(B);
    await get().renameEntry(B, "E");
    await get().selectTab(id);
    expect(get()).toMatchObject({ activePath: `${DIR}/E.md`, error: null });
    await get().selectTab(1);
    await get().trashEntry(`${DIR}/E.md`);
    await get().selectTab(id);
    expect(get()).toMatchObject({ activePath: null, folderPage: DIR, error: null });
  });

  it("keeps the read's own error for a note that is still there", async () => {
    const id = await background(B);
    vi.mocked(readTextFile).mockRejectedValueOnce(new Error("Permission denied"));
    await get().selectTab(id);
    expect(get()).toMatchObject({ folderPage: DIR, error: "Error: Permission denied" });
  });

  it("opens a note outside every Place as before", async () => {
    const out = "/elsewhere/O.md";
    disk.files.set(out, OLD);
    const id = await background(out);
    await get().selectTab(id);
    expect(get()).toMatchObject({ activePath: out, error: null });
  });
});
