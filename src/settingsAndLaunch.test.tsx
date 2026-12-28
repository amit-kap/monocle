import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { boot, openClaude, unmountApp } from "./testing/app";
import { click, key, q, qa, text, tick } from "./testing/dom";
import { fsMock, invoke } from "./testing/mocks";
import { HOME, ROOT, TEXTS } from "./testing/sample";

// Plan conformance (brief-gap-plan.md), run against the whole app with the file
// system mocked: trash, copy, settings, the window and launch.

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

describe("G7 trash, copy, settings", () => {
  it("Settings opens with the button and ⌘, and has Files, Appearance and About", async () => {
    await boot();
    key({ key: ",", metaKey: true });
    await tick();
    expect(q("[data-settings]")).not.toBeNull();
    expect(qa("[data-settings-section]").map((b) => b.dataset.settingsSection)).toEqual(["files", "appearance", "shortcuts", "about"]);
    expect(text()).toContain("Places");
  });

  it("the hidden-files toggle lives in Settings, off by default", async () => {
    await boot();
    act(() => useStore.getState().openSettings());
    await tick();
    const toggle = q("[data-hidden-toggle]")!;
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    await act(async () => {
      toggle.click();
    });
    await tick();
    expect(useStore.getState().showHidden).toBe(true);
    expect(localStorage.getItem("monocle:showHidden")).toBe("1");
  });

  it("Copy for agent offers the path reference, full contents and current section", async () => {
    await boot({ home: HOME });
    await openClaude();
    click(q("[data-copy-button]"));
    await tick(30);
    const menu = q("[data-copy-menu]")!;
    expect(menu.textContent).toContain("Path reference");
    expect(menu.textContent).toContain("@CLAUDE.md");
    expect(menu.textContent).toContain("Full contents");
    expect(menu.textContent).toContain("Current section");
    const items = Array.from(menu.querySelectorAll("button"));
    click(items[0]);
    await tick();
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith("@CLAUDE.md");
    click(q("[data-copy-button]"));
    click(Array.from(q("[data-copy-menu]")!.querySelectorAll("button"))[1]);
    await tick();
    const written = vi.mocked(navigator.clipboard.writeText).mock.calls.slice(-1)[0][0];
    expect(written.startsWith('<file name="CLAUDE.md">')).toBe(true);
  });

  it("Copy for agent copies the path of the note open at click time", async () => {
    await boot({ home: HOME });
    await openClaude();
    click(q("[data-copy-button]"));
    await tick(30);
    expect(q("[data-copy-menu]")!.textContent).toContain("@CLAUDE.md");
    click(q("[data-copy-button]"));
    await act(async () => {
      await useStore.getState().openNote(`${ROOT}/README.md`);
    });
    await tick(20);
    click(q("[data-copy-button]"));
    const items = Array.from(q("[data-copy-menu]")!.querySelectorAll("button"));
    click(items[0]);
    await tick();
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith("@README.md");
  });

  it("Copy current section copies the heading the cursor is under, to the next of its level", async () => {
    const { setCursorHeadingProvider } = await import("./lib/editorBuffer");
    await boot({ home: HOME });
    await openClaude();
    setCursorHeadingProvider(() => 1);
    click(q("[data-copy-button]"));
    await tick(20);
    expect(q("[data-copy-menu]")!.textContent).toContain("Build and run");
    click(Array.from(q("[data-copy-menu]")!.querySelectorAll("button"))[2]);
    await tick();
    const written = vi.mocked(navigator.clipboard.writeText).mock.calls.slice(-1)[0][0];
    expect(written).toBe("## Build and run\n\nUse pnpm.\n\n![](assets/x.png)");
  });

  it("Move to Trash sends a file to the Trash straight away", async () => {
    await boot();
    await act(async () => {
      await useStore.getState().trashEntry(`${ROOT}/README.md`);
    });
    expect(fsMock.trashed).toEqual([`${ROOT}/README.md`]);
  });

  it("Move to Trash on the open note with unsaved edits asks, cancels autosave and writes nothing", async () => {
    await boot();
    await openClaude();
    const input = q<HTMLInputElement>("[data-prop-input]")!;
    await act(async () => {
      input.focus();
      input.value = "Changed";
      input.blur();
    });
    await tick();
    expect(useStore.getState().status).toBe("dirty");
    let done: Promise<void>;
    await act(async () => {
      done = useStore.getState().trashEntry(`${ROOT}/CLAUDE.md`);
    });
    await tick();
    expect(q(".modal-card")!.textContent).toContain("Unsaved changes");
    expect(fsMock.trashed).toEqual([]);
    click(Array.from(qa("button")).find((b) => b.textContent === "Discard changes")!);
    await act(async () => {
      await done;
    });
    await tick(1100);
    expect(fsMock.writes).toEqual([]);
    expect(fsMock.trashed).toContain(`${ROOT}/CLAUDE.md`);
  });

  it("Move to Trash on a folder with files asks first, naming the count", async () => {
    await boot();
    let done: Promise<void>;
    await act(async () => {
      done = useStore.getState().trashEntry(`${ROOT}/docs`);
    });
    await tick();
    expect(q(".modal-card")!.textContent).toContain("2 files");
    expect(fsMock.trashed).toEqual([]);
    click(Array.from(qa("button")).find((b) => b.textContent === "Move to Trash" && b.classList.contains("modal-btn"))!);
    await act(async () => {
      await done;
    });
    expect(fsMock.trashed).toEqual([`${ROOT}/docs`]);
  });
});

