import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { setWindowTitle } from "./lib/fs";
import { baseName } from "./lib/treeView";
import { emit, listen } from "@tauri-apps/api/event";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Sidebar } from "./components/Sidebar";
import { EditorPane } from "./components/EditorPane";
import { SettingsModal } from "./components/SettingsModal";
import { ModalHost } from "./components/ModalHost";
import { FolderPage } from "./components/FolderPage";
import { TopBar } from "./components/TopBar";
import { PathBar } from "./components/PathLine";
import { RightPanel } from "./components/RightPanel";
import { StatusBar } from "./components/StatusBar";
import { BusyStatus } from "./components/Spinner";
import { bufferMarkdown, runHistory } from "./lib/editorBuffer";
import { flushFolds } from "./lib/folds";
import { openNextInNewTab, useStore } from "./store/useStore";
import { modalOpen } from "./lib/modalFocus";
import {
  DISMISS,
  askUnsavedChanges,
  useModalPrompt,
} from "./store/useModalPrompt";

function App() {
  const init = useStore((s) => s.init);
  const createNote = useStore((s) => s.createNote);
  const activePath = useStore((s) => s.activePath);
  const error = useStore((s) => s.error);
  const setError = useStore((s) => s.setError);
  const folderPage = useStore((s) => s.folderPage);
  const opening = useStore((s) => s.openingPath !== null);
  const toggleLeft = useStore((s) => s.toggleLeft);
  const toggleRight = useStore((s) => s.toggleRight);
  const pathBarOpen = useStore((s) => s.pathBarOpen);

  // Keeps the tick on View ▸ Show Path Bar in step, from launch on.
  useEffect(() => {
    void (async () => {
      try {
        await emit("path-bar-state", pathBarOpen);
      } catch {
        // not running under Tauri
      }
    })();
  }, [pathBarOpen]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        unlisten = await listen<string[]>("open-file", (event) => {
          const paths = event.payload;
          if (paths.length > 0) {
            void useStore.getState().openExternalNote(paths[paths.length - 1]);
          }
        });
        await init();
        if (!cancelled) await invoke("frontend_ready");
      } catch {
        // not running under Tauri
      }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [init]);

  // A safety net under the watcher: coming back to the window reads again,
  // quietly, only the Places the watcher can't vouch for (a drive that is not
  // the startup volume, a watch that failed or lost events, a folder that was
  // replaced) and the linked notes. A Place it watched all along is current.
  // At most every 10 seconds, so switching apps back and forth doesn't repeat.
  useEffect(() => {
    let last = Date.now();
    const onFocus = () => {
      // Git may have moved while the window was away (a repository above
      // every Place is not watched). It is one quick call, so always ask.
      void useStore.getState().refreshGit();
      void useStore.getState().refreshGitDirty();
      if (Date.now() - last < 10_000) return;
      last = Date.now();
      void useStore.getState().catchUp();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  // Outside edits to markdown under the root arrive from the file watcher.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    let unlistenGit: (() => void) | undefined;
    let unlistenGone: (() => void) | undefined;
    let unlistenRescan: (() => void) | undefined;
    listen<string[]>("fs-change", (event) => {
      void useStore.getState().handleFsChange(event.payload);
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {
        // not running under Tauri
      });
    // Folders and files renamed away, which the disk no longer has.
    listen<string[]>("fs-gone", (event) => {
      void useStore.getState().handleFsGone(event.payload);
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlistenGone = fn;
      })
      .catch(() => {
        // not running under Tauri
      });
    // The watcher lost events (the OS asked for a rescan, or it failed).
    listen<string[]>("fs-rescan", (event) => {
      void useStore.getState().handleWatchLost(event.payload);
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlistenRescan = fn;
      })
      .catch(() => {
        // not running under Tauri
      });
    // A commit, checkout or push anywhere (an agent, the terminal) moved HEAD.
    listen<string[]>("git-change", (event) => {
      void useStore.getState().handleGitChange(event.payload);
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlistenGit = fn;
      })
      .catch(() => {
        // not running under Tauri
      });
    return () => {
      cancelled = true;
      unlisten?.();
      unlistenGit?.();
      unlistenGone?.();
      unlistenRescan?.();
    };
  }, []);

  // New Tab (⌘T) and Close Tab (⌘W) live in the app menu, so the menu shows
  // them and they work wherever the focus is. Closing the last tab closes the
  // window, which asks about unsaved edits on the way.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    listen<string>("menu", (event) => {
      if (useModalPrompt.getState().pending) return;
      const state = useStore.getState();
      // Settings… (⌘,) in the app menu: opens Settings, or closes it if open.
      // With Settings open, other app shortcuts are off; modal dialogs own the keyboard.
      if (event.payload === "settings") {
        if (useModalPrompt.getState().pending) return;
        const state = useStore.getState();
        if (state.settingsOpen) state.closeSettings();
        else state.openSettings();
        return;
      }
      if (modalOpen() || useStore.getState().settingsOpen || useModalPrompt.getState().pending) {
        return;
      }
      if (event.payload === "undo" || event.payload === "redo") {
        runHistory(event.payload);
        return;
      }
      if (event.payload === "toggle-path-bar") state.togglePathBar();
      if (event.payload === "new-tab") void state.newTab();
      if (event.payload === "close-tab") {
        void state.closeTab().then((closed) => {
          if (!closed) {
            void getCurrentWindow()
              .close()
              .catch((error) => useStore.getState().setError(String(error)));
          }
        });
      }
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {
        // not running under Tauri
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // ⌘-click opens a note or folder in a new tab, from the tree, the starred
  // list, search or a folder page alike.
  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.metaKey && event.button === 0) openNextInNewTab();
    }
    window.addEventListener("click", onClick, true);
    return () => window.removeEventListener("click", onClick, true);
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      // Shortcuts are ⌘ only (never Ctrl, which edits text on macOS) and a
      // held key does not repeat an app command.
      if (event.repeat) return;
      if (!event.metaKey || event.ctrlKey) return;
      // In the app the menu's Settings… item owns ⌘,; this serves the browser build.
      if (!isTauri() && event.key === ",") {
        if (useModalPrompt.getState().pending) return;
        event.preventDefault();
        const state = useStore.getState();
        if (state.settingsOpen) state.closeSettings();
        else state.openSettings();
        return;
      }
      if (modalOpen() || useModalPrompt.getState().pending || useStore.getState().settingsOpen) {
        return;
      }
      // ⌘\ hides the sidebar, ⌥⌘\ the right panel. `code`, not `key`: with
      // Option held, macOS reports a different character for the backslash.
      if (event.code === "Backslash") {
        event.preventDefault();
        if (event.altKey) toggleRight();
        else toggleLeft();
        return;
      }
      // Tabs: ⌘⇧[ and ⌘⇧] step through them, ⌘1–⌘8 pick one and ⌘9 the
      // last. ⌘T and ⌘W come from the app menu.
      if (!useModalPrompt.getState().pending) {
        const state = useStore.getState();
        if (event.shiftKey && !event.altKey && event.code === "BracketRight") {
          event.preventDefault();
          void state.cycleTab(1);
          return;
        }
        if (event.shiftKey && !event.altKey && event.code === "BracketLeft") {
          event.preventDefault();
          void state.cycleTab(-1);
          return;
        }
        const digit = /^Digit([1-9])$/.exec(event.code);
        if (!event.shiftKey && !event.altKey && digit) {
          event.preventDefault();
          void state.selectTabAt(Number(digit[1]) - 1);
          return;
        }
      }
      if (event.key.toLowerCase() === "n") {
        // The unsaved-changes prompt owns the keyboard while it is open.
        if (useModalPrompt.getState().pending) return;
        event.preventDefault();
        void createNote();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [createNote, toggleLeft, toggleRight]);

  const activeName = activePath ? baseName(activePath) : null;

  useEffect(() => {
    setWindowTitle(activeName ?? "Monocle").catch(() => {
      // Not running under Tauri.
    });
  }, [activeName]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let answered = false;
    const appWindow = getCurrentWindow();
    void appWindow
      .onCloseRequested(async (event) => {
        flushFolds();
        // Second pass, after the user picked save or discard: let it close.
        if (answered) return;
        const { status, activePath, save } = useStore.getState();
        if (status !== "dirty") return;
        // Hold the window open before awaiting the prompt; the callback returns
        // to Rust long before the user answers.
        event.preventDefault();
        const choice = await askUnsavedChanges(
          activePath?.split(/[\\/]/).pop() ?? null,
        );
        if (choice === DISMISS) return;
        if (choice === "save") {
          const markdown = bufferMarkdown();
          if (markdown === null) return;
          await save(markdown);
          if (useStore.getState().status === "error") return;
        }
        answered = true;
        await appWindow.destroy();
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => unlisten?.();
  }, []);

  // The sidebar runs to the top of the window, so the traffic lights sit over
  // it and each column carries its own top row: the sidebar's actions on the
  // left, the note's toolbar on the right.
  return (
    <div className="relative flex h-full w-full overflow-hidden">
      <Sidebar />
      <div className="flex h-full min-w-0 flex-1 flex-col">
        <TopBar />
        <PathBar />
        {/* One place for every open: over the editor, the empty screen and a
            folder page alike, so the note's text stays where it is. */}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" aria-busy={opening || undefined}>
          <div
            className="flex min-h-0 min-w-0 flex-1 flex-col"
            style={{ display: folderPage ? "none" : undefined }}
          >
            <EditorPane />
          </div>
          {folderPage && <FolderPage />}
          <BusyStatus
            active={opening}
            label="Opening"
            className="pointer-events-none absolute left-1/2 top-4 z-10 -translate-x-1/2 text-[var(--text-muted)] data-[busy]:rounded-full data-[busy]:bg-[var(--bg-menu)] data-[busy]:p-1.5 data-[busy]:shadow-[var(--shadow-menu)]"
            iconClassName="size-4"
          />
        </div>
        <StatusBar />
      </div>
      <RightPanel />
      <ModalHost />
      <SettingsModal />
      {error && (
        <button
          type="button"
          role="alert"
          aria-label={error}
          title="Dismiss"
          onClick={() => setError(null)}
          className="absolute bottom-3 right-3 max-w-[420px] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg-menu)] px-3 py-2 text-left text-[12px] text-[var(--danger)] shadow-[var(--shadow-menu)]"
        >
          {error}
        </button>
      )}
    </div>
  );
}

export default App;
