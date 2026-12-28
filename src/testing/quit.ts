// Quitting and closing the window, for the tests that watch what happens to
// text still being typed.
import { act } from "react";
import { vi } from "vitest";
import { wait } from "./dom";
import { listenHandlers, windowMock } from "./mocks";

export const win = {
  destroy: vi.fn(async () => {}),
  unminimize: vi.fn(async () => {}),
  close: null as null | ((event: { preventDefault: () => void }) => Promise<void>),
};

/** A window that keeps the app's close handler in `win.close`. */
export const closingWindowMock = () =>
  windowMock({
    onCloseRequested: vi.fn(async (handler: typeof win.close) => {
      win.close = handler;
      return () => {};
    }),
    destroy: win.destroy,
    unminimize: win.unminimize,
  });

export async function quit() {
  await act(async () => {
    listenHandlers.get("menu")!({ payload: "quit" });
  });
  await wait();
}
export async function closeWindow() {
  const preventDefault = vi.fn();
  await act(async () => {
    await win.close!({ preventDefault });
  });
  return preventDefault;
}
