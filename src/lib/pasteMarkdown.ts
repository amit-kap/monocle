// When pasted plain text is read as Markdown (T110): only when it holds block
// syntax. Anything less pastes as it always has.

const BLOCK = [
  /^ {0,3}#{1,6}[ \t]+\S/, // heading
  /^ {0,3}[-*+][ \t]+\S/, // bullet or task
  /^ {0,3}\d{1,3}[.)][ \t]+\S/, // numbered; four digits is more likely a year
  /^ {0,3}>(?:[ \t]+\S|>)/, // quote
  /^ {0,3}(?:`{3,}[^`]*$|~{3})/, // fence
  /^ {0,3}([-*_])[ \t]*(?:\1[ \t]*){2,}$/, // rule
  /^ {0,3}\[\^[^\]\s]+\]:[ \t]/, // footnote
  /^ {0,3}<(?:!--|(?:details|summary|div|table|p|picture|h[1-6])(?=[\s/>]|$))/i, // raw HTML
];

// A table's delimiter row, which counts under a line with a pipe.
const DELIMITER =
  /^ {0,3}(?:\|[ \t]*:?-+:?[ \t]*\||\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)+\|?)[ \t]*$/;

export function hasBlockSyntax(text: string): boolean {
  const lines = text.split(/\r\n?|\n/);
  return lines.some(
    (line, i) =>
      BLOCK.some((rule) => rule.test(line)) ||
      (i > 0 && lines[i - 1].includes("|") && DELIMITER.test(line)),
  );
}
