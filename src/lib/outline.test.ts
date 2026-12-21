import { describe, expect, it } from "vitest";
import {
  extractReferences,
  headingAtLine,
  isRelativeFile,
  parseHeadings,
  sectionText,
  stripAnchor,
} from "./outline";
import { estimateTokens } from "./tokens";
import { makeTestEditor } from "../editor/testEditor";

const DOC = `---
description: x
# a comment in the yaml
---
# Guide

Intro text.

## Build

\`\`\`bash
# not a heading
pnpm dev
\`\`\`

### Detail

More.

## Test

Done.
`;

describe("parseHeadings", () => {
  const headings = parseHeadings(DOC);

  it("lists headings outside code and frontmatter", () => {
    expect(headings.map((h) => [h.level, h.title])).toEqual([
      [1, "Guide"],
      [2, "Build"],
      [3, "Detail"],
      [2, "Test"],
    ]);
  });

  it("numbers them from the top and records their lines", () => {
    expect(headings.map((h) => h.index)).toEqual([0, 1, 2, 3]);
    expect(DOC.split("\n")[headings[1].line]).toBe("## Build");
  });

  it("gives each section a token estimate, heading to the next heading", () => {
    const build = DOC.split("\n").slice(headings[1].line, headings[2].line).join("\n");
    expect(headings[1].tokens).toBe(estimateTokens(build));
    expect(headings.every((h) => h.tokens > 0)).toBe(true);
  });

  it("finds the heading a line sits under", () => {
    const line = DOC.split("\n").indexOf("pnpm dev");
    expect(headingAtLine(headings, line)?.title).toBe("Build");
    expect(headingAtLine(headings, 0)).toBeNull();
  });
});

describe("sectionText", () => {
  it("runs to the next heading of the same level or higher", () => {
    const headings = parseHeadings(DOC);
    const section = sectionText(DOC, headings, 1);
    expect(section.startsWith("## Build")).toBe(true);
    expect(section).toContain("### Detail");
    expect(section).toContain("More.");
    expect(section).not.toContain("## Test");
  });
});

describe("extractReferences", () => {
  const text = "# T\n\n## Rules\n\nSee [setup](docs/setup.md#x) and [site](https://a.com).\n\n![](a.png) and ![ok](b.png)\n\n`[no](code.md)`\n";
  const refs = extractReferences(text);

  it("finds links and images with their section", () => {
    expect(refs.map((r) => [r.kind, r.target, r.section])).toEqual([
      ["link", "docs/setup.md#x", "Rules"],
      ["link", "https://a.com", "Rules"],
      ["image", "a.png", "Rules"],
      ["image", "b.png", "Rules"],
    ]);
  });

  it("flags empty alt text", () => {
    expect(refs.find((r) => r.target === "a.png")?.alt).toBe("");
    expect(refs.find((r) => r.target === "b.png")?.alt).toBe("ok");
  });

  it("tells files from URLs and anchors", () => {
    expect(isRelativeFile("docs/a.md")).toBe(true);
    expect(isRelativeFile("https://a.com")).toBe(false);
    expect(isRelativeFile("#top")).toBe(false);
    expect(isRelativeFile("mailto:a@b.c")).toBe(false);
  });
});

describe("stripAnchor", () => {
  it("decodes a valid escape and keeps a broken or bare percent as typed", () => {
    expect(stripAnchor("my%20note.md#x")).toBe("my note.md");
    expect(stripAnchor("100%.md")).toBe("100%.md");
    expect(stripAnchor("%zz.md#top")).toBe("%zz.md");
  });
});

describe("heading definition shared with the editor", () => {
  const text =
    "# Learning C#\n" +
    "\n" +
    "Setext one\n" +
    "===\n" +
    "\n" +
    "Setext two\n" +
    "---\n" +
    "\n" +
    "   ### Indented ###\n" +
    "\n" +
    "> ## Quoted\n" +
    "\n" +
    "## Plain\r\n";

  it("finds C#, setext, indented, quoted and CRLF headings", () => {
    const headings = parseHeadings(text);
    expect(headings.map((h) => [h.level, h.title])).toEqual([
      [1, "Learning C#"],
      [1, "Setext one"],
      [2, "Setext two"],
      [3, "Indented"],
      [2, "Quoted"],
      [2, "Plain"],
    ]);
    expect(headings.map((h) => h.line)).toEqual([0, 2, 5, 8, 10, 12]);
  });

  it("matches the rich editor's heading nodes one for one", () => {
    const editor = makeTestEditor(text);
    const nodes: [number, string][] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === "heading") {
        nodes.push([node.attrs.level as number, node.textContent]);
      }
    });
    expect(parseHeadings(text).map((h) => [h.level, h.title])).toEqual(nodes);
    editor.destroy();
  });
});

describe("extractReferences without sections", () => {
  const text = "---\na: 1\n---\n# One\n[a](a.md) `[x](x.md)`\n\n## Two\n![i](p.png)\n```\n[f](f.md)\n```\n[b](b.md#h)\n";

  it("finds the same references and leaves the section empty", () => {
    const withSections = extractReferences(text);
    const without = extractReferences(text, false);
    expect(without.map((r) => ({ ...r, section: null }))).toEqual(
      withSections.map((r) => ({ ...r, section: null })),
    );
    expect(withSections.map((r) => r.section)).toEqual(["One", "Two", "Two"]);
    expect(without.every((r) => r.section === null)).toBe(true);
  });
});
