import { emit } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { settleToQuit } from "../store/useStore";
import { flushFolds } from "./folds";

let quitting = false;
/** The question about a failed save is on screen. */
let asking = false;
/** macOS holds its own quit until it is told "go" or "stay". */
let macWaits = false;

/** Tells `terminate.rs` how a quit that macOS started is going. */
function tellMac(state: "heard" | "ask" | "go" | "stay"): void {
  void emit("terminate-state", state).catch(() => {
    // not running under Tauri
  });
}

/**
 * The Quit item and ⌘Q: save, ask if the save fails, then close the window,
 * which ends the app. `destroy` skips the close handler, so nothing asks twice.
 */
export async function quitApp(): Promise<void> {
  if (quitting) return;
  quitting = true;
  let go = false;
  try {
    flushFolds();
    const appWindow = getCurrentWindow();
    go = await settleToQuit(async () => {
      asking = true;
      try {
        await appWindow.unminimize();
      } finally {
        if (macWaits) tellMac("ask");
      }
    });
    // While macOS waits, its own quit goes on instead, and a log out with it.
    if (go && !macWaits) await appWindow.destroy();
  } finally {
    quitting = false;
    asking = false;
    if (macWaits) tellMac(go ? "go" : "stay");
    macWaits = false;
  }
}

/**
 * Quit from the Dock, a log out, restart or shut down: the same, except that
 * macOS ends the app. A quit already being settled answers for this one too.
 */
export async function answerTerminate(): Promise<void> {
  macWaits = true;
  tellMac("heard");
  if (asking) tellMac("ask");
  await quitApp();
}
