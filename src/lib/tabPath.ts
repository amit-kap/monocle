/**
 * How much of a tab's path fits: the number of folders to show, counted from
 * the direct parent up, and whether a mark says that some were cut. The parent
 * always shows, and takes the mark's room when both don't fit.
 */
export function fitTabPath(
  widths: number[],
  mark: number,
  room: number,
): { count: number; cut: boolean } {
  const total = widths.reduce((sum, width) => sum + width, 0);
  if (total <= room) return { count: widths.length, cut: false };
  let used = mark + widths[widths.length - 1];
  if (used > room) return { count: 1, cut: false };
  let count = 1;
  while (count < widths.length - 1 && used + widths[widths.length - 1 - count] <= room) {
    used += widths[widths.length - 1 - count];
    count += 1;
  }
  return { count, cut: true };
}
