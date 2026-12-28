// Mounting the whole app. A test file declares its vi.mock calls first (they are
// hoisted above its imports), then boots from here.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { expect } from "vitest";
import App from "../App";
import { useStore } from "../store/useStore";
import { useModalPrompt } from "../store/useModalPrompt";
import { click, newContainer, q, tick } from "./dom";
import { fsMock } from "./mocks";
import { ROOT, TREE } from "./sample";

type State = Partial<ReturnType<typeof useStore.getState>>;

let root: Root | undefined;

export const get = () => useStore.getState();

/** Empties storage and the store, with `folder` as the one to reopen. */
export function resetStore(folder: string, setup: State = {}) {
  localStorage.clear();
  localStorage.setItem("monocle:lastFolder", folder);
  useModalPrompt.setState({ pending: null });
  useStore.setState({
    places: [],
    tree: [],
    notes: [],
    activePath: null,
    activeContent: "",
    diskText: "",
    liveText: "",
    folderPage: null,
    status: "idle",
    changes: {},
    error: null,
    view: "rich",
    tabs: [{ id: 1, path: null, folder: null }],
    activeTab: 1,
    ...setup,
  });
}

export async function mountApp(settle: number) {
  const mounted = createRoot(newContainer());
  root = mounted;
  await act(async () => {
    mounted.render(<App />);
  });
  await tick(settle);
}

/** A test that never booted leaves nothing to unmount. */
export function unmountApp() {
  act(() => root?.unmount());
}

/** Starts the app on the sample folder (see sample.ts). */
export async function boot(setup: State = {}, settle = 20) {
  fsMock.writes.length = 0;
  fsMock.trashed.length = 0;
  fsMock.tree = TREE;
  resetStore(ROOT, {
    favorites: [],
    recents: [],
    collapsedPlaces: new Set(),
    expanded: new Set(),
    selectedDir: null,
    leftOpen: true,
    rightOpen: true,
    pathBarOpen: true,
    rightSections: { outline: true, changes: true, context: false },
    settingsOpen: false,
    settingsSection: "files",
    renamingPath: null,
    ...setup,
  });
  await mountApp(settle);
}

/** Expands a right panel section, leaving it alone when it is already open. */
export function openSection(id: "outline" | "changes" | "context") {
  const header = q(`[data-section='${id}']`)!;
  if (header.getAttribute("aria-expanded") !== "true") click(header);
  expect(header.getAttribute("aria-expanded")).toBe("true");
}

export async function openClaude() {
  await act(async () => {
    await useStore.getState().openNote(`${ROOT}/CLAUDE.md`);
  });
  await tick(30);
}