describe("window chrome", () => {
  it("grants window close (not only destroy) so ⌘W on the last tab can close", async () => {
    const conf = Object.values(
      import.meta.glob("../src-tauri/capabilities/default.json", {
        query: "?raw",
        import: "default",
        eager: true,
      }) as Record<string, string>,
    )[0];
    expect(conf).toContain('"core:window:allow-close"');
    expect(conf).toContain('"core:window:allow-destroy"');
  });

  it("limits file and image scopes to picked Places and sets a CSP", async () => {
    const conf = JSON.parse(
      Object.values(
        import.meta.glob("../src-tauri/tauri.conf.json", {
          query: "?raw",
          import: "default",
          eager: true,
        }) as Record<string, string>,
      )[0],
    );
    expect(conf.app.security.csp).toContain("default-src 'self'");
    expect(conf.app.security.csp).toContain("asset:");
    expect(conf.app.security.csp).toContain("http://ipc.localhost");
    // Nothing is allowed until a Place is picked; inside one, images in
    // dot-folders such as .github/assets load too.
    expect(conf.app.security.assetProtocol.scope).toEqual({
      allow: [],
      requireLiteralLeadingDot: false,
    });
    const cap = JSON.parse(
      Object.values(
        import.meta.glob("../src-tauri/capabilities/default.json", {
          query: "?raw",
          import: "default",
          eager: true,
        }) as Record<string, string>,
      )[0],
    );
    const perms = JSON.stringify(cap.permissions);
    expect(perms).not.toContain("fs:allow-write-text-file");
    expect(perms).not.toContain("fs:allow-mkdir");
    // Its app-folder scope is recompiled on every read (T100) and never used.
    expect(perms).not.toContain("fs:default");
    expect(perms).not.toContain("fs:allow-remove");
    expect(perms).not.toContain("fs:scope");
    expect(perms).not.toContain("**");
    await boot();
    await tick(30);
    expect(
      invoke.mock.calls.some(
        ([cmd, args]) =>
          cmd === "set_places" &&
          Array.isArray((args as { places?: string[] })?.places),
      ),
    ).toBe(true);
  });

  it("names a note outside every Place after its file", async () => {
    TEXTS["/elsewhere/lone.md"] = "# Lone\n";
    await boot();
    await act(async () => {
      await useStore.getState().openNote("/elsewhere/lone.md");
    });
    await tick(30);
    expect((q('textarea[placeholder="Untitled"]') as HTMLTextAreaElement).value).toBe("lone");
    expect(invoke).toHaveBeenCalledWith("set_window_title", { title: "lone.md" });
    delete TEXTS["/elsewhere/lone.md"];
  });

  it("names the window through the command that re-centres the traffic lights", async () => {
    await boot();
    await tick(30);
    expect(invoke.mock.calls.some(([cmd]) => cmd === "set_window_title")).toBe(true);
  });

  it("reserves the traffic lights' room in a div of its own", async () => {
    await boot();
    const slot = q("[data-traffic-lights]") as HTMLElement;
    expect(slot).not.toBeNull();
    expect(slot.style.width).toBe("72px");
    expect(slot.style.height).toBe("48px");
  });

  it("keeps the traffic lights centred on the 48px top row", async () => {
    const { TOP_ROW_HEIGHT } = await import("./lib/layout");
    const rust = Object.values(
      import.meta.glob("../src-tauri/src/traffic_lights.rs", {
        query: "?raw",
        import: "default",
        eager: true,
      }) as Record<string, string>,
    )[0];
    // The native side centres the lights on a row of the same height.
    expect(rust).toContain(`pub const TOP_ROW_HEIGHT: f64 = ${TOP_ROW_HEIGHT}.0;`);
    // No hand-tuned position is left in the window config.
    const conf = Object.values(
      import.meta.glob("../src-tauri/tauri.conf.json", {
        query: "?raw",
        import: "default",
        eager: true,
      }) as Record<string, string>,
    )[0];
    expect(conf).not.toContain("trafficLightPosition");
    // The three top rows all use the same height class.
    for (const name of ["Sidebar", "TopBar", "RightPanel"]) {
      const src = (
        Object.values(
          import.meta.glob("./components/*.tsx", { query: "?raw", import: "default", eager: true }),
        ) as string[]
      ).find((_text, i) => Object.keys(import.meta.glob("./components/*.tsx"))[i].endsWith(`/${name}.tsx`));
      expect(src).toContain("relative flex h-12");
    }
  });
});

describe("first launch", () => {
  it("starts with the home folder as the only place and selects the first markdown file", async () => {
    await boot();
    localStorage.removeItem("monocle:lastFolder");
    localStorage.removeItem("monocle:places");
    useStore.setState({ places: [], tree: [], notes: [], activePath: null });
    await act(async () => {
      await useStore.getState().init();
    });
    const state = useStore.getState();
    expect(state.places).toEqual([state.home]);
    expect(state.activePath).toBe(state.notes[0].path);
    expect(state.activePath).not.toBeNull();
    // From then on the app returns to where it was left, without re-picking.
    expect(localStorage.getItem("monocle:places")).toBe(JSON.stringify([state.home]));
  });
});

describe("launch", () => {
  async function relaunch() {
    useStore.setState({ activePath: null, tree: [], notes: [] });
    await act(async () => {
      await useStore.getState().init();
    });
  }

  it("reopens the note that was open last time", async () => {
    await boot();
    await act(async () => {
      await useStore.getState().openNote(`${ROOT}/README.md`);
    });
    expect(localStorage.getItem("monocle:lastNote")).toBe(`${ROOT}/README.md`);
    await relaunch();
    expect(useStore.getState().activePath).toBe(`${ROOT}/README.md`);
  });

  it("opens the first note when the last one is gone", async () => {
    await boot();
    localStorage.setItem("monocle:lastNote", `${ROOT}/deleted.md`);
    await relaunch();
    const state = useStore.getState();
    expect(state.activePath).toBe(state.notes[0].path);
  });
});
