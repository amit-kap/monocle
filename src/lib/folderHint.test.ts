import { describe, expect, it } from "vitest";
import { folderHint, nameIndex } from "./folderHint";

const index = (...paths: string[]) =>
  nameIndex(paths.map((path) => ({ name: path.slice(path.lastIndexOf("/") + 1), path })));

describe("folderHint", () => {
  it("shows nothing for a unique name", () => {
    const notes = index("/p/monocle/AGENTS.md", "/p/monocle/README.md");
    expect(folderHint("/p/monocle/AGENTS.md", notes)).toBeNull();
  });

  it("shows the folder when another note has the name", () => {
    const notes = index("/p/monocle/AGENTS.md", "/p/duet/AGENTS.md");
    expect(folderHint("/p/monocle/AGENTS.md", notes)).toBe("monocle");
    expect(folderHint("/p/duet/AGENTS.md", notes)).toBe("duet");
  });

  it("shows more of the path when the folder names match too", () => {
    const notes = index(
      "/p/monocle/docs/prd.md",
      "/p/duet/docs/prd.md",
      "/p/glaze/prd.md",
    );
    expect(folderHint("/p/monocle/docs/prd.md", notes)).toBe("monocle/docs");
    expect(folderHint("/p/duet/docs/prd.md", notes)).toBe("duet/docs");
    expect(folderHint("/p/glaze/prd.md", notes)).toBe("glaze");
  });

  it("shows the whole path when it is the end of another one", () => {
    const notes = index("/docs/a.md", "/p/docs/a.md");
    expect(folderHint("/docs/a.md", notes)).toBe("docs");
    expect(folderHint("/p/docs/a.md", notes)).toBe("p/docs");
  });

  it("counts a file listed by two nested Places once", () => {
    const notes = index("/me/.claude/CLAUDE.md", "/me/.claude/CLAUDE.md");
    expect(folderHint("/me/.claude/CLAUDE.md", notes)).toBeNull();
  });

  it("compares against open notes outside every Place", () => {
    const notes = index("/p/monocle/AGENTS.md");
    const open = ["/p/monocle/AGENTS.md", "/tmp/clone/AGENTS.md"];
    expect(folderHint("/p/monocle/AGENTS.md", notes, open)).toBe("monocle");
    expect(folderHint("/tmp/clone/AGENTS.md", notes, open)).toBe("clone");
  });

  it("ignores case and the markdown extension in names", () => {
    const notes = index("/p/a/Notes.md", "/p/b/notes.markdown");
    expect(folderHint("/p/a/Notes.md", notes)).toBe("a");
    expect(folderHint("/p/b/notes.markdown", notes)).toBe("b");
  });

  it("shows the folder for two extensions side by side", () => {
    const notes = index("/p/a/todo.md", "/p/a/todo.markdown");
    expect(folderHint("/p/a/todo.md", notes)).toBe("a");
  });

  it("builds the index once per list of notes", () => {
    const list = [{ name: "a.md", path: "/p/a.md" }];
    expect(nameIndex(list)).toBe(nameIndex(list));
  });
});
