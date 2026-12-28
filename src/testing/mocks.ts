// Stand-ins for the Tauri packages and ./lib/fs. vi.mock is hoisted and applies
// to one test file, so each file calls it and loads a factory from here. This
// module must not import anything that is mocked.
import { vi } from "vitest";
import type { TreeNode } from "../types";
import { ROOT, TEXTS } from "./sample";

/** What the default fs mock reads and records; `boot` resets it. */
export const fsMock = {
  writes: [] as [string, string][],
  trashed: [] as string[],
  tree: [] as TreeNode[],
};

export const listenHandlers = new Map<string, (event: { payload: unknown }) => void>();
export const emit = vi.fn(async (_name: string, _payload?: unknown) => {});
export const invoke = vi.fn(async (cmd: string, _args?: unknown): Promise<unknown> =>
  cmd === "save_asset" ? "assets/image-1.png" : undefined,
);

export const windowMock = (overrides: Record<string, unknown> = {}) => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn(async () => {}),
    onCloseRequested: vi.fn(async () => () => {}),
    close: vi.fn(async () => {}),
    destroy: vi.fn(async () => {}),
    ...overrides,
  }),
});

/** `listen` records its handler in `listenHandlers`. */
export const eventMock = (extra: Record<string, unknown> = {}) => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    listenHandlers.set(name, handler);
    return () => listenHandlers.delete(name);
  }),
  ...extra,
});

export const coreMock = (
  invoke: (cmd: string, args?: unknown) => unknown,
  isTauri: () => boolean = () => false,
) => ({
  invoke,
  isTauri,
  convertFileSrc: (p: string) => p,
});

export const pathMock = () => ({
  homeDir: vi.fn(async () => "/Users/me"),
  dirname: vi.fn(async (p: string) => p.slice(0, p.lastIndexOf("/"))),
  join: vi.fn(async (...parts: string[]) => parts.join("/")),
  normalize: vi.fn(async (p: string) => p),
});

export const openerMock = () => ({ revealItemInDir: vi.fn(), openUrl: vi.fn(async () => {}) });

export const dialogMock = () => ({ open: vi.fn(async () => null) });

export const pluginFsMock = (exists: (path: string) => Promise<boolean> = async () => true) => ({
  readDir: vi.fn(),
  exists: vi.fn(exists),
  readTextFile: vi.fn(),
  rename: vi.fn(),
  stat: vi.fn(async () => ({ size: 0 })),
});

/** ./lib/fs over the sample tree and notes. */
export const libFsMock = (actual: typeof import("../lib/fs")) => ({
  ...actual,
  readTree: vi.fn(async () => fsMock.tree),
  readNote: vi.fn(async (p: string) => TEXTS[p] ?? ""),
  writeNote: vi.fn(async (p: string, c: string) => {
    fsMock.writes.push([p, c]);
  }),
  renameNoteFile: vi.fn(async (p: string, name: string) =>
    `${p.slice(0, p.lastIndexOf("/"))}/${name.trim().replace(/\.md$/, "")}.md`,
  ),
  pathExists: vi.fn(async (p: string) => p === `${ROOT}/docs/architecture.md` || p.endsWith("/CLAUDE.md")),
  trashPath: vi.fn(async (p: string) => {
    fsMock.trashed.push(p);
  }),
  createNoteFile: vi.fn(async () => `${ROOT}/untitled.md`),
  createDirectory: vi.fn(async () => `${ROOT}/untitled folder`),
  startWatch: vi.fn(async () => {}),
});
