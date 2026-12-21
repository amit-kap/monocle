import MarkdownIt from "markdown-it";
import { blankFrontmatter } from "./frontmatter";
import { estimateTokens } from "./tokens";

// The same parser settings tiptap-markdown feeds the rich editor, so the
// outline and the editor agree on what a heading is: ATX or setext, indented
// up to three spaces, inside a blockquote, or CRLF. Closing hashes are stripped
// only after a space, so `# Learning C#` keeps the `#`.
const headingParser = new MarkdownIt({ html: false, linkify: false, breaks: false });

export type Heading = {
  level: number;
  title: string;
  /** Zero-based line in the text where the heading is. */
  line: number;
  /** Which heading this is, counting from the top. */
  index: number;
  /** Tokens in the section: this heading to the next heading of any level. */
  tokens: number;
};

/** Lines with fenced code blocks blanked out, so `# comment` is not a heading. */
function outsideFences(lines: string[]): boolean[] {
  const inside: boolean[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const open = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence === null && open) {
      fence = open[1][0];
      inside.push(true);
    } else if (fence !== null) {
      inside.push(true);
      const close = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1][0] === fence) fence = null;
    } else {
      inside.push(false);
    }
  }
  return inside;
}

export function parseHeadings(text: string): Heading[] {
  const blank = blankFrontmatter(text);
  const lines = blank.split("\n");
  const tokens = headingParser.parse(blank, {});
  const found: Omit<Heading, "tokens" | "index">[] = [];
  tokens.forEach((token, i) => {
    if (token.type !== "heading_open") return;
    const inline = tokens[i + 1];
    found.push({
      level: Number(token.tag.slice(1)),
      title: inline?.type === "inline" ? inline.content.trim() : "",
      line: token.map?.[0] ?? 0,
    });
  });
  return found.map((heading, index) => {
    const end = found[index + 1]?.line ?? lines.length;
    const section = lines.slice(heading.line, end).join("\n");
    return { ...heading, index, tokens: estimateTokens(section) };
  });
}

/** The heading a line sits under, or null above the first heading. */
export function headingAtLine(headings: Heading[], line: number): Heading | null {
  let hit: Heading | null = null;
  for (const heading of headings) {
    if (heading.line <= line) hit = heading;
    else break;
  }
  return hit;
}

/**
 * The section a heading opens: from it to the next heading of the same or a
 * higher level.
 */
export function sectionText(text: string, headings: Heading[], index: number): string {
  const heading = headings[index];
  if (!heading) return text;
  const lines = text.split("\n");
  const stop = headings.find(
    (other) => other.index > index && other.level <= heading.level,
  );
  return lines.slice(heading.line, stop?.line ?? lines.length).join("\n").replace(/\n+$/, "");
}

export type Reference = {
  kind: "link" | "image";
  target: string;
  alt: string;
  line: number;
  /** The heading it sits under, or null above the first heading. */
  section: string | null;
};

/** Lines between checkpoints a caller may yield at. */
const CHECK_EVERY = 2000;

/**
 * Markdown links and images in the text, outside code, one at a time. Yields
 * null every few thousand lines so a caller can pause inside a huge note.
 * Without sections no markdown-it parse runs and `section` is null.
 */
export function* scanReferences(
  text: string,
  withSections = true,
): Generator<Reference | null> {
  const lines = blankFrontmatter(text).split("\n");
  const fenced = outsideFences(lines);
  const headings = withSections ? parseHeadings(text) : [];
  // Headings are in document order, so one forward pointer finds the section.
  let at = -1;
  for (let i = 0; i < lines.length; i++) {
    if (i > 0 && i % CHECK_EVERY === 0) yield null;
    // A link needs `](` as written, so other lines cannot match.
    if (fenced[i] || !lines[i].includes("](")) continue;
    const scrubbed = lines[i].replace(/`[^`]*`/g, (m) => " ".repeat(m.length));
    const pattern = /(!?)\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(scrubbed))) {
      while (at + 1 < headings.length && headings[at + 1].line <= i) at++;
      yield {
        kind: match[1] ? "image" : "link",
        alt: match[2],
        target: match[3],
        line: i,
        section: at >= 0 ? headings[at].title : null,
      };
    }
  }
}

/** Markdown links and images in the text, outside code. */
export function extractReferences(text: string, withSections = true): Reference[] {
  const refs: Reference[] = [];
  for (const ref of scanReferences(text, withSections)) if (ref) refs.push(ref);
  return refs;
}

/** A target that points at another file on disk (not a URL, anchor or mail link). */
export function isRelativeFile(target: string): boolean {
  return !/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(target);
}

export function stripAnchor(target: string): string {
  const path = target.split("#")[0].split("?")[0];
  // A bare `%` or `%zz` is a legal file name and not a percent-escape, so a
  // failed decode keeps the path as typed instead of throwing.
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}
