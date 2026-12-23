import { describe, expect, it } from "vitest";
import { toMarkdown } from "../lib/markdown";
import { makeTestEditor } from "./testEditor";
import { movableBlocks, turnIntoBlock, turnIntoOptions, type TurnIntoKind } from "./blockUtils";

const markdown = (editor: ReturnType<typeof makeTestEditor>) => toMarkdown(editor).trimEnd();
const fenced = (code: string) => `\`\`\`\n${code}\n\`\`\``;

describe("turn into on an item that starts with", () => {
  const table = "| a |\n| --- |\n| 1 |";
  const html = "<details>x</details>";
  const indent = (text: string) => text.replace(/\n/g, "\n  ");
  const rows = (block: string): [TurnIntoKind, string][] => [
    ["paragraph", `${block}\n\nafter\n\n- b`],
    ["blockquote", `> ${block.replace(/\n/g, "\n> ")}\n\nafter\n\n- b`],
    ["codeBlock", `${fenced(block)}\n\nafter\n\n- b`],
    ["taskList", `- [ ] \n\n  ${indent(block)}\n\n  after\n- [ ] b`],
    ["orderedList", `1. ${block.replace(/\n/g, "\n   ")}\n\n   after\n2. b`],
  ];
  const all = (block: string) =>
    rows(block).map(([kind, result]) => [kind, `- ${indent(block)}\n\n  after\n- b`, result] as const);

  describe.each([["HTML", html], ["a table", table]])("%s", (_name, block) => {
    it.each(all(block))("to %s keeps it once", (kind, source, result) => {
      const editor = makeTestEditor(source);
      const item = movableBlocks(editor.state.doc).find((b) => b.node.type.name === "listItem")!;
      turnIntoBlock(editor, item.from, kind);
      expect(markdown(editor)).toBe(result);
    });

    it("offers no heading or divider, which could not hold it", () => {
      const editor = makeTestEditor(`- ${indent(block)}\n- b`);
      const item = movableBlocks(editor.state.doc).find((b) => b.node.type.name === "listItem")!;
      const kinds = turnIntoOptions(item.node).map((o) => o.kind);
      expect(kinds).toEqual(["paragraph", "bulletList", "orderedList", "taskList", "blockquote", "codeBlock"]);
      const before = markdown(editor);
      for (const kind of [1, 6, "divider"] as const) turnIntoBlock(editor, item.from, kind);
      expect(markdown(editor)).toBe(before);
    });
  });
});
