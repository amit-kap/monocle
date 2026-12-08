import { beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { SettingsModal } from "./SettingsModal";
import { useStore } from "../store/useStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SettingsModal About", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("shows the version and both links", () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    act(() => useStore.getState().openSettings());
    act(() => root.render(<SettingsModal />));
    act(() => {
      container.querySelector<HTMLButtonElement>("[data-settings-section='about']")!.click();
    });
    expect(container.querySelector("[data-app-version]")!.textContent).toMatch(/^Monocle \d+\.\d+/);
    const links = [...container.querySelectorAll<HTMLAnchorElement>("[data-about-link]")];
    expect(links.map((a) => [a.textContent, a.href])).toEqual([
      ["GitHub", "https://github.com/amit-kap/monocle"],
      ["Releases", "https://github.com/amit-kap/monocle/releases"],
    ]);
    act(() => root.unmount());
  });
});
