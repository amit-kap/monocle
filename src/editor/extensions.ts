import { StarterKit } from "@tiptap/starter-kit";
import { ImageWithPlaceholder } from "./extensions/ImageView";
import { MarkdownTable } from "./extensions/MarkdownTable";
import { TableCellLines, TableCells } from "./extensions/TableCells";
import { CodeBlock } from "./extensions/CodeBlock";
import { LocalImages } from "./extensions/LocalImages";
import { TableRow } from "@tiptap/extension-table-row";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableCell } from "@tiptap/extension-table-cell";
import { TaskItem } from "@tiptap/extension-task-item";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "tiptap-markdown";
import { SlashCommand } from "./extensions/SlashCommand";
import { SoftBreakSpace } from "./extensions/SoftBreakSpace";
import { TaskListTight } from "./extensions/TaskListTight";
import { ParenNumberedList } from "./extensions/ParenNumberedList";
import { MarkdownText } from "./extensions/MarkdownText";
import { RawHtmlBlock, RawHtmlInline } from "./extensions/RawHtml";
import { BlockShortcuts } from "./extensions/BlockShortcuts";
import { Folding } from "./extensions/Folding";
import { FootnoteDef, FootnoteRef } from "./extensions/Footnotes";
import { BulletListBlocks, ListItemBlocks, TaskListBlocks } from "./extensions/ListBlocks";
import { LinkClicks, MarkdownLink } from "./extensions/MarkdownLink";
import { MarkdownHardBreak } from "./extensions/MarkdownHardBreak";
import { WikiLink } from "./extensions/WikiLink";
import { MarkdownCopy } from "./extensions/MarkdownCopy";
import { MarkdownPaste } from "./extensions/MarkdownPaste";
import { TypingSlips } from "./extensions/TypingSlips";

// The one extension stack the app ships with, shared by the editor pane and
// the round-trip fixtures so the tests cannot drift from what runs.
export const appExtensions = [
  StarterKit.configure({
    // Markdown has no underline syntax and tiptap-markdown has no underline
    // mark spec, so the serializer drops the mark and glues the surrounding
    // words together: "p<u>under</u>lain" saves as "punderlain". Leaving the
    // mark out keeps ⌘U from silently eating text.
    underline: false,
    // Replaced below by the lowlight-backed version.
    codeBlock: false,
    // Replaced below by ListItemBlocks, which allows any first block.
    listItem: false,
    // Replaced by MarkdownText, which escapes only the `<` that would open a tag.
    text: false,
    // Replaced by MarkdownLink, which keeps angle-bracket destinations.
    link: false,
    // Replaced by MarkdownHardBreak, which writes `<br>` inside a table cell.
    hardBreak: false,
    // Replaced by the versions that keep a mixed list and a `1)` as written.
    bulletList: false,
    orderedList: false,
  }),
  MarkdownText,
  RawHtmlInline,
  RawHtmlBlock,
  FootnoteRef,
  FootnoteDef,
  // `[[Note]]`, kept as written.
  WikiLink,
  // Without this, `![alt](img.png)` is dropped from the document on load and
  // the image is gone from the file on the next save. LocalImages resolves
  // relative paths through the asset protocol; ImageWithPlaceholder draws
  // a failed load as a quiet placeholder box (display only).
  ImageWithPlaceholder.configure({ inline: true, allowBase64: true }),
  // Without these, a markdown table is parsed as loose text and rewritten as
  // the paragraph "ab" on the next save, destroying the table.
  MarkdownTable,
  MarkdownHardBreak,
  // Keeps every cell one paragraph, its lines joined by hard breaks.
  TableCells,
  TableCellLines,
  // Typing a URL or email stays the text the author typed; a typed Markdown
  // link becomes one, and angle-bracket destinations are written back as-is.
  MarkdownLink.configure({ autolink: false, markdownLinks: true, openOnClick: false }),
  LinkClicks,
  TableRow,
  TableHeader,
  TableCell,
  BulletListBlocks,
  TaskListBlocks,
  TaskItem.configure({ nested: true }),
  ListItemBlocks,
  Placeholder.configure({ placeholder: "Write something…" }),
  Markdown.configure({
    html: false,
    tightLists: true,
    linkify: false,
    breaks: false,
  }),
  // The Markdown of a selection as the plain text of a copy.
  MarkdownCopy,
  // Pasted Markdown becomes blocks; ⌘⇧V pastes the text as it is.
  MarkdownPaste,
  SoftBreakSpace,
  TaskListTight,
  ParenNumberedList,
  CodeBlock,
  LocalImages,
  Folding,
  TypingSlips,
  BlockShortcuts,
  SlashCommand,
];