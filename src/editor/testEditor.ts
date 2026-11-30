import { afterEach } from "vitest";
import { Editor } from "@tiptap/core";
import { appExtensions } from "./extensions";

const live = new Set<Editor>();

// Destroy every editor after its test. A live editor's DOM observer keeps a
// timer that can fire after jsdom is torn down and fail the run with
// "document is not defined".
afterEach(() => {
  for (const editor of live) editor.destroy();
  live.clear();
});

// The same stack EditorPane mounts, so round-trip fixtures exercise what ships.
export function makeTestEditor(content = ""): Editor {
  const editor = new Editor({ extensions: appExtensions, content });
  live.add(editor);
  return editor;
}

/**
 * What lands on disk for a given markdown body. `toMarkdown` appends the
 * trailing newline, so expectations are written without it and wrapped here.
 */
export function onDisk(markdown: string): string {
  if (markdown.length === 0 || markdown.endsWith("\n")) return markdown;
  return `${markdown}\n`;
}