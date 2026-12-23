import { describe, expect, it, vi } from "vitest";
import { linkedFiles, runChecks } from "./context";
import { extractReferences } from "./outline";
import { LinkIndex } from "./linkIndex";
import { noteIndex, parseWiki, resolveWiki } from "./wikiLink";

describe("resolveWiki", () => {
  const paths = [
    "/p/Note.md",
    "/p/a/Note.md",
    "/p/a/deep/er/Note.md",
    "/p/b/Note.markdown",
    "/p/c/Note.md",
    "/p/x/folder/Other.md",
    "/p/y/Folder/other.MD",
    "/p/Café.md".normalize("NFD"),
    "/p/v1.2.md",
  ];
  const to = (target: string, from = "/p/a/from.md") => resolveWiki(target, from, paths);

  it("ignores case, the extension and the Unicode form", () => {
    for (const target of ["note", "NOTE.md", "Note.markdown"]) expect(to(target)).toBe("/p/a/Note.md");
    expect(to("café".normalize("NFC"))).toBe("/p/Café.md".normalize("NFD"));
    expect(to("v1.2")).toBe("/p/v1.2.md");
  });

  it("matches the folders named against the end of the path", () => {
    expect(to("folder/other")).toBe("/p/x/folder/Other.md");
    expect(to("y/folder/other")).toBe("/p/y/Folder/other.MD");
    expect(to("older/other")).toBeNull();
    expect(to("nothing")).toBeNull();
  });

  it("takes the closest folder, then the shallower path, then the alphabet", () => {
    expect(to("Note", "/p/a/deep/er/from.md")).toBe("/p/a/deep/er/Note.md");
    expect(to("Note", "/p/a/deep/from.md")).toBe("/p/a/deep/er/Note.md");
    expect(to("Note", "/p/a/other/from.md")).toBe("/p/a/Note.md");
    expect(to("Note", "/p/zz/from.md")).toBe("/p/Note.md");
    expect(resolveWiki("Note", "/q/from.md", ["/p/c/Note.md", "/p/b/Note.md"])).toBe("/p/b/Note.md");
    expect(resolveWiki("Note", "/q/from.md", ["/p/b/Note.md", "/p/c/Note.md"])).toBe("/p/b/Note.md");
  });

  it("reads heading and alias apart from the target", () => {
    expect(parseWiki("[[f/Note.md#A b|shown]]")).toEqual({ target: "f/Note.md", heading: "A b", label: "shown" });
    expect(parseWiki("[[Note\\|x]]")).toEqual({ target: "Note", heading: "", label: "x" });
    expect(parseWiki("[[Note#H]]").label).toBe("Note#H");
  });

  it("builds the index once per notes array", () => {
    const notes = paths.map((path) => ({ path }));
    expect(noteIndex(notes)).toBe(noteIndex(notes));
  });
});

describe("wiki links in the scanner", () => {
  const wiki = (text: string) =>
    extractReferences(text)
      .filter((r) => r.kind === "wiki")
      .map((r) => r.target);

  it("finds them outside code, HTML and escapes", () => {
    const text = [
      "[[a]] [[b|x]] [[c#h]] | [[d\\|x]] |",
      "`[[no1]]` ``x ` [[no2]]`` \\[\\[no3]] \\[[no4]] [[]] ![[no5]] \\![[e]]",
      "```",
      "[[no6]]",
      "```",
      'x <!-- [[no7]] --> <span title="[[no8]]">[[f]]</span>',
      "<!--",
      "[[no9]]",
      "-->",
      "<div>",
      "[[no10]]",
      "</div>",
      "",
      "[[g]](https://e.com) [see [[no11]]](x) [[h]][ref] ` [[i]]",
    ].join("\n");
    expect(wiki(text)).toEqual(["a", "b", "c", "d", "e", "f", "i"]);
  });

  it("counts them in Linked files and Checks", async () => {
    const notes = [{ path: "/p/a.md" }, { path: "/p/b.md" }];
    const text = "## S\n\n[[b]] [[a]] [[gone#x|y]] [b](b.md)\n";
    expect(linkedFiles(text, "/p/a.md", () => noteIndex(notes))).toEqual(["/p/b.md"]);
    expect(await runChecks(text, "/p/a.md", async () => true, () => noteIndex(notes))).toEqual([
      { message: "Broken link to gone", section: "S" },
    ]);
  });
});

describe("wiki backlinks", () => {
  it("move when a note is added or removed, without reading the source again", async () => {
    const files: Record<string, string> = {
      "/p/x/from.md": "see [[target]] and [[later|soon]]",
      "/p/target.md": "plain",
    };
    const read = vi.fn(async (path: string) => files[path]);
    const index = new LinkIndex({ read });
    const run = () => index.run(new AbortController().signal);
    const notes = (...paths: string[]) => paths.map((path) => ({ path }));
    index.sync(notes("/p/x/from.md", "/p/target.md"), {});
    await run();
    expect(index.backlinks("/p/target.md")).toEqual(["/p/x/from.md"]);
    read.mockClear();

    // A closer note of the same name takes the link.
    files["/p/x/target.md"] = "plain";
    const version = index.getState().version;
    index.sync(notes("/p/x/from.md", "/p/target.md", "/p/x/target.md"), {});
    expect(index.getState().version).toBeGreaterThan(version);
    expect(index.backlinks("/p/target.md")).toEqual([]);
    expect(index.backlinks("/p/x/target.md")).toEqual(["/p/x/from.md"]);
    await run();

    // Removed again: the link goes back.
    index.sync(notes("/p/x/from.md", "/p/target.md", "/p/later.md"), {});
    expect(index.backlinks("/p/target.md")).toEqual(["/p/x/from.md"]);
    expect(index.backlinks("/p/later.md")).toEqual(["/p/x/from.md"]);
    await run();
    expect(read.mock.calls.map((c) => c[0])).not.toContain("/p/x/from.md");
  });

  it("forgets the links of a note that changes or goes", async () => {
    const files: Record<string, string> = { "/p/a.md": "[[b]]", "/p/b.md": "" };
    const index = new LinkIndex({ read: async (path) => files[path] });
    const run = () => index.run(new AbortController().signal);
    const notes = [{ path: "/p/a.md" }, { path: "/p/b.md" }];
    index.sync(notes, {});
    await run();
    expect(index.backlinks("/p/b.md")).toEqual(["/p/a.md"]);
    files["/p/a.md"] = "nothing";
    index.sync(notes, { "/p/a.md": 1 });
    await run();
    expect(index.backlinks("/p/b.md")).toEqual([]);
  });
});
