import { getCurrentWindow } from "@tauri-apps/api/window";
import { settleToQuit } from "../store/useStore";
import { flushFolds } from "./folds";

let quitting = false;

/**
 * The Quit item and ⌘Q: save, ask if the save fails, then close the window,
 * which ends the app. `destroy` skips the close handler, so nothing asks twice.
 */
export async function quitApp(): Promise<void> {
  if (quitting) return;
  quitting = true;
  try {
    flushFolds();
    const appWindow = getCurrentWindow();
    if (await settleToQuit(() => appWindow.unminimize())) await appWindow.destroy();
  } finally {
    quitting = false;
  }
}
