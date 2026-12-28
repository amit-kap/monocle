// The folder tree and notes the whole-app tests run against.
import type { TreeNode } from "../types";

export const HOME = "/Users/me";
export const ROOT = "/Users/me/Projects";

export const file = (name: string, dir: string, size = 700): TreeNode => ({
  name,
  path: `${dir}/${name}`,
  kind: "file",
  size,
});
export const dir = (name: string, parent: string, children: TreeNode[]): TreeNode => ({
  name,
  path: `${parent}/${name}`,
  kind: "dir",
  children,
});

export const TREE: TreeNode[] = [
  file("CLAUDE.md", ROOT, 3500),
  file("README.md", ROOT, 700),
  dir("docs", ROOT, [file("architecture.md", `${ROOT}/docs`, 1400), file("release.md", `${ROOT}/docs`)]),
  dir("pipeline", ROOT, [file("SKILL.md", `${ROOT}/pipeline`)]),
  dir("Research", ROOT, [
    dir("_feeds", `${ROOT}/Research`, [
      dir("2026", `${ROOT}/Research/_feeds`, [file("weekly.md", `${ROOT}/Research/_feeds/2026`)]),
    ]),
  ]),
];

export const CLAUDE = `---
description: Conventions
applies to: [Claude Code, Codex]
---

# Agent guide

Intro with a [broken](docs/setup.md) link and a [real one](docs/architecture.md).

## Build and run

Use pnpm.

![](assets/x.png)

## Testing rules

Run tests.
`;

export const TEXTS: Record<string, string> = {
  [`${ROOT}/CLAUDE.md`]: CLAUDE,
  [`${ROOT}/README.md`]: "# Readme\n\nSee [guide](CLAUDE.md).\n",
  [`${ROOT}/docs/architecture.md`]: "# Architecture\n\nWords here.\n",
};
