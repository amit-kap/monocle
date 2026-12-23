import { describe, expect, it } from "vitest";
// @ts-expect-error type error without @types/node package
import { readFileSync } from "node:fs";

// The two brass exceptions (T102), checked against the tokens in styles.css.
const css: string = readFileSync("src/styles.css", "utf8");

type Rgb = number[];

/** Every block of theme tokens: light, dark by system, dark by choice. */
const blocks = [...css.matchAll(/^ *:root(?:\[[^\]]*\]|:not\([^)]*\))? \{([^}]*)\}/gm)]
  .map((m) => m[1])
  .filter((body) => body.includes("--bg-sidebar"));

function token(body: string, name: string): string {
  const declared = new RegExp(`--${name}: ([^;]+);`);
  // A token only the light block declares is inherited by the dark ones, and
  // an alias still resolves in the theme that asked.
  const value = (declared.exec(body) ?? declared.exec(blocks[0]))![1];
  const alias = /^var\(--([\w-]+)\)$/.exec(value);
  return alias ? token(body, alias[1]) : value;
}

const hex = (v: string): Rgb => [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));

function over(wash: string, ground: Rgb): Rgb {
  const [r, g, b, a] = wash.match(/[\d.]+/g)!.map(Number);
  return [r, g, b].map((c, i) => c * a + ground[i] * (1 - a));
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("T102 brass contrast", () => {
  it("has a light and two dark token blocks", () => {
    expect(blocks).toHaveLength(3);
  });

  it.each([0, 1, 2])("theme block %i: the selected name and the star stay readable", (index) => {
    const body = blocks[index];
    const sidebar = hex(token(body, "bg-sidebar"));
    const selected = over(token(body, "bg-active"), sidebar);
    const hovered = over(token(body, "bg-hover"), sidebar);
    const name = hex(token(body, "row-selected-ink"));
    const star = hex(token(body, "accent"));
    const deep = hex(token(body, "selection-ink"));

    expect(ratio(name, selected)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(star, sidebar)).toBeGreaterThanOrEqual(3);
    expect(ratio(star, hovered)).toBeGreaterThanOrEqual(3);
    // The star under the pointer sits on its button's chip over the row.
    const chip = over(token(body, "bg-active"), selected);
    expect(ratio(deep, chip)).toBeGreaterThanOrEqual(3);
  });
});

describe("T117 added lines in Changes", () => {
  it.each([0, 1, 2])("theme block %i: the green reads on a hunk's card", (index) => {
    const body = blocks[index];
    const card = over(token(body, "bg-hover-strong"), hex(token(body, "bg-sidebar")));
    expect(ratio(hex(token(body, "diff-add")), card)).toBeGreaterThanOrEqual(4.5);
  });

  it("takes its colour from the theme", () => {
    const panel: string = readFileSync("src/components/RightPanel.tsx", "utf8");
    expect(panel).toContain("text-[var(--diff-add)]");
    expect(panel).not.toMatch(/text-\[#/);
  });
});
