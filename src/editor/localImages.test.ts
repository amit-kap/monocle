import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Pretend to be running under Tauri so the asset-protocol branch is exercised.
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  convertFileSrc: (path: string) =>
    `asset://localhost${encodeURIComponent(path)}`,
}));

import { makeTestEditor, onDisk } from "./testEditor";
import { toMarkdown } from "../lib/markdown";
import {
  applyImageSources,
  setImageBaseDir,
} from "./extensions/LocalImages";

function images(editor: ReturnType<typeof makeTestEditor>): HTMLImageElement[] {
  return [...editor.view.dom.querySelectorAll("img")].filter(
    (img) => !img.classList.contains("ProseMirror-separator"),
  );
}

const NOTE = [
  "# Images",
  "",
  "![relative](diagram.png)",
  "",
  "![nested](sub/shot.png)",
  "",
  "![remote](https://example.com/a.png)",
  "",
  "![data](data:image/png;base64,AAAA)",
].join("\n");

describe("local image sources", () => {
  beforeEach(() => setImageBaseDir("/Users/me/notes"));
  afterEach(() => setImageBaseDir(null));

  it("rewrites a relative path to an asset url", () => {
    const editor = makeTestEditor(NOTE);
    applyImageSources(editor.view.dom as HTMLElement);

    const [relative] = images(editor);
    expect(relative.getAttribute("data-local-src")).toBe(
      "/Users/me/notes/diagram.png",
    );
    expect(relative.getAttribute("src")).toContain("asset://localhost");
    editor.destroy();
  });

  it("resolves a subfolder path against the note's folder", () => {
    const editor = makeTestEditor(NOTE);
    applyImageSources(editor.view.dom as HTMLElement);

    const nested = images(editor)[1];
    expect(nested.getAttribute("data-local-src")).toBe(
      "/Users/me/notes/sub/shot.png",
    );
    editor.destroy();
  });

  it("leaves remote and data sources alone", () => {
    const editor = makeTestEditor(NOTE);
    applyImageSources(editor.view.dom as HTMLElement);

    const [, , remote, data] = images(editor);
    expect(remote.getAttribute("src")).toBe("https://example.com/a.png");
    expect(data.getAttribute("src")).toBe("data:image/png;base64,AAAA");
    editor.destroy();
  });

  it("does not touch the document, so the note still saves its own paths", () => {
    const editor = makeTestEditor(NOTE);
    const before = JSON.stringify(editor.getJSON());
    applyImageSources(editor.view.dom as HTMLElement);
    expect(JSON.stringify(editor.getJSON())).toBe(before);
    expect(toMarkdown(editor)).toBe(onDisk(NOTE));
    editor.destroy();
  });

  it("keeps the author's path in data-src so it can be re-resolved", () => {
    const editor = makeTestEditor("![a diagram](diagram.png)\n");
    applyImageSources(editor.view.dom as HTMLElement);

    const [img] = images(editor);
    expect(img.getAttribute("data-src")).toBe("diagram.png");
    editor.destroy();
  });

  it("re-resolves from the original path after the note changes", () => {
    const editor = makeTestEditor("![x](diagram.png)\n");
    applyImageSources(editor.view.dom as HTMLElement);
    const first = images(editor)[0].getAttribute("src");

    // Switching notes leaves the rendered asset url in the DOM. Re-running must
    // resolve from the stashed original, or the image keeps pointing at the
    // previous note's folder.
    setImageBaseDir("/Users/me/other");
    applyImageSources(editor.view.dom as HTMLElement);

    const img = images(editor)[0];
    expect(img.getAttribute("data-local-src")).toBe("/Users/me/other/diagram.png");
    expect(img.getAttribute("src")).not.toBe(first);
    editor.destroy();
  });

  it("is idempotent", () => {
    const editor = makeTestEditor(NOTE);
    const dom = editor.view.dom as HTMLElement;
    applyImageSources(dom);
    const once = images(editor).map((i) => i.getAttribute("src"));
    applyImageSources(dom);
    applyImageSources(dom);
    expect(images(editor).map((i) => i.getAttribute("src"))).toEqual(once);
    editor.destroy();
  });

  function failed(img: HTMLImageElement): boolean {
    return img.closest(".image-node")!.hasAttribute("data-failed");
  }

  it("shows a placeholder with the alt text when a load fails", () => {
    const editor = makeTestEditor("![the diagram](missing.png)\n");
    applyImageSources(editor.view.dom as HTMLElement);

    const [img] = images(editor);
    expect(failed(img)).toBe(false);
    img.dispatchEvent(new Event("error"));

    expect(failed(img)).toBe(true);
    const box = img.closest(".image-node")!.querySelector(".image-placeholder")!;
    expect(box.querySelector("svg")).not.toBeNull();
    expect(box.textContent).toBe("the diagram");
    // The author's path survives, so a later pass can re-resolve.
    expect(img.getAttribute("data-src")).toBe("missing.png");
    editor.destroy();
  });

  it("falls back to the file name when there is no alt text", () => {
    const editor = makeTestEditor("![](assets/shots/gone%20one.png)\n");
    applyImageSources(editor.view.dom as HTMLElement);
    const [img] = images(editor);
    img.dispatchEvent(new Event("error"));

    const label = img
      .closest(".image-node")!
      .querySelector(".image-placeholder-label")!;
    expect(label.textContent).toBe("gone one.png");
    editor.destroy();
  });

  it("marks remote failures too", () => {
    const editor = makeTestEditor("![x](https://example.com/gone.png)\n");
    applyImageSources(editor.view.dom as HTMLElement);

    const [img] = images(editor);
    img.dispatchEvent(new Event("error"));
    expect(failed(img)).toBe(true);
    editor.destroy();
  });

  it("leaves the document and markdown untouched when an image fails", () => {
    const editor = makeTestEditor("![x](missing.png)\n");
    const before = JSON.stringify(editor.getJSON());
    applyImageSources(editor.view.dom as HTMLElement);
    images(editor)[0].dispatchEvent(new Event("error"));

    expect(JSON.stringify(editor.getJSON())).toBe(before);
    expect(toMarkdown(editor)).toBe(onDisk("![x](missing.png)"));
    editor.destroy();
  });

  it("clears the placeholder when the image loads", () => {
    const editor = makeTestEditor("![x](diagram.png)\n");
    applyImageSources(editor.view.dom as HTMLElement);

    const img = images(editor)[0];
    img.dispatchEvent(new Event("error"));
    expect(failed(img)).toBe(true);
    img.dispatchEvent(new Event("load"));
    expect(failed(img)).toBe(false);
    editor.destroy();
  });

  it("clears the placeholder when a pass resolves the source again", () => {
    const editor = makeTestEditor("![x](diagram.png)\n");
    const dom = editor.view.dom as HTMLElement;
    applyImageSources(dom);

    const img = images(editor)[0];
    img.dispatchEvent(new Event("error"));
    applyImageSources(dom);

    expect(failed(img)).toBe(false);
    expect(img.getAttribute("src")).toContain("asset://localhost");
    editor.destroy();
  });

  it("clears the placeholder when the image's src changes", () => {
    const editor = makeTestEditor("![x](missing.png)\n");
    applyImageSources(editor.view.dom as HTMLElement);
    images(editor)[0].dispatchEvent(new Event("error"));
    expect(failed(images(editor)[0])).toBe(true);

    editor.commands.setNodeSelection(1);
    editor.commands.updateAttributes("image", { src: "fixed.png" });

    const next = images(editor)[0];
    expect(failed(next)).toBe(false);
    expect(next.getAttribute("data-src")).toBe("fixed.png");
    editor.destroy();
  });

  it("leaves relative paths alone when no note is open", () => {
    setImageBaseDir(null);
    const editor = makeTestEditor("![x](diagram.png)\n");
    applyImageSources(editor.view.dom as HTMLElement);

    const [img] = images(editor);
    expect(img.getAttribute("src")).toBe("diagram.png");
    expect(img.getAttribute("data-local-src")).toBeNull();
    editor.destroy();
  });
});