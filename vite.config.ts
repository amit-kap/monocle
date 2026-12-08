import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
// @ts-expect-error type error without @types/node package
import process from "node:process";
// @ts-expect-error type error without @types/node package
import { execSync } from "node:child_process";
// @ts-expect-error type error without @types/node package
import { readFileSync } from "node:fs";
const host = process.env.TAURI_DEV_HOST;

// The version comes from package.json; the build number is the commit count,
// read from git here and never stored in a file ("" when git is unavailable).
const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
function buildNumber(): string {
  try {
    const out = String(execSync("git rev-list --count HEAD", { stdio: ["ignore", "pipe", "ignore"] }));
    return /^\d+$/.test(out.trim()) ? out.trim() : "";
  } catch {
    return "";
  }
}

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), tailwindcss()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_BUILD__: JSON.stringify(buildNumber()),
  },
  // The tests touch localStorage and the DOM.
  test: { environment: "jsdom" },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`, and the demo notes: they
      //    are edited in the app, and a change Vite sees reloads the whole page.
      ignored: ["**/src-tauri/**", "**/demo/**"],
    },
  },
}));
