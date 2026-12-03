# Monocle: rules for agents

Verify: `npm test && npm run build`
Monocle follows the Projects develop flow (`~/Personal/Projects/_process/develop.md`) as a product in the iterate phase, version 0.8.0.

## Start of every session
1. Read this file, the header of `concept.md`, and `backlog.md`. `plan.md` is frozen; read it only for the original build.
2. Triage the Inbox in `backlog.md` if it has new lines (develop.md I2).
3. Never read `changelog.md` or `decisions.md` whole. Search them for the ID or number you need.
4. One item per branch and PR; squash-merge into `main`.

## End of every session
1. Update the `concept.md` header: `next`, `open`, `version`, `updated`.
2. Add any new finding to the `backlog.md` Inbox rather than doing it now.
3. A behaviour change updates `prd.md` in the same PR. A technical choice the prd does not settle gets a new `decisions.md` entry.

## Hard rules
1. Markdown round-trip must stay byte-identical: open then save leaves the file unchanged. Every note in `demo/` is checked by `demoFolder.test.ts`.
2. Brass (`--accent`) is a state colour only: checks, focus rings, current block, drop line, caret. Never body copy, links or icons.
3. Keep contrast: `--text-faint` is `#767066` light and `#938E84` dark.
4. Raw HTML is kept and written back exactly, never rendered, until a sanitiser and a CSP exist.
5. Never mutate the document to display images; relative image paths resolve at display time only.
6. StarterKit's underline mark stays off.
7. Monocle reads and writes only folders the user picks. No hidden library.
8. Add Rust only for what decisions 11 allows (`write`, `trash`, `watch`, `save_asset`, `create_dir`, plus the tree scan), unless Amit agrees.
9. The version lives in `package.json`; `Cargo.toml`'s version is not used for the bundle.
10. Build the `.dmg` with `CI=true`. Local builds are ad-hoc signed; releases are signed in CI from `APPLE_*` secrets.
11. Do not build the `⌘K` overlay (decision 8).
12. Keep `src/editor/extensions.ts` as the single extension stack for the editor pane and the fixtures.

## Verify
1. `npm test` passes (includes the markdown round-trip fixtures and `demoFolder.test.ts`).
2. `npm run build` passes (`tsc && vite build`).
3. For packaging changes: `npm run tauri build` succeeds and the app opens a real folder. The `.app`/`.dmg` stays under about 25 MB.
4. Done means the item was run and its tests pass.

## Commands
- `npm install`
- `npm run tauri dev`: the app with hot reload.
- `npm run dev`: plain browser at `localhost:1420`. Native calls are answered from an in-memory copy of `demo/` (`src/dev/browserMock.ts`, dev only; edits vanish on reload).
- `npm run build`: `tsc && vite build`.
- `npm test`: `vitest run --environment jsdom`.
- `npm run preview`: `vite preview`.
- `npm run tauri build -- --bundles app`: `Monocle.app`.
- `CI=true npm run tauri build -- --bundles dmg`: `Monocle_*.dmg`. Output in `src-tauri/target/release/bundle/`.
- Release: bump `version` in `package.json`, commit, `git tag v<version> && git push origin v<version>`.
