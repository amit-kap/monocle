import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { convertFileSrc, isTauri } from "@tauri-apps/api/core";
import { resolveImagePath } from "../../lib/imagePath";

// The folder of the note currently open, set by the editor pane. Kept here
// rather than read from the store because the plugin is created once, before
// any note is open.
let baseDir: string | null = null;

export function setImageBaseDir(dir: string | null): void {
  baseDir = dir;
}

export function getImageBaseDir(): string | null {
  return baseDir;
}

/**
 * Flags a failed image on its wrapper (see ImageView), which CSS turns into a
 * placeholder box. The <img> keeps its src and the document is untouched, so
 * a later pass or a successful load can bring the image back.
 */
function markImageFailed(img: HTMLImageElement): void {
  img.closest(".image-node")?.setAttribute("data-failed", "");
}

function markImageLoaded(img: HTMLImageElement): void {
  img.closest(".image-node")?.removeAttribute("data-failed");
}

/**
 * Points every local <img> at Tauri's asset protocol, leaving the document
 * untouched so the note still saves with the author's own relative paths.
 *
 * The original path is stashed in `data-src` so this stays idempotent: the
 * rendered src is an asset URL, and re-running must resolve from the original
 * rather than treat the asset URL as the source path (which would leave a stale
 * image behind after switching notes).
 */
export function applyImageSources(root: HTMLElement): void {
  for (const img of root.querySelectorAll("img")) {
    const original = img.getAttribute("data-src") ?? img.getAttribute("src");
    if (original === null) continue;

    img.onerror = () => markImageFailed(img);
    img.onload = () => markImageLoaded(img);

    const local = resolveImagePath(original, baseDir);
    if (!local || !isTauri()) continue;
    const next = convertFileSrc(local);
    const failed = img.closest(".image-node")?.hasAttribute("data-failed") ?? false;
    // Leave an already-resolved image alone: resetting every src on each
    // transaction reloads the whole note's images on every keystroke.
    if (!failed && img.getAttribute("src") === next) continue;

    // Clearing the flag before the retry lets a file that now exists come
    // back; if it still fails, the error listener marks it again.
    markImageLoaded(img);
    img.setAttribute("data-src", original);
    img.setAttribute("data-local-src", local);
    img.src = next;
  }
}

export const LocalImages = Extension.create({
  name: "localImages",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        view: (view) => {
          applyImageSources(view.dom as HTMLElement);
          return {
            update: () => applyImageSources(view.dom as HTMLElement),
          };
        },
      }),
    ];
  },
});
