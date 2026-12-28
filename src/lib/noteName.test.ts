import { describe, expect, it } from "vitest";
import { isNote, noteExt, stripNoteExt } from "./noteName";

describe("noteName", () => {
  it("takes .md and .markdown in any case, at the end only", () => {
    expect(["a.md", "/p/a.markdown", "a.MD", "a.MarkDown"].every(isNote)).toBe(true);
    expect(["a.mdx", "a.md.txt", "md", "a.md "].some(isNote)).toBe(false);
  });

  it("strips the last extension and leaves other names alone", () => {
    expect(stripNoteExt("a.md.Markdown")).toBe("a.md");
    expect(stripNoteExt("a.txt")).toBe("a.txt");
  });

  it("gives the extension as written", () => {
    expect(noteExt("a.MARKDOWN")).toBe(".MARKDOWN");
    expect(noteExt("a.txt")).toBeUndefined();
  });
});
