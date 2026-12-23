import { Table } from "@tiptap/extension-table";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import type { MarkdownSerializerState } from "prosemirror-markdown";
import { cellParagraph, isCell } from "./TableCells";

// tiptap-markdown ships a table serializer with two defects that rewrite the
// user's table on every save:
//
//   1. A pipe inside a cell is written bare, so the cell text `x | y` comes out
//      as `| x | y |` — one cell silently becomes two.
//   2. Column alignment is parsed into each header cell's `align` attribute but
//      never written back, so `:---:` becomes `---` and the alignment is lost
//      on the first save.
//
// Both are fixed here. The table is always written as a table: a cell holding
// more than one line is flattened to a single one joined by `<br>`, and a span
// is padded with empty cells, so no edit can cost the file its delimiter row
// or any text.

type Cell = PMNode;

// prosemirror-markdown's published type omits the `out` buffer that
// tiptap-markdown's state subclass exposes.
type TableState = MarkdownSerializerState & { out: string; inTable?: boolean };

const DELIMITER: Record<string, string> = {
  left: ":---",
  right: "---:",
  center: ":---:",
};

type MarkdownItToken = {
  type: string;
  content: string;
  nesting: number;
  children: MarkdownItToken[] | null;
};
type MarkdownItLike = {
  core: { ruler: { push(name: string, rule: (state: { tokens: MarkdownItToken[] }) => void): void } };
  __monocleCellBreaks?: boolean;
};

// The `<br>` a cell's line break is saved as reads back as a line break. Only
// where writing it again gives the same bytes: the serializer drops a trailing
// break, the parser drops a space after one, and a break is not left the last
// thing inside a mark. Anywhere else it stays raw HTML, kept as written.
function setup(md: MarkdownItLike) {
  if (md.__monocleCellBreaks) return;
  md.__monocleCellBreaks = true;
  const isBr = (token: MarkdownItToken) =>
    token.type === "html_inline" && token.content === "<br>";
  md.core.ruler.push("table_cell_breaks", (state) => {
    let inTable = false;
    for (const block of state.tokens) {
      if (block.type === "table_open") inTable = true;
      else if (block.type === "table_close") inTable = false;
      else if (inTable && block.type === "inline") {
        const tokens = (block.children ?? []).filter(
          (token) => token.type !== "text" || token.content !== "",
        );
        tokens.forEach((token, i) => {
          if (!isBr(token)) return;
          const next = tokens[i + 1];
          if (!next || next.nesting < 0 || (next.type === "text" && /^\s/.test(next.content))) return;
          if (tokens.slice(i + 1).every((rest) => rest.nesting !== 0 || isBr(rest))) return;
          token.type = "hardbreak";
        });
      }
    }
  });
}

// The rows as markdown's plain grid: a spanning cell holds its first slot and
// leaves the others empty, and short rows are filled out.
function grid(table: PMNode): (Cell | undefined)[][] {
  const rows: (Cell | null | undefined)[][] = table.children.map(() => []);
  table.children.forEach((row, r) => {
    let column = 0;
    for (const cell of row.children) {
      while (rows[r][column] !== undefined) column++;
      for (let dr = 0; dr < cell.attrs.rowspan && r + dr < rows.length; dr++) {
        for (let dc = 0; dc < cell.attrs.colspan; dc++) rows[r + dr][column + dc] = null;
      }
      rows[r][column] = cell;
    }
  });
  const width = Math.max(1, ...rows.map((row) => row.length));
  return rows.map((row) => Array.from({ length: width }, (_, c) => row[c] ?? undefined));
}

// Two things a line break in a cell would not survive: inline code cannot span
// it (the `<br>` would read back as code), and spaces after it are not read
// back as part of the line.
function writable(paragraph: PMNode): PMNode {
  const out: PMNode[] = [];
  let lineStart = false;
  for (const node of paragraph.content.content) {
    if (node.type.name === "hardBreak") {
      out.push(node.mark(node.marks.filter((mark) => mark.type.name !== "code")));
      lineStart = true;
      continue;
    }
    const text = lineStart ? node.text?.replace(/^[ \t]+/, "") : node.text;
    if (text === "") continue;
    out.push(text === node.text ? node : node.type.schema.text(text!, node.marks));
    lineStart = false;
  }
  return paragraph.type.create(paragraph.attrs, out);
}

// tiptap-markdown resolves a node's markdown spec by extension *name*, so this
// has to extend `table` itself rather than sit alongside it — a separate
// extension would never be consulted.
export const MarkdownTable = Table.extend({
  name: "table",

  // Return breaks the line inside the cell. The slash menu and a selected wiki
  // link take it first.
  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      Enter: () => {
        const { selection } = this.editor.state;
        if (selection instanceof CellSelection) return true;
        const { $from, $to } = selection;
        if ($from.depth < 2 || !isCell($from.node(-1))) return false;
        const chain = this.editor.chain();
        // A selected image or link is kept; the break goes after it.
        if (selection instanceof NodeSelection) chain.setTextSelection($to.pos);
        return chain.setHardBreak().scrollIntoView().run();
      },
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: PMNode) {
          const out = state as TableState;
          const rows = grid(node);

          // `renderInline` escapes markdown punctuation but not the cell
          // delimiter, so escape any bare pipe in the text it just produced.
          // A literal `\|` in the source reaches us as a plain `|`, so this
          // cannot double-escape. Splitting around `\|` avoids a lookbehind,
          // which older WebKit cannot even parse.
          const writeCell = (cell: Cell | undefined) => {
            // A cell can hold inline atoms (an image, a footnote ref) whose
            // text is empty; it still has to be rendered. An empty paragraph
            // renders nothing by itself.
            if (!cell) return;
            const content = writable(cellParagraph(cell));

            const from = out.out.length;
            const previous = out.inTable;
            out.inTable = true;
            try {
              out.renderInline(content);
            } finally {
              out.inTable = previous;
            }
            const rendered = out.out
              .slice(from)
              .split(/(\\\|)/)
              .map((part: string) => (part === "\\|" ? part : part.replace(/\|/g, "\\|")))
              .join("")
              // A newline would end the row.
              .replace(/\r?\n/g, "<br>");
            out.out = out.out.slice(0, from) + rendered;
          };

          rows.forEach((row, rowIndex) => {
            state.write("| ");
            row.forEach((cell, cellIndex) => {
              if (cellIndex) state.write(" | ");
              writeCell(cell);
            });
            state.write(" |");
            state.ensureNewLine();

            if (rowIndex === 0) {
              const delimiters = row.map(
                (cell) => DELIMITER[cell?.attrs.align as string] ?? "---",
              );
              state.write(`| ${delimiters.join(" | ")} |`);
              state.ensureNewLine();
            }
          });

          state.closeBlock(node);
        },
        parse: { setup },
      },
    };
  },
});
