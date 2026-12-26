# Monocle

The develop process is in `../AGENTS.md`. Read it first.

Verify: `npm test && npm run build && cargo test --locked --manifest-path src-tauri/Cargo.toml`

## Rules
1. Markdown round-trip must stay byte-identical: open then save leaves the file unchanged. Every note in `demo/` is checked by `demoFolder.test.ts`.
2. Brass (`--accent`) is a state colour only: checks, focus rings, current block, drop line, caret. Never body copy, links or icons. Two exceptions (T102): the name of the selected sidebar row (a note or folder, in the tree or Favorites) and the filled star on a favorite.
3. Keep contrast: `--text-faint` is `#767066` light and `#938E84` dark.
4. Raw HTML is kept and written back exactly, never rendered, until a sanitiser and a CSP exist.
5. Never mutate the document to display images; relative image paths resolve at display time only.
6. StarterKit's underline mark stays off.
7. Monocle reads and writes only folders the user picks. No hidden library.
8. Add Rust only for what decisions 11 and 40 in `docs/decisions.md` allow (`write`, `trash`, `watch`, `save_asset`, `create_dir`, the tree scan, and the git commands), unless Amit agrees.
9. The app version lives in `package.json`; `Cargo.toml`'s version is not used for the bundle.
10. Build the `.dmg` with `CI=true`. Local builds are ad-hoc signed; releases are signed in CI from `APPLE_*` secrets.
11. Do not build the `⌘K` overlay (decision 8 in `docs/decisions.md`).
12. Keep `src/editor/extensions.ts` as the single extension stack for the editor pane and the fixtures.
13. A behaviour change updates `docs/prd.md` in the same change. A technical choice the prd does not settle gets a new entry in `docs/decisions.md`.
14. For packaging changes, `npm run tauri build` must succeed and the app must open a real folder. The `.app` and `.dmg` stay under about 25 MB.
