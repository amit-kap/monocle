import { getCurrentWindow } from "@tauri-apps/api/window";

export type Theme = "system" | "light" | "dark";

// v2: earlier builds saved a Light/Dark pick that pinned the app away from the
// OS. Dropping that key puts everyone back on System, the default.
/** Sent to the window when a theme is chosen. */
export const THEME_EVENT = "monocle:theme";

const THEME_KEY = "monocle:theme-v2";
try {
  localStorage.removeItem("monocle:theme");
} catch {
  // Storage can be blocked; the default theme still applies.
}

export function getStoredTheme(): Theme {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
  try {
    void getCurrentWindow()
      .setTheme(theme === "system" ? null : theme)
      .catch(() => {});
  } catch {
    // not running under Tauri
  }
}

export function storeTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Not remembered; the theme still applies now.
  }
  applyTheme(theme);
  window.dispatchEvent(new Event(THEME_EVENT));
}
